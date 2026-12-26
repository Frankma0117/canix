import type Database from 'better-sqlite3';
import { ensureColumn } from '../schema-helpers.js';

/** `users.license`: the single "licencia de modo" of each person (see services/permissions/licenses.ts). */
export function addLicenseColumn(db: Database.Database): void {
  ensureColumn(db, 'users', 'license', 'license TEXT');
}

const OLD_KIND_CHECK = "CHECK (kind IN ('sales', 'services'))";
const NEW_KIND_CHECK = "CHECK (kind IN ('sales', 'services', 'delivery'))";

/**
 * `stores.kind` was created with CHECK (kind IN ('sales', 'services')); a delivery company needs a
 * third value. SQLite can't alter a CHECK, and rebuilding `stores` (the parent of a dozen tables)
 * is far riskier than editing its stored definition: loosening a constraint this way is the one
 * schema_writable edit the SQLite docs call safe (no existing row can violate it). Idempotent.
 */
export function allowDeliveryStoreKind(db: Database.Database): void {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'stores'").get() as { sql: string } | undefined;
  if (!row?.sql.includes(OLD_KIND_CHECK)) return;
  const version = db.pragma('schema_version', { simple: true }) as number;
  db.unsafeMode(true); // better-sqlite3 turns on SQLite's defensive mode, which blocks writable_schema
  db.pragma('writable_schema = ON');
  try {
    db.prepare("UPDATE sqlite_master SET sql = replace(sql, ?, ?) WHERE type = 'table' AND name = 'stores'").run(OLD_KIND_CHECK, NEW_KIND_CHECK);
    db.pragma(`schema_version = ${version + 1}`);
  } finally {
    db.pragma('writable_schema = OFF');
    db.unsafeMode(false);
  }
  const check = db.pragma('integrity_check', { simple: true });
  if (check !== 'ok') throw new Error(`[DB] integrity_check failed after relaxing stores.kind: ${String(check)}`);
}
