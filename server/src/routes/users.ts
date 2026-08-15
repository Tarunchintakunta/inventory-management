import { Router } from 'express';
import type { DB } from '../db.js';
import { CAN, allowRoles, hashPassword, type Role } from '../auth.js';
import { logAudit } from '../audit.js';
import { badRequest, notFound } from '../errors.js';
import { nowIso } from '../db.js';

const ROLES: Role[] = ['owner', 'gm', 'front_desk', 'hk_supervisor', 'attendant', 'maintenance', 'inventory', 'finance'];

export function userRoutes(db: DB) {
  const r = Router();

  r.get('/', allowRoles(...CAN.manageUsers), (req, res) => {
    const rows = db.prepare(
      `SELECT u.id, u.name, u.email, u.username, u.active, ur.role
       FROM users u JOIN user_roles ur ON ur.user_id = u.id
       WHERE ur.property_id = ? ORDER BY u.name`,
    ).all(req.propertyId!);
    res.json(rows);
  });

  r.post('/', allowRoles(...CAN.manageUsers), (req, res) => {
    const b = req.body ?? {};
    if (!b.name?.trim() || !b.username?.trim() || !b.password || !b.role) {
      throw badRequest('Name, username, password, and role are required');
    }
    if (!ROLES.includes(b.role)) throw badRequest('Unknown role');
    const username = String(b.username).toLowerCase().trim();
    const email = (b.email ?? `${username}@hotelos.local`).toLowerCase();
    const exists = db.prepare('SELECT id FROM users WHERE username = ? OR email = ?').get(username, email);
    if (exists) throw badRequest('That username or email is already taken');
    const result = db.prepare(
      'INSERT INTO users (name, email, username, password_hash, active, created_at) VALUES (?, ?, ?, ?, 1, ?)',
    ).run(b.name.trim(), email, username, hashPassword(String(b.password)), nowIso());
    const userId = Number(result.lastInsertRowid);
    db.prepare('INSERT INTO user_roles (user_id, property_id, role) VALUES (?, ?, ?)').run(userId, req.propertyId!, b.role);
    logAudit(db, {
      property_id: req.propertyId!, user_id: req.user!.id, action: 'user.create', entity_type: 'user', entity_id: userId,
      details: { name: b.name, role: b.role },
    });
    res.status(201).json({ id: userId });
  });

  r.patch('/:id', allowRoles(...CAN.manageUsers), (req, res) => {
    const userId = Number(req.params.id);
    const membership = db.prepare('SELECT * FROM user_roles WHERE user_id = ? AND property_id = ?').get(userId, req.propertyId!);
    if (!membership) throw notFound('User is not a member of this property');
    const b = req.body ?? {};
    if (b.role) {
      if (!ROLES.includes(b.role)) throw badRequest('Unknown role');
      db.prepare('UPDATE user_roles SET role = ? WHERE user_id = ? AND property_id = ?').run(b.role, userId, req.propertyId!);
    }
    if (typeof b.active === 'boolean') {
      db.prepare('UPDATE users SET active = ? WHERE id = ?').run(b.active ? 1 : 0, userId);
    }
    logAudit(db, {
      property_id: req.propertyId!, user_id: req.user!.id, action: 'user.update', entity_type: 'user', entity_id: userId,
      details: { role: b.role, active: b.active },
    });
    res.json({ ok: true });
  });

  return r;
}
