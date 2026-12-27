import { expect, type Browser, type Page } from '@playwright/test';

export type Account = 'SELLER' | 'BUYER' | 'ADMIN';

function credentials(account: Account) {
  const user = process.env[`DEMO_${account}_USER`];
  const password = process.env[`DEMO_${account}_PASSWORD`];
  if (!user || !password) throw new Error(`Variables DEMO_${account}_USER et DEMO_${account}_PASSWORD attendues`);
  return { user, password };
}

/** Ouvre une session par le vrai formulaire Keycloak, dans un navigateur séparé. */
export async function signedIn(browser: Browser, account: Account, path = '/'): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto(path);
  await page.getByRole('banner').getByRole('button', { name: 'Se connecter' }).click();
  const { user, password } = credentials(account);
  await page.locator('#username').fill(user);
  await page.locator('#password').fill(password);
  await page.locator('#kc-login').click();
  await expect(page.getByRole('button', { name: 'Se déconnecter' })).toBeVisible();
  return page;
}

/** Jeton réellement envoyé par le front, pour vérifier les droits directement sur l'API. */
export async function tokenOf(page: Page): Promise<string> {
  const request = page.waitForRequest((candidate) => candidate.url().includes('/api/me/notifications'));
  await page.getByRole('link', { name: 'Notifications' }).click();
  return (await (await request).allHeaders()).authorization ?? '';
}

export const uniqueTitle = (label: string) => `${label} ${Date.now().toString(36)}`;

export interface Draft {
  title: string;
  description?: string;
  price?: string;
  photo?: boolean;
}

export async function submitArticle(page: Page, draft: Draft): Promise<void> {
  await page.getByRole('link', { name: 'Vendre', exact: true }).click();
  await page.getByLabel('Titre').fill(draft.title);
  await page.getByLabel('Catégorie').selectOption({ label: 'Jouets et miniatures' });
  await page
    .getByLabel('Description')
    .fill(draft.description ?? 'Jouet mécanique en tôle des années 1960, clé fournie, mécanisme en état de marche.');
  if (draft.photo !== false) await page.getByRole('checkbox', { name: 'robot' }).check();
  await page.getByLabel('Prix en euros').fill(draft.price ?? '80');
  await page.getByLabel("Frais d'envoi en euros").fill('5,50');
  await page.getByRole('button', { name: 'Envoyer au contrôle' }).click();
  await expect(page.getByRole('heading', { name: 'Mes articles' })).toBeVisible();
}

export const row = (page: Page, title: string) =>
  page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: title }) });

export async function publishArticle(page: Page, title: string, price?: string): Promise<string> {
  await submitArticle(page, { title, price });
  const link = row(page, title).getByRole('link', { name: "Voir l'annonce" });
  await expect(link).toBeVisible();
  return (await link.getAttribute('href')) ?? '';
}
