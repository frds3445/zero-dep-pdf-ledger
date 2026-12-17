import test from "node:test";
import assert from "node:assert/strict";
import {
  computePortfolioDeltaDiff,
  computeSettledAccountDelta,
  extractPdfRows,
  sealDocumentIntegrity,
  sumUnbilledInstallmentsCents,
  verifyDocumentSeal,
} from "../dist/index.js";

async function compressDeflateLatin1(text) {
  const bytes = new TextEncoder().encode(text);
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"));
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

test("extractPdfRows decompresses /FlateDecode PDF streams and preserves 2-column order", async () => {
  const streamBody = [
    "BT 1 0 0 1 42 710 Tm (MERCHANT ALPHA) Tj ET",
    "BT 1 0 0 1 320 710 Tm (RIGHT COL TX) Tj ET",
    "BT 1 0 0 1 42 695 Tm (49.90) Tj ET",
  ].join("\n");
  const deflated = await compressDeflateLatin1(streamBody);
  const head = new TextEncoder().encode("1 0 obj << /Filter /FlateDecode /Length 99 >>\nstream\n");
  const tail = new TextEncoder().encode("\nendstream\nendobj\n");
  const pdf = new Uint8Array(head.length + deflated.length + tail.length);
  pdf.set(head, 0);
  pdf.set(deflated, head.length);
  pdf.set(tail, head.length + deflated.length);

  const rows = await extractPdfRows(pdf);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].columnHalf, 0);
  assert.equal(rows[0].joinedText, "MERCHANT ALPHA");
  assert.equal(rows[1].joinedText, "49.90");
  assert.equal(rows[2].columnHalf, 1);
  assert.equal(rows[2].joinedText, "RIGHT COL TX");
});

test("integer-cents ledger prevents float drift and double-counted installments", () => {
  const delta = computeSettledAccountDelta({
    accountId: "checking",
    transactions: [
      { id: "1", accountId: "checking", kind: "income", status: "paid", amountCents: 250_000 },
      { id: "2", accountId: "checking", kind: "expense", status: "paid", amountCents: 4_999 },
      {
        id: "3",
        accountId: "checking",
        toAccountId: "savings",
        kind: "transfer",
        status: "paid",
        amountCents: 50_000,
      },
      { id: "4", accountId: "checking", kind: "expense", status: "pending", amountCents: 99_999 },
    ],
  });
  assert.equal(delta, 195_001);

  const unbilled = sumUnbilledInstallmentsCents({
    baseMonth: "2026-11",
    items: [{ installmentLabel: "02/05", amountCents: 12_500 }],
    knownMonths: new Set(["2026-12"]),
  });
  // Installment 2/5 has 3 remaining months (2026-12, 2027-01, 2027-02); 2026-12 is already materialized.
  assert.equal(unbilled, 25_000);

  const diff = computePortfolioDeltaDiff({
    previous: [
      { externalId: "P-1", balanceCents: 1000, label: "Policy A" },
      { externalId: "P-2", balanceCents: 2000, label: "Policy B" },
    ],
    incoming: [
      { externalId: "P-1", balanceCents: 1500, label: "Policy A" },
      { externalId: "P-3", balanceCents: 3000, label: "Policy C" },
    ],
  });
  assert.equal(diff.added.length, 1);
  assert.equal(diff.updated.length, 1);
  assert.deepEqual(diff.removedIds, ["P-2"]);
});

test("sealDocumentIntegrity generates Crockford Base32 codes and rejects tampering", async () => {
  const secretKey = "pdf-ledger-seal-test-secret-2026";
  const seal = await sealDocumentIntegrity({
    documentId: "INV-2026-0042",
    tenantScope: "org-alpha",
    subjectRef: "ACME CORP",
    totalCents: 185_000,
    issuedAtIso: "2026-12-16T20:00:00Z",
    secretKey,
    nonceHex: "0011223344556677",
  });

  assert.match(seal.verificationCode, /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}(?:-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}){2}$/);
  assert.equal(
    await verifyDocumentSeal({
      documentId: "INV-2026-0042",
      tenantScope: "org-alpha",
      subjectRef: "ACME CORP",
      totalCents: 185_000,
      issuedAtIso: "2026-12-16T20:00:00Z",
      secretKey,
      nonceHex: seal.nonceHex,
      expectedDigestHex: seal.digestHex,
    }),
    true,
  );
  assert.equal(
    await verifyDocumentSeal({
      documentId: "INV-2026-0042",
      tenantScope: "org-alpha",
      subjectRef: "ACME CORP",
      totalCents: 185_001,
      issuedAtIso: "2026-12-16T20:00:00Z",
      secretKey,
      nonceHex: seal.nonceHex,
      expectedDigestHex: seal.digestHex,
    }),
    false,
  );
});

test("extractPdfRows enforces maxInflatedStreamBytes ceiling against decompression bombs", async () => {
  const repeated = "BT 1 0 0 1 42 710 Tm (REPEATED ENTRY) Tj ET\n".repeat(120);
  const deflated = await compressDeflateLatin1(repeated);
  const head = new TextEncoder().encode("1 0 obj << /Filter /FlateDecode /Length 99 >>\nstream\n");
  const tail = new TextEncoder().encode("\nendstream\nendobj\n");
  const pdf = new Uint8Array(head.length + deflated.length + tail.length);
  pdf.set(head, 0);
  pdf.set(deflated, head.length);
  pdf.set(tail, head.length + deflated.length);

  await assert.rejects(
    () => extractPdfRows(pdf, { maxInflatedStreamBytes: 512 }),
    /exceeds 512 byte budget/,
  );
});

test("length-prefixed seals resist field collision and ledger rejects non-integer cents", async () => {
  const secretKey = "pdf-ledger-seal-test-secret-2026";
  const a = await sealDocumentIntegrity({
    documentId: "A|B",
    tenantScope: "C",
    subjectRef: "CLIENT",
    totalCents: 1000,
    issuedAtIso: "2026-12-16T20:00:00Z",
    secretKey,
    nonceHex: "0011223344556677",
  });
  const b = await sealDocumentIntegrity({
    documentId: "A",
    tenantScope: "B|C",
    subjectRef: "CLIENT",
    totalCents: 1000,
    issuedAtIso: "2026-12-16T20:00:00Z",
    secretKey,
    nonceHex: "0011223344556677",
  });
  assert.notEqual(a.digestHex, b.digestHex);

  assert.throws(
    () =>
      computeSettledAccountDelta({
        accountId: "checking",
        transactions: [
          { id: "bad", accountId: "checking", kind: "income", status: "paid", amountCents: 10.5 },
        ],
      }),
    /non-negative safe integer/,
  );
});
