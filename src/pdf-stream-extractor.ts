// Zero-dependency PDF /FlateDecode content stream extractor built on Web Standard DecompressionStream.
// Works identically across Cloudflare Workers, modern browsers, and Node.js 20+.

export interface PdfPositionedToken {
  pageStreamIndex: number;
  columnHalf: 0 | 1;
  x: number;
  y: number;
  text: string;
}

export interface ReconstructedPdfRow {
  pageStreamIndex: number;
  columnHalf: 0 | 1;
  y: number;
  cells: Array<{ x: number; text: string }>;
  joinedText: string;
}

interface RawPdfStreamSlice {
  header: string;
  body: Uint8Array;
}

export interface ExtractPdfOptions {
  maxInflatedStreamBytes?: number;
}

const DEFAULT_MAX_INFLATED_BYTES = 8 * 1024 * 1024;
const RIGHT_COLUMN_X_THRESHOLD = 295;
const SAME_ROW_Y_TOLERANCE = 1.6;

const PDF_ESCAPE_MAP: Record<string, string> = {
  n: "\n",
  r: "\r",
  t: "\t",
  b: "\b",
  f: "\f",
  "(": "(",
  ")": ")",
  "\\": "\\",
};

function leadingNewlineLength(bytes: Uint8Array, pos: number): number {
  if (bytes[pos] === 13 && bytes[pos + 1] === 10) return 2;
  if (bytes[pos] === 10 || bytes[pos] === 13) return 1;
  return 0;
}

function stripTrailingLineBreak(bytes: Uint8Array, endPos: number): number {
  const prev = bytes[endPos - 1];
  if (prev !== 10 && prev !== 13) return endPos;
  return prev === 10 && bytes[endPos - 2] === 13 ? endPos - 2 : endPos - 1;
}

async function readBoundedStreamBytes(ctx: {
  stream: ReadableStream<Uint8Array>;
  maxBytes: number;
}): Promise<Uint8Array> {
  const reader = ctx.stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > ctx.maxBytes) {
      await reader.cancel();
      throw new RangeError(`Inflated PDF stream exceeds ${ctx.maxBytes} byte budget.`);
    }
    chunks.push(value);
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function inflateZlibBytes(ctx: {
  compressed: Uint8Array;
  maxBytes: number;
}): Promise<Uint8Array | null> {
  try {
    const copy = new Uint8Array(ctx.compressed.byteLength);
    copy.set(ctx.compressed);
    const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream("deflate"));
    return await readBoundedStreamBytes({ stream, maxBytes: ctx.maxBytes });
  } catch (err) {
    if (err instanceof RangeError) throw err;
    return null;
  }
}

function readStreamSliceAt(ctx: {
  pdfBytes: Uint8Array;
  rawLatin1: string;
  streamIdx: number;
}): { slice: RawPdfStreamSlice | null; nextCursor: number } {
  const afterKeyword = ctx.streamIdx + 6;
  const nlLen = leadingNewlineLength(ctx.pdfBytes, afterKeyword);
  if (nlLen === 0) return { slice: null, nextCursor: afterKeyword };

  const dataStart = afterKeyword + nlLen;
  const endIdx = ctx.rawLatin1.indexOf("endstream", dataStart);
  if (endIdx === -1) return { slice: null, nextCursor: ctx.rawLatin1.length };

  const header = ctx.rawLatin1.slice(Math.max(0, ctx.streamIdx - 260), ctx.streamIdx);
  const dataEnd = stripTrailingLineBreak(ctx.pdfBytes, endIdx);
  return {
    slice: { header, body: ctx.pdfBytes.subarray(dataStart, dataEnd) },
    nextCursor: endIdx + 9,
  };
}

function collectPdfStreams(pdfBytes: Uint8Array): RawPdfStreamSlice[] {
  // Latin-1 maintains an exact 1:1 byte offset map over raw PDF buffers.
  const rawLatin1 = new TextDecoder("latin1").decode(pdfBytes);
  const slices: RawPdfStreamSlice[] = [];
  let cursor = 0;

  while (cursor < rawLatin1.length) {
    const streamIdx = rawLatin1.indexOf("stream", cursor);
    if (streamIdx === -1) break;
    const step = readStreamSliceAt({ pdfBytes, rawLatin1, streamIdx });
    if (step.slice) slices.push(step.slice);
    cursor = step.nextCursor;
  }
  return slices;
}

function decodeEscapeAt(raw: string, slashPos: number): { char: string; nextIdx: number } {
  const oct = raw.slice(slashPos + 1, slashPos + 4).match(/^[0-7]{1,3}/)?.[0];
  if (oct) {
    return { char: String.fromCharCode(parseInt(oct, 8)), nextIdx: slashPos + oct.length };
  }
  const next = raw[slashPos + 1] ?? "";
  return { char: PDF_ESCAPE_MAP[next] ?? next, nextIdx: slashPos + 1 };
}

function decodePdfLiteralString(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] !== "\\") {
      out += raw[i];
      continue;
    }
    const esc = decodeEscapeAt(raw, i);
    out += esc.char;
    i = esc.nextIdx;
  }
  return out;
}

function extractTextOperators(block: string): string {
  const parts: string[] = [];
  const litRe = /\(((?:\\.|[^\\()])*)\)/g;
  for (let match = litRe.exec(block); match !== null; match = litRe.exec(block)) {
    parts.push(decodePdfLiteralString(match[1]));
  }
  return parts.join("").replace(/\s+/g, " ").trim();
}

function parseTextBlocksInStream(content: string, streamIndex: number): PdfPositionedToken[] {
  const tokens: PdfPositionedToken[] = [];
  const btRe = /BT([\s\S]*?)ET/g;
  const tmRe = /([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+Tm/g;

  for (let bt = btRe.exec(content); bt !== null; bt = btRe.exec(content)) {
    const body = bt[1];
    tmRe.lastIndex = 0;
    const tmMatch = tmRe.exec(body);
    if (!tmMatch) continue;
    const x = Number(tmMatch[5]);
    const y = Number(tmMatch[6]);
    const text = extractTextOperators(body);
    if (!text) continue;
    tokens.push({
      pageStreamIndex: streamIndex,
      columnHalf: x >= RIGHT_COLUMN_X_THRESHOLD ? 1 : 0,
      x,
      y,
      text,
    });
  }
  return tokens;
}

function compareSpatialTokens(a: PdfPositionedToken, b: PdfPositionedToken): number {
  if (a.pageStreamIndex !== b.pageStreamIndex) return a.pageStreamIndex - b.pageStreamIndex;
  if (a.columnHalf !== b.columnHalf) return a.columnHalf - b.columnHalf;
  if (Math.abs(a.y - b.y) > SAME_ROW_Y_TOLERANCE) return b.y - a.y;
  return a.x - b.x;
}

function tokensBelongToSameRow(row: ReconstructedPdfRow, tok: PdfPositionedToken): boolean {
  if (row.pageStreamIndex !== tok.pageStreamIndex) return false;
  if (row.columnHalf !== tok.columnHalf) return false;
  return Math.abs(row.y - tok.y) <= SAME_ROW_Y_TOLERANCE;
}

function groupTokensIntoRows(tokens: PdfPositionedToken[]): ReconstructedPdfRow[] {
  const sorted = [...tokens].sort(compareSpatialTokens);
  const rows: ReconstructedPdfRow[] = [];

  for (const tok of sorted) {
    const current = rows[rows.length - 1];
    if (current && tokensBelongToSameRow(current, tok)) {
      current.cells.push({ x: tok.x, text: tok.text });
      current.joinedText = current.cells.map((c) => c.text).join(" ");
      continue;
    }
    rows.push({
      pageStreamIndex: tok.pageStreamIndex,
      columnHalf: tok.columnHalf,
      y: tok.y,
      cells: [{ x: tok.x, text: tok.text }],
      joinedText: tok.text,
    });
  }
  return rows;
}

export async function extractPdfRows(
  pdfBytes: Uint8Array,
  options: ExtractPdfOptions = {},
): Promise<ReconstructedPdfRow[]> {
  const maxBytes = options.maxInflatedStreamBytes ?? DEFAULT_MAX_INFLATED_BYTES;
  const slices = collectPdfStreams(pdfBytes);
  const tokens: PdfPositionedToken[] = [];
  const latin1 = new TextDecoder("latin1");

  for (let i = 0; i < slices.length; i++) {
    const slice = slices[i];
    if (/\/Image\b|\/DCTDecode\b|\/JPXDecode\b/.test(slice.header)) continue;
    const isFlate = /\/FlateDecode\b/.test(slice.header);
    const decoded = isFlate
      ? await inflateZlibBytes({ compressed: slice.body, maxBytes })
      : slice.body;
    if (!decoded) continue;
    tokens.push(...parseTextBlocksInStream(latin1.decode(decoded), i));
  }
  return groupTokensIntoRows(tokens);
}
