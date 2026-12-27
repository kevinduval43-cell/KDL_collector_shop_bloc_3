import { isPriceJump, type EventOf, type ReasonCode } from '@collector/shared';
import { containsContactInfo } from './contact.js';

export const MIN_USEFUL_CHARACTERS = 30;

export type AlertCode = 'PRICE_SUSPICIOUS' | 'PRICE_JUMP';

/** Caractères utiles : lettres et chiffres. Espaces et ponctuation ne décrivent rien. */
export function usefulLength(text: string): number {
  return text.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
}

/** Applique toutes les règles : le vendeur voit tous les motifs en une fois. */
export function reviewArticle(
  article: Pick<
    EventOf<'article.submitted'>['data'],
    'title' | 'description' | 'photos' | 'priceCents' | 'referenceMaxCents'
  >,
): ReasonCode[] {
  const reasons: ReasonCode[] = [];
  if (article.photos.length === 0) reasons.push('PHOTO_MISSING');
  if (usefulLength(article.description) < MIN_USEFUL_CHARACTERS) reasons.push('DESCRIPTION_TOO_SHORT');
  // Le texte réuni attrape aussi une coordonnée coupée entre le titre et la description.
  if (
    containsContactInfo(article.title) ||
    containsContactInfo(article.description) ||
    containsContactInfo(`${article.title} ${article.description}`)
  ) {
    reasons.push('CONTACT_INFO');
  }
  if (article.priceCents > article.referenceMaxCents) reasons.push('PRICE_SUSPICIOUS');
  return reasons;
}

export function reviewPriceChange(
  change: Pick<
    EventOf<'article.price_changed'>['data'],
    'oldPriceCents' | 'newPriceCents' | 'referenceMaxCents'
  >,
): AlertCode[] {
  const alerts: AlertCode[] = [];
  if (isPriceJump(change.oldPriceCents, change.newPriceCents)) alerts.push('PRICE_JUMP');
  // Sans cette alerte, plusieurs hausses modérées suffiraient à contourner le plafond.
  if (change.newPriceCents > change.referenceMaxCents && change.newPriceCents > change.oldPriceCents) {
    alerts.push('PRICE_SUSPICIOUS');
  }
  return alerts;
}
