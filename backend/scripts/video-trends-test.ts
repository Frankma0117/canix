// Trend videos check (temporary DB, deleted at the end): `cd backend && npx tsx scripts/video-trends-test.ts`
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'canix-trends-'));
process.env.DB_PATH = join(dir, 'test.db');

try {
  const { initSchema } = await import('../src/database/migrate.js');
  const { db } = await import('../src/database/connection.js');
  const trends = await import('../src/services/video-studio/trends.service.js');
  const studio = await import('../src/services/video-studio/video-studio.service.js');
  const spec = await import('../src/services/video-studio/spec.js');

  initSchema();
  initSchema(); // idempotent
  db.prepare("INSERT INTO users (id, jid, name) VALUES (1, 'test@s.whatsapp.net', 'T')").run();

  // CRUD
  assert.equal(trends.listTrends().length, 0);
  let list = trends.createTrend({ kind: 'song', title: 'Canción X', artist_or_source: 'Artista', hook: '¿Se te olvidó otra vez?', platform: 'tiktok' });
  assert.equal(list.length, 1);
  const id = list[0].id;
  assert.equal(list[0].active, true);
  list = trends.updateTrend(id, { ...list[0], active: false, notes: 'nota' });
  assert.equal(list[0].active, false);
  assert.equal(list[0].notes, 'nota');
  assert.throws(() => trends.createTrend({ kind: 'bad', title: 'x' }), /tipo/);
  assert.throws(() => trends.createTrend({ kind: 'meme', title: '' }), /Falta/);
  assert.throws(() => trends.createTrend({ kind: 'meme', title: 'x', platform: 'youtube' }), /plataforma/);
  assert.throws(() => trends.createTrend({ kind: 'meme', title: 'x', hook: 'h'.repeat(51) }), /largo/);
  assert.throws(() => trends.getTrend(999), /no existe/);

  // trendTemplate: valid, vertical, 8-20 s, quick scenes, still mascot, CTA
  const t = trends.getTrend(id);
  const s = spec.parseSpec(spec.trendTemplate(t, { title: 'Recordatorios por voz', benefit: 'Dile qué y cuándo' }));
  assert.equal(s.format, '9x16');
  assert.equal(s.intro.seconds, 1.5);
  assert.ok(s.scenes.length >= 3 && s.scenes.length <= 5);
  assert.ok(s.scenes.every((x) => x.mascot?.pose === 'idle' && (x.callouts?.length ?? 0) >= 1));
  assert.equal(s.outro.cta, 'Escríbele a Canix por WhatsApp');
  assert.equal(s.intro.title, '¿Se te olvidó otra vez?');
  const total = spec.specSeconds(s);
  assert.ok(total >= 8 && total <= 20, `duration ${total}`);
  spec.assertTrendSpec(s);
  assert.equal(spec.specSeconds(spec.parseSpec(spec.trendTemplate({ ...t, hook: '' }))), total);

  // validation
  assert.throws(() => spec.assertTrendSpec({ ...s, format: '1x1' }), /9:16/);
  assert.throws(() => spec.assertTrendSpec({ ...s, format: '16x9' }), /9:16/);
  assert.throws(() => spec.assertTrendSpec({ ...s, scenes: s.scenes.map((x) => ({ ...x, seconds: 8 })) }), /máximo 20/);
  assert.throws(() => spec.assertTrendSpec({ ...s, intro: { ...s.intro, seconds: 1 }, scenes: [{ ...s.scenes[0], seconds: 1.5 }], outro: { ...s.outro, seconds: 1 } }), /al menos 8/);

  // video from trend: song -> kind trend-song; edits are validated
  const items = studio.createFromTrend(1, id, { title: 'Recordatorios por voz' });
  assert.equal(items[0].kind, 'trend-song');
  assert.equal(items[0].spec.format, '9x16');
  const vid = items[0];
  assert.throws(() => studio.update(vid.id, vid.title, { ...vid.spec, format: '1x1' }), /9:16/);
  assert.throws(() => studio.update(vid.id, vid.title, { ...vid.spec, scenes: vid.spec.scenes.map((x) => ({ ...x, seconds: 10 })) }), /máximo 20/);
  assert.equal(studio.update(vid.id, vid.title, vid.spec)[0].status, 'draft');
  // not approved: cannot go to the publisher
  assert.throws(() => studio.sendToPublisher(1, vid.id), /Aprueba/);
  // generic (non-trend) videos keep any format
  const plain = studio.create(1, 'x', { ...vid.spec, format: '1x1' });
  assert.equal(plain[0].spec.format, '1x1');
  assert.equal(trends.removeTrend(id).length, 0);
  console.log('video trends: ok');
  db.close();
} finally {
  // Windows may keep the file locked until the process exits: best effort here, then once more on exit.
  const clean = () => rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  try {
    clean();
  } catch {
    process.on('exit', () => {
      try {
        clean();
      } catch {
        /* temp dir left for the OS cleanup */
      }
    });
  }
}
