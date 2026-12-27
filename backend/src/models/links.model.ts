import { db } from '../database/connection.js';
import { nowLocal } from '../shared/utils/datetime.js';
import type { Link } from '../entities/index.js';

export const linksModel = {
  listByCategory(userId: number, categoryId?: number): Link[] {
    if (categoryId === undefined) {
      return db
        .prepare('SELECT * FROM links WHERE user_id = ? ORDER BY created_at DESC')
        .all(userId) as Link[];
    }
    return db
      .prepare('SELECT * FROM links WHERE user_id = ? AND category_id = ? ORDER BY created_at DESC')
      .all(userId, categoryId) as Link[];
  },

  getById(userId: number, id: number): Link | undefined {
    return db.prepare('SELECT * FROM links WHERE id = ? AND user_id = ?').get(id, userId) as Link | undefined;
  },

  /** Case-insensitive search across url/title/description, optionally scoped to a category. */
  search(userId: number, query: string, categoryId?: number): Link[] {
    const like = `%${query}%`;
    const match = `(url LIKE ? COLLATE NOCASE OR title LIKE ? COLLATE NOCASE OR description LIKE ? COLLATE NOCASE
           OR summary LIKE ? COLLATE NOCASE OR keywords LIKE ? COLLATE NOCASE)`;
    if (categoryId === undefined) {
      return db
        .prepare(`SELECT * FROM links WHERE user_id = ? AND ${match} ORDER BY created_at DESC`)
        .all(userId, like, like, like, like, like) as Link[];
    }
    return db
      .prepare(`SELECT * FROM links WHERE user_id = ? AND category_id = ? AND ${match} ORDER BY created_at DESC`)
      .all(userId, categoryId, like, like, like, like, like) as Link[];
  },

  create(
    userId: number,
    fields: {
      url: string;
      categoryId: number | null;
      title?: string | null;
      description?: string | null;
      summary?: string | null;
      keywords?: string | null;
    },
  ): number {
    const hasContent = Boolean(fields.summary || fields.keywords);
    const info = db
      .prepare(
        'INSERT INTO links (user_id, category_id, url, title, description, summary, keywords, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        userId,
        fields.categoryId,
        fields.url,
        fields.title ?? null,
        fields.description ?? null,
        fields.summary ?? null,
        fields.keywords ?? null,
        hasContent ? nowLocal() : null,
      );
    return Number(info.lastInsertRowid);
  },

  /** Partial update for a link's editable fields (url/title/description/category). */
  update(
    userId: number,
    id: number,
    fields: {
      url?: string;
      title?: string | null;
      description?: string | null;
      summary?: string | null;
      keywords?: string | null;
      categoryId?: number | null;
    },
  ): void {
    const current = this.getById(userId, id);
    if (!current) return;
    db.prepare(
      'UPDATE links SET url = ?, title = ?, description = ?, summary = ?, keywords = ?, category_id = ? WHERE id = ? AND user_id = ?',
    ).run(
      fields.url ?? current.url,
      fields.title === undefined ? current.title : fields.title,
      fields.description === undefined ? current.description : fields.description,
      fields.summary === undefined ? current.summary : fields.summary,
      fields.keywords === undefined ? current.keywords : fields.keywords,
      fields.categoryId === undefined ? current.category_id : fields.categoryId,
      id,
      userId,
    );
  },

  /** Picks a random link from a category, favoring ones used least recently. */
  pickRandom(userId: number, categoryId: number): Link | undefined {
    return db
      .prepare(
        `SELECT * FROM links WHERE user_id = ? AND category_id = ?
         ORDER BY (last_used_at IS NOT NULL), RANDOM() LIMIT 1`,
      )
      .get(userId, categoryId) as Link | undefined;
  },

  markUsed(userId: number, id: number): void {
    db.prepare(
      'UPDATE links SET used_count = used_count + 1, last_used_at = ? WHERE id = ? AND user_id = ?',
    ).run(nowLocal(), id, userId);
  },

  remove(userId: number, id: number): void {
    db.prepare('DELETE FROM links WHERE id = ? AND user_id = ?').run(id, userId);
  },
};
