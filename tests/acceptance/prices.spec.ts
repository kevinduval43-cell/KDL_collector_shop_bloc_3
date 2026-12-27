import { expect, test } from '@playwright/test';
import { publishArticle, row, signedIn, tokenOf, uniqueTitle } from './helpers.js';

test('US4 et US5 : une forte variation alerte l’administrateur et prévient l’abonné', async ({ browser, request }) => {
  const seller = await signedIn(browser, 'SELLER');
  const title = uniqueTitle('Manège');
  const path = await publishArticle(seller, title, '100');

  const buyer = await signedIn(browser, 'BUYER', path);
  await buyer.getByRole('button', { name: 'Suivre le prix' }).click();
  await expect(buyer.getByText('Vous suivez cet article.')).toBeVisible();

  const forbidden = await request.patch(`/api${path}/price`, {
    data: { priceCents: 1 },
    headers: { authorization: await tokenOf(buyer) },
  });
  expect(forbidden.status()).toBe(403);
  expect((await request.patch(`/api${path}/price`, { data: { priceCents: 1 } })).status()).toBe(401);

  const article = row(seller, title);
  await article.getByLabel('Nouveau prix en euros').fill('40');
  await article.getByRole('button', { name: 'Changer le prix' }).click();
  await expect(article.getByText(/^40,00\s€$/)).toBeVisible();

  const notification = row(buyer, title);
  await expect(notification).toContainText(/Ancien prix\s*100,00\s€/);
  await expect(notification).toContainText(/Nouveau prix\s*40,00\s€/);

  const admin = await signedIn(browser, 'ADMIN', '/admin');
  const alert = admin.getByRole('row').filter({ hasText: title });
  await expect(alert).toContainText('Variation de plus de 50 %');
  await expect(alert).toContainText(/100,00\s€.*40,00\s€/);

  // L'alerte n'est visible que par l'administrateur.
  expect((await request.get('/api/control/alerts')).status()).toBe(401);
  const asBuyer = await request.get('/api/control/alerts', { headers: { authorization: await tokenOf(buyer) } }).catch(() => null);
  expect(asBuyer?.status()).toBe(403);
});

test('US6 : seul l’administrateur crée une catégorie', async ({ browser, page, request }) => {
  const name = uniqueTitle('Catégorie');
  const admin = await signedIn(browser, 'ADMIN', '/admin');
  const create = async () => {
    await admin.getByLabel('Nom').fill(name);
    await admin.getByLabel('Prix plafond en euros').fill('250');
    await admin.getByRole('button', { name: 'Créer la catégorie' }).click();
  };
  await create();
  await expect(admin.getByText(`La catégorie « ${name} » est créée.`)).toBeVisible();
  await create();
  await expect(admin.getByRole('alert')).toHaveText('Une catégorie porte déjà ce nom.');

  await page.goto('/');
  await expect(page.getByRole('link', { name })).toBeVisible();

  const data = { name: `${name} bis`, referenceMaxCents: 1000 };
  expect((await request.post('/api/admin/categories', { data })).status()).toBe(401);
  const seller = await signedIn(browser, 'SELLER');
  const authorization = await tokenOf(seller);
  expect((await request.post('/api/admin/categories', { data, headers: { authorization } })).status()).toBe(403);
});
