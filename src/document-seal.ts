// Web Crypto HMAC-SHA256 document sealing with transcription-safe Crockford Base32 verification codes.
// Excludes visually ambiguous characters (0, O, 1, I, L) for human verification parity.

export interface SealDocumentInput {
  documentId: string;
  tenantScope: string;
  subjectRef: string;
  totalCents: number;
  issuedAtIso: string;
  secretKey: string;
  nonceHex?: string;
}

export interface DocumentIntegritySeal {
  verificationCode: string;
  digestHex: string;
  nonceHex: string;
}

const CROCKFORD_SAFE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const UNBIASED_REJECTION_LIMIT = 248; // Largest multiple of 31 within uint8 range (31 * 8).
const MIN_SEAL_SECRET_CHARS = 16;
const HEX_DIGEST_RE = /^[0-9a-fA-F]{64}$/;
const encoder = new TextEncoder();

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) {
    out += b.toString(16).padStart(2, "0");
  }
  return out;
}

function hexToBytes(digest: { hex: string }): Uint8Array {
  const out = new Uint8Array(digest.hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(digest.hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function generateNonceHex(): string {
  const randomBytes = new Uint8Array(8);
  crypto.getRandomValues(randomBytes);
  return bytesToHex(randomBytes);
}

function appendUnbiasedCrockfordChars(block: Uint8Array, chars: string[]): void {
  for (const byte of block) {
    if (chars.length >= 12) return;
    if (byte < UNBIASED_REJECTION_LIMIT) {
      chars.push(CROCKFORD_SAFE_ALPHABET[byte % CROCKFORD_SAFE_ALPHABET.length]);
    }
  }
}

async function formatCrockfordCode(digest: Uint8Array): Promise<string> {
  const chars: string[] = [];
  let block = digest;

  while (chars.length < 12) {
    appendUnbiasedCrockfordChars(block, chars);
    if (chars.length < 12) {
      block = new Uint8Array(await crypto.subtle.digest("SHA-256", block.buffer as ArrayBuffer));
    }
  }
  return `${chars.slice(0, 4).join("")}-${chars.slice(4, 8).join("")}-${chars.slice(8, 12).join("")}`;
}

function buildCanonicalSealString(ctx: {
  input: SealDocumentInput;
  nonceHex: string;
}): string {
  // Length-prefixed encoding prevents delimiter injection collisions across adjacent fields.
  const fields = [
    ctx.input.documentId.trim(),
    ctx.input.tenantScope.trim(),
    ctx.input.subjectRef.trim().toUpperCase(),
    String(Math.trunc(ctx.input.totalCents)),
    ctx.input.issuedAtIso.trim(),
    ctx.nonceHex,
  ];
  return fields.map((val) => `${val.length}:${val}`).join("|");
}

async function computeHmacBytes(payload: {
  secretKey: string;
  message: string;
}): Promise<Uint8Array> {
  if (payload.secretKey.trim().length < MIN_SEAL_SECRET_CHARS) {
    throw new Error(`Document seal secret must be at least ${MIN_SEAL_SECRET_CHARS} characters.`);
  }
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(payload.secretKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(payload.message));
  return new Uint8Array(signature);
}

export async function sealDocumentIntegrity(
  input: SealDocumentInput,
): Promise<DocumentIntegritySeal> {
  const nonceHex = input.nonceHex ?? generateNonceHex();
  const canonical = buildCanonicalSealString({ input, nonceHex });
  const digest = await computeHmacBytes({ secretKey: input.secretKey, message: canonical });
  return {
    verificationCode: await formatCrockfordCode(digest),
    digestHex: bytesToHex(digest),
    nonceHex,
  };
}

export async function verifyDocumentSeal(
  input: SealDocumentInput & { expectedDigestHex: string; nonceHex: string },
): Promise<boolean> {
  const cleanExpected = input.expectedDigestHex.trim();
  if (!HEX_DIGEST_RE.test(cleanExpected)) return false;

  const candidate = await sealDocumentIntegrity(input);
  const actualBytes = hexToBytes({ hex: candidate.digestHex });
  const expectedBytes = hexToBytes({ hex: cleanExpected });
  let diff = 0;
  for (let i = 0; i < actualBytes.length; i++) {
    diff |= actualBytes[i] ^ expectedBytes[i];
  }
  return diff === 0;
}
