import { expect, type Page } from '@playwright/test';
export const API = process.env.E2E_API_URL ?? 'http://localhost:4000';

export async function loginAs(page: Page, who: string) {
  await page.goto('/login');
  await page.evaluate(() => localStorage.clear());
  await page.goto('/login');
  await page.getByPlaceholder('you@insurecore.test').fill(`${who}@insurecore.test`);
  await page.getByPlaceholder('••••••••').fill('Demo@12345');
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

/** 1×1 PNG evidence file */
export const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');
