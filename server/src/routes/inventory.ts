import { Router } from 'express';
import type { DB } from '../db.js';
import { CAN, allowRoles } from '../auth.js';
import { recordMovement, stockAt, transferStock } from '../services.js';
import { badRequest, notFound } from '../errors.js';
import { tx } from '../db.js';
import { logAudit } from '../audit.js';

const ITEM_SELECT = `
  SELECT i.*, c.name AS category, v.name AS vendor_name,
         COALESCE((SELECT SUM(qty) FROM stock_levels sl WHERE sl.item_id = i.id), 0) AS on_hand
  FROM items i
  JOIN item_categories c ON c.id = i.category_id
  LEFT JOIN vendors v ON v.id = i.vendor_id`;

export function inventoryRoutes(db: DB) {
  const r = Router();

  r.get('/items', allowRoles(...CAN.viewInventory), (req, res) => {
    const pid = req.propertyId!;
    let where = 'i.property_id = ? AND i.active = 1';
    const params: unknown[] = [pid];
    if (req.query.q) {
      where += ' AND (i.name LIKE ? OR i.sku LIKE ?)';
      params.push(`%${req.query.q}%`, `%${req.query.q}%`);
    }
    if (req.query.category) { where += ' AND c.name = ?'; params.push(String(req.query.category)); }
    let rows = db.prepare(`${ITEM_SELECT} WHERE ${where} ORDER BY c.name, i.name`).all(...(params as never[])) as
      (Record<string, unknown> & { on_hand: number; reorder_point: number; par_level: number; reorder_qty: number })[];
    rows = rows.map((row) => ({
      ...row,
      low: row.on_hand <= row.reorder_point,
      suggested_order: row.on_hand <= row.reorder_point
        ? Math.max(row.par_level - row.on_hand, row.reorder_qty)
        : 0,
    }));
    if (req.query.low === '1') rows = rows.filter((row) => row.low);
    res.json(rows);
  });

  r.get('/items/:id', allowRoles(...CAN.viewInventory), (req, res) => {
    const item = db.prepare(`${ITEM_SELECT} WHERE i.id = ? AND i.property_id = ?`).get(Number(req.params.id), req.propertyId!);
    if (!item) throw notFound('Item not found');
    const stock = db.prepare(
      `SELECT sl.location_id, sl.qty, loc.name AS location FROM stock_levels sl
       JOIN storage_locations loc ON loc.id = sl.location_id WHERE sl.item_id = ? ORDER BY loc.name`,
    ).all(Number(req.params.id));
    const movements = db.prepare(
      `SELECT m.*, loc.name AS location, u.name AS by_name FROM stock_movements m
       JOIN storage_locations loc ON loc.id = m.location_id
       LEFT JOIN users u ON u.id = m.created_by
       WHERE m.item_id = ? ORDER BY m.id DESC LIMIT 50`,
    ).all(Number(req.params.id));
    res.json({ item, stock, movements });
  });

  r.get('/locations', allowRoles(...CAN.viewInventory), (req, res) => {
    res.json(db.prepare('SELECT * FROM storage_locations WHERE property_id = ? ORDER BY id').all(req.propertyId!));
  });

  r.get('/categories', allowRoles(...CAN.viewInventory), (_req, res) => {
    res.json(db.prepare('SELECT * FROM item_categories ORDER BY name').all());
  });

  r.post('/items', allowRoles(...CAN.managePurchasing), (req, res) => {
    const b = req.body ?? {};
    if (!b.name?.trim() || !b.sku?.trim() || !b.category_id) throw badRequest('Name, SKU, and category are required');
    const result = db.prepare(
      `INSERT INTO items (property_id, category_id, name, sku, unit, cost_per_unit, par_level, reorder_point, reorder_qty, vendor_id, active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    ).run(
      req.propertyId!, Number(b.category_id), b.name.trim(), b.sku.trim(), b.unit ?? 'each',
      Number(b.cost_per_unit ?? 0), Number(b.par_level ?? 0), Number(b.reorder_point ?? 0), Number(b.reorder_qty ?? 0),
      b.vendor_id ? Number(b.vendor_id) : null,
    );
    res.status(201).json({ id: Number(result.lastInsertRowid) });
  });

  r.patch('/items/:id', allowRoles(...CAN.managePurchasing), (req, res) => {
    const item = db.prepare('SELECT * FROM items WHERE id = ? AND property_id = ?')
      .get(Number(req.params.id), req.propertyId!) as { id: number; name: string } | undefined;
    if (!item) throw notFound('Item not found');
    const b = req.body ?? {};
    const sets: string[] = [];
    const vals: unknown[] = [];
    if (typeof b.name === 'string' && b.name.trim()) { sets.push('name = ?'); vals.push(b.name.trim()); }
    if (typeof b.unit === 'string' && b.unit.trim()) { sets.push('unit = ?'); vals.push(b.unit.trim()); }
    for (const key of ['cost_per_unit', 'par_level', 'reorder_point', 'reorder_qty'] as const) {
      if (b[key] !== undefined) {
        const n = Number(b[key]);
        if (Number.isNaN(n) || n < 0) throw badRequest(`${key} must be a non-negative number`);
        sets.push(`${key} = ?`); vals.push(n);
      }
    }
    if (b.vendor_id !== undefined) { sets.push('vendor_id = ?'); vals.push(b.vendor_id ? Number(b.vendor_id) : null); }
    if (typeof b.active === 'boolean') { sets.push('active = ?'); vals.push(b.active ? 1 : 0); }
    if (!sets.length) throw badRequest('Nothing to update');
    vals.push(item.id);
    db.prepare(`UPDATE items SET ${sets.join(', ')} WHERE id = ?`).run(...(vals as never[]));
    logAudit(db, {
      property_id: req.propertyId!, user_id: req.user!.id, action: 'inventory.item_update', entity_type: 'item',
      entity_id: item.id, details: { item: item.name, changed: Object.keys(b) },
    });
    res.json({ ok: true });
  });

  // Items expected at a location (for cycle count sessions)
  r.get('/locations/:id/stock', allowRoles(...CAN.viewInventory), (req, res) => {
    const loc = db.prepare('SELECT * FROM storage_locations WHERE id = ? AND property_id = ?')
      .get(Number(req.params.id), req.propertyId!) as { id: number; name: string } | undefined;
    if (!loc) throw notFound('Storage location not found');
    const rows = db.prepare(
      `SELECT sl.item_id, sl.qty, i.name, i.sku, i.unit FROM stock_levels sl
       JOIN items i ON i.id = sl.item_id
       WHERE sl.location_id = ? AND i.property_id = ? AND i.active = 1
       ORDER BY i.name`,
    ).all(loc.id, req.propertyId!);
    res.json(rows);
  });

  // Cycle count session: post counted quantities for one location; only variances move stock
  r.post('/counts', allowRoles(...CAN.adjustStock), (req, res) => {
    const { location_id, lines } = (req.body ?? {}) as { location_id?: number; lines?: { item_id: number; counted_qty: number }[] };
    if (!location_id || !Array.isArray(lines) || lines.length === 0) {
      throw badRequest('A count needs a location and at least one counted line');
    }
    const loc = db.prepare('SELECT * FROM storage_locations WHERE id = ? AND property_id = ?')
      .get(Number(location_id), req.propertyId!) as { id: number; name: string } | undefined;
    if (!loc) throw notFound('Storage location not found');

    const actor = { id: req.user!.id, role: req.role! };
    const variances = tx(db, () => {
      const out: { item_id: number; name: string; expected: number; counted: number; delta: number }[] = [];
      for (const line of lines) {
        const counted = Number(line.counted_qty);
        if (Number.isNaN(counted) || counted < 0) throw badRequest('Counted quantities must be zero or more');
        const item = db.prepare('SELECT id, name FROM items WHERE id = ? AND property_id = ?')
          .get(Number(line.item_id), req.propertyId!) as { id: number; name: string } | undefined;
        if (!item) throw badRequest(`Item ${line.item_id} is not in this property's catalog`);
        const expected = stockAt(db, item.id, loc.id);
        if (counted === expected) continue;
        recordMovement(db, actor, req.propertyId!, {
          item_id: item.id, location_id: loc.id, type: 'count', qty: counted,
          reason: `Cycle count — ${loc.name}`,
        });
        out.push({ item_id: item.id, name: item.name, expected, counted, delta: counted - expected });
      }
      logAudit(db, {
        property_id: req.propertyId!, user_id: req.user!.id, action: 'inventory.count_session', entity_type: 'item',
        entity_id: null, details: { location: loc.name, lines: lines.length, variances: out.length },
      });
      return out;
    });
    res.status(201).json({ counted: lines.length, variances });
  });

  r.post('/movements', (req, res) => {
    const type = req.body?.type;
    const role = req.role!;
    // Receiving/adjusting is inventory-controlled; consume/waste also allowed for ops roles that use stock day-to-day
    const allowed = type === 'consume' || type === 'waste'
      ? [...CAN.adjustStock, 'hk_supervisor', 'maintenance']
      : CAN.adjustStock;
    if (!allowed.includes(role)) throw badRequest(`Your role cannot record a ${type} movement`);
    const id = recordMovement(db, { id: req.user!.id, role }, req.propertyId!, req.body);
    res.status(201).json({ id });
  });

  r.post('/transfers', allowRoles(...CAN.adjustStock, 'hk_supervisor'), (req, res) => {
    transferStock(db, { id: req.user!.id, role: req.role! }, req.propertyId!, req.body);
    res.status(201).json({ ok: true });
  });

  return r;
}
