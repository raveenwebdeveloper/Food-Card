import { createHash, randomBytes } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { pool, writeAudit } from './db.js';
import { config } from './config.js';

export type FoodRole = 'owner' | 'staff' | 'customer';

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  role: FoodRole;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export const SESSION_COOKIE = 'fc_session';
export const CART_COOKIE = 'fc_cart';
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
export const newOpaqueToken = () => randomBytes(32).toString('base64url');

export async function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    const token = req.cookies?.[SESSION_COOKIE] as string | undefined;
    if (!token || token.length > 128) return next();
    const { rows } = await pool.query<{ id: string; email: string; display_name: string; role: FoodRole }>(
      `SELECT u.id, u.email, u.display_name, u.role
       FROM app_sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > now() AND u.is_enabled = true`,
      [hashToken(token)],
    );
    if (rows[0]) {
      req.user = { id: rows[0].id, email: rows[0].email, displayName: rows[0].display_name, role: rows[0].role };
    }
    return next();
  } catch (err) {
    return next(err);
  }
}

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  await optionalAuth(req, res, (err?: unknown) => {
    if (err) return next(err);
    if (!req.user) return res.status(401).json({ error: 'unauthenticated' });
    return next();
  });
}

export function requireRole(...roles: FoodRole[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) return res.status(401).json({ error: 'unauthenticated' });
    if (!roles.includes(req.user.role)) {
      void writeAudit(pool, {
        actorUserId: req.user.id,
        action: 'access.denied',
        entityType: 'route',
        entityId: req.originalUrl,
        status: 'denied',
        severity: 'warning',
      }).catch(() => {});
      return res.status(403).json({ error: 'forbidden' });
    }
    return next();
  };
}

export function getOrCreateCartToken(req: Request, res: Response): string {
  const existing = req.cookies?.[CART_COOKIE] as string | undefined;
  if (existing && /^[A-Za-z0-9_-]{32,128}$/.test(existing)) return existing;
  const fresh = newOpaqueToken();
  res.cookie(CART_COOKIE, fresh, {
    httpOnly: true,
    sameSite: config.COOKIE_SAME_SITE,
    secure: config.NODE_ENV === 'production',
    path: '/',
    maxAge: 30 * 24 * 60 * 60 * 1000,
  });
  return fresh;
}
