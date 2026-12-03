import { expect, test } from '@playwright/test';
import { loginAs, PNG } from './helpers';

test.describe.configure({ mode: 'serial' });

test('quote → underwriting approval → policy issue', async ({ page }) => {
  await loginAs(page, 'policyholder');
  await page.goto('/products');
  await page.locator('div.card', { hasText: 'Travel Guard International' }).getByRole('button', { name: 'Get a quote' }).click();
  await page.getByRole('button', { name: 'Calculate premium' }).click();
  await expect(page.getByText('Total payable')).toBeVisible();
  await page.getByRole('button', { name: 'Submit for underwriting' }).click();
  await expect(page.getByText(/submitted for underwriting/)).toBeVisible();
  const row = page.locator('tr', { hasText: 'Travel Guard International' }).filter({ hasText: 'Pending Review' }).first();
  const quoteNo = (await row.locator('td').first().innerText()).trim();

  await loginAs(page, 'underwriter');
  await page.goto('/underwriting');
  await page.locator('div.card', { hasText: quoteNo }).getByRole('button', { name: 'Review' }).click();
  await page.getByPlaceholder('Rationale for the decision…').fill('Standard travel risk, approved at quoted rate.');
  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText(`Quote ${quoteNo} approved`)).toBeVisible();

  await loginAs(page, 'policyholder');
  await page.goto('/products');
  await page.getByRole('tab', { name: 'My quotes' }).click();
  await page.locator('tr', { hasText: quoteNo }).getByRole('button', { name: 'Issue policy' }).click();
  await page.getByRole('button', { name: 'Confirm & pay premium' }).click();
  await expect(page.getByText(/Policy POL-\d{4}-\w+ issued/)).toBeVisible();
});

test('claim → evidence → review → approval → settlement (signed webhook) → settled', async ({ page }) => {
  await loginAs(page, 'policyholder');
  await page.goto('/claims?new=1');
  const dialog = page.getByRole('dialog');
  const policySelect = dialog.locator('select').first();
  const motor = await policySelect.locator('option', { hasText: 'Motor Comprehensive' }).first().getAttribute('value');
  await policySelect.selectOption(motor!);
  await dialog.locator('select').nth(1).selectOption('OWN_DAMAGE');
  await dialog.locator('input[inputmode=decimal]').fill(String(12000 + Math.floor(Math.random() * 5000)));
  await dialog.locator('textarea').fill('E2E: car scraped against a pillar in the office basement parking.');
  await page.getByRole('button', { name: 'Submit claim' }).click();
  await expect(page).toHaveURL(/\/claims\/[0-9a-f-]{36}/);
  const claimUrl = page.url();
  await expect(page.getByText('At least one evidence document is required')).toBeVisible();
  await page.locator('input[type=file]').setInputFiles({ name: 'scene.png', mimeType: 'image/png', buffer: PNG });
  await expect(page.getByText('scene.png')).toBeVisible();

  await loginAs(page, 'claims');
  await page.goto(claimUrl);
  await page.getByRole('button', { name: 'Start review' }).click();
  await expect(page.getByRole('button', { name: 'Approve' })).toBeVisible();
  await page.getByRole('button', { name: 'Approve' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText(/Approved · payable/)).toBeVisible();

  await loginAs(page, 'finance');
  await page.goto(claimUrl);
  await page.getByRole('button', { name: 'Record settlement' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Pay / }).click();
  await expect(page.getByText('Settlement dispatched to sandbox gateway')).toBeVisible();
  // sandbox gateway delivers an HMAC-signed webhook ~1.5s later; page polls while pending
  await expect(page.getByRole('heading', { name: 'Settlement' }).locator('..').locator('..').getByText('Succeeded')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Settled').first()).toBeVisible();
});

test('another policyholder cannot open someone else’s claim', async ({ page }) => {
  await loginAs(page, 'policyholder');
  await page.goto('/claims');
  const href = await page.locator('a[href^="/claims/"]').first().getAttribute('href');
  await loginAs(page, 'policyholder2');
  await page.goto(href!);
  await expect(page.getByText('Access denied')).toBeVisible();
});
