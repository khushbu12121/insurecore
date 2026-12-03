import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { eq } from 'drizzle-orm';
import { env } from '../config/env';
import { db } from '../db/client';
import { users } from '../db/schema';
import { forbidden, unauthorized } from '../lib/errors';

export const ROLES = ['POLICYHOLDER', 'AGENT', 'UNDERWRITER', 'CLAIMS_OFFICER', 'FINANCE_OFFICER', 'ADMIN'] as const;
export type Role = (typeof ROLES)[number];
export const STAFF: Role[] = ['UNDERWRITER', 'CLAIMS_OFFICER', 'FINANCE_OFFICER', 'ADMIN'];

interface AccessClaims { sub: string; role: Role; tv: number }

export function signAccessToken(u: { id: string; role: Role; tokenVersion: number }) {
  return jwt.sign({ sub: u.id, role: u.role, tv: u.tokenVersion } satisfies AccessClaims, env.JWT_ACCESS_SECRET, {
    expiresIn: env.JWT_ACCESS_TTL as jwt.SignOptions['expiresIn'], issuer: 'insurecore', audience: 'insurecore-web',
  });
}

/** Verifies the JWT and re-checks the user row so deactivation / logout-everywhere (tokenVersion) take effect immediately. */
export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  try {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw unauthorized();
    let claims: AccessClaims;
    try {
      claims = jwt.verify(header.slice(7), env.JWT_ACCESS_SECRET, { issuer: 'insurecore', audience: 'insurecore-web' }) as unknown as AccessClaims;
    } catch { throw unauthorized('Invalid or expired token'); }
    const [u] = await db.select().from(users).where(eq(users.id, claims.sub)).limit(1);
    if (!u || !u.isActive || u.tokenVersion !== claims.tv) throw unauthorized('Session is no longer valid');
    req.user = { id: u.id, role: u.role, email: u.email, name: u.name };
    next();
  } catch (e) { next(e); }
}

export const authorize = (...roles: Role[]) => (req: Request, _res: Response, next: NextFunction) => {
  if (!req.user) return next(unauthorized());
  if (!roles.includes(req.user.role)) return next(forbidden());
  next();
};
