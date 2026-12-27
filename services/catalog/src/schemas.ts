import { z } from 'zod';

const MAX_PRICE_CENTS = 100_000_000;
const SAMPLE_PHOTO = /^\/samples\/[\w-]{1,80}\.(?:svg|png|jpe?g|webp)$/;

/** Texte sans caractère de contrôle : PostgreSQL refuse notamment le caractère nul. */
const text = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    // eslint-disable-next-line no-control-regex
    .regex(/^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]*$/, 'caractère interdit');

function isPhotoUrl(value: string): boolean {
  if (SAMPLE_PHOTO.test(value)) return true;
  if (!/^https:\/\//i.test(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.username === '' && url.password === '';
}

const priceCents = z.number().int().min(1).max(MAX_PRICE_CENTS);

export const articleInput = z.strictObject({
  title: text(3, 120),
  description: text(0, 5000),
  categoryId: z.uuid(),
  priceCents,
  shippingCents: z.number().int().min(0).max(MAX_PRICE_CENTS),
  photos: z
    .array(z.string().max(2048).refine(isPhotoUrl, 'adresse https:// ou /samples/ attendue'))
    .max(10),
});
export type ArticleInput = z.infer<typeof articleInput>;

export const priceInput = z.strictObject({ priceCents });

export const categoryInput = z.strictObject({
  name: text(2, 60).refine((name) => slugify(name) !== '', 'au moins une lettre ou un chiffre'),
  referenceMaxCents: priceCents,
});
export type CategoryInput = z.infer<typeof categoryInput>;

export const idParams = z.object({ id: z.uuid() });

export const listQuery = z.object({
  /** Identifiant ou slug ; vide, le filtre est ignoré. */
  category: z
    .string()
    .max(80)
    .regex(/^[\w-]*$/)
    .optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});
export type ListQuery = z.infer<typeof listQuery>;

export function slugify(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}
