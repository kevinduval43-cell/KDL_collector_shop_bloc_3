/** Détection d'un email ou d'un téléphone, même déguisé. Fonctions pures. */

const NUMBER_WORDS: Record<string, number> = {
  zero: 0, un: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9,
  dix: 10, onze: 11, douze: 12, treize: 13, quatorze: 14, quinze: 15, seize: 16,
  vingt: 20, vingts: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60,
};

/** Minuscules, sans accent, sans caractère invisible, formes pleine largeur ramenées à l'ASCII. */
export function normalize(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[\u00ad\u200b-\u200f\u2060\ufeff]/g, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&#64;|&commat;/g, '@')
    .replace(/[\u2010-\u2015\u2212]/g, '-');
}

/** « six douze quatre-vingt-dix-neuf » devient « 6 12 99 ». */
export function numberWordsToDigits(text: string): string {
  const output: string[] = [];
  let value: number | undefined;
  const flush = () => {
    if (value !== undefined) output.push(` ${value} `);
    value = undefined;
  };
  for (const token of text.match(/[a-z]+|[^a-z]+/g) ?? []) {
    const number = Object.hasOwn(NUMBER_WORDS, token) ? NUMBER_WORDS[token] : undefined;
    if (number !== undefined) {
      if (value === 4 && number === 20) value = 80;
      else if (value !== undefined && value >= 20 && value % 10 === 0 && number > 0 && number < 10) value += number;
      else if (value !== undefined && [60, 80].includes(value) && number >= 10 && number <= 16) value += number;
      else if (value !== undefined && [70, 90].includes(value) && number >= 7 && number <= 9) value += number;
      else if (value !== undefined && value === 10 && number >= 7 && number <= 9) value += number;
      else {
        flush();
        value = number;
      }
    } else if (value !== undefined && (token === 'et' || /^[\s-]+$/.test(token))) {
      continue;
    } else {
      flush();
      output.push(token);
    }
  }
  flush();
  return output.join('');
}

const COMMON_TLD = '(?:fr|com|net|org|eu|info|be|ch|ca|io|me|de|it|es|uk|co|biz|online|shop)';
const SAFE_TLD = '(?:fr|com|net|org|eu|info)';
const LOCAL = '[a-z0-9._%+-]{1,64}';
const LABELS = '[a-z0-9-]{1,63}(?:\\.[a-z0-9-]{1,63}){0,3}';
const PROVIDER = '(?:gmail|hotmail|outlook|yahoo|protonmail|icloud|laposte|wanadoo|live)';

const COMPACT_EMAIL = new RegExp(`${LOCAL}@${LABELS}\\.[a-z]{2,24}(?![a-z0-9])`);
const LOOSE_EMAIL = new RegExp(`${LOCAL}@${LABELS}\\.${COMMON_TLD}(?![a-z0-9])`);
const WORDED_EMAIL = new RegExp(`${LOCAL}@${LABELS}\\.${SAFE_TLD}(?![a-z0-9])`);
const AT_PROVIDER = new RegExp(`[a-z0-9]\\s?@\\s?(?:${PROVIDER}|orange|free|sfr)(?![a-z0-9])`);
const PROVIDER_DOMAIN = new RegExp(`(?<![a-z0-9])${PROVIDER}\\s?\\.?\\s?(?:com|fr|net|me)(?![a-z0-9])`);

const tighten = (text: string) => text.replace(/\s{0,5}([@.])\s{0,5}/g, '$1');
/** « j e a n » redevient « jean ». */
const joinSpelled = (text: string) => text.replace(/(?<![a-z0-9])([a-z0-9]) (?=[a-z0-9](?![a-z0-9]))/g, '$1');

export function containsEmail(text: string): boolean {
  const source = normalize(text).replace(/\s+/g, ' ');
  if (COMPACT_EMAIL.test(source)) return true;
  const bracketed = joinSpelled(source)
    .replace(/[([{<]\s?(?:at|a|arobase|arrobase|@)\s?[)\]}>]/g, '@')
    .replace(/[([{<]\s?(?:dot|point|\.)\s?[)\]}>]/g, '.')
    .replace(/(?<![a-z])(?:arobase|arrobase|arobas)(?![a-z])/g, '@');
  const dotted = bracketed.replace(/(?<=[a-z0-9)\]] ?)(?:[-_]|(?<= ))(?:point|dot)(?:[-_]|(?= ))/g, '.');
  if (LOOSE_EMAIL.test(tighten(dotted)) || AT_PROVIDER.test(dotted) || PROVIDER_DOMAIN.test(dotted)) return true;
  // « at » est un mot anglais courant : seule une extension très fréquente le confirme.
  const worded = dotted.replace(/[ _-]at[ _-]/g, '@');
  return worded !== dotted && (WORDED_EMAIL.test(tighten(worded)) || new RegExp(`@${PROVIDER}(?![a-z0-9])`).test(worded));
}

const SEPARATOR = '(?:[\\s.\\-_/\\\\()\\[\\]*|·:;•]|,(?!\\s)){0,4}';
const FRENCH_PHONE = new RegExp(
  `(?<![\\d])(?:(?:\\+|00)${SEPARATOR}3${SEPARATOR}3${SEPARATOR}(?:0${SEPARATOR})?|0${SEPARATOR})[1-9](?:${SEPARATOR}\\d){8}(?!\\d)`,
);
/** Une ou deux virgules suivies d'un espace, sur un numéro de mobile ; au-delà, c'est une énumération. */
const MOBILE_WITH_COMMAS = new RegExp(`(?<!\\d)0${SEPARATOR}[67](?:(?:${SEPARATOR}|\\s?,\\s)\\d){8}(?!\\d)`);
const FOREIGN_PHONE = /\+\s?[1-9](?:[\s.\-()]{0,3}\d){8,14}(?!\d)/;

/** Retire les dates et les numéros de tirage, qui ressemblent à un début de téléphone. */
function withoutDatesAndEditions(text: string): string {
  return text
    .replace(/(?<!\d)\d{1,2}[/.-]\d{1,2}[/.-](?:19|20)\d{2}(?![/.-]?\d)/g, ' date ')
    .replace(/(?<!\d)(?:19|20)\d{2}[/.-]\d{1,2}[/.-]\d{1,2}(?!\d)/g, ' date ')
    .replace(/(?<![\d/])(?!0[67]\d{2})\d{3,4}\s?\/\s?\d{3,5}(?![/\d])/g, ' tirage ');
}

export function containsPhone(text: string): boolean {
  const source = normalize(text).replace(/(?<![a-z0-9])o(?=[\s.-]?[1-9])/g, '0');
  return [source, numberWordsToDigits(source)].some((candidate) => {
    const cleaned = withoutDatesAndEditions(candidate);
    const mobile = MOBILE_WITH_COMMAS.exec(cleaned)?.[0];
    const spelledOut = mobile !== undefined && (mobile.match(/,\s/g)?.length ?? 0) <= 2;
    return spelledOut || FRENCH_PHONE.test(cleaned) || FOREIGN_PHONE.test(cleaned);
  });
}

export function containsContactInfo(text: string): boolean {
  return containsEmail(text) || containsPhone(text);
}
