import express from 'express';
import cookieParser from 'cookie-parser';
import type { DB } from './db.js';
import { requireAuth, withProperty } from './auth.js';
import { ApiError } from './errors.js';
import { authRoutes } from './routes/auth.js';
import { roomRoutes } from './routes/rooms.js';
import { reservationRoutes } from './routes/reservations.js';
import { housekeepingRoutes } from './routes/housekeeping.js';
import { maintenanceRoutes } from './routes/maintenance.js';
import { inventoryRoutes } from './routes/inventory.js';
import { purchasingRoutes } from './routes/purchasing.js';
import { auditRoutes, reportRoutes } from './routes/reports.js';
import { userRoutes } from './routes/users.js';

export function createApp(db: DB) {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());

  app.get('/api/health', (_req, res) => res.json({ ok: true, service: 'hotelos' }));
  app.use('/api/auth', authRoutes(db));

  // Everything below is authenticated and property-scoped
  const scoped = express.Router();
  scoped.use(requireAuth(db), withProperty());
  scoped.use('/rooms', roomRoutes(db));
  scoped.use('/reservations', reservationRoutes(db));
  scoped.use('/housekeeping', housekeepingRoutes(db));
  scoped.use('/maintenance', maintenanceRoutes(db));
  scoped.use('/inventory', inventoryRoutes(db));
  scoped.use('/purchasing', purchasingRoutes(db));
  scoped.use('/reports', reportRoutes(db));
  scoped.use('/audit', auditRoutes(db));
  scoped.use('/users', userRoutes(db));
  app.use('/api', scoped);

  // Error handler: ApiError → status + message; anything else → 500
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err instanceof ApiError) {
      res.status(err.status).json({ error: err.message });
    } else {
      console.error(err);
      res.status(500).json({ error: 'Something went wrong on our side' });
    }
  });

  return app;
}
