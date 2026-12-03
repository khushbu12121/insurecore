import { randomCode } from '../lib/crypto';

/**
 * IDENTITY VERIFICATION — MOCK ADAPTER (no real KYC provider is connected).
 * Deterministic sandbox rules: national IDs ending in "0000" fail verification; everything else passes.
 */
export async function verifyIdentity(input: { fullName: string; dateOfBirth: string; nationalId: string }) {
  await new Promise((r) => setTimeout(r, 20));
  if (input.nationalId.endsWith('0000')) return { status: 'FAILED' as const, reference: `KYC-MOCK-${randomCode(8)}`, reason: 'Document could not be matched (sandbox rule)' };
  return { status: 'VERIFIED' as const, reference: `KYC-MOCK-${randomCode(8)}` };
}
