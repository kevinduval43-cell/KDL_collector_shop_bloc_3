import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { publishArticle, row, signedIn, submitArticle, uniqueTitle } from './helpers.js';

async function expectAccessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(violations.map(({ id, nodes }) => `${id} : ${nodes.map((node) => node.html).join(' | ')}`)).toEqual([]);
}

test.describe('US3 Parcourir le catalogue', () => {
  test('un visiteur filtre par catégorie et ouvre un article', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: 'Photo et cinéma' }).click();
    await expect(page).toHaveURL(/category=photo/);
    await expect(page.getByRole('link', { name: 'Appareil photo télémétrique' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Robot en tôle à remontoir' })).toHaveCount(0);
    await page.getByRole('link', { name: 'Appareil photo télémétrique' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Appareil photo télémétrique' })).toBeVisible();
    await expect(page.getByRole('main')).toBeFocused();
  });

  test('un article refusé reste invisible et aucune donnée du vendeur n’est exposée', async ({ browser, page, request }) => {
    const seller = await signedIn(browser, 'SELLER');
    const refused = uniqueTitle('Refusé');
    const response = seller.waitForResponse((candidate) => candidate.request().method() === 'POST' && candidate.url().endsWith('/api/articles'));
    await submitArticle(seller, { title: refused, photo: false });
    const { id } = (await (await response).json()) as { id: string };
    await expect(row(seller, refused).getByText('Refusé', { exact: true })).toBeVisible();
    expect((await request.get(`/api/articles/${id}`)).status()).toBe(404);

    const path = await publishArticle(seller, uniqueTitle('Public'));
    const visible = await request.get(`/api${path}`);
    expect(visible.status()).toBe(200);
    expect(await visible.text()).not.toMatch(/seller|vendeur|@example|commission|reference/i);

    await page.goto('/');
    await expect(page.getByRole('list').getByRole('heading').first()).toBeVisible();
    await expect(page.getByText(refused)).toHaveCount(0);
  });

  test('l’interface passe en anglais et garde ce choix', async ({ page }) => {
    await page.goto('/');
    await page.getByLabel('Langue').selectOption('en');
    await expect(page.getByRole('link', { name: 'Toys and miniatures' })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await page.reload();
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  });

  test('les pages respectent WCAG AA et la CSP, sans débordement sur mobile', async ({ browser, page }) => {
    const problems: string[] = [];
    page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto('/');
    await expect(page.getByRole('list').getByRole('heading').first()).toBeVisible();
    await expectAccessible(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    expect(problems).toEqual([]);

    const seller = await signedIn(browser, 'SELLER', '/vendre');
    await expect(seller.getByLabel('Titre')).toBeVisible();
    await expectAccessible(seller);
    await seller.getByRole('link', { name: 'Mes articles' }).click();
    await expect(seller.getByRole('heading', { name: 'Mes articles' })).toBeVisible();
    await expectAccessible(seller);
  });
});

test('la session survit au rechargement sans jeton dans le stockage du navigateur', async ({ browser }) => {
  const page = await signedIn(browser, 'SELLER', '/mes-articles');
  const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
  expect(stored).not.toMatch(/eyJ|access_token|refresh_token/);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Se déconnecter' })).toBeVisible();
  await expect(page).toHaveURL(/\/mes-articles$/);
});

test('l’en-tête reste lisible à toutes les largeurs mobiles, pour chaque profil', async ({ browser, page }) => {
  await page.goto('/');
  const profiles = { visiteur: page, vendeur: await signedIn(browser, 'SELLER'), admin: await signedIn(browser, 'ADMIN') };
  for (const [profile, current] of Object.entries(profiles)) {
    for (const width of [320, 360, 375, 390, 414, 600, 768]) {
      const where = `${profile} à ${width} px`;
      await current.setViewportSize({ width, height: 740 });
      const header = current.getByRole('banner');
      expect((await header.boundingBox())?.height, `hauteur, ${where}`).toBeLessThan(width < 340 ? 260 : 215);
      for (const link of await header.getByRole('link').all()) {
        expect((await link.boundingBox())?.height, `${await link.textContent()} sur une ligne, ${where}`).toBeLessThan(55);
      }
      expect(await current.evaluate(() => document.documentElement.scrollWidth), `débordement, ${where}`).toBeLessThanOrEqual(width);
    }
  }
});

test('la page Administration tient à l’écran avec un titre de 120 caractères sans espace', async ({ browser }) => {
  const seller = await signedIn(browser, 'SELLER');
  const title = uniqueTitle('T').replace(' ', '').padEnd(120, 'x');
  await submitArticle(seller, { title, price: '9000' });
  await expect(row(seller, title).getByText('Refusé', { exact: true })).toBeVisible();
  const admin = await signedIn(browser, 'ADMIN', '/admin');
  const alert = admin.getByRole('row').filter({ hasText: title });
  await expect(alert).toBeVisible();
  for (const width of [375, 1280]) {
    await admin.setViewportSize({ width, height: 900 });
    expect(await admin.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await expectAccessible(admin);
  }
  const date = await alert.getByRole('cell').nth(3).boundingBox();
  expect((date?.x ?? 9999) + (date?.width ?? 0)).toBeLessThanOrEqual(1280);
});

test('une adresse d’article mal formée annonce un article introuvable', async ({ page }) => {
  await page.goto('/articles/pas-un-uuid');
  await expect(page.getByRole('alert')).toContainText("Cet article n'existe pas");
});
