// Pure integer-cents accounting primitives preventing IEEE-754 float drift across ledgers.

export interface LedgerTransaction {
  id: string;
  accountId: string;
  toAccountId?: string;
  kind: "income" | "expense" | "transfer";
  status: "paid" | "pending";
  amountCents: number;
  externalRef?: string;
}

export interface InstallmentItemInput {
  installmentLabel: string;
  amountCents: number;
}

export interface PortfolioSnapshotRow {
  externalId: string;
  balanceCents: number;
  label: string;
}

export interface PortfolioDeltaDiff {
  added: PortfolioSnapshotRow[];
  updated: PortfolioSnapshotRow[];
  unchangedCount: number;
  removedIds: string[];
}

function assertNonNegativeIntegerCents(amountCents: number, context: string): void {
  if (!Number.isSafeInteger(amountCents) || amountCents < 0) {
    throw new RangeError(`${context} must be a non-negative safe integer number of cents.`);
  }
}

function resolveTxAccountDelta(tx: LedgerTransaction, accountId: string): number {
  assertNonNegativeIntegerCents(tx.amountCents, `Transaction ${tx.id} amountCents`);
  if (tx.kind === "income" && tx.accountId === accountId) return tx.amountCents;
  if (tx.kind === "expense" && tx.accountId === accountId) return -tx.amountCents;
  if (tx.kind !== "transfer") return 0;
  if (tx.accountId === accountId) return -tx.amountCents;
  return tx.toAccountId === accountId ? tx.amountCents : 0;
}

export function computeSettledAccountDelta(input: {
  accountId: string;
  transactions: LedgerTransaction[];
}): number {
  let settledDelta = 0;
  for (const tx of input.transactions) {
    if (tx.status !== "paid") continue;
    settledDelta += resolveTxAccountDelta(tx, input.accountId);
  }
  return settledDelta;
}

export function parseInstallmentProgress(label: string): { current: number; total: number } | null {
  const match = label.trim().match(/^(\d{1,2})\s*\/\s*(\d{1,2})$/);
  if (!match) return null;
  const current = Number(match[1]);
  const total = Number(match[2]);
  if (current < 1 || current >= total) return null;
  if (total < 2 || total > 48) return null;
  return { current, total };
}

export function shiftIsoMonth(baseMonth: string, monthOffset: number): string {
  const [yearStr, monthStr] = baseMonth.split("-");
  const date = new Date(Date.UTC(Number(yearStr), Number(monthStr) - 1 + monthOffset, 1));
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

function countUnmaterializedMonths(input: {
  baseMonth: string;
  remainingCount: number;
  knownMonths: Set<string>;
}): number {
  let count = 0;
  for (let offset = 1; offset <= input.remainingCount; offset++) {
    if (!input.knownMonths.has(shiftIsoMonth(input.baseMonth, offset))) {
      count += 1;
    }
  }
  return count;
}

// Excludes future cycle months already materialized in the ledger to prevent double-counting credit lock.
export function sumUnbilledInstallmentsCents(input: {
  baseMonth: string;
  items: InstallmentItemInput[];
  knownMonths?: Set<string>;
}): number {
  const known = input.knownMonths ?? new Set<string>();
  let total = 0;
  for (const item of input.items) {
    assertNonNegativeIntegerCents(item.amountCents, `Installment ${item.installmentLabel}`);
    const progress = parseInstallmentProgress(item.installmentLabel);
    if (!progress) continue;
    const unbilledMonths = countUnmaterializedMonths({
      baseMonth: input.baseMonth,
      remainingCount: progress.total - progress.current,
      knownMonths: known,
    });
    total += unbilledMonths * item.amountCents;
  }
  return total;
}

function classifyNextRow(
  row: PortfolioSnapshotRow,
  prevMap: Map<string, PortfolioSnapshotRow>,
  diff: PortfolioDeltaDiff,
): void {
  const existing = prevMap.get(row.externalId);
  if (!existing) {
    diff.added.push(row);
    return;
  }
  const changed = existing.balanceCents !== row.balanceCents || existing.label !== row.label;
  if (changed) {
    diff.updated.push(row);
    return;
  }
  diff.unchangedCount += 1;
}

export function computePortfolioDeltaDiff(input: {
  previous: PortfolioSnapshotRow[];
  incoming: PortfolioSnapshotRow[];
}): PortfolioDeltaDiff {
  const prevMap = new Map(input.previous.map((r) => [r.externalId, r]));
  const nextIds = new Set(input.incoming.map((r) => r.externalId));
  const diff: PortfolioDeltaDiff = { added: [], updated: [], unchangedCount: 0, removedIds: [] };

  for (const row of input.incoming) {
    classifyNextRow(row, prevMap, diff);
  }
  for (const oldRow of input.previous) {
    if (!nextIds.has(oldRow.externalId)) diff.removedIds.push(oldRow.externalId);
  }
  return diff;
}
