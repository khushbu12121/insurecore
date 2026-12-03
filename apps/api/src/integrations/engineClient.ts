import { env } from '../config/env';
import { AppError, unavailable } from '../lib/errors';
import { fetchJson, UpstreamError } from './httpClient';

/** Client for the FastAPI premium/eligibility/analytics engine. Calculations are pure → safe to retry. */
async function call<T>(path: string, body?: unknown, method = 'POST'): Promise<T> {
  try {
    return await fetchJson<T>(`${env.ENGINE_URL}${path}`, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { 'x-api-key': env.ENGINE_API_KEY }, timeoutMs: env.ENGINE_TIMEOUT_MS, retries: 2,
    });
  } catch (e) {
    if (e instanceof UpstreamError && e.status && e.status < 500) {
      const detail = (e.body as { detail?: unknown })?.detail;
      throw new AppError(422, 'RULE_ENGINE_REJECTED', typeof detail === 'string' ? detail : 'Calculation inputs were rejected by the rule engine', detail);
    }
    throw unavailable('ENGINE_UNAVAILABLE', 'Premium & eligibility engine is temporarily unavailable. Please retry shortly.');
  }
}

export interface PremiumResult {
  rule_version: string; base_premium: string; coverage_loading: string; risk_loading: string; discount: string;
  net_premium: string; tax: string; gross_premium: string; factors: Record<string, string>; referral_flags: string[];
}
export interface ClaimEligibility { eligible: boolean; reasons: string[]; rule_version: string }
export interface ClaimCalc { rule_version: string; assessed_amount: string; coverage_cap: string; deductible_applied: string; payable_amount: string; capped: boolean }

export const engine = {
  premium: (input: unknown) => call<PremiumResult>('/v1/premium/calculate', input),
  claimEligibility: (input: unknown) => call<ClaimEligibility>('/v1/eligibility/claim', input),
  claimCalc: (input: unknown) => call<ClaimCalc>('/v1/claims/calculate', input),
  endorsementDelta: (input: unknown) => call<{ premium_delta: string; days_remaining: number; rule_version: string }>('/v1/premium/endorsement-delta', input),
  analytics: (claims: unknown) => call<Record<string, unknown>>('/v1/analytics/claims', { claims }),
  syntheticAnalytics: (n: number) => call<Record<string, unknown>>(`/v1/analytics/synthetic?n=${n}`, undefined, 'GET'),
  rules: () => call<unknown>('/v1/rules', undefined, 'GET'),
  health: () => call<{ status: string }>('/health', undefined, 'GET'),
};
