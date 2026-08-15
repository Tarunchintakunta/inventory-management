import { Router } from 'express';
import type { DB } from '../db.js';
import { CAN, allowRoles } from '../auth.js';
import { closeTicket, createTicket, resolveTicket, updateTicket } from '../services.js';
import { badRequest, notFound } from '../errors.js';

export function maintenanceRoutes(db: DB) {
  const r = Router();

  r.get('/', (req, res) => {
    const pid = req.propertyId!;
    let where = 't.property_id = ?';
    const params: unknown[] = [pid];
    if (req.query.status === 'open') where += " AND t.status IN ('open','in_progress','on_hold')";
    else if (req.query.status) { where += ' AND t.status = ?'; params.push(String(req.query.status)); }
    if (req.query.mine === '1') { where += ' AND t.assigned_to = ?'; params.push(req.user!.id); }
    const rows = db.prepare(
      `SELECT t.*, r.number AS room_number, ru.name AS reported_by_name, au.name AS assigned_name
       FROM maintenance_tickets t
       LEFT JOIN rooms r ON r.id = t.room_id
       LEFT JOIN users ru ON ru.id = t.reported_by
       LEFT JOIN users au ON au.id = t.assigned_to
       WHERE ${where}
       ORDER BY CASE t.status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 WHEN 'on_hold' THEN 2 WHEN 'resolved' THEN 3 ELSE 4 END,
                CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, t.id DESC
       LIMIT 300`,
    ).all(...(params as never[]));
    res.json(rows);
  });

  r.get('/technicians', (req, res) => {
    const rows = db.prepare(
      `SELECT u.id, u.name FROM users u JOIN user_roles ur ON ur.user_id = u.id
       WHERE ur.property_id = ? AND ur.role IN ('maintenance') AND u.active = 1 ORDER BY u.name`,
    ).all(req.propertyId!);
    res.json(rows);
  });

  r.get('/:id', (req, res) => {
    const row = db.prepare(
      `SELECT t.*, r.number AS room_number, ru.name AS reported_by_name, au.name AS assigned_name
       FROM maintenance_tickets t
       LEFT JOIN rooms r ON r.id = t.room_id
       LEFT JOIN users ru ON ru.id = t.reported_by
       LEFT JOIN users au ON au.id = t.assigned_to
       WHERE t.id = ? AND t.property_id = ?`,
    ).get(Number(req.params.id), req.propertyId!);
    if (!row) throw notFound('Ticket not found');
    res.json(row);
  });

  r.post('/', allowRoles(...CAN.createMaintenance), (req, res) => {
    if (req.body?.set_room_ooo && !CAN.workMaintenance.includes(req.role!) && !['gm', 'owner'].includes(req.role!)) {
      // Front desk / housekeeping can flag, but only maintenance & managers take rooms out of order
      throw badRequest('Only maintenance or managers can take a room out of order — submit the ticket without OOO');
    }
    const id = createTicket(db, { id: req.user!.id, role: req.role! }, req.propertyId!, req.body);
    res.status(201).json({ id });
  });

  r.patch('/:id', allowRoles(...CAN.workMaintenance), (req, res) => {
    updateTicket(db, { id: req.user!.id, role: req.role! }, req.propertyId!, Number(req.params.id), req.body ?? {});
    res.json({ ok: true });
  });

  r.post('/:id/resolve', allowRoles(...CAN.workMaintenance), (req, res) => {
    resolveTicket(db, { id: req.user!.id, role: req.role! }, req.propertyId!, Number(req.params.id), req.body?.notes ?? '');
    res.json({ ok: true });
  });

  r.post('/:id/close', allowRoles(...CAN.workMaintenance), (req, res) => {
    closeTicket(db, { id: req.user!.id, role: req.role! }, req.propertyId!, Number(req.params.id));
    res.json({ ok: true });
  });

  return r;
}
