import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { AZU, MER, login, makeApp, prop, type TestCtx } from './helpers.js';

let ctx: TestCtx;
beforeAll(() => { ctx = makeApp(); });

describe('auth & sessions', () => {
  it('rejects bad credentials', async () => {
    const res = await request(ctx.app).post('/api/auth/login').send({ username: 'priya', password: 'wrong' });
    expect(res.status).toBe(401);
  });

  it('logs in, reports identity and property roles, logs out', async () => {
    const agent = await login(ctx.app, 'priya');
    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.user.name).toBe('Priya Nair');
    expect(me.body.properties).toEqual([
      expect.objectContaining({ code: 'MER', role: 'front_desk' }),
    ]);
    await agent.post('/api/auth/logout');
    const after = await agent.get('/api/auth/me');
    expect(after.status).toBe(401);
  });

  it('owner has roles on both properties', async () => {
    const agent = await login(ctx.app, 'amelia');
    const me = await agent.get('/api/auth/me');
    expect(me.body.properties).toHaveLength(2);
  });

  it('requires auth for scoped routes', async () => {
    const res = await request(ctx.app).get('/api/rooms').set(prop());
    expect(res.status).toBe(401);
  });

  it('requires a property scope header', async () => {
    const agent = await login(ctx.app, 'priya');
    const res = await agent.get('/api/rooms');
    expect(res.status).toBe(401);
  });
});

describe('multi-property isolation', () => {
  it('blocks access to a property the user is not a member of', async () => {
    const marcus = await login(ctx.app, 'marcus'); // GM of MER only
    const res = await marcus.get('/api/rooms').set(prop(AZU));
    expect(res.status).toBe(403);
  });

  it('scopes data to the selected property', async () => {
    const amelia = await login(ctx.app, 'amelia');
    const mer = await amelia.get('/api/rooms').set(prop(MER));
    const azu = await amelia.get('/api/rooms').set(prop(AZU));
    expect(mer.body).toHaveLength(24);
    expect(azu.body).toHaveLength(12);
    const merNumbers = mer.body.map((r: { number: string }) => r.number);
    expect(merNumbers).toContain('204');
    expect(azu.body.map((r: { number: string }) => r.number)).not.toContain('204');
  });
});

describe('role gates', () => {
  it('attendant cannot approve purchase orders', async () => {
    const lena = await login(ctx.app, 'lena');
    const res = await lena.post('/api/purchasing/pos/3/approve').set(prop());
    expect(res.status).toBe(403);
  });

  it('front desk cannot view the audit log; finance can', async () => {
    const priya = await login(ctx.app, 'priya');
    expect((await priya.get('/api/audit').set(prop())).status).toBe(403);
    const grace = await login(ctx.app, 'grace');
    const res = await grace.get('/api/audit').set(prop());
    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThan(5);
  });

  it('attendant cannot manage users; GM can list them', async () => {
    const lena = await login(ctx.app, 'lena');
    expect((await lena.get('/api/users').set(prop())).status).toBe(403);
    const marcus = await login(ctx.app, 'marcus');
    const res = await marcus.get('/api/users').set(prop());
    expect(res.status).toBe(200);
    expect(res.body.map((u: { username: string }) => u.username)).toContain('rosa');
  });
});
