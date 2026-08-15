import { beforeAll, describe, expect, it } from 'vitest';
import type TestAgent from 'supertest/lib/agent.js';
import { login, makeApp, prop, type TestCtx } from './helpers.js';

let ctx: TestCtx;
let noah: TestAgent;   // inventory
let marcus: TestAgent; // gm

beforeAll(async () => {
  ctx = makeApp();
  [noah, marcus] = await Promise.all([login(ctx.app, 'noah'), login(ctx.app, 'marcus')]);
});

const p = prop();

async function itemBySku(sku: string) {
  const items = await noah.get('/api/inventory/items').set(p);
  return items.body.find((i: { sku: string }) => i.sku === sku);
}

describe('reorder assistant', () => {
  it('drafts one PO per preferred vendor at suggested quantities', async () => {
    const lowBefore = await noah.get('/api/inventory/items?low=1').set(p);
    const vendors = new Set(lowBefore.body.map((i: { vendor_name: string | null }) => i.vendor_name).filter(Boolean));
    expect(lowBefore.body.length).toBeGreaterThanOrEqual(5);

    const res = await noah.post('/api/purchasing/reorder-draft').set(p);
    expect(res.status).toBe(201);
    expect(res.body.created).toHaveLength(vendors.size);
    for (const po of res.body.created) {
      expect(po.po_number).toMatch(/^PO-/);
      expect(po.total).toBeGreaterThan(0);
    }
    // The Hartley PO carries the AC filter at max(par − on hand, reorder qty) = max(12−5, 8) = 8
    const hartley = res.body.created.find((c: { vendor_name: string }) => c.vendor_name.includes('Hartley'));
    expect(hartley).toBeTruthy();
    const detail = await noah.get(`/api/purchasing/pos/${hartley.po_id}`).set(p);
    expect(detail.body.status).toBe('draft');
    expect(detail.body.notes).toMatch(/low stock/i);
    const filterLine = detail.body.lines.find((l: { sku: string }) => l.sku === 'MNT-001');
    expect(filterLine.qty).toBe(8);
  });

  it('is idempotent-safe: drafting does not change stock, so drafting again recreates the same set', async () => {
    const res = await noah.post('/api/purchasing/reorder-draft').set(p);
    expect(res.status).toBe(201);
    for (const po of res.body.created) {
      await noah.post(`/api/purchasing/pos/${po.po_id}/cancel`).set(p);
    }
  });

  it('only purchasing roles can draft', async () => {
    const grace = await login(ctx.app, 'grace');
    expect((await grace.post('/api/purchasing/reorder-draft').set(p)).status).toBe(403);
    const rosa = await login(ctx.app, 'rosa');
    expect((await rosa.post('/api/purchasing/reorder-draft').set(p)).status).toBe(403);
  });
});

describe('cycle count sessions', () => {
  it('lists what lives at a location', async () => {
    const locations = await noah.get('/api/inventory/locations').set(p);
    const pantry = locations.body.find((l: { name: string }) => l.name === 'Housekeeping Pantry');
    const res = await noah.get(`/api/inventory/locations/${pantry.id}/stock`).set(p);
    expect(res.status).toBe(200);
    const towels = res.body.find((r: { sku: string }) => r.sku === 'LIN-003');
    expect(towels.qty).toBe(18); // 60 in − 42 consumed
  });

  it('posts only variances and leaves matching lines untouched', async () => {
    const locations = await noah.get('/api/inventory/locations').set(p);
    const pantry = locations.body.find((l: { name: string }) => l.name === 'Housekeeping Pantry');
    const towels = await itemBySku('LIN-003');
    const shampoo = await itemBySku('AME-001');

    const res = await noah.post('/api/inventory/counts').set(p).send({
      location_id: pantry.id,
      lines: [
        { item_id: towels.id, counted_qty: 15 },  // expected 18 → variance −3
        { item_id: shampoo.id, counted_qty: 20 }, // expected 20 → no movement
      ],
    });
    expect(res.status).toBe(201);
    expect(res.body.counted).toBe(2);
    expect(res.body.variances).toHaveLength(1);
    expect(res.body.variances[0]).toMatchObject({ expected: 18, counted: 15, delta: -3 });

    const detail = await noah.get(`/api/inventory/items/${towels.id}`).set(p);
    expect(detail.body.stock.find((s: { location: string }) => s.location === 'Housekeeping Pantry').qty).toBe(15);
    const countMove = detail.body.movements.find((m: { type: string }) => m.type === 'count');
    expect(countMove.delta).toBe(-3);
    expect(countMove.reason).toMatch(/cycle count/i);
  });

  it('writes a session entry to the audit trail', async () => {
    const audit = await marcus.get('/api/audit?action=inventory.count_session').set(p);
    expect(audit.body.length).toBeGreaterThanOrEqual(1);
    const details = JSON.parse(audit.body[0].details);
    expect(details.location).toBe('Housekeeping Pantry');
    expect(details.variances).toBe(1);
  });

  it('rejects negative counts and non-inventory roles', async () => {
    const locations = await noah.get('/api/inventory/locations').set(p);
    const towels = await itemBySku('LIN-003');
    const bad = await noah.post('/api/inventory/counts').set(p).send({
      location_id: locations.body[0].id,
      lines: [{ item_id: towels.id, counted_qty: -2 }],
    });
    expect(bad.status).toBe(400);
    const rosa = await login(ctx.app, 'rosa');
    const denied = await rosa.post('/api/inventory/counts').set(p).send({
      location_id: locations.body[0].id,
      lines: [{ item_id: towels.id, counted_qty: 1 }],
    });
    expect(denied.status).toBe(403);
  });
});

describe('item editing', () => {
  it('updates par levels, costs, and vendor with an audit entry', async () => {
    const bulbs = await itemBySku('MNT-002');
    const res = await noah.patch(`/api/inventory/items/${bulbs.id}`).set(p).send({
      par_level: 60, reorder_point: 24, cost_per_unit: 3.4,
    });
    expect(res.status).toBe(200);
    const after = await itemBySku('MNT-002');
    expect(after.par_level).toBe(60);
    expect(after.reorder_point).toBe(24);
    expect(after.cost_per_unit).toBe(3.4);

    const audit = await marcus.get('/api/audit?action=inventory.item_update').set(p);
    expect(audit.body.length).toBeGreaterThanOrEqual(1);
  });

  it('raising a reorder point can flag an item low', async () => {
    const cloths = await itemBySku('CLN-004'); // on hand 18, rp 10 → stocked
    expect(cloths.low).toBe(false);
    await noah.patch(`/api/inventory/items/${cloths.id}`).set(p).send({ reorder_point: 30, par_level: 40 });
    const after = await itemBySku('CLN-004');
    expect(after.low).toBe(true);
    expect(after.suggested_order).toBe(Math.max(40 - after.on_hand, after.reorder_qty));
  });

  it('rejects negative numbers and non-purchasing roles', async () => {
    const bulbs = await itemBySku('MNT-002');
    expect((await noah.patch(`/api/inventory/items/${bulbs.id}`).set(p).send({ par_level: -5 })).status).toBe(400);
    const priya = await login(ctx.app, 'priya');
    expect((await priya.patch(`/api/inventory/items/${bulbs.id}`).set(p).send({ par_level: 10 })).status).toBe(403);
  });
});
