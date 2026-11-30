import type { ShoppingPurchase } from './types';

/**
 * Quanto a compra gastou a mais (ou a menos) que a compra anterior do mesmo mercado,
 * considerando só os itens que aparecem nas duas (mesma embalagem). Itens sem embalagem
 * do catálogo não têm como ser pareados e ficam de fora, contados à parte.
 */
export interface SpendComparison {
  previous: ShoppingPurchase;
  /** Embalagens presentes nas duas compras. */
  commonCount: number;
  /** Linhas só nesta compra (inclui itens sem embalagem). */
  onlyCurrentCount: number;
  /** Linhas só na compra anterior. */
  onlyPreviousCount: number;
  /** Total líquido, em centavos, dos itens em comum nesta compra. */
  currentCents: number;
  /** Total líquido, em centavos, dos mesmos itens na compra anterior. */
  previousCents: number;
  /** currentCents - previousCents: positivo = gastou a mais. */
  diffCents: number;
  /** Variação percentual sobre a compra anterior; null quando ela foi zero. */
  percent: number | null;
}

/** Ordem cronológica: data da compra, depois o momento em que foi registrada. */
function isBefore(a: ShoppingPurchase, b: ShoppingPurchase): boolean {
  if (a.purchasedOn !== b.purchasedOn) return a.purchasedOn < b.purchasedOn;
  return a.createdAt < b.createdAt;
}

/** Compra ativa anterior, do mesmo mercado e de outra compra (não outra revisão da mesma). */
export function previousPurchaseAtSameStore(purchases: readonly ShoppingPurchase[], current: ShoppingPurchase): ShoppingPurchase | null {
  if (current.storeId === null) return null;
  let found: ShoppingPurchase | null = null;
  for (const candidate of purchases) {
    if (candidate.status !== 'active') continue;
    if (candidate.rootId === current.rootId) continue;
    if (candidate.storeId !== current.storeId) continue;
    if (!isBefore(candidate, current)) continue;
    if (found === null || isBefore(found, candidate)) found = candidate;
  }
  return found;
}

/** Soma os totais líquidos por embalagem; linhas sem embalagem ficam numa chave própria e nunca casam. */
function totalsByVariant(purchase: ShoppingPurchase): Map<string, { cents: number; lines: number }> {
  const totals = new Map<string, { cents: number; lines: number }>();
  for (const line of purchase.lines) {
    const key = line.variantId;
    if (key === null) continue;
    const row = totals.get(key) ?? { cents: 0, lines: 0 };
    row.cents += line.netCents;
    row.lines += 1;
    totals.set(key, row);
  }
  return totals;
}

export function compareSpend(current: ShoppingPurchase, previous: ShoppingPurchase): SpendComparison {
  const currentTotals = totalsByVariant(current);
  const previousTotals = totalsByVariant(previous);

  let currentCents = 0;
  let previousCents = 0;
  let commonCount = 0;
  let onlyCurrentCount = 0;

  for (const line of current.lines) {
    if (line.variantId === null || !previousTotals.has(line.variantId)) onlyCurrentCount += 1;
  }
  for (const [variantId, now] of currentTotals) {
    const before = previousTotals.get(variantId);
    if (!before) continue;
    commonCount += 1;
    currentCents += now.cents;
    previousCents += before.cents;
  }
  // Conta as linhas da anterior que não casam com nenhuma linha da atual.
  let onlyPreviousCount = 0;
  for (const line of previous.lines) {
    if (line.variantId === null || !currentTotals.has(line.variantId)) onlyPreviousCount += 1;
  }

  const diffCents = currentCents - previousCents;
  return {
    previous,
    commonCount,
    onlyCurrentCount,
    onlyPreviousCount,
    currentCents,
    previousCents,
    diffCents,
    percent: previousCents === 0 ? null : (diffCents / previousCents) * 100,
  };
}
