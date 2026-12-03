import { expect, test } from '@playwright/test';
import { loginAs } from './helpers';

test('rejects bad credentials with a safe message', async ({ page }) => {
  await page.goto('/login');
  await page.getByPlaceholder('you@insurecore.test').fill('admin@insurecore.test');
  await page.getByPlaceholder('••••••••').fill('wrong-password');
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Invalid email or password' })).toBeVisible();
});

test('protected routes redirect to login', async ({ page }) => {
  await page.goto('/login'); await page.evaluate(() => localStorage.clear());
  await page.goto('/claims');
  await expect(page).toHaveURL(/\/login\?next=%2Fclaims/);
});

test('navigation is role-based and the admin area is denied to agents', async ({ page }) => {
  await loginAs(page, 'agent');
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByText('Products & Quotes')).toBeVisible();
  await expect(nav.getByText('Administration')).toHaveCount(0);
  await page.goto('/admin');
  await expect(page.getByText('Access denied')).toBeVisible();

  await loginAs(page, 'admin');
  await expect(page.getByRole('navigation', { name: 'Main' }).getByText('Administration')).toBeVisible();
  await page.goto('/admin');
  await page.getByRole('tab', { name: 'Audit log' }).click();
  await expect(page.getByRole('heading', { name: 'Immutable audit trail' })).toBeVisible();
});
