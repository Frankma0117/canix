// Run: DB_PATH=data/test-free.db npx tsx scripts/free-account-test.ts  (temporary DB, never data/app.db)
import assert from 'node:assert/strict';
import { db } from '../src/database/connection.js';
import { initSchema } from '../src/database/migrate.js';
import { permissionsModel } from '../src/models/permissions.model.js';
import { usersModel } from '../src/models/users.model.js';
import { requestDemo, activateDemo, expireDemos, isDemoExpired } from '../src/services/growth/demo.service.js';

if (!String(process.env.DB_PATH).includes('test')) throw new Error('Use a temporary DB_PATH (contains "test")');
initSchema();
permissionsModel.syncCatalog();

const sent: string[] = [];
const wa = { sendText: async (_jid: string, text: string) => { sent.push(text); } };

const { code } = requestDemo({ name: 'Ana Prueba' });
const ok = await activateDemo({ code, phoneJid: '573001112233@s.whatsapp.net', lid: null, wa });
assert.equal(ok, true);

const u = usersModel.getByJidOrLid('573001112233@s.whatsapp.net')!;
assert.equal(u.plan, 'free');
assert.equal(u.demo_expires_at, null);
assert.equal(u.demo_status, null);
assert.equal(isDemoExpired(u), false);
assert.ok(sent[0].includes('Free'), 'welcome mentions Free');

// Interest -> license (new keys, old texts, default).
const cases: Array<[string | undefined, string]> = [
  ['personal', 'personal'],
  ['tienda', 'personal_store'],
  ['citas', 'personal_services'],
  ['Vender y recibir pedidos en mi tienda', 'personal_store'],
  ['Agendar citas de mi consultorio o negocio', 'personal_services'],
  [undefined, 'personal_services'],
  ['cualquier cosa', 'personal_services'],
];
for (const [i, [interest, license]] of cases.entries()) {
  const jid = `57310000000${i}@s.whatsapp.net`;
  const r = requestDemo({ name: 'Caso ' + i, interest });
  assert.equal(await activateDemo({ code: r.code, phoneJid: jid, lid: null, wa }), true);
  const cu = usersModel.getByJidOrLid(jid)!;
  assert.equal(usersModel.licenseOf(cu.id), license, `interest ${interest}`);
  assert.equal(cu.plan, 'free');
  assert.equal(cu.demo_expires_at, null);
}

// A legacy trial that is already due still expires; the Free account does not.
const legacy = usersModel.create({ jid: '573009998877@s.whatsapp.net', name: 'Vieja', role: 'user' } as never);
db.prepare(`UPDATE users SET demo_status='active', demo_expires_at=datetime('now','-1 hour') WHERE id=?`).run(legacy.id);
const n = await expireDemos(wa);
assert.equal(n, 1);
const after = usersModel.getById(u.id)!;
assert.equal(after.demo_status, null);
assert.equal(after.plan, 'free');
assert.equal(usersModel.getById(legacy.id)!.demo_status, 'expired');
console.log('free-account-test OK');
