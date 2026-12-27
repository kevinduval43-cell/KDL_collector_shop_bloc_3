import { createContext, use, useEffect, useMemo, useState, type ReactNode } from 'react';
import { en } from './en';
import { fr, type MessageKey } from './fr';

export type { MessageKey };
export type Language = 'fr' | 'en';
type Params = Record<string, string | number>;

const DICTIONARIES: Record<Language, Record<MessageKey, string>> = { fr, en };
const STORAGE_KEY = 'collector.language';

/** Noms anglais des catégories livrées ; les autres gardent le nom saisi par l'administrateur. */
const CATEGORY_EN: Record<string, string> = {
  jouets: 'Toys and miniatures',
  photo: 'Photo and cinema',
  musique: 'Records and music',
  maison: 'Kitchen and home',
  'jeux-video': 'Retro video games',
  papiers: 'Posters and paper',
};

export function translate(language: Language, key: MessageKey, params: Params = {}): string {
  return DICTIONARIES[language][key].replace(/\{(\w+)\}/g, (match, name: string) => String(params[name] ?? match));
}

function createI18n(language: Language) {
  const locale = language === 'fr' ? 'fr-FR' : 'en-GB';
  const money = new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR' });
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });
  return {
    language,
    t: (key: MessageKey, params?: Params) => translate(language, key, params),
    money: (cents: number) => money.format(cents / 100),
    date: (value: string) => date.format(new Date(value)),
    categoryName: (category: { slug: string; name: string }) =>
      (language === 'en' && CATEGORY_EN[category.slug]) || category.name,
    /** Message d'une erreur d'API, avec repli si le code est inconnu. */
    errorText: (code: string) => {
      const key = `error_${code}`;
      return translate(language, key in fr ? (key as MessageKey) : 'error_DEFAULT');
    },
  };
}

type I18n = ReturnType<typeof createI18n> & { setLanguage: (language: Language) => void };
const I18nContext = createContext<I18n | null>(null);

function initialLanguage(): Language {
  const stored = localStorage.getItem(STORAGE_KEY);
  if (stored === 'fr' || stored === 'en') return stored;
  return navigator.language.toLowerCase().startsWith('en') ? 'en' : 'fr';
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState(initialLanguage);
  useEffect(() => {
    document.documentElement.lang = language;
    localStorage.setItem(STORAGE_KEY, language);
  }, [language]);
  const value = useMemo(() => ({ ...createI18n(language), setLanguage }), [language]);
  return <I18nContext value={value}>{children}</I18nContext>;
}

export function useI18n(): I18n {
  const value = use(I18nContext);
  if (!value) throw new Error('I18nProvider manquant');
  return value;
}
