# Architecture Overview (`zero-dep-pdf-ledger`)

## C4 Level 2: Processing Pipeline & Invariants

```mermaid
flowchart TD
  Raw["Binary PDF Buffer"] -->|"TextDecoder latin1 (1:1 Byte Map)"| Slice["Stream Boundary Slicer"]
  Slice -->|"/FlateDecode"| Inflate["Web DecompressionStream('deflate')"]
  Inflate -->|"BT..ET & Tm Matrix"| Sort["Column-Half + Y-Band Spatial Grouper"]
  Sort -->|"Structured Items"| Cents["Integer-Cents Reconciler"]
  Cents -->|"Canonical Digest"| Seal["HMAC-SHA256 + Crockford Base32"]
```

## Domain & Numerical Invariants

1. **Byte-Exact PDF Stream Slicing (`src/pdf-stream-extractor.ts`):**
   Decoding raw PDF buffers with UTF-8 corrupts arbitrary binary zlib stream offsets. `collectPdfStreams()` uses `latin1` so string indices map `1:1` to `Uint8Array` indices before calling `subarray()`.
2. **Exact Integer Cents (`src/integer-ledger.ts`):**
   Monetary deltas and unbilled installment calculations operate exclusively on integer cents, avoiding binary floating-point rounding drift (`0.1 + 0.2 !== 0.3`).
3. **Deduplicated Future Installment Cycles:**
   `sumUnbilledInstallmentsCents()` checks `knownMonths` before accumulating future cycles so statements containing already-posted next-month rows are never double-counted.
4. **Crockford Safe Alphabet (`src/document-seal.ts`):**
   Verification codes use `23456789ABCDEFGHJKMNPQRSTUVWXYZ`, avoiding visual ambiguity between `0/O` and `1/I/L` during manual verification.
