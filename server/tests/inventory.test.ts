import { beforeAll, describe, expect, it } from 'vitest';
import type TestAgent from 'supertest/lib/agent.js';
import { login, makeApp, prop, type TestCtx } from './helpers.js';

let ctx: TestCtx;
let noah: TestAgent; // inventory manager

beforeAll(async () => {
  ctx = makeApp();
  noah = await login(ctx.app, 'noah');
});

const p = prop();

async function itemBySku(sku: string) {
  const items = await noah.get('/api/inventory/items').set(p);
  return items.body.find((i: { sku: string }) => i.sku === sku);
}

describe('inventory stock math', () => {
  it('computes on-hand from movements and flags low stock with suggested orders', async () => {
    const shampoo = await itemBySku('AME-001');
    // opening 210 → -80 transfer out of main, +80 into pantry, minus 60 consumed = 150
    expect(shampoo.on_hand).toBe(150);
    expect(shampoo.low).toBe(true);
    expect(shampoo.suggested_order).toBe(400); // max(par 500 - 150 = 350, reorder qty 400)
    const towels = await itemBySku('LIN-003');
    expect(towels.on_hand).toBe(138); // 60 + 120 received - 42 consumed
    expect(towels.low).toBe(false);
  });

  it('lists per-location stock and movement history on the item card', async () => {
    const shampoo = await itemBySku('AME-001');
    const detail = await noah.get(`/api/inventory/items/${shampoo.id}`).set(p);
    expect(detail.status).toBe(200);
    const byLoc = Object.fromEntries(detail.body.stock.map((s: { location: string; qty: number }) => [s.location, s.qty]));
    expect(byLoc['Main Store']).toBe(130);
    expect(byLoc['Housekeeping Pantry']).toBe(20);
    expect(detail.body.movements.length).toBeGreaterThan(3);
  });

  it('receive adds stock; consume subtracts; both audit', async () => {
    const water = await itemBySku('BEV-001');
    const startTotal = water.on_hand;
    const locations = await noah.get('/api/inventory/locations').set(p);
    const main = locations.body.find((l: { name: string }) => l.name === 'Main Store');
    const rec = await noah.post('/api/inventory/movements').set(p).send({
      item_id: water.id, location_id: main.id, type: 'receive', qty: 48, reason: 'Emergency top-up',
    });
    expect(rec.status).toBe(201);
    const use = await noah.post('/api/inventory/movements').set(p).send({
      item_id: water.id, location_id: main.id, type: 'consume', qty: 12, reason: 'Event service',
    });
    expect(use.status).toBe(201);
    const after = await itemBySku('BEV-001');
    expect(after.on_hand).toBe(startTotal + 48 - 12);
  });

  it('blocks consuming more than the location holds', async () => {
    const shampoo = await itemBySku('AME-001');
    const locations = await noah.get('/api/inventory/locations').set(p);
    const pantry = locations.body.find((l: { name: string }) => l.name === 'Housekeeping Pantry');
    const res = await noah.post('/api/inventory/movements').set(p).send({
      item_id: shampoo.id, location_id: pantry.id, type: 'consume', qty: 5000,
    });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/on hand/i);
  });

  it('adjustments demand a reason; counts set absolute quantity', async () => {
    const soap = await itemBySku('AME-004');
    const locations = await noah.get('/api/inventory/locations').set(p);
    const main = locations.body.find((l: { name: string }) => l.name === 'Main Store');
    const noReason = await noah.post('/api/inventory/movements').set(p).send({
      item_id: soap.id, location_id: main.id, type: 'adjust', qty: -4,
    });
    expect(noReason.status).toBe(400);
    const counted = await noah.post('/api/inventory/movements').set(p).send({
      item_id: soap.id, location_id: main.id, type: 'count', qty: 460, reason: 'Cycle count',
    });
    expect(counted.status).toBe(201);
    const detail = await noah.get(`/api/inventory/items/${soap.id}`).set(p);
    const main2 = detail.body.stock.find((s: { location: string }) => s.location === 'Main Store');
    expect(main2.qty).toBe(460);
  });

  it('transfers move stock between locations atomically', async () => {
    const towels = await itemBySku('LIN-003');
    const locations = await noah.get('/api/inventory/locations').set(p);
    const main = locations.body.find((l: { name: string }) => l.name === 'Main Store');
    const pantry = locations.body.find((l: { name: string }) => l.name === 'Housekeeping Pantry');
    const before = await noah.get(`/api/inventory/items/${towels.id}`).set(p);
    const beforeMain = before.body.stock.find((s: { location: string }) => s.location === 'Main Store').qty;
    const res = await noah.post('/api/inventory/transfers').set(p).send({
      item_id: towels.id, from_location_id: main.id, to_location_id: pantry.id, qty: 20, reason: 'Pantry top-up',
    });
    expect(res.status).toBe(201);
    const after = await noah.get(`/api/inventory/items/${towels.id}`).set(p);
    expect(after.body.stock.find((s: { location: string }) => s.location === 'Main Store').qty).toBe(beforeMain - 20);
    const tooMuch = await noah.post('/api/inventory/transfers').set(p).send({
      item_id: towels.id, from_location_id: main.id, to_location_id: pantry.id, qty: 9999,
    });
    expect(tooMuch.status).toBe(409);
  });

  it('the low-stock filter matches the seeded shortage story', async () => {
    const low = await noah.get('/api/inventory/items?low=1').set(p);
    const skus = low.body.map((i: { sku: string }) => i.sku);
    for (const expected of ['AME-001', 'AME-007', 'BEV-003', 'FNB-002', 'MNT-001']) {
      expect(skus).toContain(expected);
    }
  });

  it('attendants cannot see or move inventory; supervisors can consume but not receive', async () => {
    const lena = await login(ctx.app, 'lena');
    expect((await lena.get('/api/inventory/items').set(p)).status).toBe(403);
    const rosa = await login(ctx.app, 'rosa');
    const shampoo = await itemBySku('AME-001');
    const locations = await noah.get('/api/inventory/locations').set(p);
    const pantry = locations.body.find((l: { name: string }) => l.name === 'Housekeeping Pantry');
    const consume = await rosa.post('/api/inventory/movements').set(p).send({
      item_id: shampoo.id, location_id: pantry.id, type: 'consume', qty: 2, reason: 'Turndown service',
    });
    expect(consume.status).toBe(201);
    const receive = await rosa.post('/api/inventory/movements').set(p).send({
      item_id: shampoo.id, location_id: pantry.id, type: 'receive', qty: 100,
    });
    expect(receive.status).toBe(400);
  });
});
