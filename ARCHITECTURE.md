# Architecture: zero-dep-pdf-ledger

Every operation runs on pure Web Standard APIs (`DecompressionStream`, `TextEncoder`, `crypto.subtle`, `Uint8Array`) compatible with browsers, Node 22+, and Cloudflare Workers.

```
[Raw PDF Stream Bytes]
          |
          v
  +---------------------------+
  | Bounded Decompressor      |  pdf-stream-extractor.ts: reads chunks incrementally
  |                           |  aborts and cancels stream if bytes > 8 MiB
  +---------------------------+
          | verified stream
          v
  +---------------------------+
  | Integer-Cents Ledger      |  integer-ledger.ts: safe-integer checks on every delta
  +---------------------------+
          | summary record
          v
  +---------------------------+
  | Crockford Document Seal   |  document-seal.ts: length-prefixed HMAC-SHA256 input
  +---------------------------+
```

## Canonical Preimage Rule

Fields hashed inside `document-seal.ts` are prepended with fixed-width 32-bit unsigned lengths so an attacker cannot shift separators across field boundaries (for instance moving characters between `documentId` and `tenantId` to collide with another receipt). Salt encoding draws entropy from `crypto.getRandomValues` and discards bytes `>= 248` to remove modulo bias across the 32-character Crockford alphabet.
