import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openDb } from './db.js';
import { createApp } from './app.js';
import { seed } from './seed.js';

const here = dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.HOTELOS_DB ?? join(here, '..', 'data', 'hotelos.db');
// Deliberately not process.env.PORT — dev harnesses set that for the web server.
const port = Number(process.env.HOTELOS_API_PORT ?? 4310);

const db = openDb(dbPath);
const hasUsers = (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n > 0;
if (!hasUsers) {
  console.log('Empty database — seeding demo data…');
  seed(db);
  console.log('Seeded.');
}

const app = createApp(db);
app.listen(port, () => {
  console.log(`HotelOS API listening on http://localhost:${port}`);
});
