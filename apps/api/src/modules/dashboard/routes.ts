import { Router } from 'express';
import { and, count, desc, eq, sql, sum } from 'drizzle-orm';
import { db } from '../../db/client';
import { auditLogs, claims, insuredParties, payments, policies, quotes, users } from '../../db/schema';
import { asyncHandler, ok } from '../../lib/http';
import { cached } from '../../lib/redis';
import { insuredScope } from '../access';
import { expireLapsedPolicies } from '../policies/service';
import { engine } from '../../integrations/engineClient';
import { authorize } from '../../middleware/auth';

export const dashboardRouter = Router();
export const analyticsRouter = Router();

/** Role-scoped KPIs, cached 30s per user in Redis (invalidated on writes). */
dashboardRouter.get('/summary', asyncHandler(async (req, res) => {
  const user = req.user!;
  const data = await cached(`dash:${user.id}`, 30, async () => {
    await expireLapsedPolicies();
    const scope = insuredScope(user);
    const seesClaims = user.role !== 'UNDERWRITER';
    const pol = await db.select({ status: policies.status, n: count() }).from(policies).innerJoin(insuredParties, eq(insuredParties.id, policies.insuredPartyId)).where(scope).groupBy(policies.status);
    const qts = await db.select({ status: quotes.status, n: count() }).from(quotes).innerJoin(insuredParties, eq(insuredParties.id, quotes.insuredPartyId)).where(user.role === 'AGENT' ? sql`(${insuredParties.agentId} = ${user.id} OR ${quotes.createdById} = ${user.id})` : scope).groupBy(quotes.status);
    const cls = seesClaims ? await db.select({ status: claims.status, n: count(), amt: sum(claims.claimedAmount) }).from(claims)
      .innerJoin(policies, eq(policies.id, claims.policyId)).innerJoin(insuredParties, eq(insuredParties.id, policies.insuredPartyId)).where(scope).groupBy(claims.status) : [];
    const payScope = and(scope, eq(payments.status, 'SUCCEEDED'));
    const pays = await db.select({ type: payments.type, total: sum(payments.amount), n: count() }).from(payments)
      .innerJoin(policies, eq(policies.id, payments.policyId)).innerJoin(insuredParties, eq(insuredParties.id, policies.insuredPartyId)).where(payScope).groupBy(payments.type);
    const byCat = seesClaims ? await db.select({ category: claims.category, n: count() }).from(claims)
      .innerJoin(policies, eq(policies.id, claims.policyId)).innerJoin(insuredParties, eq(insuredParties.id, policies.insuredPartyId)).where(scope).groupBy(claims.category) : [];
    const trend = seesClaims ? await db.execute(sql`
      SELECT to_char(date_trunc('month', c.submitted_at), 'YYYY-MM') AS month, count(*)::int AS submitted,
        count(*) FILTER (WHERE c.status IN ('APPROVED','SETTLEMENT_PENDING','SETTLED'))::int AS approved,
        count(*) FILTER (WHERE c.status = 'REJECTED')::int AS rejected
      FROM claims c JOIN policies p ON p.id = c.policy_id JOIN insured_parties ip ON ip.id = p.insured_party_id
      WHERE c.submitted_at > now() - interval '6 months' ${scope ? sql`AND ${user.role === 'POLICYHOLDER' ? sql`ip.user_id = ${user.id}` : sql`(ip.agent_id = ${user.id} OR p.agent_id = ${user.id})`}` : sql``}
      GROUP BY 1 ORDER BY 1`) : { rows: [] };
    const sumBy = <T extends { n: number }>(rows: T[], pred: (r: T) => boolean) => rows.filter(pred).reduce((s, r) => s + r.n, 0);
    const recent = await db.select({ id: auditLogs.id, action: auditLogs.action, entityType: auditLogs.entityType, entityId: auditLogs.entityId, createdAt: auditLogs.createdAt, actorName: users.name })
      .from(auditLogs).leftJoin(users, eq(users.id, auditLogs.actorId))
      .where(['ADMIN', 'UNDERWRITER', 'CLAIMS_OFFICER', 'FINANCE_OFFICER'].includes(user.role) ? sql`${auditLogs.action} NOT LIKE 'AUTH_%'` : eq(auditLogs.actorId, user.id))
      .orderBy(desc(auditLogs.createdAt)).limit(8);
    return {
      role: user.role,
      policies: { total: sumBy(pol, () => true), active: sumBy(pol, (r) => r.status === 'ACTIVE'), expired: sumBy(pol, (r) => r.status === 'EXPIRED') },
      quotes: { total: sumBy(qts, () => true), pending: sumBy(qts, (r) => r.status === 'PENDING_REVIEW'), approved: sumBy(qts, (r) => r.status === 'APPROVED') },
      claims: seesClaims ? {
        total: sumBy(cls, () => true),
        pending: sumBy(cls, (r) => ['SUBMITTED', 'UNDER_REVIEW', 'APPEALED'].includes(r.status)),
        approved: sumBy(cls, (r) => ['APPROVED', 'SETTLEMENT_PENDING', 'SETTLED'].includes(r.status)),
        rejected: sumBy(cls, (r) => r.status === 'REJECTED'),
        byStatus: cls.map((r) => ({ status: r.status, count: r.n })),
        byCategory: byCat.map((r) => ({ category: r.category, count: r.n })),
        trend: trend.rows,
      } : null,
      finance: {
        premiumRevenue: pays.find((p) => p.type === 'PREMIUM')?.total ?? '0',
        totalSettlements: pays.find((p) => p.type === 'CLAIM_SETTLEMENT')?.total ?? '0',
        settlementCount: pays.find((p) => p.type === 'CLAIM_SETTLEMENT')?.n ?? 0,
      },
      recentActivity: recent,
    };
  });
  ok(res, data);
}));

/**
 * Claims analytics — Express sends a de-identified snapshot (no names/contact data) to the FastAPI engine.
 * Results are DECISION SUPPORT ONLY; nothing here changes claim or underwriting state.
 */
analyticsRouter.get('/claims', authorize('CLAIMS_OFFICER', 'UNDERWRITER', 'FINANCE_OFFICER', 'ADMIN'), asyncHandler(async (_req, res) => {
  const data = await cached('analytics:claims', 60, async () => {
    const rows = await db.select({
      id: claims.id, claim_number: claims.claimNumber, category: claims.category, status: claims.status, claimed_amount: claims.claimedAmount,
      payable_amount: claims.payableAmount, submitted_at: claims.submittedAt, decided_at: claims.decidedAt, settled_at: claims.settledAt,
      incident_date: claims.incidentDate, policy_effective_date: policies.effectiveDate, sum_insured: policies.sumInsured, policy_id: claims.policyId,
    }).from(claims).innerJoin(policies, eq(policies.id, claims.policyId)).orderBy(desc(claims.submittedAt)).limit(5000);
    return engine.analytics(rows.map((r) => ({ ...r, submitted_at: r.submitted_at.toISOString(), decided_at: r.decided_at?.toISOString() ?? null, settled_at: r.settled_at?.toISOString() ?? null })));
  });
  ok(res, data);
}));

analyticsRouter.get('/synthetic', authorize('CLAIMS_OFFICER', 'UNDERWRITER', 'FINANCE_OFFICER', 'ADMIN'), asyncHandler(async (req, res) => {
  const n = Math.min(Math.max(Number(req.query.n) || 500, 50), 5000);
  ok(res, await engine.syntheticAnalytics(n));
}));
