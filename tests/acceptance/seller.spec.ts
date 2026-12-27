import { expect, test } from '@playwright/test';
import { row, signedIn, submitArticle, tokenOf, uniqueTitle } from './helpers.js';

const payload = {
  title: 'Appel direct',
  description: 'Description suffisamment longue pour passer le contrôle.',
  categoryId: '7a1f0c52-0d1e-4a55-9a0e-1c1b6a3e0001',
  priceCents: 1000,
  shippingCents: 0,
  photos: ['/samples/robot.svg'],
};

test.describe('US1 Soumettre un article', () => {
  test('la commission est affichée avant l’envoi, puis l’article part en contrôle', async ({ browser }) => {
    const page = await signedIn(browser, 'SELLER');
    await page.getByRole('link', { name: 'Vendre', exact: true }).click();
    await page.getByLabel('Prix en euros').fill('120,50');
    await expect(page.getByTestId('commission')).toHaveText(/6,03\s€/);
    await expect(page.getByText(/114,47\s€/)).toBeVisible();

    const title = uniqueTitle('Train en tôle');
    const response = page.waitForResponse((candidate) => candidate.request().method() === 'POST' && candidate.url().endsWith('/api/articles'));
    await submitArticle(page, { title });
    expect((await response).status()).toBe(202);
    expect(await (await response).json()).toMatchObject({ status: 'pending' });
    await expect(page.getByText(`« ${title} » est`)).toBeVisible();
  });

  test('le formulaire signale les champs à corriger sans appeler l’API', async ({ browser }) => {
    const page = await signedIn(browser, 'SELLER', '/vendre');
    await page.getByRole('button', { name: 'Envoyer au contrôle' }).click();
    await expect(page.getByRole('alert')).toHaveText('Corrigez les champs signalés, puis renvoyez.');
    await expect(page.getByLabel('Titre')).toBeFocused();
    await expect(page.getByLabel('Titre')).toHaveAttribute('aria-invalid', 'true');
    await page.getByLabel('Titre').fill('Robot');
    await expect(page.getByLabel('Titre')).toHaveAttribute('aria-invalid', 'false');
    await expect(page.getByText('Le titre doit contenir')).toHaveCount(0);
    await expect(page.getByText('Choisissez une catégorie.')).toBeVisible();
  });

  test('un visiteur reçoit 401 et un acheteur 403', async ({ browser, request }) => {
    expect((await request.post('/api/articles', { data: payload })).status()).toBe(401);
    const buyer = await signedIn(browser, 'BUYER');
    const authorization = await tokenOf(buyer);
    expect((await request.post('/api/articles', { data: payload, headers: { authorization } })).status()).toBe(403);
    await buyer.goto('/vendre');
    await expect(buyer.getByRole('heading', { name: "Votre compte n'a pas accès à cette page." })).toBeVisible();
  });
});

test.describe('US2 Contrôler automatiquement un article', () => {
  test('un article conforme est publié en moins de 5 secondes, sans recharger la page', async ({ browser }) => {
    const page = await signedIn(browser, 'SELLER');
    const title = uniqueTitle('Toupie');
    await submitArticle(page, { title });
    await expect(row(page, title).getByText('Publié', { exact: true })).toBeVisible({ timeout: 5000 });
    await expect(page.getByText(`« ${title} » est publié.`)).toBeVisible();
  });

  test('un article fautif est refusé avec tous ses motifs', async ({ browser }) => {
    const page = await signedIn(browser, 'SELLER');
    const title = uniqueTitle('Fusée');
    await submitArticle(page, { title, description: 'zéro six 12.34-56 78', photo: false, price: '9000' });
    const article = row(page, title);
    await expect(article.getByText('Refusé', { exact: true })).toBeVisible();
    await expect(article.getByText('Ajoutez au moins une photo.')).toBeVisible();
    await expect(article.getByText('Décrivez davantage')).toBeVisible();
    await expect(article.getByText("Retirez l'email ou le téléphone")).toBeVisible();
    await expect(article.getByText('Baissez le prix')).toBeVisible();
  });
});
