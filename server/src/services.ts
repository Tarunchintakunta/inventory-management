import { randomBytes } from 'node:crypto';
import type { DB } from './db.js';
import { dayStr, nowIso, tx } from './db.js';
import { logAudit } from './audit.js';
import { badRequest, conflict, forbidden, notFound } from './errors.js';
import { INVENTORY_PO_APPROVAL_LIMIT, type Role } from './auth.js';

export interface Actor {
  id: number;
  role: Role;
}

// ---------- helpers ----------

function getRoom(db: DB, propertyId: number, roomId: number) {
  const room = db.prepare('SELECT * FROM rooms WHERE id = ? AND property_id = ?').get(roomId, propertyId) as
    | Record<string, unknown>
    | undefined;
  if (!room) throw notFound('Room not found');
  return room as {
    id: number; property_id: number; number: string; hk_status: string;
    occupancy: string; ooo: number; ooo_reason: string | null; room_type_id: number; floor: number;
  };
}

function getReservation(db: DB, propertyId: number, resId: number) {
  const res = db.prepare('SELECT * FROM reservations WHERE id = ? AND property_id = ?').get(resId, propertyId) as
    | Record<string, unknown>
    | undefined;
  if (!res) throw notFound('Reservation not found');
  return res as {
    id: number; status: string; room_id: number | null; guest_id: number; room_type_id: number;
    check_in_date: string; check_out_date: string; confirmation: string; rate: number;
  };
}

// ---------- reservations ----------

export function createReservation(db: DB, actor: Actor, propertyId: number, input: {
  guest_id?: number;
  guest?: { first_name: string; last_name: string; email?: string; phone?: string; vip?: boolean };
  room_type_id: number;
  room_id?: number | null;
  check_in_date: string;
  check_out_date: string;
  adults?: number;
  children?: number;
  rate?: number;
  source?: string;
  notes?: string;
}) {
  if (!input.check_in_date || !input.check_out_date) throw badRequest('Check-in and check-out dates are required');
  if (input.check_out_date <= input.check_in_date) throw badRequest('Check-out must be after check-in');
  const rt = db.prepare('SELECT * FROM room_types WHERE id = ? AND property_id = ?').get(input.room_type_id, propertyId) as
    | { id: number; base_rate: number }
    | undefined;
  if (!rt) throw badRequest('Unknown room type');

  return tx(db, () => {
    let guestId = input.guest_id;
    if (!guestId) {
      const g = input.guest;
      if (!g?.first_name || !g?.last_name) throw badRequest('Guest name is required');
      const r = db.prepare(
        'INSERT INTO guests (first_name, last_name, email, phone, vip, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ).run(g.first_name, g.last_name, g.email ?? '', g.phone ?? '', g.vip ? 1 : 0, '', nowIso());
      guestId = Number(r.lastInsertRowid);
    }
    const confirmation = `HM-${randomBytes(3).toString('hex').toUpperCase()}`;
    const r = db.prepare(
      `INSERT INTO reservations (property_id, confirmation, guest_id, room_type_id, room_id, status,
        check_in_date, check_out_date, adults, children, rate, source, notes, created_at)
       VALUES (?, ?, ?, ?, ?, 'booked', ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      propertyId, confirmation, guestId, input.room_type_id, input.room_id ?? null,
      input.check_in_date, input.check_out_date, input.adults ?? 2, input.children ?? 0,
      input.rate ?? rt.base_rate, input.source ?? 'direct', input.notes ?? '', nowIso(),
    );
    const id = Number(r.lastInsertRowid);
    logAudit(db, {
      property_id: propertyId, user_id: actor.id, action: 'reservation.create', entity_type: 'reservation',
      entity_id: id, details: { confirmation, check_in: input.check_in_date, check_out: input.check_out_date },
    });
    return id;
  });
}

export function assignRoom(db: DB, actor: Actor, propertyId: number, resId: number, roomId: number) {
  const res = getReservation(db, propertyId, resId);
  if (res.status !== 'booked' && res.status !== 'checked_in') throw conflict(`Cannot assign a room to a ${res.status} reservation`);
  const room = getRoom(db, propertyId, roomId);
  if (room.ooo) throw conflict(`Room ${room.number} is out of order`);
  // Room must not be held by another active reservation for overlapping dates
  const clash = db.prepare(
    `SELECT id, confirmation FROM reservations
     WHERE property_id = ? AND room_id = ? AND id != ? AND status IN ('booked','checked_in')
       AND check_in_date < ? AND check_out_date > ?`,
  ).get(propertyId, roomId, resId, res.check_out_date, res.check_in_date) as { confirmation: string } | undefined;
  if (clash) throw conflict(`Room ${room.number} is already assigned to ${clash.confirmation} for those dates`);

  db.prepare('UPDATE reservations SET room_id = ? WHERE id = ?').run(roomId, resId);
  logAudit(db, {
    property_id: propertyId, user_id: actor.id, action: 'reservation.assign_room', entity_type: 'reservation',
    entity_id: resId, details: { room: room.number },
  });
}

export function checkIn(db: DB, actor: Actor, propertyId: number, resId: number, opts?: { override?: boolean; reason?: string }) {
  return tx(db, () => {
    const res = getReservation(db, propertyId, resId);
    if (res.status !== 'booked') throw conflict(`Reservation is ${res.status}, not booked`);
    if (!res.room_id) throw conflict('Assign a room before check-in');
    const room = getRoom(db, propertyId, res.room_id);
    if (room.ooo) throw conflict(`Room ${room.number} is out of order (${room.ooo_reason ?? 'no reason recorded'})`);
    if (room.occupancy !== 'vacant') throw conflict(`Room ${room.number} is still occupied`);
    if (room.hk_status === 'dirty') {
      if (!opts?.override) throw conflict(`Room ${room.number} is dirty — have housekeeping turn it, or check in with an override`);
      if (!opts.reason) throw badRequest('An override reason is required to check into a dirty room');
    }
    db.prepare("UPDATE reservations SET status = 'checked_in', checked_in_at = ? WHERE id = ?").run(nowIso(), resId);
    db.prepare("UPDATE rooms SET occupancy = 'occupied' WHERE id = ?").run(room.id);
    logAudit(db, {
      property_id: propertyId, user_id: actor.id, action: 'reservation.check_in', entity_type: 'reservation',
      entity_id: resId, details: { room: room.number, override: !!opts?.override, reason: opts?.reason },
    });
    return { room: room.number };
  });
}

export function checkOut(db: DB, actor: Actor, propertyId: number, resId: number) {
  return tx(db, () => {
    const res = getReservation(db, propertyId, resId);
    if (res.status !== 'checked_in') throw conflict(`Reservation is ${res.status}, not checked in`);
    const room = getRoom(db, propertyId, res.room_id!);
    db.prepare("UPDATE reservations SET status = 'checked_out', checked_out_at = ? WHERE id = ?").run(nowIso(), resId);
    db.prepare("UPDATE rooms SET occupancy = 'vacant', hk_status = 'dirty' WHERE id = ?").run(room.id);
    const t = db.prepare(
      `INSERT INTO housekeeping_tasks (property_id, room_id, type, status, priority, due_date, notes, created_by, created_at)
       VALUES (?, ?, 'checkout_clean', 'pending', 'high', ?, ?, ?, ?)`,
    ).run(propertyId, room.id, dayStr(0), `Departure clean after ${res.confirmation}`, actor.id, nowIso());
    logAudit(db, {
      property_id: propertyId, user_id: actor.id, action: 'reservation.check_out', entity_type: 'reservation',
      entity_id: resId, details: { room: room.number, hk_task_id: Number(t.lastInsertRowid) },
    });
    return { room: room.number, hk_task_id: Number(t.lastInsertRowid) };
  });
}

export function cancelReservation(db: DB, actor: Actor, propertyId: number, resId: number, reason?: string) {
  const res = getReservation(db, propertyId, resId);
  if (res.status !== 'booked') throw conflict(`Cannot cancel a ${res.status} reservation`);
  db.prepare("UPDATE reservations SET status = 'cancelled' WHERE id = ?").run(resId);
  logAudit(db, {
    property_id: propertyId, user_id: actor.id, action: 'reservation.cancel', entity_type: 'reservation',
    entity_id: resId, details: { reason: reason ?? '' },
  });
}

// ---------- rooms ----------

export function setRoomHkStatus(db: DB, actor: Actor, propertyId: number, roomId: number, hkStatus: string, opts?: { inspection?: boolean }) {
  if (!['dirty', 'clean', 'inspected'].includes(hkStatus)) throw badRequest('Invalid housekeeping status');
  const room = getRoom(db, propertyId, roomId);
  if (hkStatus === room.hk_status) return;
  db.prepare('UPDATE rooms SET hk_status = ? WHERE id = ?').run(hkStatus, roomId);
  logAudit(db, {
    property_id: propertyId, user_id: actor.id, action: opts?.inspection ? 'room.inspected' : 'room.hk_status',
    entity_type: 'room', entity_id: roomId, details: { room: room.number, from: room.hk_status, to: hkStatus },
  });
}

export function setRoomOOO(db: DB, actor: Actor, propertyId: number, roomId: number, ooo: boolean, reason?: string) {
  const room = getRoom(db, propertyId, roomId);
  if (ooo && room.occupancy === 'occupied') throw conflict(`Room ${room.number} is occupied — move the guest before taking it out of order`);
  if (ooo && !reason) throw badRequest('A reason is required to take a room out of order');
  return tx(db, () => {
    if (ooo) {
      db.prepare('UPDATE rooms SET ooo = 1, ooo_reason = ? WHERE id = ?').run(reason!, roomId);
    } else {
      db.prepare("UPDATE rooms SET ooo = 0, ooo_reason = NULL, hk_status = 'dirty' WHERE id = ?").run(roomId);
      db.prepare(
        `INSERT INTO housekeeping_tasks (property_id, room_id, type, status, priority, due_date, notes, created_by, created_at)
         VALUES (?, ?, 'deep_clean', 'pending', 'high', ?, 'Post-maintenance clean before returning to service', ?, ?)`,
      ).run(propertyId, roomId, dayStr(0), actor.id, nowIso());
    }
    logAudit(db, {
      property_id: propertyId, user_id: actor.id, action: ooo ? 'room.out_of_order' : 'room.return_to_service',
      entity_type: 'room', entity_id: roomId, details: { room: room.number, reason: reason ?? '' },
    });
  });
}

// ---------- housekeeping ----------

function getTask(db: DB, propertyId: number, taskId: number) {
  const t = db.prepare('SELECT * FROM housekeeping_tasks WHERE id = ? AND property_id = ?').get(taskId, propertyId) as
    | Record<string, unknown>
    | undefined;
  if (!t) throw notFound('Housekeeping task not found');
  return t as {
    id: number; room_id: number; status: string; assigned_to: number | null; type: string; started_at: string | null;
  };
}

export function createHkTask(db: DB, actor: Actor, propertyId: number, input: {
  room_id: number; type?: string; priority?: string; assigned_to?: number | null; due_date?: string; notes?: string;
}) {
  const room = getRoom(db, propertyId, input.room_id);
  const r = db.prepare(
    `INSERT INTO housekeeping_tasks (property_id, room_id, type, status, priority, assigned_to, due_date, notes, created_by, created_at)
     VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?)`,
  ).run(
    propertyId, input.room_id, input.type ?? 'checkout_clean', input.priority ?? 'normal',
    input.assigned_to ?? null, input.due_date ?? dayStr(0), input.notes ?? '', actor.id, nowIso(),
  );
  const id = Number(r.lastInsertRowid);
  logAudit(db, {
    property_id: propertyId, user_id: actor.id, action: 'hk.task_create', entity_type: 'hk_task', entity_id: id,
    details: { room: room.number, type: input.type ?? 'checkout_clean' },
  });
  return id;
}

export function assignHkTask(db: DB, actor: Actor, propertyId: number, taskId: number, userId: number | null) {
  const t = getTask(db, propertyId, taskId);
  if (['done', 'inspected', 'cancelled'].includes(t.status)) throw conflict('Task is already finished');
  db.prepare('UPDATE housekeeping_tasks SET assigned_to = ? WHERE id = ?').run(userId, taskId);
  logAudit(db, {
    property_id: propertyId, user_id: actor.id, action: 'hk.task_assign', entity_type: 'hk_task', entity_id: taskId,
    details: { assigned_to: userId },
  });
}

export function startHkTask(db: DB, actor: Actor, propertyId: number, taskId: number) {
  const t = getTask(db, propertyId, taskId);
  if (actor.role === 'attendant' && t.assigned_to !== actor.id) throw forbidden('This task is assigned to someone else');
  if (t.status !== 'pending' && t.status !== 'failed') throw conflict(`Task is ${t.status}`);
  db.prepare("UPDATE housekeeping_tasks SET status = 'in_progress', started_at = ?, assigned_to = COALESCE(assigned_to, ?) WHERE id = ?")
    .run(nowIso(), actor.id, taskId);
  logAudit(db, { property_id: propertyId, user_id: actor.id, action: 'hk.task_start', entity_type: 'hk_task', entity_id: taskId });
}

export function completeHkTask(db: DB, actor: Actor, propertyId: number, taskId: number, notes?: string) {
  return tx(db, () => {
    const t = getTask(db, propertyId, taskId);
    if (actor.role === 'attendant' && t.assigned_to !== actor.id) throw forbidden('This task is assigned to someone else');
    if (t.status !== 'in_progress' && t.status !== 'pending') throw conflict(`Task is ${t.status}`);
    const room = getRoom(db, propertyId, t.room_id);
    db.prepare(
      `UPDATE housekeeping_tasks SET status = 'done', completed_at = ?, started_at = COALESCE(started_at, ?),
        notes = CASE WHEN ? != '' THEN notes || CASE WHEN notes = '' THEN '' ELSE ' — ' END || ? ELSE notes END
       WHERE id = ?`,
    ).run(nowIso(), nowIso(), notes ?? '', notes ?? '', taskId);
    db.prepare("UPDATE rooms SET hk_status = 'clean' WHERE id = ?").run(t.room_id);
    logAudit(db, {
      property_id: propertyId, user_id: actor.id, action: 'hk.task_complete', entity_type: 'hk_task', entity_id: taskId,
      details: { room: room.number },
    });
  });
}

export function inspectHkTask(db: DB, actor: Actor, propertyId: number, taskId: number, passed: boolean, notes?: string) {
  return tx(db, () => {
    const t = getTask(db, propertyId, taskId);
    if (t.status !== 'done') throw conflict('Only completed tasks can be inspected');
    const room = getRoom(db, propertyId, t.room_id);
    db.prepare(
      `UPDATE housekeeping_tasks SET status = ?, inspected_by = ?, inspected_at = ?, inspection_status = ?, inspection_notes = ? WHERE id = ?`,
    ).run(passed ? 'inspected' : 'failed', actor.id, nowIso(), passed ? 'passed' : 'failed', notes ?? '', taskId);
    if (passed) {
      db.prepare("UPDATE rooms SET hk_status = 'inspected' WHERE id = ?").run(t.room_id);
    } else {
      db.prepare("UPDATE rooms SET hk_status = 'dirty' WHERE id = ?").run(t.room_id);
      db.prepare(
        `INSERT INTO housekeeping_tasks (property_id, room_id, type, status, priority, assigned_to, due_date, notes, created_by, created_at)
         VALUES (?, ?, 'recheck', 'pending', 'high', ?, ?, ?, ?, ?)`,
      ).run(propertyId, t.room_id, t.assigned_to, dayStr(0), `Failed inspection: ${notes ?? 'see supervisor'}`, actor.id, nowIso());
    }
    logAudit(db, {
      property_id: propertyId, user_id: actor.id, action: passed ? 'hk.inspection_pass' : 'hk.inspection_fail',
      entity_type: 'hk_task', entity_id: taskId, details: { room: room.number, notes: notes ?? '' },
    });
  });
}

// ---------- maintenance ----------

function getTicket(db: DB, propertyId: number, id: number) {
  const t = db.prepare('SELECT * FROM maintenance_tickets WHERE id = ? AND property_id = ?').get(id, propertyId) as
    | Record<string, unknown>
    | undefined;
  if (!t) throw notFound('Maintenance ticket not found');
  return t as { id: number; status: string; room_id: number | null; set_room_ooo: number; title: string };
}

export function createTicket(db: DB, actor: Actor, propertyId: number, input: {
  title: string; description?: string; room_id?: number | null; location?: string;
  category?: string; priority?: string; set_room_ooo?: boolean; assigned_to?: number | null;
}) {
  if (!input.title?.trim()) throw badRequest('A title is required');
  return tx(db, () => {
    let roomNumber: string | null = null;
    if (input.room_id) {
      const room = getRoom(db, propertyId, input.room_id);
      roomNumber = room.number;
      if (input.set_room_ooo) {
        if (room.occupancy === 'occupied') throw conflict(`Room ${room.number} is occupied — move the guest before taking it out of order`);
        db.prepare('UPDATE rooms SET ooo = 1, ooo_reason = ? WHERE id = ?').run(input.title, input.room_id);
      }
    }
    const r = db.prepare(
      `INSERT INTO maintenance_tickets (property_id, room_id, location, title, description, category, priority, status, set_room_ooo, reported_by, assigned_to, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)`,
    ).run(
      propertyId, input.room_id ?? null, input.location ?? (roomNumber ? `Room ${roomNumber}` : ''),
      input.title, input.description ?? '', input.category ?? 'general', input.priority ?? 'medium',
      input.set_room_ooo ? 1 : 0, actor.id, input.assigned_to ?? null, nowIso(),
    );
    const id = Number(r.lastInsertRowid);
    logAudit(db, {
      property_id: propertyId, user_id: actor.id, action: 'maintenance.create', entity_type: 'ticket', entity_id: id,
      details: { title: input.title, room: roomNumber, ooo: !!input.set_room_ooo, priority: input.priority ?? 'medium' },
    });
    return id;
  });
}

export function updateTicket(db: DB, actor: Actor, propertyId: number, id: number, patch: {
  status?: string; priority?: string; assigned_to?: number | null; category?: string;
}) {
  const t = getTicket(db, propertyId, id);
  if (['resolved', 'closed'].includes(t.status) && patch.status && !['closed'].includes(patch.status)) {
    throw conflict('Resolved tickets can only be closed');
  }
  if (patch.status && !['open', 'in_progress', 'on_hold'].includes(patch.status)) {
    throw badRequest('Use the resolve/close actions for terminal states');
  }
  const sets: string[] = [];
  const vals: unknown[] = [];
  for (const key of ['status', 'priority', 'category'] as const) {
    if (patch[key] !== undefined) { sets.push(`${key} = ?`); vals.push(patch[key]); }
  }
  if (patch.assigned_to !== undefined) { sets.push('assigned_to = ?'); vals.push(patch.assigned_to); }
  if (!sets.length) return;
  vals.push(id);
  db.prepare(`UPDATE maintenance_tickets SET ${sets.join(', ')} WHERE id = ?`).run(...(vals as never[]));
  logAudit(db, {
    property_id: propertyId, user_id: actor.id, action: 'maintenance.update', entity_type: 'ticket', entity_id: id,
    details: patch as Record<string, unknown>,
  });
}

export function resolveTicket(db: DB, actor: Actor, propertyId: number, id: number, notes: string) {
  if (!notes?.trim()) throw badRequest('Resolution notes are required');
  return tx(db, () => {
    const t = getTicket(db, propertyId, id);
    if (!['open', 'in_progress', 'on_hold'].includes(t.status)) throw conflict(`Ticket is already ${t.status}`);
    db.prepare("UPDATE maintenance_tickets SET status = 'resolved', resolved_at = ?, resolution_notes = ? WHERE id = ?")
      .run(nowIso(), notes, id);
    let returnedRoom: string | null = null;
    if (t.room_id && t.set_room_ooo) {
      const room = getRoom(db, propertyId, t.room_id);
      if (room.ooo) {
        db.prepare("UPDATE rooms SET ooo = 0, ooo_reason = NULL, hk_status = 'dirty' WHERE id = ?").run(t.room_id);
        db.prepare(
          `INSERT INTO housekeeping_tasks (property_id, room_id, type, status, priority, due_date, notes, created_by, created_at)
           VALUES (?, ?, 'deep_clean', 'pending', 'high', ?, ?, ?, ?)`,
        ).run(propertyId, t.room_id, dayStr(0), `Post-maintenance clean (${t.title})`, actor.id, nowIso());
        returnedRoom = room.number;
      }
    }
    logAudit(db, {
      property_id: propertyId, user_id: actor.id, action: 'maintenance.resolve', entity_type: 'ticket', entity_id: id,
      details: { notes, returned_room: returnedRoom },
    });
  });
}

export function closeTicket(db: DB, actor: Actor, propertyId: number, id: number) {
  const t = getTicket(db, propertyId, id);
  if (t.status !== 'resolved') throw conflict('Only resolved tickets can be closed');
  db.prepare("UPDATE maintenance_tickets SET status = 'closed', closed_at = ? WHERE id = ?").run(nowIso(), id);
  logAudit(db, { property_id: propertyId, user_id: actor.id, action: 'maintenance.close', entity_type: 'ticket', entity_id: id });
}

// ---------- inventory ----------

function getItem(db: DB, propertyId: number, itemId: number) {
  const item = db.prepare('SELECT * FROM items WHERE id = ? AND property_id = ?').get(itemId, propertyId) as
    | Record<string, unknown>
    | undefined;
  if (!item) throw notFound('Item not found');
  return item as { id: number; name: string; cost_per_unit: number; unit: string };
}

function getLocation(db: DB, propertyId: number, locId: number) {
  const loc = db.prepare('SELECT * FROM storage_locations WHERE id = ? AND property_id = ?').get(locId, propertyId) as
    | { id: number; name: string }
    | undefined;
  if (!loc) throw notFound('Storage location not found');
  return loc;
}

export function stockAt(db: DB, itemId: number, locationId: number): number {
  const row = db.prepare('SELECT qty FROM stock_levels WHERE item_id = ? AND location_id = ?').get(itemId, locationId) as
    | { qty: number }
    | undefined;
  return row?.qty ?? 0;
}

export function onHand(db: DB, itemId: number): number {
  const row = db.prepare('SELECT COALESCE(SUM(qty), 0) AS total FROM stock_levels WHERE item_id = ?').get(itemId) as { total: number };
  return row.total;
}

function applyStockDelta(db: DB, itemId: number, locationId: number, delta: number) {
  db.prepare(
    `INSERT INTO stock_levels (item_id, location_id, qty) VALUES (?, ?, ?)
     ON CONFLICT(item_id, location_id) DO UPDATE SET qty = qty + excluded.qty`,
  ).run(itemId, locationId, delta);
}

export function recordMovement(db: DB, actor: Actor, propertyId: number, input: {
  item_id: number; location_id: number; type: string; qty: number;
  unit_cost?: number; reason?: string; ref_type?: string; ref_id?: number;
}): number {
  const { type } = input;
  if (!['receive', 'consume', 'waste', 'adjust', 'count'].includes(type)) throw badRequest('Invalid movement type (transfer has its own endpoint)');
  const item = getItem(db, propertyId, input.item_id);
  const loc = getLocation(db, propertyId, input.location_id);
  if (type !== 'adjust' && type !== 'count' && !(input.qty > 0)) throw badRequest('Quantity must be positive');

  return tx(db, () => {
    const current = stockAt(db, input.item_id, input.location_id);
    let delta: number;
    switch (type) {
      case 'receive': delta = input.qty; break;
      case 'consume':
      case 'waste':
        delta = -input.qty;
        if (current + delta < 0) throw conflict(`Only ${current} ${item.unit} of ${item.name} on hand at ${loc.name}`);
        break;
      case 'adjust':
        if (!input.reason?.trim()) throw badRequest('A reason is required for stock adjustments');
        delta = input.qty;
        if (delta === 0) throw badRequest('Adjustment cannot be zero');
        if (current + delta < 0) throw conflict(`Adjustment would take ${item.name} below zero at ${loc.name}`);
        break;
      case 'count': {
        if (input.qty < 0) throw badRequest('Counted quantity cannot be negative');
        delta = input.qty - current;
        break;
      }
      default: throw badRequest('Invalid movement type');
    }
    const r = db.prepare(
      `INSERT INTO stock_movements (property_id, item_id, location_id, delta, type, unit_cost, reason, ref_type, ref_id, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      propertyId, input.item_id, input.location_id, delta, type,
      input.unit_cost ?? item.cost_per_unit, input.reason ?? '', input.ref_type ?? 'manual', input.ref_id ?? null,
      actor.id, nowIso(),
    );
    applyStockDelta(db, input.item_id, input.location_id, delta);
    logAudit(db, {
      property_id: propertyId, user_id: actor.id, action: `inventory.${type}`, entity_type: 'item', entity_id: input.item_id,
      details: { item: item.name, location: loc.name, delta, reason: input.reason ?? '' },
    });
    return Number(r.lastInsertRowid);
  });
}

export function transferStock(db: DB, actor: Actor, propertyId: number, input: {
  item_id: number; from_location_id: number; to_location_id: number; qty: number; reason?: string; ref_type?: string; ref_id?: number;
}) {
  if (!(input.qty > 0)) throw badRequest('Quantity must be positive');
  if (input.from_location_id === input.to_location_id) throw badRequest('Pick two different locations');
  const item = getItem(db, propertyId, input.item_id);
  const from = getLocation(db, propertyId, input.from_location_id);
  const to = getLocation(db, propertyId, input.to_location_id);

  return tx(db, () => {
    const available = stockAt(db, input.item_id, input.from_location_id);
    if (available < input.qty) throw conflict(`Only ${available} ${item.unit} of ${item.name} at ${from.name}`);
    const group = randomBytes(6).toString('hex');
    const stmt = db.prepare(
      `INSERT INTO stock_movements (property_id, item_id, location_id, delta, type, unit_cost, reason, ref_type, ref_id, transfer_group, created_by, created_at)
       VALUES (?, ?, ?, ?, 'transfer', ?, ?, ?, ?, ?, ?, ?)`,
    );
    stmt.run(propertyId, input.item_id, input.from_location_id, -input.qty, item.cost_per_unit, input.reason ?? '', input.ref_type ?? 'manual', input.ref_id ?? null, group, actor.id, nowIso());
    stmt.run(propertyId, input.item_id, input.to_location_id, input.qty, item.cost_per_unit, input.reason ?? '', input.ref_type ?? 'manual', input.ref_id ?? null, group, actor.id, nowIso());
    applyStockDelta(db, input.item_id, input.from_location_id, -input.qty);
    applyStockDelta(db, input.item_id, input.to_location_id, input.qty);
    logAudit(db, {
      property_id: propertyId, user_id: actor.id, action: 'inventory.transfer', entity_type: 'item', entity_id: input.item_id,
      details: { item: item.name, from: from.name, to: to.name, qty: input.qty },
    });
  });
}

// ---------- purchasing ----------

function getPO(db: DB, propertyId: number, id: number) {
  const po = db.prepare('SELECT * FROM purchase_orders WHERE id = ? AND property_id = ?').get(id, propertyId) as
    | Record<string, unknown>
    | undefined;
  if (!po) throw notFound('Purchase order not found');
  return po as { id: number; status: string; po_number: string; vendor_id: number };
}

export function poTotal(db: DB, poId: number): number {
  const row = db.prepare('SELECT COALESCE(SUM(qty * unit_cost), 0) AS total FROM po_lines WHERE po_id = ?').get(poId) as { total: number };
  return Math.round(row.total * 100) / 100;
}

export function createPO(db: DB, actor: Actor, propertyId: number, input: {
  vendor_id: number; notes?: string; expected_date?: string;
  lines: { item_id: number; qty: number; unit_cost?: number }[];
}): number {
  if (!input.lines?.length) throw badRequest('A purchase order needs at least one line');
  const vendor = db.prepare('SELECT * FROM vendors WHERE id = ? AND property_id = ?').get(input.vendor_id, propertyId) as
    | { id: number; name: string }
    | undefined;
  if (!vendor) throw badRequest('Unknown vendor');

  return tx(db, () => {
    const r = db.prepare(
      `INSERT INTO purchase_orders (property_id, vendor_id, po_number, status, notes, expected_date, created_by, created_at)
       VALUES (?, ?, ?, 'draft', ?, ?, ?, ?)`,
    ).run(propertyId, input.vendor_id, `TMP-${randomBytes(4).toString('hex')}`, input.notes ?? '', input.expected_date ?? null, actor.id, nowIso());
    const id = Number(r.lastInsertRowid);
    db.prepare('UPDATE purchase_orders SET po_number = ? WHERE id = ?').run(`PO-${String(id).padStart(4, '0')}`, id);
    for (const line of input.lines) {
      if (!(line.qty > 0)) throw badRequest('Line quantities must be positive');
      const item = getItem(db, propertyId, line.item_id);
      db.prepare('INSERT INTO po_lines (po_id, item_id, qty, unit_cost) VALUES (?, ?, ?, ?)')
        .run(id, line.item_id, line.qty, line.unit_cost ?? item.cost_per_unit);
    }
    logAudit(db, {
      property_id: propertyId, user_id: actor.id, action: 'po.create', entity_type: 'po', entity_id: id,
      details: { vendor: vendor.name, lines: input.lines.length, total: poTotal(db, id) },
    });
    return id;
  });
}

export function submitPO(db: DB, actor: Actor, propertyId: number, id: number) {
  const po = getPO(db, propertyId, id);
  if (po.status !== 'draft') throw conflict(`PO is ${po.status}`);
  db.prepare("UPDATE purchase_orders SET status = 'submitted', submitted_at = ? WHERE id = ?").run(nowIso(), id);
  logAudit(db, { property_id: propertyId, user_id: actor.id, action: 'po.submit', entity_type: 'po', entity_id: id, details: { po: po.po_number } });
}

export function approvePO(db: DB, actor: Actor, propertyId: number, id: number) {
  const po = getPO(db, propertyId, id);
  if (po.status !== 'submitted') throw conflict(`PO is ${po.status}, not awaiting approval`);
  const total = poTotal(db, id);
  if (actor.role === 'inventory' && total > INVENTORY_PO_APPROVAL_LIMIT) {
    throw forbidden(`POs over $${INVENTORY_PO_APPROVAL_LIMIT} need GM, owner, or finance approval (this one is $${total.toFixed(2)})`);
  }
  db.prepare("UPDATE purchase_orders SET status = 'approved', approved_by = ?, approved_at = ? WHERE id = ?").run(actor.id, nowIso(), id);
  logAudit(db, { property_id: propertyId, user_id: actor.id, action: 'po.approve', entity_type: 'po', entity_id: id, details: { po: po.po_number, total } });
}

export function cancelPO(db: DB, actor: Actor, propertyId: number, id: number) {
  const po = getPO(db, propertyId, id);
  if (!['draft', 'submitted'].includes(po.status)) throw conflict(`Cannot cancel a ${po.status} PO`);
  db.prepare("UPDATE purchase_orders SET status = 'cancelled' WHERE id = ?").run(id);
  logAudit(db, { property_id: propertyId, user_id: actor.id, action: 'po.cancel', entity_type: 'po', entity_id: id, details: { po: po.po_number } });
}

export function receivePO(db: DB, actor: Actor, propertyId: number, id: number, input: {
  location_id: number;
  lines: { line_id: number; qty: number }[];
}) {
  if (!input.lines?.length) throw badRequest('Nothing to receive');
  return tx(db, () => {
    const po = getPO(db, propertyId, id);
    if (!['approved', 'partially_received'].includes(po.status)) throw conflict(`PO is ${po.status} — approve it before receiving`);
    getLocation(db, propertyId, input.location_id);
    for (const rec of input.lines) {
      if (!(rec.qty > 0)) continue;
      const line = db.prepare('SELECT * FROM po_lines WHERE id = ? AND po_id = ?').get(rec.line_id, id) as
        | { id: number; item_id: number; qty: number; unit_cost: number; received_qty: number }
        | undefined;
      if (!line) throw badRequest(`Line ${rec.line_id} is not on this PO`);
      if (line.received_qty + rec.qty > line.qty) {
        throw conflict(`Line would be over-received (${line.received_qty + rec.qty} of ${line.qty} ordered)`);
      }
      db.prepare('UPDATE po_lines SET received_qty = received_qty + ? WHERE id = ?').run(rec.qty, rec.line_id);
      const item = getItem(db, propertyId, line.item_id);
      db.prepare(
        `INSERT INTO stock_movements (property_id, item_id, location_id, delta, type, unit_cost, reason, ref_type, ref_id, created_by, created_at)
         VALUES (?, ?, ?, ?, 'receive', ?, ?, 'po', ?, ?, ?)`,
      ).run(propertyId, line.item_id, input.location_id, rec.qty, line.unit_cost, `Received against ${po.po_number}`, id, actor.id, nowIso());
      applyStockDelta(db, line.item_id, input.location_id, rec.qty);
      void item;
    }
    const open = db.prepare('SELECT COUNT(*) AS n FROM po_lines WHERE po_id = ? AND received_qty < qty').get(id) as { n: number };
    const newStatus = open.n === 0 ? 'received' : 'partially_received';
    db.prepare('UPDATE purchase_orders SET status = ?, received_at = CASE WHEN ? = \'received\' THEN ? ELSE received_at END WHERE id = ?')
      .run(newStatus, newStatus, nowIso(), id);
    logAudit(db, {
      property_id: propertyId, user_id: actor.id, action: 'po.receive', entity_type: 'po', entity_id: id,
      details: { po: po.po_number, status: newStatus, lines: input.lines.length },
    });
    return { status: newStatus };
  });
}

// ---------- requisitions ----------

function getReq(db: DB, propertyId: number, id: number) {
  const rq = db.prepare('SELECT * FROM requisitions WHERE id = ? AND property_id = ?').get(id, propertyId) as
    | Record<string, unknown>
    | undefined;
  if (!rq) throw notFound('Requisition not found');
  return rq as { id: number; status: string; department: string };
}

export function createRequisition(db: DB, actor: Actor, propertyId: number, input: {
  department: string; needed_by?: string; notes?: string;
  lines: { item_id: number; qty: number; notes?: string }[];
}): number {
  if (!input.department?.trim()) throw badRequest('Department is required');
  if (!input.lines?.length) throw badRequest('A requisition needs at least one line');
  return tx(db, () => {
    const r = db.prepare(
      `INSERT INTO requisitions (property_id, department, status, needed_by, notes, requested_by, created_at)
       VALUES (?, ?, 'pending', ?, ?, ?, ?)`,
    ).run(propertyId, input.department, input.needed_by ?? null, input.notes ?? '', actor.id, nowIso());
    const id = Number(r.lastInsertRowid);
    for (const line of input.lines) {
      if (!(line.qty > 0)) throw badRequest('Line quantities must be positive');
      getItem(db, propertyId, line.item_id);
      db.prepare('INSERT INTO requisition_lines (requisition_id, item_id, qty, notes) VALUES (?, ?, ?, ?)')
        .run(id, line.item_id, line.qty, line.notes ?? '');
    }
    logAudit(db, {
      property_id: propertyId, user_id: actor.id, action: 'requisition.create', entity_type: 'requisition', entity_id: id,
      details: { department: input.department, lines: input.lines.length },
    });
    return id;
  });
}

export function decideRequisition(db: DB, actor: Actor, propertyId: number, id: number, approve: boolean, notes?: string) {
  const rq = getReq(db, propertyId, id);
  if (rq.status !== 'pending') throw conflict(`Requisition is already ${rq.status}`);
  db.prepare('UPDATE requisitions SET status = ?, decided_by = ?, decided_at = ? WHERE id = ?')
    .run(approve ? 'approved' : 'rejected', actor.id, nowIso(), id);
  logAudit(db, {
    property_id: propertyId, user_id: actor.id, action: approve ? 'requisition.approve' : 'requisition.reject',
    entity_type: 'requisition', entity_id: id, details: { notes: notes ?? '' },
  });
}

export function fulfillRequisition(db: DB, actor: Actor, propertyId: number, id: number, input: {
  from_location_id: number; to_location_id: number;
}) {
  return tx(db, () => {
    const rq = getReq(db, propertyId, id);
    if (rq.status !== 'approved') throw conflict(`Requisition is ${rq.status} — approve it first`);
    const lines = db.prepare('SELECT * FROM requisition_lines WHERE requisition_id = ?').all(id) as
      { item_id: number; qty: number }[];
    for (const line of lines) {
      transferStock(db, actor, propertyId, {
        item_id: line.item_id, from_location_id: input.from_location_id, to_location_id: input.to_location_id,
        qty: line.qty, reason: `Requisition #${id} (${rq.department})`, ref_type: 'requisition', ref_id: id,
      });
    }
    db.prepare("UPDATE requisitions SET status = 'fulfilled' WHERE id = ?").run(id);
    logAudit(db, { property_id: propertyId, user_id: actor.id, action: 'requisition.fulfill', entity_type: 'requisition', entity_id: id });
  });
}

export function convertRequisitionToPO(db: DB, actor: Actor, propertyId: number, id: number, vendorId: number): number {
  return tx(db, () => {
    const rq = getReq(db, propertyId, id);
    if (rq.status !== 'approved') throw conflict(`Requisition is ${rq.status} — approve it first`);
    const lines = db.prepare('SELECT * FROM requisition_lines WHERE requisition_id = ?').all(id) as
      { item_id: number; qty: number }[];
    const poId = createPO(db, actor, propertyId, {
      vendor_id: vendorId,
      notes: `From requisition #${id} (${rq.department})`,
      lines: lines.map((l) => ({ item_id: l.item_id, qty: l.qty })),
    });
    db.prepare("UPDATE requisitions SET status = 'converted', po_id = ? WHERE id = ?").run(poId, id);
    logAudit(db, {
      property_id: propertyId, user_id: actor.id, action: 'requisition.convert', entity_type: 'requisition', entity_id: id,
      details: { po_id: poId },
    });
    return poId;
  });
}
