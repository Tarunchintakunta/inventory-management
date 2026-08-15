import { beforeAll, describe, expect, it } from 'vitest';
import type TestAgent from 'supertest/lib/agent.js';
import { login, makeApp, prop, type TestCtx } from './helpers.js';

let ctx: TestCtx;
let sam: TestAgent;    // maintenance
let priya: TestAgent;  // front desk

beforeAll(async () => {
  ctx = makeApp();
  [sam, priya] = await Promise.all([login(ctx.app, 'sam'), login(ctx.app, 'priya')]);
});

const p = prop();

async function roomByNumber(number: string) {
  const rooms = await sam.get('/api/rooms').set(p);
  return rooms.body.find((r: { number: string }) => r.number === number);
}

describe('maintenance flow', () => {
  it('front desk can report a ticket but cannot take a room out of order', async () => {
    const room = await roomByNumber('301');
    const blocked = await priya.post('/api/maintenance').set(p).send({
      title: 'Wobbly desk chair', room_id: room.id, set_room_ooo: true,
    });
    expect(blocked.status).toBe(400);
    const ok = await priya.post('/api/maintenance').set(p).send({
      title: 'Wobbly desk chair', room_id: room.id, category: 'furniture', priority: 'low',
    });
    expect(ok.status).toBe(201);
  });

  it('maintenance takes a room out of order via a ticket', async () => {
    const room = await roomByNumber('301');
    const res = await sam.post('/api/maintenance').set(p).send({
      title: 'Rewire bedside sockets', description: 'Sparking outlet reported', room_id: room.id,
      category: 'electrical', priority: 'high', set_room_ooo: true,
    });
    expect(res.status).toBe(201);
    const after = await roomByNumber('301');
    expect(after.ooo).toBe(1);
    expect(after.ooo_reason).toBe('Rewire bedside sockets');
  });

  it('cannot OOO an occupied room', async () => {
    const room = await roomByNumber('202'); // Maya Patel in house
    const res = await sam.post('/api/maintenance').set(p).send({
      title: 'AC filter swap', room_id: room.id, set_room_ooo: true,
    });
    expect(res.status).toBe(409);
  });

  it('resolving an OOO ticket requires notes, returns the room to service dirty, and queues a clean', async () => {
    const tickets = await sam.get('/api/maintenance?status=open').set(p);
    const ticket = tickets.body.find((t: { title: string }) => t.title === 'Rewire bedside sockets');
    expect(ticket).toBeTruthy();
    const noNotes = await sam.post(`/api/maintenance/${ticket.id}/resolve`).set(p).send({});
    expect(noNotes.status).toBe(400);
    const res = await sam.post(`/api/maintenance/${ticket.id}/resolve`).set(p)
      .send({ notes: 'Replaced outlet and breaker tested' });
    expect(res.status).toBe(200);
    const room = await roomByNumber('301');
    expect(room.ooo).toBe(0);
    expect(room.hk_status).toBe('dirty');
    const tasks = await sam.get('/api/housekeeping/tasks?open=1').set(p);
    const clean = tasks.body.find((t: { room_number: string; type: string }) =>
      t.room_number === '301' && t.type === 'deep_clean');
    expect(clean).toBeTruthy();
  });

  it('only resolved tickets can be closed; front desk cannot close', async () => {
    const tickets = await sam.get('/api/maintenance').set(p);
    const resolved = tickets.body.find((t: { status: string }) => t.status === 'resolved');
    const open = tickets.body.find((t: { status: string }) => t.status === 'open');
    expect((await sam.post(`/api/maintenance/${open.id}/close`).set(p)).status).toBe(409);
    expect((await priya.post(`/api/maintenance/${resolved.id}/close`).set(p)).status).toBe(403);
    expect((await sam.post(`/api/maintenance/${resolved.id}/close`).set(p)).status).toBe(200);
  });

  it('assign and reprioritize a ticket', async () => {
    const tickets = await sam.get('/api/maintenance?status=open').set(p);
    const lobby = tickets.body.find((t: { title: string }) => t.title.includes('Chandelier'));
    const techs = await sam.get('/api/maintenance/technicians').set(p);
    expect(techs.body[0].name).toBe('Sam Whitaker');
    const res = await sam.patch(`/api/maintenance/${lobby.id}`).set(p)
      .send({ assigned_to: techs.body[0].id, priority: 'high', status: 'in_progress' });
    expect(res.status).toBe(200);
    const after = await sam.get(`/api/maintenance/${lobby.id}`).set(p);
    expect(after.body.assigned_name).toBe('Sam Whitaker');
    expect(after.body.priority).toBe('high');
    expect(after.body.status).toBe('in_progress');
  });
});
