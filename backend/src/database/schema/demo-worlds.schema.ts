import type Database from 'better-sqlite3';
import { ensureColumn } from '../schema-helpers.js';

/**
 * Demo worlds: customizable example data for videos, screenshots and demos. Every row a world
 * creates is linked in demo_world_items so it can be regenerated or deleted without touching
 * real data. demo_outbox is the visible, simulated queue that replaces real WhatsApp sends.
 * Idempotent, runs at every boot.
 */
export function initDemoWorldsSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS demo_worlds (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      key TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL CHECK (kind IN ('personal','sales','services','delivery','fashion')),
      name TEXT NOT NULL,
      brand_json TEXT NOT NULL DEFAULT '{}',
      locale TEXT NOT NULL DEFAULT 'es-CO',
      params_json TEXT NOT NULL DEFAULT '{}',
      owner_user_id INTEGER,
      store_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE IF NOT EXISTS demo_world_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      world_id INTEGER NOT NULL REFERENCES demo_worlds(id) ON DELETE CASCADE,
      table_name TEXT NOT NULL,
      row_id INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_demo_world_items_world ON demo_world_items(world_id);
    CREATE TABLE IF NOT EXISTS demo_outbox (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      world_id INTEGER,
      store_id INTEGER,
      to_jid TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'text',
      body TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE INDEX IF NOT EXISTS idx_demo_outbox_world ON demo_outbox(world_id);
  `);
  ensureColumn(db, 'users', 'demo_world_id', 'demo_world_id INTEGER');
}
