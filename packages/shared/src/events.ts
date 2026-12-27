import { randomUUID } from 'node:crypto';
import { z } from 'zod';

export const REASON_CODES = [
  'PHOTO_MISSING',
  'DESCRIPTION_TOO_SHORT',
  'CONTACT_INFO',
  'PRICE_SUSPICIOUS',
] as const;
export type ReasonCode = (typeof REASON_CODES)[number];

const cents = z.number().int().nonnegative();

const envelope = <T extends string, D extends z.ZodType>(type: T, data: D) =>
  z.object({
    eventId: z.uuid(),
    type: z.literal(type),
    occurredAt: z.iso.datetime(),
    correlationId: z.string().min(1).max(128),
    data,
  });

export const eventSchema = z.discriminatedUnion('type', [
  envelope(
    'article.submitted',
    z.object({
      articleId: z.uuid(),
      sellerId: z.string().min(1),
      title: z.string(),
      description: z.string(),
      priceCents: cents,
      photos: z.array(z.string()),
      categoryId: z.uuid(),
      referenceMaxCents: cents,
    }),
  ),
  envelope(
    'article.reviewed',
    z.object({
      articleId: z.uuid(),
      decision: z.enum(['approved', 'rejected']),
      reasons: z.array(z.enum(REASON_CODES)),
    }),
  ),
  envelope(
    'article.price_changed',
    z.object({
      articleId: z.uuid(),
      sellerId: z.string().min(1),
      oldPriceCents: cents,
      newPriceCents: cents,
      referenceMaxCents: cents,
    }),
  ),
]);

export type DomainEvent = z.infer<typeof eventSchema>;
export type EventType = DomainEvent['type'];
export type EventOf<T extends EventType> = Extract<DomainEvent, { type: T }>;

export function createEvent<T extends EventType>(
  type: T,
  data: EventOf<T>['data'],
  correlationId: string,
): EventOf<T> {
  return {
    eventId: randomUUID(),
    type,
    occurredAt: new Date().toISOString(),
    correlationId,
    data,
  } as EventOf<T>;
}
