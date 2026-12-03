import { Router } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { z } from 'zod';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { db } from '../../db/client';
import { refreshTokens, users, insuredParties } from '../../db/schema';
import { env } from '../../config/env';
import { asyncHandler, ok } from '../../lib/http';
import { unauthorized } from '../../lib/errors';
import { sha256 } from '../../lib/crypto';
import { audit } from '../../lib/audit';
import { authenticate, signAccessToken, type Role } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { rateLimit } from '../../middleware/rateLimit';

export const authRouter = Router();

const loginSchema = z.object({ email: z.string().email().max(255).transform((s) => s.toLowerCase()), password: z.string().min(1).max(200) });
const refreshSchema = z.object({ refreshToken: z.string().min(20).max(200) });

async function issueTokens(u: { id: string; role: Role; tokenVersion: number }) {
  const refreshToken = crypto.randomBytes(48).toString('base64url');
  await db.insert(refreshTokens).values({
    userId: u.id, tokenHash: sha256(refreshToken), expiresAt: new Date(Date.now() + env.JWT_REFRESH_TTL_DAYS * 86400_000),
  });
  return { accessToken: signAccessToken(u), refreshToken, expiresIn: env.JWT_ACCESS_TTL };
}
const publicUser = (u: typeof users.$inferSelect) => ({ id: u.id, email: u.email, name: u.name, role: u.role });

authRouter.post('/login', rateLimit('login', env.LOGIN_RATE_LIMIT_PER_MIN, 60), validate(loginSchema), asyncHandler(async (req, res) => {
  const { email, password } = req.body as z.infer<typeof loginSchema>;
  const [u] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  // constant-ish time: always run bcrypt compare
  const okPw = await bcrypt.compare(password, u?.passwordHash ?? '$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinva');
  if (!u || !okPw || !u.isActive) {
    await audit(req, { action: 'AUTH_LOGIN_FAILED', entityType: 'User', entityId: u?.id, metadata: { email } });
    throw unauthorized('Invalid email or password');
  }
  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, u.id));
  req.user = { id: u.id, role: u.role, email: u.email, name: u.name };
  await audit(req, { action: 'AUTH_LOGIN', entityType: 'User', entityId: u.id });
  ok(res, { user: publicUser(u), ...(await issueTokens(u)) });
}));

/** Rotating refresh tokens: each refresh revokes the presented token and issues a new pair. */
authRouter.post('/refresh', validate(refreshSchema), asyncHandler(async (req, res) => {
  const { refreshToken } = req.body as z.infer<typeof refreshSchema>;
  const [row] = await db.update(refreshTokens).set({ revokedAt: new Date() })
    .where(and(eq(refreshTokens.tokenHash, sha256(refreshToken)), isNull(refreshTokens.revokedAt), gt(refreshTokens.expiresAt, new Date())))
    .returning();
  if (!row) throw unauthorized('Refresh token is invalid or expired');
  const [u] = await db.select().from(users).where(eq(users.id, row.userId)).limit(1);
  if (!u || !u.isActive) throw unauthorized('Account disabled');
  ok(res, { user: publicUser(u), ...(await issueTokens(u)) });
}));

authRouter.post('/logout', authenticate, asyncHandler(async (req, res) => {
  const body = refreshSchema.partial().safeParse(req.body);
  if (body.success && body.data.refreshToken) {
    await db.update(refreshTokens).set({ revokedAt: new Date() }).where(eq(refreshTokens.tokenHash, sha256(body.data.refreshToken)));
  }
  await audit(req, { action: 'AUTH_LOGOUT', entityType: 'User', entityId: req.user!.id });
  ok(res, { loggedOut: true });
}));

/** Revokes every session for the current user (bumps tokenVersion, revokes refresh tokens). */
authRouter.post('/logout-all', authenticate, asyncHandler(async (req, res) => {
  await db.transaction(async (tx) => {
    await tx.update(users).set({ tokenVersion: sql`${users.tokenVersion} + 1` }).where(eq(users.id, req.user!.id));
    await tx.update(refreshTokens).set({ revokedAt: new Date() }).where(and(eq(refreshTokens.userId, req.user!.id), isNull(refreshTokens.revokedAt)));
    await audit(req, { action: 'AUTH_LOGOUT_ALL', entityType: 'User', entityId: req.user!.id }, tx);
  });
  ok(res, { loggedOut: true });
}));

authRouter.get('/me', authenticate, asyncHandler(async (req, res) => {
  const [party] = await db.select({ id: insuredParties.id, fullName: insuredParties.fullName, kycStatus: insuredParties.kycStatus })
    .from(insuredParties).where(eq(insuredParties.userId, req.user!.id)).limit(1);
  ok(res, { ...req.user, insuredParty: party ?? null });
}));
