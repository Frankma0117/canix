import type Database from 'better-sqlite3';
import { ensureColumn } from '../schema-helpers.js';

/**
 * Delivery companies (stores.kind = 'delivery'): partner businesses whose menu the company
 * delivers, and the pickups an order generates (one per partner involved). Idempotent.
 */
export function initStorePartnersSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS delivery_partners (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      phone TEXT,
      address TEXT,
      lat REAL CHECK (lat IS NULL OR lat BETWEEN -90 AND 90),
      lng REAL CHECK (lng IS NULL OR lng BETWEEN -180 AND 180),
      prep_time_min INTEGER NOT NULL DEFAULT 15,
      active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
      commission_pct REAL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_delivery_partners_store ON delivery_partners(store_id, active);

    CREATE TABLE IF NOT EXISTS store_order_pickups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES store_orders(id) ON DELETE CASCADE,
      partner_id INTEGER NOT NULL REFERENCES delivery_partners(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready', 'picked_up')),
      ready_at TEXT,
      picked_up_at TEXT,
      notice_wa_id TEXT,
      created_at TEXT NOT NULL,
      UNIQUE (order_id, partner_id)
    );
    CREATE INDEX IF NOT EXISTS idx_store_order_pickups_partner ON store_order_pickups(partner_id, status);
    CREATE INDEX IF NOT EXISTS idx_store_order_pickups_notice ON store_order_pickups(notice_wa_id);
  `);
  ensureColumn(db, 'store_products', 'partner_id', 'partner_id INTEGER REFERENCES delivery_partners(id) ON DELETE SET NULL');
  ensureColumn(db, 'store_categories', 'partner_id', 'partner_id INTEGER REFERENCES delivery_partners(id) ON DELETE SET NULL');
  ensureColumn(db, 'stores', 'delivery_per_km', 'delivery_per_km INTEGER NOT NULL DEFAULT 0');
}
