import { Router } from 'express';
import type { DB } from '../db.js';
import { CAN, allowRoles } from '../auth.js';
import { dayStr } from '../db.js';
import { setRoomHkStatus, setRoomOOO } from '../services.js';
import { badRequest, forbidden, notFound } from '../errors.js';

export function roomRoutes(db: DB) {
  const r = Router();

  // Full room board with live stay context
  r.get('/', (req, res) => {
    const pid = req.propertyId!;
    const today = dayStr(0);
    const rooms = db.prepare(
      `SELECT r.*, rt.name AS room_type, rt.code AS room_type_code, rt.base_rate
       FROM rooms r JOIN room_types rt ON rt.id = r.room_type_id
       WHERE r.property_id = ? ORDER BY r.number`,
    ).all(pid) as Record<string, unknown>[];

    const inHouse = db.prepare(
      `SELECT res.id, res.room_id, res.confirmation, res.check_out_date, g.first_name || ' ' || g.last_name AS guest, g.vip
       FROM reservations res JOIN guests g ON g.id = res.guest_id
       WHERE res.property_id = ? AND res.status = 'checked_in'`,
    ).all(pid) as ({ room_id: number; check_out_date: string } & Record<string, unknown>)[];

    const arrivals = db.prepare(
      `SELECT res.id, res.room_id, res.confirmation, res.check_in_date, g.first_name || ' ' || g.last_name AS guest, g.vip
       FROM reservations res JOIN guests g ON g.id = res.guest_id
       WHERE res.property_id = ? AND res.status = 'booked' AND res.check_in_date = ? AND res.room_id IS NOT NULL`,
    ).all(pid, today) as ({ room_id: number } & Record<string, unknown>)[];

    const byRoomStay = new Map(inHouse.map((s) => [s.room_id, s]));
    const byRoomArrival = new Map(arrivals.map((s) => [s.room_id, s]));
    res.json(rooms.map((room) => ({
      ...room,
      current_stay: byRoomStay.get(room.id as number) ?? null,
      arriving: byRoomArrival.get(room.id as number) ?? null,
      departing_today: (byRoomStay.get(room.id as number)?.check_out_date ?? null) === today,
    })));
  });

  r.get('/:id', (req, res) => {
    const pid = req.propertyId!;
    const room = db.prepare(
      `SELECT r.*, rt.name AS room_type, rt.base_rate FROM rooms r
       JOIN room_types rt ON rt.id = r.room_type_id WHERE r.id = ? AND r.property_id = ?`,
    ).get(Number(req.params.id), pid);
    if (!room) throw notFound('Room not found');
    const stays = db.prepare(
      `SELECT res.id, res.confirmation, res.status, res.check_in_date, res.check_out_date, g.first_name || ' ' || g.last_name AS guest
       FROM reservations res JOIN guests g ON g.id = res.guest_id
       WHERE res.property_id = ? AND res.room_id = ? AND res.status != 'cancelled'
       ORDER BY res.check_in_date DESC LIMIT 10`,
    ).all(pid, Number(req.params.id));
    const tasks = db.prepare(
      `SELECT t.*, u.name AS assigned_name FROM housekeeping_tasks t
       LEFT JOIN users u ON u.id = t.assigned_to
       WHERE t.property_id = ? AND t.room_id = ? ORDER BY t.created_at DESC LIMIT 10`,
    ).all(pid, Number(req.params.id));
    const tickets = db.prepare(
      `SELECT * FROM maintenance_tickets WHERE property_id = ? AND room_id = ? ORDER BY created_at DESC LIMIT 10`,
    ).all(pid, Number(req.params.id));
    const activity = db.prepare(
      `SELECT a.*, u.name AS user_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
       WHERE a.property_id = ? AND a.entity_type = 'room' AND a.entity_id = ? ORDER BY a.id DESC LIMIT 15`,
    ).all(pid, Number(req.params.id));
    res.json({ room, stays, tasks, tickets, activity });
  });

  r.post('/:id/hk-status', (req, res) => {
    const { hk_status } = req.body ?? {};
    const role = req.role!;
    if (!CAN.changeRoomStatus.includes(role)) throw forbidden();
    if (hk_status === 'inspected' && !CAN.inspectRoom.includes(role)) {
      throw forbidden('Only supervisors and managers can mark a room inspected');
    }
    setRoomHkStatus(db, { id: req.user!.id, role }, req.propertyId!, Number(req.params.id), hk_status);
    res.json({ ok: true });
  });

  r.post('/:id/ooo', allowRoles('owner', 'gm', 'maintenance'), (req, res) => {
    const { ooo, reason } = req.body ?? {};
    if (typeof ooo !== 'boolean') throw badRequest('ooo must be true or false');
    setRoomOOO(db, { id: req.user!.id, role: req.role! }, req.propertyId!, Number(req.params.id), ooo, reason);
    res.json({ ok: true });
  });

  return r;
}
