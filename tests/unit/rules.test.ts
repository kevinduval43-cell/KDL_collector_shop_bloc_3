import { describe, expect, it } from 'vitest';
import { commissionCents, isPriceJump } from '@collector/shared';
import { reviewArticle, reviewPriceChange } from '../../services/control/src/rules.js';
import { submittedEvent } from '../support/fixtures.js';

const review = (overrides: Parameters<typeof submittedEvent>[0] = {}) => reviewArticle(submittedEvent(overrides).data);

describe('contrôle d’un article', () => {
  it('approuve un article conforme', () => expect(review()).toEqual([]));
  it('refuse sans photo', () => expect(review({ photos: [] })).toEqual(['PHOTO_MISSING']));

  it('compte 30 lettres ou chiffres, pas les espaces ni la ponctuation', () => {
    expect(review({ description: 'é'.repeat(30) })).toEqual([]);
    expect(review({ description: 'é'.repeat(29) })).toEqual(['DESCRIPTION_TOO_SHORT']);
    expect(review({ description: `${'é'.repeat(29)}${' .!-'.repeat(20)}` })).toEqual(['DESCRIPTION_TOO_SHORT']);
  });

  it('cherche les coordonnées dans le titre, la description et leur réunion', () => {
    expect(review({ title: 'Robot 06 12 34 56 78' })).toEqual(['CONTACT_INFO']);
    const description = '34 56 78 est la suite de ce numéro coupé en deux morceaux';
    expect(review({ description })).toEqual([]);
    expect(review({ title: 'Robot 06 12', description })).toEqual(['CONTACT_INFO']);
  });

  it('refuse seulement au-dessus du plafond', () => {
    expect(review({ priceCents: 50_000 })).toEqual([]);
    expect(review({ priceCents: 50_001 })).toEqual(['PRICE_SUSPICIOUS']);
  });
});

describe('changement de prix', () => {
  it.each([
    [1000, 1500, false],
    [1000, 1501, true],
    [1000, 500, false],
    [1000, 499, true],
    [1, 2, true],
    [3, 4, false],
  ])('de %i à %i : variation anormale %s', (from, to, expected) => expect(isPriceJump(from, to)).toBe(expected));

  it('alerte dès que des hausses répétées de 49 % dépassent le plafond', () => {
    const prices = [20_000, 29_800, 44_402, 66_158];
    const alerts = prices.slice(1).map((newPriceCents, index) =>
      reviewPriceChange({ oldPriceCents: prices[index]!, newPriceCents, referenceMaxCents: 50_000 }),
    );
    expect(alerts).toEqual([[], [], ['PRICE_SUSPICIOUS']]);
  });

  it('juge le nouveau prix, plafond inclus, à la hausse comme à la baisse', () => {
    const change = { oldPriceCents: 60_000, newPriceCents: 50_000, referenceMaxCents: 50_000 };
    expect(reviewPriceChange(change)).toEqual([]);
    expect(reviewPriceChange({ ...change, newPriceCents: 50_001 })).toEqual(['PRICE_SUSPICIOUS']);
    expect(reviewPriceChange({ ...change, oldPriceCents: 10_000, newPriceCents: 60_000 })).toEqual(['PRICE_JUMP', 'PRICE_SUSPICIOUS']);
  });
});

it.each([[10_000, 500], [12_050, 603], [1, 0], [10, 1], [100_000_000, 5_000_000]])(
  'commission de %i centimes : %i',
  (price, commission) => expect(commissionCents(price)).toBe(commission),
);
