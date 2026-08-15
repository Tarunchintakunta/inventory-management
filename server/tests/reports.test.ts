import { beforeAll, describe, expect, it } from 'vitest';
import type TestAgent from 'supertest/lib/agent.js';
import { login, makeApp, prop, type TestCtx } from './helpers.js';

let ctx: TestCtx;
let marcus: TestAgent;

beforeAll(async () => {
  ctx = makeApp();
  marcus = await login(ctx.app, 'marcus');
});

const p = prop();

describe('dashboard overview', () => {
  it('summarizes the whole property state', async () => {
    const res = await marcus.get('/api/reports/overview').set(p);
    expect(res.status).toBe(200);
    const b = res.body;
    expect(b.rooms.total).toBe(24);
    expect(b.rooms.occupied).toBe(6);
    expect(b.rooms.ooo).toBe(1);
    expect(b.occupancy_pct).toBe(25);
    expect(b.in_house).toBe(6);
    expect(b.arrivals).toHaveLength(3);
    expect(b.departures).toHaveLength(3);
    expect(b.low_stock_count).toBeGreaterThanOrEqual(5);
    expect(b.maintenance.open).toBeGreaterThanOrEqual(3);
    expect(b.urgent_tickets.length).toBeGreaterThan(0);
    expect(b.activity.length).toBeGreaterThan(5);
    expect(b.activity[0]).toHaveProperty('user_name');
  });

  it('is scoped per property', async () => {
    const amelia = await login(ctx.app, 'amelia');
    const azu = await amelia.get('/api/reports/overview').set({ 'x-property-id': '2' });
    expect(azu.body.rooms.total).toBe(12);
    expect(azu.body.rooms.occupied).toBe(2);
  });
});

describe('reports', () => {
  it('occupancy series covers past and future with revenue', async () => {
    const res = await marcus.get('/api/reports/occupancy?days=14').set(p);
    expect(res.status).toBe(200);
    expect(res.body.series).toHaveLength(14);
    const today = res.body.series.find((d: { is_today: boolean }) => d.is_today);
    expect(today.occupied).toBe(6);
    expect(today.pct).toBe(25);
  });

  it('housekeeping report shows completions, inspection rate, and per-attendant stats', async () => {
    const res = await marcus.get('/api/reports/housekeeping').set(p);
    expect(res.status).toBe(200);
    expect(res.body.by_day).toHaveLength(7);
    const total = res.body.by_day.reduce((s: number, d: { completed: number }) => s + d.completed, 0);
    expect(total).toBeGreaterThanOrEqual(8);
    expect(res.body.inspections.passed).toBeGreaterThanOrEqual(7);
    expect(res.body.by_attendant.length).toBe(2);
  });

  it('inventory report values stock and ranks consumption', async () => {
    const res = await marcus.get('/api/reports/inventory').set(p);
    expect(res.status).toBe(200);
    expect(res.body.valuation.length).toBeGreaterThanOrEqual(6);
    const linen = res.body.valuation.find((v: { category: string }) => v.category === 'Linen');
    expect(linen.value).toBeGreaterThan(1000);
    expect(res.body.top_consumption.length).toBeGreaterThan(3);
    expect(res.body.waste_cost_30d).toBeGreaterThan(0);
  });

  it('purchasing report shows vendor spend and open POs', async () => {
    const res = await marcus.get('/api/reports/purchasing').set(p);
    expect(res.status).toBe(200);
    const crest = res.body.spend_by_vendor_30d.find((v: { vendor: string }) => v.vendor.includes('Crestline'));
    expect(crest.received_value).toBe(2660);
    expect(res.body.open_pos.length).toBeGreaterThan(0);
  });

  it('attendants cannot read reports', async () => {
    const lena = await login(ctx.app, 'lena');
    expect((await lena.get('/api/reports/occupancy').set(p)).status).toBe(403);
    expect((await lena.get('/api/reports/inventory').set(p)).status).toBe(403);
  });
});

describe('audit trail', () => {
  it('records actions with actor attribution and filters by entity', async () => {
    // Perform a fresh action, then find it
    const priya = await login(ctx.app, 'priya');
    const arrivals = await priya.get('/api/reservations?view=arrivals').set(p);
    const nora = arrivals.body.find((r: { guest: string }) => r.guest === 'Nora Chen');
    await priya.post(`/api/reservations/${nora.id}/check-in`).set(p).send({});

    const audit = await marcus.get('/api/audit?entity_type=reservation').set(p);
    expect(audit.status).toBe(200);
    const entry = audit.body.find((a: { action: string; entity_id: number }) =>
      a.action === 'reservation.check_in' && a.entity_id === nora.id);
    expect(entry).toBeTruthy();
    expect(entry.user_name).toBe('Priya Nair');
    const details = JSON.parse(entry.details);
    expect(details.room).toBe('406');
  });

  it('filters by action prefix', async () => {
    const audit = await marcus.get('/api/audit?action=po.').set(p);
    expect(audit.body.length).toBeGreaterThan(0);
    for (const a of audit.body) expect(a.action.startsWith('po.')).toBe(true);
  });
});
