import type { DB } from './db.js';
import { nowIso } from './db.js';

export interface AuditEntry {
  property_id: number | null;
  user_id: number | null;
  action: string;
  entity_type: string;
  entity_id?: number | null;
  details?: Record<string, unknown>;
}

export function logAudit(db: DB, e: AuditEntry) {
  db.prepare(
    `INSERT INTO audit_log (property_id, user_id, action, entity_type, entity_id, details, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    e.property_id, e.user_id, e.action, e.entity_type, e.entity_id ?? null,
    JSON.stringify(e.details ?? {}), nowIso(),
  );
}
