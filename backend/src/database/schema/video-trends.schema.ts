import type Database from 'better-sqlite3';

/** Trends (song, meme, topic, challenge) loaded by hand by the admin to make short vertical videos. Idempotent. */
export function initVideoTrendsSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS video_trends (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL CHECK (kind IN ('song', 'meme', 'topic', 'challenge')),
      title TEXT NOT NULL,
      artist_or_source TEXT NOT NULL DEFAULT '',
      hook TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      platform TEXT NOT NULL DEFAULT 'both' CHECK (platform IN ('tiktok', 'instagram', 'both')),
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_video_trends_active ON video_trends (active, id);
  `);
}
