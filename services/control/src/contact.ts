/**
 * Détection d'un email ou d'un téléphone, même déguisé. Fonctions pures.
 *
 * En cas de doute, l'annonce passe : refuser un vendeur honnête coûte plus qu'un contournement rare.
 * Limites connues :
 * - un numéro fixe écrit juste après « réf. » ou « série » est lu comme une référence ;
 * - un mobile écrit comme une numérotation (« 06 07 08 09 10 ») passe ;
 * - une suite irrégulière de cinq nombres (« 01 03 07 12 19 ») reste prise pour un téléphone ;
 * - « jean @ monsite . paris » passe : espacée, seule une extension courante est reconnue ;
 * - les adresses des photos et le texte dans les images ne sont pas analysés.
 */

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
/** « live » et « laposte » sont absents : ce sont aussi des mots d'annonce (disque live, envoi laposte). */
const PROVIDER = '(?:gmail|hotmail|outlook|yahoo|protonmail|icloud|wanadoo)';

const COMPACT_EMAIL = new RegExp(`${LOCAL}@${LABELS}\\.[a-z]{2,24}(?![a-z0-9])`);
const LOOSE_EMAIL = new RegExp(`${LOCAL}@${LABELS}\\.${COMMON_TLD}(?![a-z0-9])`);
const WORDED_EMAIL = new RegExp(`${LOCAL}@${LABELS}\\.${SAFE_TLD}(?![a-z0-9])`);
const AT_PROVIDER = new RegExp(`[a-z0-9]\\s?@\\s?(?:${PROVIDER}|laposte|orange|free|sfr)(?![a-z0-9])`);
const PROVIDER_DOMAIN = new RegExp(`(?<![a-z0-9])${PROVIDER}\\s?\\.?\\s?(?:com|fr|net)(?![a-z0-9])`);
/** « acheté chez Yahoo » est banal : ce nom exige un identifiant d'allure technique (jean.dupont, jean75). */
const CHEZ_PROVIDER = new RegExp(
  `(?:[a-z0-9] chez (?:gmail|hotmail|protonmail|wanadoo)|(?<![a-z0-9._])[a-z]{1,40}(?:[0-9]|[._][a-z0-9])[a-z0-9._]{0,40} chez ${PROVIDER})(?![a-z0-9])`,
);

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
  if (LOOSE_EMAIL.test(tighten(dotted)) || AT_PROVIDER.test(dotted) || PROVIDER_DOMAIN.test(dotted) || CHEZ_PROVIDER.test(dotted)) return true;
  // « at » est un mot anglais courant : seule une extension très fréquente le confirme.
  const worded = dotted.replace(/[ _-]at[ _-]/g, '@');
  return worded !== dotted && (WORDED_EMAIL.test(tighten(worded)) || new RegExp(`@${PROVIDER}(?![a-z0-9])`).test(worded));
}

/** Tout signe sauf lettres, chiffres, virgule et unités : espace, point, tiret, « ~ », émoji... */
const SIGN = '[^a-z0-9,€$£%°"\']';
const gap = (comma: string) => `${SIGN}{0,6}(?:(?:x|et|${comma})${SIGN}{0,3})?`;
const phone = (separator: string, first: string) =>
  `(?<!\\d)(?:(?:\\+|00)${separator}3${separator}3${separator}(?:0${separator})?|0${separator})${first}(?:${separator}\\d){8}(?!\\d)`;

const FRENCH_PHONE = new RegExp(phone(gap(',(?!\\s)'), '[1-9]'), 'g');
/** « 06, 12, 34, 56, 78 » : la virgule suivie d'un espace n'est admise que pour un mobile. */
const MOBILE_WITH_COMMAS = new RegExp(phone(gap(','), '[67]'), 'g');
const FOREIGN_PHONE = /\+\s?[1-9](?:[\s.\-()]{0,3}\d){8,14}(?!\d)/;

const AFTER_REFERENCE = /(?<![a-z])(?:ref|refs|reference|references|serie|modele|calibre|ean|isbn)\s?\.?\s?(?:n°|no|:|#)?\s?$/;
/** Pluriels seulement : « n° 06, 12... » annonce plutôt un numéro de téléphone. */
const AFTER_LIST_WORD = /(?<![a-z])(?:numeros|nos|n°s|tomes|volumes|cartes|episodes|lots)\s?\.?\s?:?\s?$/;

/** « 01 02 03 04 05 », « 06, 12, 18, 24, 30 » ou « 0 1 2 3... 9 » : une numérotation, pas un téléphone. */
function isRegularSeries(match: string): boolean {
  const groups = match.match(/\d+/g) ?? [];
  const digits = groups.length === 5 ? 2 : 1;
  if (![5, 10].includes(groups.length) || groups.some((group) => group.length !== digits)) return false;
  const values = groups.map(Number);
  const step = values[1]! - values[0]!;
  // Un pas large et arbitraire (06 17 28 39 50) reste suspect.
  const plausible = step !== 0 && (Math.abs(step) <= 5 || step === values[0]);
  return plausible && values.every((value, index) => index === 0 || value - values[index - 1]! === step);
}

/** Retire dates, numéros de tirage et suites de prix, qui ressemblent à un début de téléphone. */
function withoutLookalikes(text: string): string {
  return text
    .replace(/(?<!\d)\d{1,2}[/.-]\d{1,2}[/.-](?:19|20)\d{2}(?![/.-]?\d)/g, ' date ')
    .replace(/(?<!\d)(?:19|20)\d{2}[/.-]\d{1,2}[/.-]\d{1,2}(?!\d)/g, ' date ')
    .replace(/(?<![\d/])(?!0[67]\d{2})\d{3,4}\s?\/\s?\d{3,5}(?![/\d])/g, ' tirage ')
    .replace(/(?<![\d.,])(?:0|[1-9]\d{0,3})[.,]\d{2}(?:\s(?:0|[1-9]\d{0,3})[.,]\d{2}){1,50}(?![.,]?\d)/g, ' prix ');
}

export function containsPhone(text: string): boolean {
  const source = normalize(text).replace(/(?<![a-z0-9])o(?=[\s.-]?[1-9])/g, '0');
  return [source, numberWordsToDigits(source)].some((candidate) => {
    const cleaned = withoutLookalikes(candidate);
    const before = (index: number) => cleaned.slice(Math.max(0, index - 20), index);
    const isLandline = (match: string) => /^0\D*[1-589]/.test(match);
    for (const { 0: match, index } of cleaned.matchAll(FRENCH_PHONE)) {
      if (isRegularSeries(match)) continue;
      if (!isLandline(match) || !AFTER_REFERENCE.test(before(index))) return true;
    }
    for (const { 0: match, index } of cleaned.matchAll(MOBILE_WITH_COMMAS)) {
      if (!isRegularSeries(match) && !AFTER_LIST_WORD.test(before(index))) return true;
    }
    return FOREIGN_PHONE.test(cleaned);
  });
}

export function containsContactInfo(text: string): boolean {
  return containsEmail(text) || containsPhone(text);
}
