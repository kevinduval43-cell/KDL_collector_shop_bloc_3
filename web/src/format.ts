export const MAX_CENTS = 100_000_000;

/** « 1 234,5 » donne 123450 centimes ; undefined si la saisie n'est pas un montant. */
export function parseEuros(input: string): number | undefined {
  const compact = input.replace(/[\s€]/g, '');
  const match = /^(\d{1,7})(?:[.,](\d{1,2}))?$/.exec(compact);
  if (!match) return undefined;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return cents <= MAX_CENTS ? cents : undefined;
}

/** Même définition que le contrôle : lettres et chiffres. */
export function usefulLength(text: string): number {
  return text.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
}

export function parsePhotoUrls(text: string): string[] {
  return text
    .split(/\s+/)
    .map((line) => line.trim())
    .filter(Boolean);
}
