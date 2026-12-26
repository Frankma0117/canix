import { db } from '../../database/connection.js';

/** Demo-world people use jids like `demo-<...>@simulator`; nothing addressed to them leaves the server. */
export function isDemoJid(jid: string): boolean {
  return jid.startsWith('demo-') && jid.endsWith('@simulator');
}

export function isDemoStore(storeId: number): boolean {
  return !!db.prepare('SELECT 1 FROM demo_worlds WHERE store_id = ?').get(storeId);
}

/** Writes a message that would have gone to WhatsApp into the visible simulated queue. */
export function recordDemoMessage(toJid: string, body: string, kind = 'text', storeId: number | null = null): void {
  let worldId: number | null = null;
  const owner = db.prepare('SELECT demo_world_id FROM users WHERE jid = ?').get(toJid) as { demo_world_id: number | null } | undefined;
  worldId = owner?.demo_world_id ?? null;
  if (!worldId && storeId) {
    worldId = (db.prepare('SELECT id FROM demo_worlds WHERE store_id = ?').get(storeId) as { id: number } | undefined)?.id ?? null;
  }
  if (!worldId) {
    const m = /^demo-(\d+)-/.exec(toJid);
    if (m) worldId = Number(m[1]);
  }
  db.prepare('INSERT INTO demo_outbox (world_id, store_id, to_jid, kind, body) VALUES (?, ?, ?, ?, ?)').run(worldId, storeId, toJid, kind, body.slice(0, 2000));
}
