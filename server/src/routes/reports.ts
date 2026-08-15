import { Router } from 'express';
import type { DB } from '../db.js';
import { CAN, allowRoles } from '../auth.js';
import { dayStr } from '../db.js';

export function reportRoutes(db: DB) {
  const r = Router();

  // Dashboard overview — available to every property member; content is role-neutral operational data
  r.get('/overview', (req, res) => {
    const pid = req.propertyId!;
    const today = dayStr(0);

    // Mutually exclusive rack states (occupancy wins over cleanliness, OOO wins over both)
    const roomStats = db.prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN ooo = 0 AND occupancy = 'occupied' THEN 1 ELSE 0 END) AS occupied,
         SUM(CASE WHEN ooo = 1 THEN 1 ELSE 0 END) AS ooo,
         SUM(CASE WHEN ooo = 0 AND occupancy = 'vacant' AND hk_status = 'inspected' THEN 1 ELSE 0 END) AS ready,
         SUM(CASE WHEN ooo = 0 AND occupancy = 'vacant' AND hk_status = 'clean' THEN 1 ELSE 0 END) AS clean,
         SUM(CASE WHEN ooo = 0 AND occupancy = 'vacant' AND hk_status = 'dirty' THEN 1 ELSE 0 END) AS dirty,
         SUM(CASE WHEN ooo = 0 AND hk_status = 'dirty' THEN 1 ELSE 0 END) AS dirty_queue
       FROM rooms WHERE property_id = ?`,
    ).get(pid) as Record<string, number>;

    const arrivals = db.prepare(
      `SELECT res.id, res.confirmation, res.status, res.check_in_date, res.check_out_date, res.room_id,
              g.first_name || ' ' || g.last_name AS guest, g.vip, rt.name AS room_type, rm.number AS room_number,
              rm.hk_status AS room_hk_status, rm.ooo AS room_ooo
       FROM reservations res
       JOIN guests g ON g.id = res.guest_id
       JOIN room_types rt ON rt.id = res.room_type_id
       LEFT JOIN rooms rm ON rm.id = res.room_id
       WHERE res.property_id = ? AND res.check_in_date = ? AND res.status IN ('booked','checked_in')
       ORDER BY res.status DESC, g.last_name`,
    ).all(pid, today);

    const departures = db.prepare(
      `SELECT res.id, res.confirmation, res.status, res.check_out_date,
              g.first_name || ' ' || g.last_name AS guest, rm.number AS room_number
       FROM reservations res
       JOIN guests g ON g.id = res.guest_id
       LEFT JOIN rooms rm ON rm.id = res.room_id
       WHERE res.property_id = ? AND res.check_out_date = ? AND res.status IN ('checked_in','checked_out')
       ORDER BY res.status, g.last_name`,
    ).all(pid, today);

    const hk = db.prepare(
      `SELECT
         SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
         SUM(CASE WHEN status = 'in_progress' THEN 1 ELSE 0 END) AS in_progress,
         SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS awaiting_inspection,
         SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
         SUM(CASE WHEN status = 'inspected' AND date(inspected_at) = ? THEN 1 ELSE 0 END) AS inspected_today
       FROM housekeeping_tasks WHERE property_id = ? AND (status IN ('pending','in_progress','done','failed') OR date(inspected_at) = ?)`,
    ).get(today, pid, today) as Record<string, number>;

    const maint = db.prepare(
      `SELECT
         SUM(CASE WHEN status IN ('open','in_progress','on_hold') THEN 1 ELSE 0 END) AS open,
         SUM(CASE WHEN status IN ('open','in_progress','on_hold') AND priority = 'urgent' THEN 1 ELSE 0 END) AS urgent
       FROM maintenance_tickets WHERE property_id = ?`,
    ).get(pid) as Record<string, number>;

    const urgentTickets = db.prepare(
      `SELECT t.id, t.title, t.priority, t.status, r.number AS room_number
       FROM maintenance_tickets t LEFT JOIN rooms r ON r.id = t.room_id
       WHERE t.property_id = ? AND t.status IN ('open','in_progress','on_hold') AND t.priority IN ('urgent','high')
       ORDER BY CASE t.priority WHEN 'urgent' THEN 0 ELSE 1 END, t.id DESC LIMIT 5`,
    ).all(pid);

    const lowStock = db.prepare(
      `SELECT i.id, i.name, i.unit, i.reorder_point, i.par_level,
              COALESCE((SELECT SUM(qty) FROM stock_levels sl WHERE sl.item_id = i.id), 0) AS on_hand
       FROM items i WHERE i.property_id = ? AND i.active = 1
         AND COALESCE((SELECT SUM(qty) FROM stock_levels sl WHERE sl.item_id = i.id), 0) <= i.reorder_point
       ORDER BY on_hand / NULLIF(i.reorder_point, 0) LIMIT 8`,
    ).all(pid);

    const lowStockCount = (db.prepare(
      `SELECT COUNT(*) AS n FROM items i WHERE i.property_id = ? AND i.active = 1
         AND COALESCE((SELECT SUM(qty) FROM stock_levels sl WHERE sl.item_id = i.id), 0) <= i.reorder_point`,
    ).get(pid) as { n: number }).n;

    const purchasing = db.prepare(
      `SELECT
         SUM(CASE WHEN status = 'submitted' THEN 1 ELSE 0 END) AS awaiting_approval,
         SUM(CASE WHEN status IN ('approved','partially_received') THEN 1 ELSE 0 END) AS inbound
       FROM purchase_orders WHERE property_id = ?`,
    ).get(pid) as Record<string, number>;

    const activity = db.prepare(
      `SELECT a.id, a.action, a.entity_type, a.entity_id, a.details, a.created_at, u.name AS user_name
       FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
       WHERE a.property_id = ? ORDER BY a.id DESC LIMIT 14`,
    ).all(pid);

    const inHouseCount = (db.prepare(
      "SELECT COUNT(*) AS n FROM reservations WHERE property_id = ? AND status = 'checked_in'",
    ).get(pid) as { n: number }).n;

    res.json({
      date: today,
      rooms: roomStats,
      occupancy_pct: roomStats.total ? Math.round((roomStats.occupied / roomStats.total) * 100) : 0,
      in_house: inHouseCount,
      arrivals, departures, housekeeping: hk, maintenance: maint,
      urgent_tickets: urgentTickets,
      low_stock: lowStock, low_stock_count: lowStockCount,
      purchasing, activity,
    });
  });

  r.get('/occupancy', allowRoles(...CAN.viewReports), (req, res) => {
    const pid = req.propertyId!;
    const days = Math.min(Number(req.query.days ?? 14), 60);
    const total = (db.prepare('SELECT COUNT(*) AS n FROM rooms WHERE property_id = ?').get(pid) as { n: number }).n;
    const stmt = db.prepare(
      `SELECT COUNT(*) AS n, COALESCE(SUM(rate), 0) AS revenue FROM reservations
       WHERE property_id = ? AND status NOT IN ('cancelled','no_show')
         AND check_in_date <= ? AND check_out_date > ?`,
    );
    const series = [];
    for (let i = -7; i < days - 7; i++) {
      const d = dayStr(i);
      const row = stmt.get(pid, d, d) as { n: number; revenue: number };
      series.push({
        date: d, occupied: row.n, total,
        pct: total ? Math.round((row.n / total) * 100) : 0,
        revenue: Math.round(row.revenue),
        is_today: i === 0,
      });
    }
    res.json({ series, total_rooms: total });
  });

  r.get('/housekeeping', allowRoles(...CAN.viewReports, 'hk_supervisor'), (req, res) => {
    const pid = req.propertyId!;
    const byDay = [];
    for (let i = -6; i <= 0; i++) {
      const d = dayStr(i);
      const row = db.prepare(
        `SELECT COUNT(*) AS completed,
                COALESCE(AVG((julianday(completed_at) - julianday(started_at)) * 24 * 60), 0) AS avg_minutes
         FROM housekeeping_tasks WHERE property_id = ? AND date(completed_at) = ?`,
      ).get(pid, d) as { completed: number; avg_minutes: number };
      byDay.push({ date: d, completed: row.completed, avg_minutes: Math.round(row.avg_minutes) });
    }
    const inspections = db.prepare(
      `SELECT SUM(CASE WHEN inspection_status = 'passed' THEN 1 ELSE 0 END) AS passed,
              SUM(CASE WHEN inspection_status = 'failed' THEN 1 ELSE 0 END) AS failed
       FROM housekeeping_tasks WHERE property_id = ? AND inspected_at >= datetime('now', '-7 days')`,
    ).get(pid) as { passed: number; failed: number };
    const byAttendant = db.prepare(
      `SELECT u.name, COUNT(*) AS completed,
              SUM(CASE WHEN t.inspection_status = 'failed' THEN 1 ELSE 0 END) AS failed
       FROM housekeeping_tasks t JOIN users u ON u.id = t.assigned_to
       WHERE t.property_id = ? AND t.completed_at >= datetime('now', '-7 days')
       GROUP BY u.name ORDER BY completed DESC`,
    ).all(pid);
    res.json({ by_day: byDay, inspections, by_attendant: byAttendant });
  });

  r.get('/inventory', allowRoles(...CAN.viewReports), (req, res) => {
    const pid = req.propertyId!;
    const valuation = db.prepare(
      `SELECT c.name AS category,
              ROUND(SUM(COALESCE((SELECT SUM(qty) FROM stock_levels sl WHERE sl.item_id = i.id), 0) * i.cost_per_unit), 2) AS value,
              COUNT(*) AS items
       FROM items i JOIN item_categories c ON c.id = i.category_id
       WHERE i.property_id = ? AND i.active = 1 GROUP BY c.name ORDER BY value DESC`,
    ).all(pid);
    const consumption = db.prepare(
      `SELECT i.name, i.unit, ROUND(-SUM(m.delta), 1) AS used, ROUND(-SUM(m.delta * m.unit_cost), 2) AS cost
       FROM stock_movements m JOIN items i ON i.id = m.item_id
       WHERE m.property_id = ? AND m.type IN ('consume','waste') AND m.created_at >= datetime('now', '-30 days')
       GROUP BY i.id ORDER BY cost DESC LIMIT 10`,
    ).all(pid);
    const waste = db.prepare(
      `SELECT ROUND(-SUM(m.delta * m.unit_cost), 2) AS cost FROM stock_movements m
       WHERE m.property_id = ? AND m.type = 'waste' AND m.created_at >= datetime('now', '-30 days')`,
    ).get(pid) as { cost: number | null };
    res.json({ valuation, top_consumption: consumption, waste_cost_30d: waste.cost ?? 0 });
  });

  r.get('/purchasing', allowRoles(...CAN.viewReports), (req, res) => {
    const pid = req.propertyId!;
    const byVendor = db.prepare(
      `SELECT v.name AS vendor, ROUND(SUM(l.received_qty * l.unit_cost), 2) AS received_value, COUNT(DISTINCT po.id) AS pos
       FROM purchase_orders po JOIN vendors v ON v.id = po.vendor_id JOIN po_lines l ON l.po_id = po.id
       WHERE po.property_id = ? AND po.created_at >= datetime('now', '-30 days')
       GROUP BY v.name HAVING received_value > 0 ORDER BY received_value DESC`,
    ).all(pid);
    const open = db.prepare(
      `SELECT po.status, COUNT(*) AS n, ROUND(SUM((SELECT SUM(qty * unit_cost) FROM po_lines l WHERE l.po_id = po.id)), 2) AS value
       FROM purchase_orders po WHERE po.property_id = ? AND po.status IN ('draft','submitted','approved','partially_received')
       GROUP BY po.status`,
    ).all(pid);
    res.json({ spend_by_vendor_30d: byVendor, open_pos: open });
  });

  return r;
}

export function auditRoutes(db: DB) {
  const r = Router();
  r.get('/', allowRoles(...CAN.viewAudit), (req, res) => {
    let where = 'a.property_id = ?';
    const params: unknown[] = [req.propertyId!];
    if (req.query.entity_type) { where += ' AND a.entity_type = ?'; params.push(String(req.query.entity_type)); }
    if (req.query.action) { where += ' AND a.action LIKE ?'; params.push(`${req.query.action}%`); }
    if (req.query.user_id) { where += ' AND a.user_id = ?'; params.push(Number(req.query.user_id)); }
    const rows = db.prepare(
      `SELECT a.*, u.name AS user_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
       WHERE ${where} ORDER BY a.id DESC LIMIT 300`,
    ).all(...(params as never[]));
    res.json(rows);
  });
  return r;
}
