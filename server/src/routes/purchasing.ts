import { Router } from 'express';
import type { DB } from '../db.js';
import { tx } from '../db.js';
import { logAudit } from '../audit.js';
import { CAN, allowRoles } from '../auth.js';
import {
  approvePO, cancelPO, convertRequisitionToPO, createPO, createRequisition, decideRequisition,
  fulfillRequisition, poTotal, receivePO, submitPO,
} from '../services.js';
import { badRequest, notFound } from '../errors.js';

export function purchasingRoutes(db: DB) {
  const r = Router();

  // ----- vendors -----
  r.get('/vendors', allowRoles(...CAN.viewInventory), (req, res) => {
    res.json(db.prepare('SELECT * FROM vendors WHERE property_id = ? AND active = 1 ORDER BY name').all(req.propertyId!));
  });

  r.post('/vendors', allowRoles(...CAN.managePurchasing), (req, res) => {
    const b = req.body ?? {};
    if (!b.name?.trim()) throw badRequest('Vendor name is required');
    const result = db.prepare(
      'INSERT INTO vendors (property_id, name, contact_name, email, phone, terms, active) VALUES (?, ?, ?, ?, ?, ?, 1)',
    ).run(req.propertyId!, b.name.trim(), b.contact_name ?? '', b.email ?? '', b.phone ?? '', b.terms ?? '');
    res.status(201).json({ id: Number(result.lastInsertRowid) });
  });

  // ----- purchase orders -----
  r.get('/pos', allowRoles(...CAN.viewInventory, 'finance'), (req, res) => {
    let where = 'po.property_id = ?';
    const params: unknown[] = [req.propertyId!];
    if (req.query.status === 'open') where += " AND po.status IN ('draft','submitted','approved','partially_received')";
    else if (req.query.status) { where += ' AND po.status = ?'; params.push(String(req.query.status)); }
    const rows = db.prepare(
      `SELECT po.*, v.name AS vendor_name, cu.name AS created_by_name, au.name AS approved_by_name,
              (SELECT COALESCE(SUM(qty * unit_cost), 0) FROM po_lines l WHERE l.po_id = po.id) AS total,
              (SELECT COUNT(*) FROM po_lines l WHERE l.po_id = po.id) AS line_count
       FROM purchase_orders po
       JOIN vendors v ON v.id = po.vendor_id
       LEFT JOIN users cu ON cu.id = po.created_by
       LEFT JOIN users au ON au.id = po.approved_by
       WHERE ${where} ORDER BY po.id DESC LIMIT 200`,
    ).all(...(params as never[]));
    res.json(rows);
  });

  r.get('/pos/:id', allowRoles(...CAN.viewInventory, 'finance'), (req, res) => {
    const po = db.prepare(
      `SELECT po.*, v.name AS vendor_name, cu.name AS created_by_name, au.name AS approved_by_name
       FROM purchase_orders po JOIN vendors v ON v.id = po.vendor_id
       LEFT JOIN users cu ON cu.id = po.created_by LEFT JOIN users au ON au.id = po.approved_by
       WHERE po.id = ? AND po.property_id = ?`,
    ).get(Number(req.params.id), req.propertyId!);
    if (!po) throw notFound('Purchase order not found');
    const lines = db.prepare(
      `SELECT l.*, i.name AS item_name, i.unit, i.sku FROM po_lines l
       JOIN items i ON i.id = l.item_id WHERE l.po_id = ? ORDER BY l.id`,
    ).all(Number(req.params.id));
    res.json({ ...(po as object), lines, total: poTotal(db, Number(req.params.id)) });
  });

  r.post('/pos', allowRoles(...CAN.managePurchasing), (req, res) => {
    const id = createPO(db, { id: req.user!.id, role: req.role! }, req.propertyId!, req.body);
    res.status(201).json({ id });
  });

  r.post('/pos/:id/submit', allowRoles(...CAN.managePurchasing), (req, res) => {
    submitPO(db, { id: req.user!.id, role: req.role! }, req.propertyId!, Number(req.params.id));
    res.json({ ok: true });
  });

  r.post('/pos/:id/approve', allowRoles(...CAN.approvePO), (req, res) => {
    approvePO(db, { id: req.user!.id, role: req.role! }, req.propertyId!, Number(req.params.id));
    res.json({ ok: true });
  });

  r.post('/pos/:id/receive', allowRoles(...CAN.receiveStock), (req, res) => {
    const out = receivePO(db, { id: req.user!.id, role: req.role! }, req.propertyId!, Number(req.params.id), req.body);
    res.json({ ok: true, ...out });
  });

  r.post('/pos/:id/cancel', allowRoles(...CAN.managePurchasing), (req, res) => {
    cancelPO(db, { id: req.user!.id, role: req.role! }, req.propertyId!, Number(req.params.id));
    res.json({ ok: true });
  });

  // One click: draft POs for everything below its reorder point, grouped by preferred vendor
  r.post('/reorder-draft', allowRoles(...CAN.managePurchasing), (req, res) => {
    const pid = req.propertyId!;
    const low = db.prepare(
      `SELECT i.id, i.name, i.vendor_id, i.par_level, i.reorder_qty, i.cost_per_unit, v.name AS vendor_name,
              COALESCE((SELECT SUM(qty) FROM stock_levels sl WHERE sl.item_id = i.id), 0) AS on_hand
       FROM items i LEFT JOIN vendors v ON v.id = i.vendor_id
       WHERE i.property_id = ? AND i.active = 1
         AND COALESCE((SELECT SUM(qty) FROM stock_levels sl WHERE sl.item_id = i.id), 0) <= i.reorder_point
       ORDER BY v.name, i.name`,
    ).all(pid) as {
      id: number; name: string; vendor_id: number | null; vendor_name: string | null;
      par_level: number; reorder_qty: number; on_hand: number;
    }[];
    if (low.length === 0) throw badRequest('Nothing is below its reorder point right now');

    const skipped = low.filter((i) => !i.vendor_id).map((i) => ({ id: i.id, name: i.name }));
    const byVendor = new Map<number, typeof low>();
    for (const item of low) {
      if (!item.vendor_id) continue;
      if (!byVendor.has(item.vendor_id)) byVendor.set(item.vendor_id, []);
      byVendor.get(item.vendor_id)!.push(item);
    }
    if (byVendor.size === 0) {
      res.status(200).json({ created: [], skipped, message: 'All low items are missing a preferred vendor' });
      return;
    }

    const actor = { id: req.user!.id, role: req.role! };
    const created = tx(db, () => {
      const out: { po_id: number; po_number: string; vendor_name: string; lines: number; total: number }[] = [];
      for (const [vendorId, items] of byVendor) {
        const poId = createPO(db, actor, pid, {
          vendor_id: vendorId,
          notes: 'Auto-drafted from low stock',
          lines: items.map((i) => ({
            item_id: i.id,
            qty: Math.max(i.par_level - i.on_hand, i.reorder_qty),
          })),
        });
        const po = db.prepare('SELECT po_number FROM purchase_orders WHERE id = ?').get(poId) as { po_number: string };
        out.push({
          po_id: poId, po_number: po.po_number, vendor_name: items[0].vendor_name ?? '',
          lines: items.length, total: poTotal(db, poId),
        });
      }
      logAudit(db, {
        property_id: pid, user_id: actor.id, action: 'inventory.reorder_draft', entity_type: 'po', entity_id: null,
        details: { pos: out.length, items: low.length - skipped.length, skipped: skipped.length },
      });
      return out;
    });
    res.status(201).json({ created, skipped });
  });

  // ----- requisitions -----
  r.get('/requisitions', allowRoles(...CAN.viewInventory), (req, res) => {
    const rows = db.prepare(
      `SELECT rq.*, ru.name AS requested_by_name, du.name AS decided_by_name,
              (SELECT COUNT(*) FROM requisition_lines l WHERE l.requisition_id = rq.id) AS line_count
       FROM requisitions rq
       LEFT JOIN users ru ON ru.id = rq.requested_by
       LEFT JOIN users du ON du.id = rq.decided_by
       WHERE rq.property_id = ? ORDER BY rq.id DESC LIMIT 200`,
    ).all(req.propertyId!);
    res.json(rows);
  });

  r.get('/requisitions/:id', allowRoles(...CAN.viewInventory), (req, res) => {
    const rq = db.prepare(
      `SELECT rq.*, ru.name AS requested_by_name, du.name AS decided_by_name FROM requisitions rq
       LEFT JOIN users ru ON ru.id = rq.requested_by LEFT JOIN users du ON du.id = rq.decided_by
       WHERE rq.id = ? AND rq.property_id = ?`,
    ).get(Number(req.params.id), req.propertyId!);
    if (!rq) throw notFound('Requisition not found');
    const lines = db.prepare(
      `SELECT l.*, i.name AS item_name, i.unit FROM requisition_lines l
       JOIN items i ON i.id = l.item_id WHERE l.requisition_id = ?`,
    ).all(Number(req.params.id));
    res.json({ ...(rq as object), lines });
  });

  r.post('/requisitions', allowRoles(...CAN.createRequisition), (req, res) => {
    const id = createRequisition(db, { id: req.user!.id, role: req.role! }, req.propertyId!, req.body);
    res.status(201).json({ id });
  });

  r.post('/requisitions/:id/decide', allowRoles(...CAN.decideRequisition), (req, res) => {
    if (typeof req.body?.approve !== 'boolean') throw badRequest('approve must be true or false');
    decideRequisition(db, { id: req.user!.id, role: req.role! }, req.propertyId!, Number(req.params.id), req.body.approve, req.body?.notes);
    res.json({ ok: true });
  });

  r.post('/requisitions/:id/fulfill', allowRoles(...CAN.receiveStock), (req, res) => {
    fulfillRequisition(db, { id: req.user!.id, role: req.role! }, req.propertyId!, Number(req.params.id), req.body);
    res.json({ ok: true });
  });

  r.post('/requisitions/:id/convert-to-po', allowRoles(...CAN.managePurchasing), (req, res) => {
    if (!req.body?.vendor_id) throw badRequest('vendor_id is required');
    const poId = convertRequisitionToPO(db, { id: req.user!.id, role: req.role! }, req.propertyId!, Number(req.params.id), Number(req.body.vendor_id));
    res.json({ ok: true, po_id: poId });
  });

  return r;
}
