import type Database from 'better-sqlite3';
import { ensureColumn } from '../schema-helpers.js';
import { nowLocal } from '../../shared/utils/datetime.js';

/**
 * Customer notices per order event (editable templates, one log row per sent notice), payment
 * receipts read from photos with the people who validate them, payment accounts to compare against
 * and the emojis a business uses to answer by reaction. Idempotent.
 */
export const NOTIFICATION_EVENT_KEYS = [
  'order_received',
  'payment_received',
  'payment_approved',
  'payment_rejected',
  'preparing',
  'ready',
  'courier_assigned',
  'on_the_way',
  'delivered',
  'thanks',
  'cancelled',
] as const;

export function initStoreNotificationsSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS store_notification_templates (
      store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      event TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
      -- '' = use the default text of the event.
      body TEXT NOT NULL DEFAULT '',
      -- Only used by 'thanks': minutes after delivery.
      delay_min INTEGER,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (store_id, event)
    );

    CREATE TABLE IF NOT EXISTS store_notification_log (
      order_id INTEGER NOT NULL REFERENCES store_orders(id) ON DELETE CASCADE,
      event TEXT NOT NULL,
      sent_at TEXT NOT NULL,
      PRIMARY KEY (order_id, event)
    );

    -- store_id = 0 is the "existing businesses were switched off" mark, written once.
    CREATE TABLE IF NOT EXISTS store_notification_init (
      store_id INTEGER PRIMARY KEY,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS store_receipts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES store_orders(id) ON DELETE CASCADE,
      store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      image_path TEXT,
      bank TEXT,
      amount INTEGER,
      reference TEXT,
      payer_name TEXT,
      payer_hint TEXT,
      receiver_name TEXT,
      receiver_hint TEXT,
      paid_at TEXT,
      confidence REAL,
      flags_json TEXT NOT NULL DEFAULT '[]',
      verdict TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
      decided_by TEXT,
      decided_at TEXT,
      -- Validators already got the summary (a receipt of a cart waits for the order to be placed).
      notified INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_store_receipts_store ON store_receipts(store_id, status);
    CREATE INDEX IF NOT EXISTS idx_store_receipts_order ON store_receipts(order_id);
    -- The same transaction reference twice is an alert, not an error: this only speeds up the lookup.
    CREATE INDEX IF NOT EXISTS idx_store_receipts_ref ON store_receipts(reference, bank) WHERE reference IS NOT NULL;

    -- WhatsApp summaries sent to a validator, so their reaction decides the receipt.
    CREATE TABLE IF NOT EXISTS store_receipt_notices (
      wa_message_id TEXT PRIMARY KEY,
      receipt_id INTEGER NOT NULL REFERENCES store_receipts(id) ON DELETE CASCADE,
      store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      phone TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS store_receipt_validators (
      store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      phone TEXT NOT NULL,
      name TEXT,
      PRIMARY KEY (store_id, phone)
    );
  `);

  // Which kind of use a row of store_ai_usage counts: product photos ('image') or receipts read ('receipt').
  ensureColumn(db, 'store_ai_usage', 'kind', "kind TEXT NOT NULL DEFAULT 'image'");

  // Accounts customers pay to (JSON [{bank, holder, number}]); only the data to compare, never full statements.
  ensureColumn(db, 'stores', 'payment_accounts', 'payment_accounts TEXT');
  ensureColumn(db, 'stores', 'approve_emoji', "approve_emoji TEXT NOT NULL DEFAULT '👍'");
  ensureColumn(db, 'stores', 'reject_emoji', "reject_emoji TEXT NOT NULL DEFAULT '👎'");
  ensureColumn(db, 'stores', 'courier_accept_emoji', "courier_accept_emoji TEXT NOT NULL DEFAULT '👍'");
  ensureColumn(db, 'stores', 'courier_reject_emoji', "courier_reject_emoji TEXT NOT NULL DEFAULT '👎'");

  // One time: businesses that already existed keep their current behaviour (notices off).
  const done = db.prepare('SELECT 1 FROM store_notification_init WHERE store_id = 0').get();
  if (!done) {
    const now = nowLocal();
    db.transaction(() => {
      const stores = db.prepare("SELECT id FROM stores WHERE kind IN ('sales', 'delivery')").all() as { id: number }[];
      const ins = db.prepare('INSERT OR IGNORE INTO store_notification_templates (store_id, event, enabled, body, updated_at) VALUES (?, ?, 0, \'\', ?)');
      for (const s of stores) for (const ev of NOTIFICATION_EVENT_KEYS) ins.run(s.id, ev, now);
      db.prepare('INSERT INTO store_notification_init (store_id, created_at) VALUES (0, ?)').run(now);
    })();
  }
}
