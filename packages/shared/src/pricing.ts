export const COMMISSION_PERCENT = 5;

/** Commission en centimes, arrondie au centime le plus proche. */
export function commissionCents(priceCents: number): number {
  return Math.round((priceCents * COMMISSION_PERCENT) / 100);
}

/** Vrai si le prix varie strictement de plus de 50 %, à la hausse ou à la baisse. */
export function isPriceJump(oldPriceCents: number, newPriceCents: number): boolean {
  return Math.abs(newPriceCents - oldPriceCents) * 2 > oldPriceCents;
}
