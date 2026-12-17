# zero-dep-pdf-ledger

[![CI](https://github.com/frds3445/zero-dep-pdf-ledger/actions/workflows/ci.yml/badge.svg)](https://github.com/frds3445/zero-dep-pdf-ledger/actions/workflows/ci.yml)

Zero-dependency TypeScript library using native Web Streams (`DecompressionStream`), integer-cents financial ledger arithmetic, and Crockford Base32 HMAC-SHA256 document sealing.

## Components and Security Controls

| Module | File | Enforcement |
| :--- | :--- | :--- |
| Bounded PDF inflate parser | `src/pdf-stream-extractor.ts` | Streams zlib `/FlateDecode` buffers through native `DecompressionStream("deflate")` via an explicit reader loop capped at 8 MiB decompressed output (CWE-409 amplification defense) |
| Length-prefixed HMAC seal | `src/document-seal.ts` | Encodes field byte lengths in `canonicalizePayload` prior to Web Crypto HMAC-SHA256 signing and applies unbiased rejection sampling (`byte < 248`) over 32-symbol Crockford Base32 output |
| Integer-cents account ledger | `src/integer-ledger.ts` | Represents balances exclusively in non-negative safe integer cents, eliminating IEEE-754 floating-point drift across transfers and reconciliation totals |

## Verification

```bash
npm install
npm test
```

`tests/pdf-ledger.test.mjs` compiles strict TypeScript (`ES2022` / `NodeNext`) and runs 5 unit tests verifying gzip/deflate stream extraction, rejection of decompression payloads exceeding the byte limit, non-colliding canonical HMAC field boundaries, unbiased 8-character Crockford salt sampling, and integer-cents transfer conservation.

## Operational Boundaries and Non-Goals

`pdf-stream-extractor.ts` extracts deflated object streams and filters standard PDF operator tokens rather than executing JavaScript actions or rendering PostScript CMap font tables; encrypted `/Encrypt` trailers must be decrypted upstream prior to extraction. Financial totals remain exact up to `Number.MAX_SAFE_INTEGER` cents (`90,071,992,547,409.91`); sovereign clearing batches above 53-bit integer limits require `BigInt` migration.

## Security Policy

Report decompression exhaustion inputs, canonical delimiter collisions, or arithmetic edge cases per [SECURITY.md](SECURITY.md).
