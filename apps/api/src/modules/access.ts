import { eq, or, sql, type SQL } from 'drizzle-orm';
import { insuredParties, policies } from '../db/schema';
import { forbidden } from '../lib/errors';
import type { Role } from '../middleware/auth';

type U = { id: string; role: Role };
/** Record-level scoping: policyholders see their own records, agents see their clients', staff see all. */
export function insuredScope(user: U): SQL | undefined {
  if (user.role === 'POLICYHOLDER') return eq(insuredParties.userId, user.id);
  if (user.role === 'AGENT') return or(eq(insuredParties.agentId, user.id), eq(policies.agentId, user.id)) ?? sql`false`;
  return undefined;
}
export function insuredOnlyScope(user: U): SQL | undefined {
  if (user.role === 'POLICYHOLDER') return eq(insuredParties.userId, user.id);
  if (user.role === 'AGENT') return eq(insuredParties.agentId, user.id);
  return undefined;
}
export function canAccessInsured(user: U, party: { userId: string | null; agentId: string | null }, policyAgentId?: string | null) {
  if (user.role === 'POLICYHOLDER') return party.userId === user.id;
  if (user.role === 'AGENT') return party.agentId === user.id || policyAgentId === user.id;
  return true;
}
export function assertInsuredAccess(user: U, party: { userId: string | null; agentId: string | null }, policyAgentId?: string | null) {
  if (!canAccessInsured(user, party, policyAgentId)) throw forbidden('You do not have access to this record');
}
