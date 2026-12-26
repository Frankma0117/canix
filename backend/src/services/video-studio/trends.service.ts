import { db } from '../../database/connection.js';
import { AccessError } from '../../models/permissions.model.js';
import { TREND_KINDS, TREND_PLATFORMS, type Trend } from './spec.js';

/** Trends loaded by hand by the admin (no automatic source). */

type Raw = Omit<Trend, 'active'> & { active: number };
const toTrend = (r: Raw): Trend => ({ ...r, active: r.active === 1 });

const text = (v: unknown, max: number, field: string, required = false): string => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s && required) throw new AccessError(`Falta ${field}.`);
  if (s.length > max) throw new AccessError(`${field} es demasiado largo (máximo ${max}).`);
  return s;
};

function parse(raw: unknown) {
  const r = (raw ?? {}) as Record<string, unknown>;
  if (!TREND_KINDS.includes(r.kind as never)) throw new AccessError('Elige el tipo de tendencia (canción, meme, tema o reto).');
  const platform = r.platform === undefined ? 'both' : r.platform;
  if (!TREND_PLATFORMS.includes(platform as never)) throw new AccessError('Elige la plataforma (TikTok, Instagram o ambas).');
  return {
    kind: r.kind as Trend['kind'],
    title: text(r.title, 80, 'El nombre de la tendencia', true),
    artist_or_source: text(r.artist_or_source, 80, 'El artista o la fuente'),
    // Same limit as the video's intro title.
    hook: text(r.hook, 50, 'El gancho'),
    notes: text(r.notes, 500, 'Las notas'),
    platform: platform as Trend['platform'],
    active: r.active === false || r.active === 0 ? 0 : 1,
  };
}

export const listTrends = (): Trend[] => (db.prepare('SELECT * FROM video_trends ORDER BY active DESC, id DESC LIMIT 300').all() as Raw[]).map(toTrend);

export function getTrend(id: number): Trend {
  const r = db.prepare('SELECT * FROM video_trends WHERE id = ?').get(id) as Raw | undefined;
  if (!r) throw new AccessError('Esa tendencia no existe.');
  return toTrend(r);
}

export function createTrend(raw: unknown): Trend[] {
  const t = parse(raw);
  db.prepare('INSERT INTO video_trends (kind, title, artist_or_source, hook, notes, platform, active) VALUES (?, ?, ?, ?, ?, ?, ?)').run(t.kind, t.title, t.artist_or_source, t.hook, t.notes, t.platform, t.active);
  return listTrends();
}

export function updateTrend(id: number, raw: unknown): Trend[] {
  getTrend(id);
  const t = parse(raw);
  db.prepare('UPDATE video_trends SET kind = ?, title = ?, artist_or_source = ?, hook = ?, notes = ?, platform = ?, active = ? WHERE id = ?').run(t.kind, t.title, t.artist_or_source, t.hook, t.notes, t.platform, t.active, id);
  return listTrends();
}

export function removeTrend(id: number): Trend[] {
  getTrend(id);
  db.prepare('DELETE FROM video_trends WHERE id = ?').run(id);
  return listTrends();
}
