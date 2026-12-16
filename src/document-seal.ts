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
const MIN_SEAL_SECRET_CHARS = 16;
const encoder = new TextEncoder();

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) {
    out += b.toString(16).padStart(2, "0");
  }
  return out;
}

function generateNonceHex(): string {
  const randomBytes = new Uint8Array(8);
  crypto.getRandomValues(randomBytes);
  return bytesToHex(randomBytes);
}

function formatCrockfordCode(digest: Uint8Array): string {
  const chars: string[] = [];
  for (let i = 0; i < 12; i++) {
    const val = digest[i] ?? 0;
    chars.push(CROCKFORD_SAFE_ALPHABET[val % CROCKFORD_SAFE_ALPHABET.length]);
  }
  return `${chars.slice(0, 4).join("")}-${chars.slice(4, 8).join("")}-${chars.slice(8, 12).join("")}`;
}

function buildCanonicalSealString(input: SealDocumentInput, nonceHex: string): string {
  return [
    input.documentId.trim(),
    input.tenantScope.trim(),
    input.subjectRef.trim().toUpperCase(),
    String(Math.trunc(input.totalCents)),
    input.issuedAtIso.trim(),
    nonceHex,
  ].join("|");
}

async function computeHmacBytes(secretKey: string, message: string): Promise<Uint8Array> {
  if (secretKey.trim().length < MIN_SEAL_SECRET_CHARS) {
    throw new Error(`Document seal secret must be at least ${MIN_SEAL_SECRET_CHARS} characters.`);
  }
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secretKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return new Uint8Array(signature);
}

export async function sealDocumentIntegrity(
  input: SealDocumentInput,
): Promise<DocumentIntegritySeal> {
  const nonceHex = input.nonceHex ?? generateNonceHex();
  const canonical = buildCanonicalSealString(input, nonceHex);
  const digest = await computeHmacBytes(input.secretKey, canonical);
  return {
    verificationCode: formatCrockfordCode(digest),
    digestHex: bytesToHex(digest),
    nonceHex,
  };
}

export async function verifyDocumentSeal(
  input: SealDocumentInput & { expectedDigestHex: string; nonceHex: string },
): Promise<boolean> {
  const candidate = await sealDocumentIntegrity(input);
  if (candidate.digestHex.length !== input.expectedDigestHex.length) return false;
  let diff = 0;
  for (let i = 0; i < candidate.digestHex.length; i++) {
    diff |= candidate.digestHex.charCodeAt(i) ^ input.expectedDigestHex.charCodeAt(i);
  }
  return diff === 0;
}
