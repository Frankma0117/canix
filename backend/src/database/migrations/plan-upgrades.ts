import type Database from 'better-sqlite3';
import { ensureColumn } from '../schema-helpers.js';

/**
 * Planes (see services/permissions/plans.ts). Idempotent, runs on every boot:
 *  - `users.plan`: the single plan of each person. NULL = not migrated = no restriction.
 *  - `plan_settings`: what the administrator changed from the code defaults (limits + price).
 *  - `plan_message_usage`: messages sent per user and month (the monthly cap of the personal plans).
 * Everyone who already existed (plan NULL) becomes 'premium', so nobody loses anything; new users
 * get their plan explicitly at creation (usersModel.create).
 */
export function addPlanSchema(db: Database.Database): void {
  ensureColumn(db, 'users', 'plan', 'plan TEXT');
  db.exec(`
    CREATE TABLE IF NOT EXISTS plan_settings (
      plan TEXT NOT NULL,
      family TEXT NOT NULL,
      limits_json TEXT,
      price_cop INTEGER,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (plan, family)
    );
    CREATE TABLE IF NOT EXISTS plan_message_usage (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      month TEXT NOT NULL,
      count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, month)
    );
    -- Monthly counters of a business that no other table keeps (catalog imports).
    CREATE TABLE IF NOT EXISTS store_plan_usage (
      store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      resource TEXT NOT NULL,
      month TEXT NOT NULL,
      count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (store_id, resource, month)
    );
  `);
  db.prepare("UPDATE users SET plan = 'premium' WHERE plan IS NULL").run();
}
