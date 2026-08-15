import { scryptSync, randomBytes, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { DB } from './db.js';
import { nowIso } from './db.js';
import { forbidden, unauthorized } from './errors.js';

export type Role =
  | 'owner'
  | 'gm'
  | 'front_desk'
  | 'hk_supervisor'
  | 'attendant'
  | 'maintenance'
  | 'inventory'
  | 'finance';

export interface AuthedUser {
  id: number;
  name: string;
  username: string;
  email: string;
  roles: { property_id: number; role: Role }[];
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthedUser;
      propertyId?: number;
      role?: Role;
    }
  }
}

export function hashPassword(pw: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(pw, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(pw: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const test = scryptSync(pw, salt, 64);
  return timingSafeEqual(Buffer.from(hash, 'hex'), test);
}

export const SESSION_COOKIE = 'hotelos_session';
const SESSION_DAYS = 7;

export function createSession(db: DB, userId: number): string {
  const token = randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000).toISOString();
  db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(
    token, userId, nowIso(), expires,
  );
  return token;
}

export function destroySession(db: DB, token: string) {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

export function loadUserByToken(db: DB, token: string): AuthedUser | null {
  const row = db.prepare(
    `SELECT u.id, u.name, u.username, u.email
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token = ? AND s.expires_at > ? AND u.active = 1`,
  ).get(token, nowIso()) as { id: number; name: string; username: string; email: string } | undefined;
  if (!row) return null;
  const roles = db.prepare('SELECT property_id, role FROM user_roles WHERE user_id = ?').all(row.id) as {
    property_id: number; role: Role;
  }[];
  return { ...row, roles };
}

/** Express middleware factory: attach req.user or 401. */
export function requireAuth(db: DB) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const token = (req as Request & { cookies: Record<string, string> }).cookies?.[SESSION_COOKIE];
    const user = token ? loadUserByToken(db, token) : null;
    if (!user) return next(unauthorized());
    req.user = user;
    next();
  };
}

/** Resolve the property scope from the x-property-id header (or ?property=) and verify membership. */
export function withProperty() {
  return (req: Request, _res: Response, next: NextFunction) => {
    const raw = (req.headers['x-property-id'] as string) ?? (req.query.property as string);
    const propertyId = Number(raw);
    if (!raw || Number.isNaN(propertyId)) return next(unauthorized('Missing property scope (x-property-id header)'));
    const membership = req.user!.roles.find((r) => r.property_id === propertyId);
    if (!membership) return next(forbidden('You are not a member of this property'));
    req.propertyId = propertyId;
    req.role = membership.role;
    next();
  };
}

/** Only allow the listed roles through. */
export function allowRoles(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.role || !roles.includes(req.role)) return next(forbidden());
    next();
  };
}

// Capability groups derived from the PRD role matrix
export const CAN = {
  manageReservations: ['owner', 'gm', 'front_desk'] as Role[],
  changeRoomStatus: ['owner', 'gm', 'front_desk', 'hk_supervisor'] as Role[],
  inspectRoom: ['owner', 'gm', 'hk_supervisor'] as Role[],
  manageHousekeeping: ['owner', 'gm', 'hk_supervisor'] as Role[],
  createMaintenance: ['owner', 'gm', 'front_desk', 'hk_supervisor', 'attendant', 'maintenance'] as Role[],
  workMaintenance: ['owner', 'gm', 'maintenance'] as Role[],
  createRequisition: ['owner', 'gm', 'hk_supervisor', 'maintenance', 'inventory'] as Role[],
  decideRequisition: ['owner', 'gm', 'inventory'] as Role[],
  managePurchasing: ['owner', 'gm', 'inventory'] as Role[],
  approvePO: ['owner', 'gm', 'inventory', 'finance'] as Role[],
  receiveStock: ['owner', 'gm', 'inventory'] as Role[],
  adjustStock: ['owner', 'gm', 'inventory'] as Role[],
  viewInventory: ['owner', 'gm', 'inventory', 'hk_supervisor', 'maintenance', 'finance'] as Role[],
  viewReports: ['owner', 'gm', 'finance', 'inventory'] as Role[],
  viewAudit: ['owner', 'gm', 'finance'] as Role[],
  manageUsers: ['owner', 'gm'] as Role[],
};

/** POs above this total need gm / owner / finance approval; inventory can approve at or below it. */
export const INVENTORY_PO_APPROVAL_LIMIT = 500;
