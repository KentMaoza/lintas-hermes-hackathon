import { test, expect } from '@playwright/test';

test('landing renders brand + primary CTAs, no uncaught errors', async ({ page }) => {
  const pageErrors: Error[] = [];
  page.on('pageerror', (e) => pageErrors.push(e));

  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Lintas, beranda' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Kirim barang/i }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: /Masuk/i }).first()).toBeVisible();

  expect(pageErrors, pageErrors.map((e) => e.message).join('\n')).toEqual([]);
});

test('masuk shows the phone step', async ({ page }) => {
  await page.goto('/masuk');
  await expect(page.getByText('Masuk pakai WhatsApp')).toBeVisible();
  await expect(page.getByPlaceholder('0812xxxxxxxx')).toBeVisible();
});
