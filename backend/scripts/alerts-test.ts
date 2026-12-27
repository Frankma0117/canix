// Run: DB_PATH=<temp>/test-alerts.db npx tsx scripts/alerts-test.ts  (temporary DB, never data/app.db)
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DB_PATH ??= join(tmpdir(), `canix-test-alerts-${process.pid}.db`);
if (!String(process.env.DB_PATH).includes('test')) throw new Error('Use a temporary DB_PATH (contains "test")');

const { db } = await import('../src/database/connection.js');
const { initSchema } = await import('../src/database/migrate.js');
const { notifyAdmin, flushPendingAlerts, setAlertTransportsForTests } = await import('../src/services/alerts/alert.service.js');
initSchema();

let clock = Date.parse('2026-01-01T12:00:00Z');
const calls = { wa: [] as string[], mail: [] as string[], call: [] as string[] };
let waUp = true;
let mailUp = true;
let callUp = true;
setAlertTransportsForTests({
  whatsapp: async (t) => { if (!waUp) throw new Error('wa down'); calls.wa.push(t); },
  email: async (_s, t) => { if (!mailUp) throw new Error('mail down'); calls.mail.push(t); },
  call: async (m) => { if (!callUp) throw new Error('call down'); calls.call.push(m); },
  now: () => clock,
});
const row = (key: string) => db.prepare('SELECT * FROM admin_alerts WHERE alert_key = ? ORDER BY id DESC LIMIT 1').get(key) as {
  occurrences: number; delivered_at: string | null; delivered_via: string | null; attempts: number;
};

// 1) Dedupe inside the cooldown: one message, occurrences go up; after the cooldown it sends again.
await notifyAdmin({ key: 'dup', title: 'Algo pasó' });
await notifyAdmin({ key: 'dup', title: 'Algo pasó' });
assert.equal(calls.wa.length, 1);
assert.equal(row('dup').occurrences, 2);
assert.equal(row('dup').delivered_via, 'whatsapp');
clock += 31 * 60_000;
await notifyAdmin({ key: 'dup', title: 'Algo pasó' });
assert.equal(calls.wa.length, 2);

// 2) WhatsApp fails -> e-mail.
waUp = false;
await notifyAdmin({ key: 'fb-mail', title: 'Sin WhatsApp' });
assert.equal(calls.mail.length, 1);
assert.equal(row('fb-mail').delivered_via, 'email');
assert.equal(calls.call.length, 0);

// 3) WhatsApp and e-mail fail + critical -> call; a warning never calls and stays pending.
mailUp = false;
await notifyAdmin({ key: 'fb-call', title: 'Todo caído', severity: 'critical' });
assert.equal(calls.call.length, 1);
assert.match(calls.call[0], /Todo caído/);
assert.equal(row('fb-call').delivered_via, 'call');
await notifyAdmin({ key: 'pending', title: 'Sin canales' });
assert.equal(calls.call.length, 1);
assert.equal(row('pending').delivered_at, null);

// 4) Flush retries the pending one once a channel is back and marks it delivered.
assert.equal(await flushPendingAlerts(), 0);
assert.equal(row('pending').attempts, 2);
waUp = true;
assert.equal(await flushPendingAlerts(), 1);
assert.equal(row('pending').delivered_via, 'whatsapp');
assert.match(calls.wa.at(-1)!, /Aviso retrasado/);
assert.equal(await flushPendingAlerts(), 0);

// 5) Secrets and long stacks are cleaned.
await notifyAdmin({ key: 'clean', title: 'x', detail: `password=hunter2abc\n${'line\n'.repeat(20)}` });
assert.ok(!calls.wa.at(-1)!.includes('hunter2abc'));
assert.ok(calls.wa.at(-1)!.split('\n').length <= 14);

setAlertTransportsForTests(null);
console.log('OK alerts-test');
