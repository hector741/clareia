import { describe, expect, it } from 'vitest';
import { compareSpend, previousPurchaseAtSameStore } from './spendCompare';
import type { ShoppingPurchase, ShoppingPurchaseLine } from './types';

function line(id: string, variantId: string | null, netCents: number): ShoppingPurchaseLine {
  return {
    id,
    purchaseId: 'x',
    position: 1,
    productId: null,
    variantId,
    productName: 'Item',
    brand: null,
    variation: null,
    variantLabel: null,
    category: 'Outros',
    saleForm: null,
    saleUnit: 'un',
    contentMilli: null,
    contentUnit: null,
    quantityMilli: 1000,
    unitPriceCents: netCents,
    grossCents: netCents,
    itemDiscountCents: 0,
    netCents,
    priceCondition: null,
    isFree: false,
  };
}

function purchase(id: string, over: Partial<ShoppingPurchase> & { lines: ShoppingPurchaseLine[] }): ShoppingPurchase {
  const subtotal = over.lines.reduce((sum, l) => sum + l.netCents, 0);
  return {
    id,
    rootId: id,
    sourceListId: null,
    revision: 1,
    status: 'active',
    supersedesId: null,
    correctionReason: null,
    voidReason: null,
    purchasedOn: '2026-11-18',
    storeId: 's1',
    storeName: 'Mercado A',
    storeBranch: null,
    budgetCents: null,
    subtotalCents: subtotal,
    globalDiscountCents: 0,
    extraChargesCents: 0,
    totalCents: subtotal,
    createdAt: '2026-11-18T10:00:00.000Z',
    ...over,
  } as ShoppingPurchase;
}

describe('gasto a mais em relação à compra anterior do mesmo mercado', () => {
  it('compara só as embalagens em comum e mostra a diferença total', () => {
    const previous = purchase('p', { lines: [line('l1', 'cafe', 1500), line('l2', 'arroz', 2000)] });
    const current = purchase('c', { purchasedOn: '2026-11-25', lines: [line('l3', 'cafe', 1800), line('l4', 'leite', 500)] });
    const result = compareSpend(current, previous);
    expect(result.commonCount).toBe(1);
    expect(result.currentCents).toBe(1800);
    expect(result.previousCents).toBe(1500);
    expect(result.diffCents).toBe(300);
    expect(result.percent).toBeCloseTo(20, 6);
    expect(result.onlyCurrentCount).toBe(1);
    expect(result.onlyPreviousCount).toBe(1);
  });

  it('itens sem embalagem não casam e ficam contados à parte', () => {
    const previous = purchase('p', { lines: [line('l1', null, 900)] });
    const current = purchase('c', { purchasedOn: '2026-11-25', lines: [line('l2', null, 900)] });
    const result = compareSpend(current, previous);
    expect(result.commonCount).toBe(0);
    expect(result.diffCents).toBe(0);
    expect(result.onlyCurrentCount).toBe(1);
    expect(result.onlyPreviousCount).toBe(1);
  });

  it('anterior zerada não gera percentual', () => {
    const previous = purchase('p', { lines: [line('l1', 'cafe', 0)] });
    const current = purchase('c', { purchasedOn: '2026-11-25', lines: [line('l2', 'cafe', 700)] });
    const result = compareSpend(current, previous);
    expect(result.diffCents).toBe(700);
    expect(result.percent).toBeNull();
  });

  it('escolhe a compra anterior ativa do mesmo mercado, ignorando outros mercados e revisões', () => {
    const current = purchase('c', { purchasedOn: '2026-11-25', lines: [] });
    const sameStoreOld = purchase('a', { purchasedOn: '2026-11-01', lines: [] });
    const sameStoreRecent = purchase('b', { purchasedOn: '2026-11-18', lines: [] });
    const otherStore = purchase('o', { purchasedOn: '2026-11-20', storeId: 's2', lines: [] });
    const voided = purchase('v', { purchasedOn: '2026-11-21', status: 'voided', lines: [] });
    const sameRootRevision = { ...sameStoreRecent, id: 'r2', rootId: 'c', purchasedOn: '2026-11-22' };
    const found = previousPurchaseAtSameStore([sameStoreOld, sameStoreRecent, otherStore, voided, current, sameRootRevision], current);
    expect(found?.id).toBe('b');
  });

  it('sem mercado ou sem compra anterior no mesmo mercado não há comparação', () => {
    const current = purchase('c', { purchasedOn: '2026-11-25', lines: [] });
    expect(previousPurchaseAtSameStore([current], current)).toBeNull();
    expect(previousPurchaseAtSameStore([current], { ...current, storeId: null })).toBeNull();
  });
});
