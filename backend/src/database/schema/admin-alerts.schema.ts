import type Database from 'better-sqlite3';

/** Alerts for the administrator (see services/alerts/alert.service.ts). Idempotent, runs at every boot. */
export function initAdminAlertsSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS admin_alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      alert_key TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'warning' CHECK (severity IN ('warning', 'critical')),
      title TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'canix',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      delivered_at TEXT,
      delivered_via TEXT CHECK (delivered_via IS NULL OR delivered_via IN ('whatsapp', 'email', 'call')),
      attempts INTEGER NOT NULL DEFAULT 0,
      occurrences INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX IF NOT EXISTS idx_admin_alerts_pending ON admin_alerts(delivered_at, created_at);
    CREATE INDEX IF NOT EXISTS idx_admin_alerts_key ON admin_alerts(alert_key, created_at);
  `);
}
