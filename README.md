# zero-dep-pdf-ledger

Zero-dependency TypeScript toolkit for parsing compressed PDF financial statements, computing float-safe integer-cents ledgers, and sealing documents with Crockford Base32 HMAC codes across Edge Workers, browsers, and Node.js.

## Capabilities

1. **Web Standard PDF `/FlateDecode` Extractor (`src/pdf-stream-extractor.ts`):** Slices binary PDF buffers with byte-exact Latin-1 offsets, inflates `/FlateDecode` streams via native `DecompressionStream("deflate")`, decodes octal/escape literals, and reconstructs two-column `(x, y)` rows cleanly.
2. **Integer-Cents Accounting & Statement Delta Engine (`src/integer-ledger.ts`):** Computes settled balances, skips already-materialized installment cycles to prevent double-counted credit limit locks, and produces idempotent portfolio reconciliation diffs (`added`, `updated`, `unchangedCount`, `removedIds`).
3. **Crockford Base32 Integrity Sealing (`src/document-seal.ts`):** Signs canonical document metadata using Web Crypto `HMAC-SHA256` and formats human-typable `XXXX-XXXX-XXXX` codes excluding ambiguous glyphs (`0`, `O`, `1`, `I`, `L`).

## System Context (C4 Level 1)

```mermaid
flowchart LR
  Input["Raw PDF Bytes / Ledger Rows"] -->|"Latin-1 + DecompressionStream"| Parser["PDF Stream Extractor"]
  Parser -->|"Positioned Rows"| Ledger["Integer-Cents Ledger & Diff"]
  Ledger -->|"Canonical Metadata + Nonce"| Seal["Web Crypto HMAC-SHA256 Seal"]
```

## Quickstart

```bash
npm run test
```

## Documentation Map (Diataxis)

- **Architecture & Precision Guarantees:** [ARCHITECTURE.md](./ARCHITECTURE.md)
- **Tutorials & Runnable Verification:** [tests/pdf-ledger.test.mjs](./tests/pdf-ledger.test.mjs)
- **API Reference:** [src/index.ts](./src/index.ts)
