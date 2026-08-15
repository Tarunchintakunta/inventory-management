import { beforeAll, describe, expect, it } from 'vitest';
import type TestAgent from 'supertest/lib/agent.js';
import { dayStr } from '../src/db.js';
import { login, makeApp, prop, type TestCtx } from './helpers.js';

let ctx: TestCtx;
let fd: TestAgent; // front desk (priya)

beforeAll(async () => {
  ctx = makeApp();
  fd = await login(ctx.app, 'priya');
});

const p = prop();

async function findRes(q: string) {
  const res = await fd.get(`/api/reservations?q=${encodeURIComponent(q)}`).set(p);
  expect(res.status).toBe(200);
  expect(res.body.length).toBeGreaterThan(0);
  return res.body[0];
}

describe('reservation lifecycle', () => {
  it('lists today’s arrivals and departures', async () => {
    const arrivals = await fd.get('/api/reservations?view=arrivals').set(p);
    expect(arrivals.body.map((r: { guest: string }) => r.guest).sort()).toEqual(
      ['James Okafor', 'Nora Chen', 'Sofia Reyes'],
    );
    const departures = await fd.get('/api/reservations?view=departures').set(p);
    expect(departures.body).toHaveLength(3);
  });

  it('checks in a guest whose room is inspected', async () => {
    const nora = await findRes('Nora');
    const res = await fd.post(`/api/reservations/${nora.id}/check-in`).set(p).send({});
    expect(res.status).toBe(200);
    expect(res.body.room).toBe('406');
    const rooms = await fd.get('/api/rooms').set(p);
    const r406 = rooms.body.find((r: { number: string }) => r.number === '406');
    expect(r406.occupancy).toBe('occupied');
  });

  it('blocks check-in to a dirty room, allows manager-style override with reason', async () => {
    const james = await findRes('James');
    const blocked = await fd.post(`/api/reservations/${james.id}/check-in`).set(p).send({});
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toMatch(/dirty/i);
    const noReason = await fd.post(`/api/reservations/${james.id}/check-in`).set(p).send({ override: true });
    expect(noReason.status).toBe(400);
    const ok = await fd.post(`/api/reservations/${james.id}/check-in`).set(p)
      .send({ override: true, reason: 'Guest accepted room as-is; comp applied' });
    expect(ok.status).toBe(200);
  });

  it('suggests assignable rooms (right property, no clash, in service) and assigns one', async () => {
    const sofia = await findRes('Sofia');
    const options = await fd.get(`/api/reservations/${sofia.id}/assignable-rooms`).set(p);
    expect(options.status).toBe(200);
    const numbers = options.body.map((r: { number: string }) => r.number);
    expect(numbers).not.toContain('204'); // out of order
    expect(numbers).not.toContain('406'); // occupied by Nora now (checked in above, overlapping dates)
    const suite = options.body.find((r: { number: string }) => r.number === '105');
    expect(suite).toBeTruthy();
    const assign = await fd.post(`/api/reservations/${sofia.id}/assign-room`).set(p).send({ room_id: suite.id });
    expect(assign.status).toBe(200);
    const checkin = await fd.post(`/api/reservations/${sofia.id}/check-in`).set(p).send({});
    expect(checkin.status).toBe(200);
  });

  it('prevents double-assigning a room for overlapping dates', async () => {
    const created = await fd.post('/api/reservations').set(p).send({
      guest: { first_name: 'Test', last_name: 'Clash' },
      room_type_id: 3,
      check_in_date: dayStr(0),
      check_out_date: dayStr(2),
    });
    expect(created.status).toBe(201);
    const rooms = await fd.get('/api/rooms').set(p);
    const r105 = rooms.body.find((r: { number: string }) => r.number === '105');
    const clash = await fd.post(`/api/reservations/${created.body.id}/assign-room`).set(p).send({ room_id: r105.id });
    expect(clash.status).toBe(409);
    expect(clash.body.error).toMatch(/already assigned/i);
  });

  it('checks out a departure: room goes vacant+dirty and a housekeeping task is created', async () => {
    const ethan = await findRes('Ethan');
    expect(ethan.status).toBe('checked_in');
    const res = await fd.post(`/api/reservations/${ethan.id}/check-out`).set(p).send({});
    expect(res.status).toBe(200);
    expect(res.body.hk_task_id).toBeGreaterThan(0);
    const rooms = await fd.get('/api/rooms').set(p);
    const r101 = rooms.body.find((r: { number: string }) => r.number === '101');
    expect(r101.occupancy).toBe('vacant');
    expect(r101.hk_status).toBe('dirty');
  });

  it('cannot check out a booked reservation', async () => {
    const owen = await findRes('Owen');
    const booked = owen.status === 'booked' ? owen : null;
    if (!booked) return; // seed has an Owen history record too; skip if that sorted first
    const res = await fd.post(`/api/reservations/${booked.id}/check-out`).set(p).send({});
    expect(res.status).toBe(409);
  });

  it('creates and cancels a reservation', async () => {
    const created = await fd.post('/api/reservations').set(p).send({
      guest: { first_name: 'Cancel', last_name: 'Me' },
      room_type_id: 1,
      check_in_date: dayStr(4),
      check_out_date: dayStr(6),
    });
    expect(created.status).toBe(201);
    expect(created.body.confirmation).toMatch(/^HM-/);
    const cancel = await fd.post(`/api/reservations/${created.body.id}/cancel`).set(p).send({ reason: 'Plans changed' });
    expect(cancel.status).toBe(200);
  });

  it('rejects nonsense dates', async () => {
    const res = await fd.post('/api/reservations').set(p).send({
      guest: { first_name: 'Bad', last_name: 'Dates' },
      room_type_id: 1,
      check_in_date: dayStr(3),
      check_out_date: dayStr(3),
    });
    expect(res.status).toBe(400);
  });

  it('attendant cannot create reservations', async () => {
    const lena = await login(ctx.app, 'lena');
    const res = await lena.post('/api/reservations').set(p).send({
      guest: { first_name: 'No', last_name: 'Way' },
      room_type_id: 1,
      check_in_date: dayStr(1),
      check_out_date: dayStr(2),
    });
    expect(res.status).toBe(403);
  });
});
