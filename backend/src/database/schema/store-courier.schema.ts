import type Database from 'better-sqlite3';
import { ensureColumn } from '../schema-helpers.js';

/**
 * Couriers of a business: the people who deliver (identified by their WhatsApp number), the places
 * they save (parking spots, frequent drop points) and the assignments of delivery batches to them.
 * Idempotent.
 */
export function initStoreCourierSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS store_couriers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
      status TEXT NOT NULL DEFAULT 'offline' CHECK (status IN ('offline', 'available', 'busy')),
      vehicle TEXT,
      created_at TEXT NOT NULL,
      UNIQUE (store_id, phone)
    );
    CREATE INDEX IF NOT EXISTS idx_store_couriers_store ON store_couriers(store_id, active);

    CREATE TABLE IF NOT EXISTS store_courier_places (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      courier_id INTEGER NOT NULL REFERENCES store_couriers(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      lat REAL NOT NULL CHECK (lat BETWEEN -90 AND 90),
      lng REAL NOT NULL CHECK (lng BETWEEN -180 AND 180),
      address TEXT,
      note TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_store_courier_places_courier ON store_courier_places(courier_id);
    CREATE INDEX IF NOT EXISTS idx_store_courier_places_store ON store_courier_places(store_id);

    -- courier_id NULL + status 'queued' = the batch waits for a courier to be available.
    CREATE TABLE IF NOT EXISTS store_courier_assignments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      courier_id INTEGER REFERENCES store_couriers(id) ON DELETE SET NULL,
      batch_key TEXT NOT NULL,
      order_ids TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'assigned' CHECK (status IN ('queued', 'assigned', 'accepted', 'picked_up', 'delivering', 'done', 'cancelled')),
      -- JSON array of courier ids that said no to this batch (never offered to them again).
      declined_ids TEXT NOT NULL DEFAULT '[]',
      -- WhatsApp id of the offer message: a 👍 / 👎 on it answers the offer.
      offer_wa_id TEXT,
      assigned_at TEXT NOT NULL,
      accepted_at TEXT,
      picked_up_at TEXT,
      done_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_store_courier_assignments_store ON store_courier_assignments(store_id, status);
    CREATE INDEX IF NOT EXISTS idx_store_courier_assignments_courier ON store_courier_assignments(courier_id, status);
    CREATE INDEX IF NOT EXISTS idx_store_courier_assignments_offer ON store_courier_assignments(offer_wa_id);
  `);

  ensureColumn(db, 'store_orders', 'courier_id', 'courier_id INTEGER');
}
