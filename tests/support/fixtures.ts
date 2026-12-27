import { randomUUID } from 'node:crypto';
import { createEvent, type EventOf } from '@collector/shared';

export const CATEGORY_TOYS = '7a1f0c52-0d1e-4a55-9a0e-1c1b6a3e0001';
export const TOYS_MAX_CENTS = 50_000;

export const validArticle = {
  title: 'Petit train mécanique',
  description: 'Locomotive en tôle des années 1950 avec deux wagons, mécanisme à clé en état de marche.',
  categoryId: CATEGORY_TOYS,
  priceCents: 12_000,
  shippingCents: 600,
  photos: ['/samples/robot.svg'],
};

export function submittedEvent(
  overrides: Partial<EventOf<'article.submitted'>['data']> = {},
): EventOf<'article.submitted'> {
  const { title, description, categoryId, priceCents, photos } = validArticle;
  return createEvent(
    'article.submitted',
    {
      articleId: randomUUID(),
      sellerId: 'seller-1',
      title,
      description,
      categoryId,
      priceCents,
      photos,
      referenceMaxCents: TOYS_MAX_CENTS,
      ...overrides,
    },
    'correlation-test',
  );
}
