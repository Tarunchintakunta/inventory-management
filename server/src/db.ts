import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type DB = DatabaseSync;

export const nowIso = () => new Date().toISOString();

/** YYYY-MM-DD in local time, offset by N days */
export function dayStr(offsetDays = 0, from = new Date()): string {
  const d = new Date(from);
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS properties (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  timezone TEXT NOT NULL DEFAULT 'UTC',
  address TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_roles (
  user_id INTEGER NOT NULL REFERENCES users(id),
  property_id INTEGER NOT NULL REFERENCES properties(id),
  role TEXT NOT NULL,
  PRIMARY KEY (user_id, property_id)
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS room_types (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER NOT NULL REFERENCES properties(id),
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  base_rate REAL NOT NULL DEFAULT 0,
  capacity INTEGER NOT NULL DEFAULT 2
);

CREATE TABLE IF NOT EXISTS rooms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER NOT NULL REFERENCES properties(id),
  room_type_id INTEGER NOT NULL REFERENCES room_types(id),
  number TEXT NOT NULL,
  floor INTEGER NOT NULL DEFAULT 1,
  hk_status TEXT NOT NULL DEFAULT 'clean',        -- dirty | clean | inspected
  occupancy TEXT NOT NULL DEFAULT 'vacant',       -- vacant | occupied
  ooo INTEGER NOT NULL DEFAULT 0,                 -- out of order flag
  ooo_reason TEXT,
  notes TEXT NOT NULL DEFAULT '',
  UNIQUE (property_id, number)
);

CREATE TABLE IF NOT EXISTS guests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  vip INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reservations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER NOT NULL REFERENCES properties(id),
  confirmation TEXT NOT NULL UNIQUE,
  guest_id INTEGER NOT NULL REFERENCES guests(id),
  room_type_id INTEGER NOT NULL REFERENCES room_types(id),
  room_id INTEGER REFERENCES rooms(id),
  status TEXT NOT NULL DEFAULT 'booked',          -- booked | checked_in | checked_out | cancelled | no_show
  check_in_date TEXT NOT NULL,
  check_out_date TEXT NOT NULL,
  adults INTEGER NOT NULL DEFAULT 2,
  children INTEGER NOT NULL DEFAULT 0,
  rate REAL NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'direct',
  notes TEXT NOT NULL DEFAULT '',
  checked_in_at TEXT,
  checked_out_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS housekeeping_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER NOT NULL REFERENCES properties(id),
  room_id INTEGER NOT NULL REFERENCES rooms(id),
  type TEXT NOT NULL DEFAULT 'checkout_clean',    -- checkout_clean | stayover | deep_clean | recheck
  status TEXT NOT NULL DEFAULT 'pending',         -- pending | in_progress | done | inspected | failed | cancelled
  priority TEXT NOT NULL DEFAULT 'normal',        -- low | normal | high
  assigned_to INTEGER REFERENCES users(id),
  due_date TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  started_at TEXT,
  completed_at TEXT,
  inspected_by INTEGER REFERENCES users(id),
  inspected_at TEXT,
  inspection_status TEXT,                         -- passed | failed
  inspection_notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS maintenance_tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER NOT NULL REFERENCES properties(id),
  room_id INTEGER REFERENCES rooms(id),
  location TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'general',       -- plumbing | electrical | hvac | furniture | appliance | general
  priority TEXT NOT NULL DEFAULT 'medium',        -- low | medium | high | urgent
  status TEXT NOT NULL DEFAULT 'open',            -- open | in_progress | on_hold | resolved | closed
  set_room_ooo INTEGER NOT NULL DEFAULT 0,
  reported_by INTEGER REFERENCES users(id),
  assigned_to INTEGER REFERENCES users(id),
  resolved_at TEXT,
  resolution_notes TEXT,
  closed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS storage_locations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER NOT NULL REFERENCES properties(id),
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'store'              -- store | pantry | kitchen | bar | maintenance
);

CREATE TABLE IF NOT EXISTS item_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS vendors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER NOT NULL REFERENCES properties(id),
  name TEXT NOT NULL,
  contact_name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  terms TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER NOT NULL REFERENCES properties(id),
  category_id INTEGER NOT NULL REFERENCES item_categories(id),
  name TEXT NOT NULL,
  sku TEXT NOT NULL UNIQUE,
  unit TEXT NOT NULL DEFAULT 'each',
  cost_per_unit REAL NOT NULL DEFAULT 0,
  par_level REAL NOT NULL DEFAULT 0,
  reorder_point REAL NOT NULL DEFAULT 0,
  reorder_qty REAL NOT NULL DEFAULT 0,
  vendor_id INTEGER REFERENCES vendors(id),
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS stock_levels (
  item_id INTEGER NOT NULL REFERENCES items(id),
  location_id INTEGER NOT NULL REFERENCES storage_locations(id),
  qty REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (item_id, location_id)
);

CREATE TABLE IF NOT EXISTS stock_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER NOT NULL REFERENCES properties(id),
  item_id INTEGER NOT NULL REFERENCES items(id),
  location_id INTEGER NOT NULL REFERENCES storage_locations(id),
  delta REAL NOT NULL,                            -- signed quantity change
  type TEXT NOT NULL,                             -- receive | consume | waste | transfer | adjust | count
  unit_cost REAL NOT NULL DEFAULT 0,
  reason TEXT NOT NULL DEFAULT '',
  ref_type TEXT,                                  -- po | requisition | task | manual
  ref_id INTEGER,
  transfer_group TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS purchase_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER NOT NULL REFERENCES properties(id),
  vendor_id INTEGER NOT NULL REFERENCES vendors(id),
  po_number TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'draft',           -- draft | submitted | approved | partially_received | received | cancelled
  notes TEXT NOT NULL DEFAULT '',
  expected_date TEXT,
  created_by INTEGER REFERENCES users(id),
  submitted_at TEXT,
  approved_by INTEGER REFERENCES users(id),
  approved_at TEXT,
  received_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS po_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  po_id INTEGER NOT NULL REFERENCES purchase_orders(id),
  item_id INTEGER NOT NULL REFERENCES items(id),
  qty REAL NOT NULL,
  unit_cost REAL NOT NULL,
  received_qty REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS requisitions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER NOT NULL REFERENCES properties(id),
  department TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',         -- pending | approved | rejected | fulfilled | converted
  needed_by TEXT,
  notes TEXT NOT NULL DEFAULT '',
  requested_by INTEGER REFERENCES users(id),
  decided_by INTEGER REFERENCES users(id),
  decided_at TEXT,
  po_id INTEGER REFERENCES purchase_orders(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS requisition_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  requisition_id INTEGER NOT NULL REFERENCES requisitions(id),
  item_id INTEGER NOT NULL REFERENCES items(id),
  qty REAL NOT NULL,
  notes TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER REFERENCES properties(id),
  user_id INTEGER REFERENCES users(id),
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id INTEGER,
  details TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_res_prop_dates ON reservations (property_id, check_in_date, check_out_date);
CREATE INDEX IF NOT EXISTS idx_res_status ON reservations (status);
CREATE INDEX IF NOT EXISTS idx_rooms_prop ON rooms (property_id);
CREATE INDEX IF NOT EXISTS idx_hk_prop_status ON housekeeping_tasks (property_id, status);
CREATE INDEX IF NOT EXISTS idx_maint_prop_status ON maintenance_tickets (property_id, status);
CREATE INDEX IF NOT EXISTS idx_moves_item ON stock_movements (item_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_prop ON audit_log (property_id, created_at);
`;

export function openDb(path: string): DB {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON;');
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  return db;
}

/**
 * Run fn atomically. Savepoints nest, so services can call each other freely;
 * releasing the outermost savepoint commits.
 */
let spCounter = 0;
export function tx<T>(db: DB, fn: () => T): T {
  const name = `sp${spCounter++}`;
  db.exec(`SAVEPOINT ${name}`);
  try {
    const out = fn();
    db.exec(`RELEASE ${name}`);
    return out;
  } catch (err) {
    db.exec(`ROLLBACK TO ${name}`);
    db.exec(`RELEASE ${name}`);
    throw err;
  }
}
