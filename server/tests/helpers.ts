import request from 'supertest';
import type TestAgent from 'supertest/lib/agent.js';
import { openDb, type DB } from '../src/db.js';
import { seed } from '../src/seed.js';
import { createApp } from '../src/app.js';

export const MER = 1;
export const AZU = 2;

export interface TestCtx {
  app: ReturnType<typeof createApp>;
  db: DB;
}

export function makeApp(): TestCtx {
  const db = openDb(':memory:');
  seed(db);
  const app = createApp(db);
  return { app, db };
}

/** Login as a seeded user; returns an agent that keeps the session cookie. */
export async function login(app: TestCtx['app'], username: string): Promise<TestAgent> {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ username, password: 'demo1234' });
  if (res.status !== 200) throw new Error(`Login failed for ${username}: ${res.status} ${JSON.stringify(res.body)}`);
  return agent;
}

export const prop = (pid = MER) => ({ 'x-property-id': String(pid) });
