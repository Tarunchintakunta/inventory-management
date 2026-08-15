import { Router } from 'express';
import type { DB } from '../db.js';
import { CAN, allowRoles } from '../auth.js';
import { dayStr } from '../db.js';
import {
  assignRoom, cancelReservation, checkIn, checkOut, createReservation,
} from '../services.js';
import { notFound } from '../errors.js';

const RES_SELECT = `
  SELECT res.*, g.first_name || ' ' || g.last_name AS guest, g.email AS guest_email, g.phone AS guest_phone, g.vip,
         rt.name AS room_type, r.number AS room_number
  FROM reservations res
  JOIN guests g ON g.id = res.guest_id
  JOIN room_types rt ON rt.id = res.room_type_id
  LEFT JOIN rooms r ON r.id = res.room_id`;

export function reservationRoutes(db: DB) {
  const r = Router();

  r.get('/', (req, res) => {
    const pid = req.propertyId!;
    const today = dayStr(0);
    const view = String(req.query.view ?? 'all');
    const q = String(req.query.q ?? '').trim();
    let where = 'res.property_id = ?';
    const params: unknown[] = [pid];
    if (view === 'arrivals') { where += " AND res.check_in_date = ? AND res.status IN ('booked','checked_in')"; params.push(today); }
    else if (view === 'departures') { where += " AND res.check_out_date = ? AND res.status IN ('checked_in','checked_out')"; params.push(today); }
    else if (view === 'in_house') { where += " AND res.status = 'checked_in'"; }
    else if (view === 'upcoming') { where += " AND res.status = 'booked' AND res.check_in_date >= ?"; params.push(today); }
    if (q) {
      where += " AND (g.first_name || ' ' || g.last_name LIKE ? OR res.confirmation LIKE ?)";
      params.push(`%${q}%`, `%${q}%`);
    }
    const rows = db.prepare(`${RES_SELECT} WHERE ${where} ORDER BY res.check_in_date, res.id LIMIT 300`).all(...(params as never[]));
    res.json(rows);
  });

  r.get('/:id', (req, res) => {
    const row = db.prepare(`${RES_SELECT} WHERE res.id = ? AND res.property_id = ?`).get(Number(req.params.id), req.propertyId!);
    if (!row) throw notFound('Reservation not found');
    res.json(row);
  });

  r.post('/', allowRoles(...CAN.manageReservations), (req, res) => {
    const id = createReservation(db, { id: req.user!.id, role: req.role! }, req.propertyId!, req.body);
    const row = db.prepare(`${RES_SELECT} WHERE res.id = ?`).get(id);
    res.status(201).json(row);
  });

  r.post('/:id/assign-room', allowRoles(...CAN.manageReservations), (req, res) => {
    assignRoom(db, { id: req.user!.id, role: req.role! }, req.propertyId!, Number(req.params.id), Number(req.body?.room_id));
    res.json({ ok: true });
  });

  r.post('/:id/check-in', allowRoles(...CAN.manageReservations), (req, res) => {
    const out = checkIn(db, { id: req.user!.id, role: req.role! }, req.propertyId!, Number(req.params.id), {
      override: !!req.body?.override, reason: req.body?.reason,
    });
    res.json({ ok: true, ...out });
  });

  r.post('/:id/check-out', allowRoles(...CAN.manageReservations), (req, res) => {
    const out = checkOut(db, { id: req.user!.id, role: req.role! }, req.propertyId!, Number(req.params.id));
    res.json({ ok: true, ...out });
  });

  r.post('/:id/cancel', allowRoles(...CAN.manageReservations), (req, res) => {
    cancelReservation(db, { id: req.user!.id, role: req.role! }, req.propertyId!, Number(req.params.id), req.body?.reason);
    res.json({ ok: true });
  });

  // Rooms assignable for a reservation: right property, no clash, in service
  r.get('/:id/assignable-rooms', allowRoles(...CAN.manageReservations), (req, res) => {
    const pid = req.propertyId!;
    const resv = db.prepare('SELECT * FROM reservations WHERE id = ? AND property_id = ?').get(Number(req.params.id), pid) as
      | { room_type_id: number; check_in_date: string; check_out_date: string; id: number }
      | undefined;
    if (!resv) throw notFound('Reservation not found');
    const rooms = db.prepare(
      `SELECT r.id, r.number, r.floor, r.hk_status, r.occupancy, r.ooo, rt.name AS room_type, rt.id AS room_type_id
       FROM rooms r JOIN room_types rt ON rt.id = r.room_type_id
       WHERE r.property_id = ? AND r.ooo = 0
         AND r.id NOT IN (
           SELECT room_id FROM reservations
           WHERE property_id = ? AND room_id IS NOT NULL AND id != ? AND status IN ('booked','checked_in')
             AND check_in_date < ? AND check_out_date > ?
         )
       ORDER BY (rt.id = ?) DESC, r.number`,
    ).all(pid, pid, resv.id, resv.check_out_date, resv.check_in_date, resv.room_type_id);
    res.json(rooms);
  });

  return r;
}
