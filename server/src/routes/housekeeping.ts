import { Router } from 'express';
import type { DB } from '../db.js';
import { CAN, allowRoles } from '../auth.js';
import {
  assignHkTask, completeHkTask, createHkTask, inspectHkTask, startHkTask,
} from '../services.js';
import { badRequest } from '../errors.js';

export function housekeepingRoutes(db: DB) {
  const r = Router();

  r.get('/tasks', (req, res) => {
    const pid = req.propertyId!;
    let where = 't.property_id = ?';
    const params: unknown[] = [pid];
    if (req.query.mine === '1' || req.role === 'attendant') { where += ' AND t.assigned_to = ?'; params.push(req.user!.id); }
    if (req.query.status) { where += ' AND t.status = ?'; params.push(String(req.query.status)); }
    if (req.query.open === '1') { where += " AND t.status IN ('pending','in_progress','done','failed')"; }
    const rows = db.prepare(
      `SELECT t.*, r.number AS room_number, r.floor, r.hk_status AS room_hk_status, r.occupancy AS room_occupancy,
              u.name AS assigned_name, iu.name AS inspected_by_name
       FROM housekeeping_tasks t
       JOIN rooms r ON r.id = t.room_id
       LEFT JOIN users u ON u.id = t.assigned_to
       LEFT JOIN users iu ON iu.id = t.inspected_by
       WHERE ${where}
       ORDER BY CASE t.status WHEN 'in_progress' THEN 0 WHEN 'pending' THEN 1 WHEN 'failed' THEN 2 WHEN 'done' THEN 3 ELSE 4 END,
                CASE t.priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, t.id DESC
       LIMIT 300`,
    ).all(...(params as never[]));
    res.json(rows);
  });

  // Attendants for the assign dropdown
  r.get('/attendants', (req, res) => {
    const rows = db.prepare(
      `SELECT u.id, u.name,
        (SELECT COUNT(*) FROM housekeeping_tasks t WHERE t.assigned_to = u.id AND t.property_id = ? AND t.status IN ('pending','in_progress','failed')) AS open_tasks
       FROM users u JOIN user_roles ur ON ur.user_id = u.id
       WHERE ur.property_id = ? AND ur.role = 'attendant' AND u.active = 1 ORDER BY u.name`,
    ).all(req.propertyId!, req.propertyId!);
    res.json(rows);
  });

  r.post('/tasks', allowRoles(...CAN.manageHousekeeping, 'front_desk'), (req, res) => {
    if (!req.body?.room_id) throw badRequest('room_id is required');
    const id = createHkTask(db, { id: req.user!.id, role: req.role! }, req.propertyId!, req.body);
    res.status(201).json({ id });
  });

  r.post('/tasks/:id/assign', allowRoles(...CAN.manageHousekeeping), (req, res) => {
    assignHkTask(db, { id: req.user!.id, role: req.role! }, req.propertyId!, Number(req.params.id), req.body?.user_id ?? null);
    res.json({ ok: true });
  });

  r.post('/tasks/:id/start', allowRoles(...CAN.manageHousekeeping, 'attendant'), (req, res) => {
    startHkTask(db, { id: req.user!.id, role: req.role! }, req.propertyId!, Number(req.params.id));
    res.json({ ok: true });
  });

  r.post('/tasks/:id/complete', allowRoles(...CAN.manageHousekeeping, 'attendant'), (req, res) => {
    completeHkTask(db, { id: req.user!.id, role: req.role! }, req.propertyId!, Number(req.params.id), req.body?.notes);
    res.json({ ok: true });
  });

  r.post('/tasks/:id/inspect', allowRoles(...CAN.inspectRoom), (req, res) => {
    const { passed, notes } = req.body ?? {};
    if (typeof passed !== 'boolean') throw badRequest('passed must be true or false');
    inspectHkTask(db, { id: req.user!.id, role: req.role! }, req.propertyId!, Number(req.params.id), passed, notes);
    res.json({ ok: true });
  });

  return r;
}
