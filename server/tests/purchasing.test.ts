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

async function poByNumber(num: string) {
  const pos = await noah.get('/api/purchasing/pos').set(p);
  return pos.body.find((po: { po_number: string }) => po.po_number === num);
}

describe('purchase orders', () => {
  it('inventory manager cannot approve above the $500 limit; GM can', async () => {
    const po3 = await poByNumber('PO-0003');
    expect(po3.status).toBe('submitted');
    expect(po3.total).toBeGreaterThan(500);
    const denied = await noah.post(`/api/purchasing/pos/${po3.id}/approve`).set(p);
    expect(denied.status).toBe(403);
    expect(denied.body.error).toMatch(/\$500/);
    const approved = await marcus.post(`/api/purchasing/pos/${po3.id}/approve`).set(p);
    expect(approved.status).toBe(200);
  });

  it('inventory manager can approve small POs', async () => {
    const created = await noah.post('/api/purchasing/pos').set(p).send({
      vendor_id: 5,
      notes: 'Small parts order',
      lines: [{ item_id: 25, qty: 10, unit_cost: 3.2 }], // LED bulbs $32
    });
    expect(created.status).toBe(201);
    await noah.post(`/api/purchasing/pos/${created.body.id}/submit`).set(p);
    const ok = await noah.post(`/api/purchasing/pos/${created.body.id}/approve`).set(p);
    expect(ok.status).toBe(200);
  });

  it('receiving updates stock, tracks partials, and completes the PO', async () => {
    const po2 = await poByNumber('PO-0002');
    expect(po2.status).toBe('approved');
    const detail = await noah.get(`/api/purchasing/pos/${po2.id}`).set(p);
    const shampooLine = detail.body.lines.find((l: { sku: string }) => l.sku === 'AME-001');
    const tpLine = detail.body.lines.find((l: { sku: string }) => l.sku === 'AME-007');
    const locations = await noah.get('/api/inventory/locations').set(p);
    const main = locations.body.find((l: { name: string }) => l.name === 'Main Store');

    const items = await noah.get('/api/inventory/items').set(p);
    const shampooBefore = items.body.find((i: { sku: string }) => i.sku === 'AME-001').on_hand;

    // Partial delivery: all shampoo, 200 of 500 TP
    const partial = await noah.post(`/api/purchasing/pos/${po2.id}/receive`).set(p).send({
      location_id: main.id,
      lines: [
        { line_id: shampooLine.id, qty: 400 },
        { line_id: tpLine.id, qty: 200 },
      ],
    });
    expect(partial.status).toBe(200);
    expect(partial.body.status).toBe('partially_received');

    const itemsAfter = await noah.get('/api/inventory/items').set(p);
    const shampooAfter = itemsAfter.body.find((i: { sku: string }) => i.sku === 'AME-001');
    expect(shampooAfter.on_hand).toBe(shampooBefore + 400);
    expect(shampooAfter.low).toBe(false); // restock cleared the alert

    // Over-receive is rejected
    const over = await noah.post(`/api/purchasing/pos/${po2.id}/receive`).set(p).send({
      location_id: main.id,
      lines: [{ line_id: tpLine.id, qty: 400 }],
    });
    expect(over.status).toBe(409);

    // Receive the balance
    const done = await noah.post(`/api/purchasing/pos/${po2.id}/receive`).set(p).send({
      location_id: main.id,
      lines: [{ line_id: tpLine.id, qty: 300 }],
    });
    expect(done.body.status).toBe('received');
  });

  it('draft POs must be submitted before approval; cancel works on drafts', async () => {
    const po4 = await poByNumber('PO-0004');
    expect(po4.status).toBe('draft');
    expect((await marcus.post(`/api/purchasing/pos/${po4.id}/approve`).set(p)).status).toBe(409);
    expect((await noah.post(`/api/purchasing/pos/${po4.id}/cancel`).set(p)).status).toBe(200);
  });

  it('finance can approve but not create or receive', async () => {
    const grace = await login(ctx.app, 'grace');
    const created = await grace.post('/api/purchasing/pos').set(p).send({
      vendor_id: 1, lines: [{ item_id: 1, qty: 1 }],
    });
    expect(created.status).toBe(403);
    const po = await noah.post('/api/purchasing/pos').set(p).send({
      vendor_id: 1, notes: 'Finance approval path', lines: [{ item_id: 3, qty: 100, unit_cost: 9.5 }],
    });
    await noah.post(`/api/purchasing/pos/${po.body.id}/submit`).set(p);
    expect((await grace.post(`/api/purchasing/pos/${po.body.id}/approve`).set(p)).status).toBe(200);
    const locations = await noah.get('/api/inventory/locations').set(p);
    const rcv = await grace.post(`/api/purchasing/pos/${po.body.id}/receive`).set(p).send({
      location_id: locations.body[0].id, lines: [],
    });
    expect(rcv.status).toBe(403);
  });
});

describe('requisitions', () => {
  it('housekeeping requests, inventory approves and fulfills from the store', async () => {
    const rosa = await login(ctx.app, 'rosa');
    const items = await noah.get('/api/inventory/items').set(p);
    const glass = items.body.find((i: { sku: string }) => i.sku === 'CLN-002');
    const created = await rosa.post('/api/purchasing/requisitions').set(p).send({
      department: 'Housekeeping', notes: 'Glass cleaner for floors 3-4',
      lines: [{ item_id: glass.id, qty: 6 }],
    });
    expect(created.status).toBe(201);

    // Attendants cannot approve
    const lena = await login(ctx.app, 'lena');
    expect((await lena.post(`/api/purchasing/requisitions/${created.body.id}/decide`).set(p).send({ approve: true })).status).toBe(403);

    expect((await noah.post(`/api/purchasing/requisitions/${created.body.id}/decide`).set(p).send({ approve: true })).status).toBe(200);

    const locations = await noah.get('/api/inventory/locations').set(p);
    const main = locations.body.find((l: { name: string }) => l.name === 'Main Store');
    const pantry = locations.body.find((l: { name: string }) => l.name === 'Housekeeping Pantry');
    const before = await noah.get(`/api/inventory/items/${glass.id}`).set(p);
    const mainBefore = before.body.stock.find((s: { location: string }) => s.location === 'Main Store').qty;

    const fulfilled = await noah.post(`/api/purchasing/requisitions/${created.body.id}/fulfill`).set(p).send({
      from_location_id: main.id, to_location_id: pantry.id,
    });
    expect(fulfilled.status).toBe(200);
    const after = await noah.get(`/api/inventory/items/${glass.id}`).set(p);
    expect(after.body.stock.find((s: { location: string }) => s.location === 'Main Store').qty).toBe(mainBefore - 6);
    expect(after.body.stock.find((s: { location: string }) => s.location === 'Housekeeping Pantry')?.qty).toBe(6);
  });

  it('an approved requisition can convert into a draft PO', async () => {
    const sam = await login(ctx.app, 'sam');
    const items = await noah.get('/api/inventory/items').set(p);
    const cartridge = items.body.find((i: { sku: string }) => i.sku === 'MNT-003');
    const created = await sam.post('/api/purchasing/requisitions').set(p).send({
      department: 'Maintenance', lines: [{ item_id: cartridge.id, qty: 4 }],
    });
    await noah.post(`/api/purchasing/requisitions/${created.body.id}/decide`).set(p).send({ approve: true });
    const converted = await noah.post(`/api/purchasing/requisitions/${created.body.id}/convert-to-po`).set(p).send({ vendor_id: 5 });
    expect(converted.status).toBe(200);
    const po = await noah.get(`/api/purchasing/pos/${converted.body.po_id}`).set(p);
    expect(po.body.status).toBe('draft');
    expect(po.body.lines[0].item_name).toBe('Shower Cartridge');
    expect(po.body.notes).toMatch(/requisition/i);
    const rq = await noah.get(`/api/purchasing/requisitions/${created.body.id}`).set(p);
    expect(rq.body.status).toBe('converted');
    expect(rq.body.po_id).toBe(converted.body.po_id);
  });

  it('pending seeded requisition is visible with line counts', async () => {
    const reqs = await noah.get('/api/purchasing/requisitions').set(p);
    const pending = reqs.body.find((r: { status: string; department: string }) => r.status === 'pending' && r.department === 'Housekeeping');
    expect(pending).toBeTruthy();
    expect(pending.line_count).toBe(2);
  });
});
