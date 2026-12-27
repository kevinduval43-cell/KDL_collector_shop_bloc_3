// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rolesFromToken, safePath } from '../src/auth';
import { parseEuros, parsePhotoUrls } from '../src/format';
import { I18nProvider, translate } from '../src/i18n';
import { en } from '../src/i18n/en';
import { fr } from '../src/i18n/fr';
import { SellPage } from '../src/pages/Sell';

describe('saisie des montants', () => {
  it.each([['12', 1200], ['12,5', 1250], ['12.05', 1205], ['1 234,56 €', 123_456], ['0', 0], ['1000000', 100_000_000]])('%s', (text, cents) =>
    expect(parseEuros(text)).toBe(cents),
  );
  it.each(['', '-5', '1,234', 'abc', '1e3', '1000001', '12,'])('refuse « %s »', (text) => expect(parseEuros(text)).toBeUndefined());
});

it('traduit chaque texte, avec les mêmes paramètres', () => {
  const params = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
  for (const key of Object.keys(fr) as (keyof typeof fr)[]) {
    expect(en[key], key).toBeTruthy();
    expect(params(en[key]), key).toEqual(params(fr[key]));
  }
  expect(translate('en', 'pageOf', { page: 1, pages: 3 })).toBe('Page 1 of 3');
});

it('ne redirige que vers une page du site', () => {
  expect(safePath('/vendre?x=1')).toBe('/vendre?x=1');
  for (const path of ['//evil.test', '/\\evil.test', 'https://evil.test', undefined]) expect(safePath(path)).toBe('/');
});

it('lit les rôles sans planter sur un jeton illisible', () => {
  const payload = btoa(JSON.stringify({ realm_access: { roles: ['seller'] } }));
  expect(rolesFromToken(`h.${payload}.s`)).toEqual(['seller']);
  expect(rolesFromToken('illisible')).toEqual([]);
});

it('sépare les adresses de photos', () => expect(parsePhotoUrls(' https://a.test/1\n\nhttps://a.test/2 ')).toEqual(['https://a.test/1', 'https://a.test/2']));

describe('formulaire de vente', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    localStorage.setItem('collector.language', 'fr');
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      init?.method === 'POST'
        ? new Response(JSON.stringify({ error: { code: 'FORBIDDEN' } }), { status: 403 })
        : new Response(JSON.stringify({ items: [{ id: 'c1', slug: 'jouets', name: 'Jouets' }] }), { status: url.endsWith('/categories') ? 200 : 404 }),
    );
    render(<MemoryRouter><I18nProvider><SellPage /></I18nProvider></MemoryRouter>);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });
  const posts = () => fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST');

  it('calcule la commission pendant la saisie', () => {
    fireEvent.change(screen.getByLabelText('Prix en euros'), { target: { value: '200' } });
    expect(screen.getByTestId('commission').textContent).toMatch(/10,00/);
  });

  it('bloque un formulaire incomplet, puis explique un refus de l’API', async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Envoyer au contrôle' }));
    expect(screen.getByLabelText('Titre').getAttribute('aria-invalid')).toBe('true');
    expect(posts()).toHaveLength(0);

    await screen.findByRole('option', { name: 'Jouets' });
    for (const [label, value] of [['Titre', 'Robot'], ['Catégorie', 'c1'], ['Prix en euros', '20'], ["Frais d'envoi en euros", '0']] as const) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    fireEvent.click(screen.getByRole('button', { name: 'Envoyer au contrôle' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain("n'a pas le droit"));
    expect(JSON.parse(String((posts()[0]?.[1] as RequestInit).body))).toMatchObject({ priceCents: 2000, shippingCents: 0, photos: [] });
  });
});
