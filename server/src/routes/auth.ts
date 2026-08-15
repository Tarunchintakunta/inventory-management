import { Router } from 'express';
import type { DB } from '../db.js';
import {
  SESSION_COOKIE, createSession, destroySession, loadUserByToken, requireAuth, verifyPassword,
} from '../auth.js';
import { badRequest, unauthorized } from '../errors.js';
import { logAudit } from '../audit.js';

export function authRoutes(db: DB) {
  const r = Router();

  r.post('/login', (req, res) => {
    const { username, password } = req.body ?? {};
    if (!username || !password) throw badRequest('Username and password are required');
    const user = db.prepare('SELECT * FROM users WHERE (username = ? OR email = ?) AND active = 1')
      .get(String(username).toLowerCase(), String(username).toLowerCase()) as
      | { id: number; password_hash: string; name: string }
      | undefined;
    if (!user || !verifyPassword(String(password), user.password_hash)) {
      throw unauthorized('Incorrect username or password');
    }
    const token = createSession(db, user.id);
    res.cookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', maxAge: 7 * 86400_000 });
    const authed = loadUserByToken(db, token)!;
    logAudit(db, { property_id: null, user_id: user.id, action: 'auth.login', entity_type: 'user', entity_id: user.id });
    res.json({ user: authed });
  });

  r.post('/logout', (req, res) => {
    const token = (req as unknown as { cookies: Record<string, string> }).cookies?.[SESSION_COOKIE];
    if (token) destroySession(db, token);
    res.clearCookie(SESSION_COOKIE);
    res.json({ ok: true });
  });

  r.get('/me', requireAuth(db), (req, res) => {
    const properties = db.prepare(
      `SELECT p.id, p.name, p.code, ur.role FROM properties p
       JOIN user_roles ur ON ur.property_id = p.id WHERE ur.user_id = ? ORDER BY p.id`,
    ).all(req.user!.id);
    res.json({ user: req.user, properties });
  });

  return r;
}
