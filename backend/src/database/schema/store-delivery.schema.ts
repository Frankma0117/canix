import type Database from 'better-sqlite3';
import { ensureColumn } from '../schema-helpers.js';

/**
 * Delivery management: saved addresses of customers (with an optional WhatsApp pin), the delivery
 * batching settings of a store and the clock of perishable orders (`ready_at`). Idempotent.
 */
export function initStoreDeliverySchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS store_customer_addresses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      customer_id INTEGER NOT NULL REFERENCES store_customers(id) ON DELETE CASCADE,
      label TEXT,
      address TEXT NOT NULL,
      reference TEXT,
      lat REAL CHECK (lat IS NULL OR lat BETWEEN -90 AND 90),
      lng REAL CHECK (lng IS NULL OR lng BETWEEN -180 AND 180),
      is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
      last_used_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_store_customer_addresses_customer ON store_customer_addresses(customer_id, last_used_at);
    CREATE INDEX IF NOT EXISTS idx_store_customer_addresses_store ON store_customer_addresses(store_id);
  `);

  ensureColumn(db, 'stores', 'batch_max_orders', 'batch_max_orders INTEGER NOT NULL DEFAULT 4');
  ensureColumn(db, 'stores', 'batch_max_wait_min', 'batch_max_wait_min INTEGER NOT NULL DEFAULT 20');
  ensureColumn(db, 'stores', 'avg_stop_min', 'avg_stop_min INTEGER NOT NULL DEFAULT 8');
  ensureColumn(db, 'stores', 'batch_radius_km', 'batch_radius_km REAL NOT NULL DEFAULT 1.5');

  ensureColumn(db, 'store_orders', 'ready_at', 'ready_at TEXT');
  ensureColumn(db, 'store_orders', 'address_id', 'address_id INTEGER');
  ensureColumn(db, 'store_orders', 'lat', 'lat REAL');
  ensureColumn(db, 'store_orders', 'lng', 'lng REAL');
}
