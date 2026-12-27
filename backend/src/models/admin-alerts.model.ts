import { db } from '../database/connection.js';

export interface AdminAlert {
  id: number;
  alert_key: string;
  severity: 'warning' | 'critical';
  title: string;
  detail: string;
  source: string;
  created_at: string;
  delivered_at: string | null;
  delivered_via: 'whatsapp' | 'email' | 'call' | null;
  attempts: number;
  occurrences: number;
}

export const adminAlertsModel = {
  create(a: { key: string; severity: string; title: string; detail: string; source: string }): AdminAlert {
    const info = db
      .prepare('INSERT INTO admin_alerts (alert_key, severity, title, detail, source) VALUES (?, ?, ?, ?, ?)')
      .run(a.key, a.severity, a.title, a.detail, a.source);
    return this.getById(Number(info.lastInsertRowid))!;
  },
  getById(id: number): AdminAlert | undefined {
    return db.prepare('SELECT * FROM admin_alerts WHERE id = ?').get(id) as AdminAlert | undefined;
  },
  bumpOccurrences(id: number): void {
    db.prepare('UPDATE admin_alerts SET occurrences = occurrences + 1 WHERE id = ?').run(id);
  },
  markAttempt(id: number): void {
    db.prepare('UPDATE admin_alerts SET attempts = attempts + 1 WHERE id = ?').run(id);
  },
  markDelivered(id: number, via: 'whatsapp' | 'email' | 'call'): void {
    db.prepare("UPDATE admin_alerts SET delivered_at = datetime('now'), delivered_via = ? WHERE id = ?").run(via, id);
  },
  listPending(limit = 20, maxAttempts = 10): AdminAlert[] {
    return db
      .prepare('SELECT * FROM admin_alerts WHERE delivered_at IS NULL AND attempts < ? ORDER BY created_at LIMIT ?')
      .all(maxAttempts, limit) as AdminAlert[];
  },
  listRecent(limit = 50): AdminAlert[] {
    return db.prepare('SELECT * FROM admin_alerts ORDER BY id DESC LIMIT ?').all(limit) as AdminAlert[];
  },
  /** Most recent row with this key created in the last `minutes`. */
  recentByKey(key: string, minutes: number): AdminAlert | undefined {
    return db
      .prepare(`SELECT * FROM admin_alerts WHERE alert_key = ? AND created_at >= datetime('now', ?) ORDER BY id DESC LIMIT 1`)
      .get(key, `-${minutes} minutes`) as AdminAlert | undefined;
  },
};
