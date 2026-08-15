import { beforeAll, describe, expect, it } from 'vitest';
import type TestAgent from 'supertest/lib/agent.js';
import { login, makeApp, prop, type TestCtx } from './helpers.js';

let ctx: TestCtx;
let rosa: TestAgent;   // hk supervisor
let lena: TestAgent;   // attendant
let diego: TestAgent;  // attendant

beforeAll(async () => {
  ctx = makeApp();
  [rosa, lena, diego] = await Promise.all([
    login(ctx.app, 'rosa'), login(ctx.app, 'lena'), login(ctx.app, 'diego'),
  ]);
});

const p = prop();

async function roomByNumber(agent: TestAgent, number: string) {
  const rooms = await agent.get('/api/rooms').set(p);
  return rooms.body.find((r: { number: string }) => r.number === number);
}

describe('housekeeping flow', () => {
  it('attendants only see their own tasks', async () => {
    const mine = await lena.get('/api/housekeeping/tasks?open=1').set(p);
    expect(mine.status).toBe(200);
    for (const t of mine.body) expect(t.assigned_name).toBe('Lena Kowalski');
    const board = await rosa.get('/api/housekeeping/tasks?open=1').set(p);
    expect(board.body.length).toBeGreaterThan(mine.body.length);
  });

  it('attendant cannot start a task assigned to someone else', async () => {
    const board = await rosa.get('/api/housekeeping/tasks?open=1').set(p);
    const diegosTask = board.body.find((t: { assigned_name: string; status: string }) =>
      t.assigned_name === 'Diego Fuentes' && t.status === 'pending');
    expect(diegosTask).toBeTruthy();
    const res = await lena.post(`/api/housekeeping/tasks/${diegosTask.id}/start`).set(p);
    expect(res.status).toBe(403);
  });

  it('full clean cycle: start → complete makes the room clean', async () => {
    const board = await lena.get('/api/housekeeping/tasks?open=1').set(p);
    const task = board.body.find((t: { status: string; room_number: string }) =>
      t.status === 'pending' && t.room_number === '103');
    expect(task).toBeTruthy();
    expect((await lena.post(`/api/housekeeping/tasks/${task.id}/start`).set(p)).status).toBe(200);
    expect((await lena.post(`/api/housekeeping/tasks/${task.id}/complete`).set(p).send({})).status).toBe(200);
    const room = await roomByNumber(rosa, '103');
    expect(room.hk_status).toBe('clean');
  });

  it('supervisor inspection pass marks the room inspected', async () => {
    const board = await rosa.get('/api/housekeeping/tasks?status=done').set(p);
    const task = board.body.find((t: { room_number: string }) => t.room_number === '103');
    expect(task).toBeTruthy();
    const res = await rosa.post(`/api/housekeeping/tasks/${task.id}/inspect`).set(p)
      .send({ passed: true, notes: 'Spotless' });
    expect(res.status).toBe(200);
    const room = await roomByNumber(rosa, '103');
    expect(room.hk_status).toBe('inspected');
  });

  it('failed inspection re-dirties the room and auto-creates a recheck for the same attendant', async () => {
    // Diego's seeded task on 402 is already done
    const board = await rosa.get('/api/housekeeping/tasks?status=done').set(p);
    const task = board.body.find((t: { room_number: string }) => t.room_number === '402');
    expect(task).toBeTruthy();
    const res = await rosa.post(`/api/housekeeping/tasks/${task.id}/inspect`).set(p)
      .send({ passed: false, notes: 'Mirror streaks' });
    expect(res.status).toBe(200);
    const room = await roomByNumber(rosa, '402');
    expect(room.hk_status).toBe('dirty');
    const after = await rosa.get('/api/housekeeping/tasks?open=1').set(p);
    const recheck = after.body.find((t: { room_number: string; type: string; status: string }) =>
      t.room_number === '402' && t.type === 'recheck' && t.status === 'pending');
    expect(recheck).toBeTruthy();
    expect(recheck.assigned_name).toBe('Diego Fuentes');
    expect(recheck.priority).toBe('high');
  });

  it('attendants cannot inspect', async () => {
    const board = await rosa.get('/api/housekeeping/tasks?open=1').set(p);
    const anyDone = board.body.find((t: { status: string }) => t.status === 'done');
    // complete diego's stayover to have a done task if none
    let target = anyDone;
    if (!target) {
      const stayover = board.body.find((t: { type: string; status: string }) => t.type === 'stayover' && t.status === 'pending');
      await diego.post(`/api/housekeeping/tasks/${stayover.id}/start`).set(p);
      await diego.post(`/api/housekeeping/tasks/${stayover.id}/complete`).set(p).send({});
      target = stayover;
    }
    const res = await diego.post(`/api/housekeeping/tasks/${target.id}/inspect`).set(p).send({ passed: true });
    expect(res.status).toBe(403);
  });

  it('supervisor can create and assign a task; attendant roster shows workload', async () => {
    const room = await roomByNumber(rosa, '306');
    const created = await rosa.post('/api/housekeeping/tasks').set(p)
      .send({ room_id: room.id, type: 'deep_clean', priority: 'low', notes: 'Quarterly deep clean' });
    expect(created.status).toBe(201);
    const attendants = await rosa.get('/api/housekeeping/attendants').set(p);
    expect(attendants.body.map((a: { name: string }) => a.name).sort()).toEqual(['Diego Fuentes', 'Lena Kowalski']);
    const assign = await rosa.post(`/api/housekeeping/tasks/${created.body.id}/assign`).set(p)
      .send({ user_id: attendants.body[0].id });
    expect(assign.status).toBe(200);
  });

  it('front desk cannot inspect or assign', async () => {
    const priya = await login(ctx.app, 'priya');
    const board = await rosa.get('/api/housekeeping/tasks?open=1').set(p);
    const t = board.body[0];
    expect((await priya.post(`/api/housekeeping/tasks/${t.id}/inspect`).set(p).send({ passed: true })).status).toBe(403);
    expect((await priya.post(`/api/housekeeping/tasks/${t.id}/assign`).set(p).send({ user_id: 5 })).status).toBe(403);
  });
});
