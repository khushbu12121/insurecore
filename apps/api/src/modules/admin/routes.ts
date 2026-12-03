import { Router } from 'express';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { and, count, desc, eq, gte, ilike, isNull, lte, sql } from 'drizzle-orm';
import { db, pool } from '../../db/client';
import { auditLogs, claims, documents, failedJobs, notifications, payments, policies, refreshTokens, users } from '../../db/schema';
import { asyncHandler, ok, pageMeta, paginationSchema, uuidParam } from '../../lib/http';
import { badRequest, conflict, notFound } from '../../lib/errors';
import { audit } from '../../lib/audit';
import { redis, ensureRedis } from '../../lib/redis';
import { authorize, ROLES } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { engine } from '../../integrations/engineClient';
import { storage } from '../../integrations/storage';
import { enqueueScan, queueDepth } from '../../integrations/documentQueue';

export const adminRouter = Router();
adminRouter.use(authorize('ADMIN'));

const pub = (u: typeof users.$inferSelect) => ({ id: u.id, email: u.email, name: u.name, role: u.role, isActive: u.isActive, lastLoginAt: u.lastLoginAt, createdAt: u.createdAt });

adminRouter.get('/users', asyncHandler(async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 60) : '';
  const role = ROLES.includes(req.query.role as never) ? (req.query.role as (typeof ROLES)[number]) : undefined;
  const rows = await db.select().from(users).where(and(q ? ilike(users.name, `%${q}%`) : undefined, role ? eq(users.role, role) : undefined)).orderBy(users.role, users.name);
  ok(res, rows.map(pub));
}));

const password = z.string().min(10, 'Password must be ≥10 characters').max(100).regex(/[A-Z]/, 'Needs an uppercase letter').regex(/[0-9]/, 'Needs a digit');
const createUser = z.object({ email: z.string().email().transform((s) => s.toLowerCase()), name: z.string().trim().min(2).max(120), role: z.enum(ROLES), password });
adminRouter.post('/users', validate(createUser), asyncHandler(async (req, res) => {
  const b = req.body as z.infer<typeof createUser>;
  const [exists] = await db.select({ id: users.id }).from(users).where(eq(users.email, b.email));
  if (exists) throw conflict('EMAIL_TAKEN', 'A user with this email already exists');
  const [u] = await db.insert(users).values({ email: b.email, name: b.name, role: b.role, passwordHash: await bcrypt.hash(b.password, 12) }).returning();
  await audit(req, { action: 'USER_CREATED', entityType: 'User', entityId: u.id, metadata: { role: u.role } });
  ok(res, pub(u), 201);
}));

const patchUser = z.object({ role: z.enum(ROLES).optional(), isActive: z.boolean().optional(), name: z.string().trim().min(2).max(120).optional() });
adminRouter.patch('/users/:id', validate(uuidParam, 'params'), validate(patchUser), asyncHandler(async (req, res) => {
  if (!Object.keys(req.body).length) throw badRequest('No changes supplied');
  if (req.params.id === req.user!.id && (req.body.role || req.body.isActive === false)) throw conflict('SELF_LOCKOUT', 'Administrators cannot change their own role or deactivate themselves');
  const [u] = await db.transaction(async (tx) => {
    // role change or deactivation revokes all sessions immediately
    const bump = req.body.role || req.body.isActive === false ? { tokenVersion: sql`${users.tokenVersion} + 1` } : {};
    const r = await tx.update(users).set({ ...req.body, ...bump, updatedAt: new Date() }).where(eq(users.id, req.params.id)).returning();
    if (!r.length) throw notFound('User');
    if (bump.tokenVersion) await tx.update(refreshTokens).set({ revokedAt: new Date() }).where(and(eq(refreshTokens.userId, req.params.id), isNull(refreshTokens.revokedAt)));
    await audit(req, { action: req.body.role ? 'USER_ROLE_CHANGED' : 'USER_UPDATED', entityType: 'User', entityId: req.params.id, metadata: { changes: req.body } }, tx);
    return r;
  });
  ok(res, pub(u));
}));

adminRouter.get('/roles', (_req, res) => ok(res, ROLES.map((r) => ({ role: r, permissions: PERMISSIONS[r] }))));
export const PERMISSIONS: Record<(typeof ROLES)[number], string[]> = {
  POLICYHOLDER: ['products:read', 'quotes:create(own)', 'policies:read(own)', 'policies:issue(own)', 'policies:renew(own)', 'claims:submit(own)', 'claims:appeal(own)', 'documents:upload/read(own)'],
  AGENT: ['products:read', 'insured:create', 'quotes:create(clients)', 'policies:issue/renew/endorse(clients)', 'claims:submit(clients)', 'documents:upload/read(clients)'],
  UNDERWRITER: ['products:read', 'quotes:read(all)', 'quotes:approve/reject', 'policies:read/endorse', 'analytics:read'],
  CLAIMS_OFFICER: ['claims:read(all)', 'claims:review/assess/approve/reject', 'appeals:resolve', 'documents:read/upload', 'analytics:read'],
  FINANCE_OFFICER: ['claims:read(all)', 'settlements:record', 'payments:read/retry', 'finance:summary', 'analytics:read'],
  ADMIN: ['*:read', 'users:manage', 'products:manage', 'policies:cancel', 'audit:read', 'system:monitor'],
};

const auditQuery = paginationSchema.extend({
  action: z.string().max(60).optional(), entityType: z.string().max(40).optional(), entityId: z.string().max(64).optional(),
  from: z.string().date().optional(), to: z.string().date().optional(),
});
adminRouter.get('/audit-logs', validate(auditQuery, 'query'), asyncHandler(async (req, res) => {
  const q = req.query as unknown as z.infer<typeof auditQuery>;
  const where = and(q.action ? ilike(auditLogs.action, `%${q.action}%`) : undefined, q.entityType ? eq(auditLogs.entityType, q.entityType) : undefined,
    q.entityId ? eq(auditLogs.entityId, q.entityId) : undefined, q.from ? gte(auditLogs.createdAt, new Date(q.from)) : undefined,
    q.to ? lte(auditLogs.createdAt, new Date(`${q.to}T23:59:59Z`)) : undefined);
  const [rows, [{ total }]] = await Promise.all([
    db.select({ a: auditLogs, actorName: users.name, actorEmail: users.email }).from(auditLogs).leftJoin(users, eq(users.id, auditLogs.actorId))
      .where(where).orderBy(desc(auditLogs.createdAt)).limit(q.pageSize).offset((q.page - 1) * q.pageSize),
    db.select({ total: count() }).from(auditLogs).where(where),
  ]);
  ok(res, rows.map((r) => ({ ...r.a, actorName: r.actorName, actorEmail: r.actorEmail })), 200, pageMeta(q.page, q.pageSize, total));
}));

/** System activity monitoring: dependency health, queue depth, failed jobs, recent notifications, 24h activity. */
adminRouter.get('/system', asyncHandler(async (_req, res) => {
  const t0 = Date.now();
  const dbOk = await pool.query('SELECT 1').then(() => true).catch(() => false);
  const dbMs = Date.now() - t0;
  const redisOk = (await ensureRedis()) && (await redis.ping().then(() => true).catch(() => false));
  const engineOk = await engine.health().then(() => true).catch(() => false);
  const storageOk = await storage.ping().catch(() => false);
  const [fj, notif, activity, pendingScans, failedPayouts] = await Promise.all([
    db.select().from(failedJobs).where(isNull(failedJobs.recoveredAt)).orderBy(desc(failedJobs.createdAt)).limit(20),
    db.select().from(notifications).orderBy(desc(notifications.createdAt)).limit(15),
    db.execute(sql`SELECT action, count(*)::int AS n FROM audit_logs WHERE created_at > now() - interval '24 hours' GROUP BY action ORDER BY n DESC LIMIT 12`),
    db.select({ n: count() }).from(documents).where(eq(documents.scanStatus, 'PENDING')),
    db.select({ n: count() }).from(payments).where(eq(payments.status, 'FAILED')),
  ]);
  const [counts] = (await db.execute(sql`SELECT (SELECT count(*) FROM users)::int AS users, (SELECT count(*) FROM policies)::int AS policies, (SELECT count(*) FROM claims)::int AS claims, (SELECT count(*) FROM audit_logs)::int AS audit_events`)).rows;
  ok(res, {
    dependencies: { database: { ok: dbOk, latencyMs: dbMs }, redis: { ok: redisOk }, engine: { ok: engineOk }, storage: { ok: storageOk } },
    process: { uptimeSec: Math.round(process.uptime()), memoryMb: Math.round(process.memoryUsage().rss / 1048576), node: process.version },
    queue: { documentScanDepth: await queueDepth(), pendingScans: pendingScans[0].n }, failedJobs: fj, failedPayouts: failedPayouts[0].n,
    notifications: notif, activity24h: activity.rows, counts,
  });
}));

/** Recovery path: re-queue documents stuck in PENDING scan (e.g. after a Redis outage). */
adminRouter.post('/jobs/requeue-scans', asyncHandler(async (req, res) => {
  const pending = await db.select({ id: documents.id }).from(documents).where(eq(documents.scanStatus, 'PENDING'));
  let queued = 0;
  for (const d of pending) if (await enqueueScan(d.id)) queued++;
  await db.update(failedJobs).set({ recoveredAt: new Date() }).where(isNull(failedJobs.recoveredAt));
  await audit(req, { action: 'JOBS_REQUEUED', entityType: 'System', metadata: { pending: pending.length, queued } });
  ok(res, { pending: pending.length, queued });
}));

adminRouter.get('/overview', asyncHandler(async (_req, res) => {
  const [p, c] = await Promise.all([
    db.select({ status: policies.status, n: count() }).from(policies).groupBy(policies.status),
    db.select({ status: claims.status, n: count() }).from(claims).groupBy(claims.status),
  ]);
  ok(res, { policies: p, claims: c });
}));
