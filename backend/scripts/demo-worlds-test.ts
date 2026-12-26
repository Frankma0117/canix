// Run: DB_PATH=data/test-demo.db npx tsx scripts/demo-worlds-test.ts  (temporary DB, never data/app.db)
import assert from 'node:assert/strict';
import { db } from '../src/database/connection.js';
import { initSchema } from '../src/database/migrate.js';
import { initDemoWorldsSchema } from '../src/database/schema/demo-worlds.schema.js';
import * as worlds from '../src/services/demo-worlds/demo-worlds.service.js';
import { storesModel } from '../src/models/store.model.js';
import { permissionsModel } from '../src/models/permissions.model.js';
import { usersModel } from '../src/models/users.model.js';
import { aiUsageModel } from '../src/models/ai-usage.model.js';
import { userPlanLimits } from '../src/services/permissions/plan.service.js';
import { WaManager } from '../src/channels/whatsapp/wa-manager.js';

if (!String(process.env.DB_PATH).includes('test')) throw new Error('Use a temporary DB_PATH (contains "test")');
initSchema();
initSchema(); // twice: must be idempotent
initDemoWorldsSchema(db);
permissionsModel.syncCatalog();

const count = (sql: string, ...p: unknown[]): number => (db.prepare(sql).get(...p) as { n: number }).n;

// Control: a real user and a real business that must survive everything.
const realUser = usersModel.create({ jid: 'real-1@s.whatsapp.net', name: 'Real', role: 'user' } as never);
const realStore = storesModel.create({ name: 'Negocio Real', kind: 'sales' } as never);
db.prepare("INSERT INTO store_customers (store_id, jid, name, created_at) VALUES (?, 'c@s.whatsapp.net', 'Cliente Real', datetime('now'))").run(realStore.id);
const realSnapshot = () => ({
  stores: count('SELECT COUNT(*) n FROM stores WHERE is_demo = 0'),
  customers: count('SELECT COUNT(*) n FROM store_customers WHERE store_id = ?', realStore.id),
  users: count("SELECT COUNT(*) n FROM users WHERE demo_world_id IS NULL"),
});
const before = realSnapshot();

// Each kind is created.
const made: Record<string, worlds.DemoWorld> = {};
for (const kind of ['sales', 'delivery', 'services', 'personal', 'fashion'] as const) {
  made[kind] = await worlds.generateWorld({ kind, seed: 7 });
  assert.equal(made[kind].kind, kind);
  assert.ok(made[kind].owner_user_id, `${kind} has an owner`);
  assert.ok(Object.values(made[kind].counts).some((n) => n > 0), `${kind} has data`);
}
assert.equal(worlds.listWorlds().length, 5);
assert.ok((made.sales.counts.orders ?? 0) >= 20, 'sales has orders');
assert.ok((made.sales.counts.receipts ?? 0) > 0, 'sales has receipts');
assert.ok(made.sales.store_id && (db.prepare('SELECT is_demo d FROM stores WHERE id = ?').get(made.sales.store_id) as { d: number }).d === 1);
assert.equal(storesModel.getDemo(), undefined, 'world stores are not the legacy demo store');

// Determinism by seed.
const a = await worlds.generateWorld({ kind: 'sales', seed: 99, overrides: { name: 'Det A' } });
const b = await worlds.generateWorld({ kind: 'sales', seed: 99, overrides: { name: 'Det A' } });
const names = (sid: number) => (db.prepare('SELECT name, price FROM store_products WHERE store_id = ? ORDER BY id').all(sid) as unknown[]);
const custs = (sid: number) => (db.prepare('SELECT name FROM store_customers WHERE store_id = ? ORDER BY id').all(sid) as unknown[]);
const totals = (sid: number) => (db.prepare('SELECT status, total FROM store_orders WHERE store_id = ? ORDER BY id').all(sid) as unknown[]);
assert.deepEqual(names(a.store_id!), names(b.store_id!));
assert.deepEqual(custs(a.store_id!), custs(b.store_id!));
assert.deepEqual(totals(a.store_id!), totals(b.store_id!));
const c = await worlds.generateWorld({ kind: 'sales', seed: 100, overrides: { name: 'Det A' } });
assert.notDeepEqual(custs(a.store_id!), custs(c.store_id!), 'other seed, other data');

// Caps and customization.
const big = await worlds.generateWorld({ kind: 'sales', seed: 1, overrides: { products: 999, customers: 9999, orders: 99999 } });
assert.equal(count('SELECT COUNT(*) n FROM store_products WHERE store_id = ?', big.store_id), 60);
assert.equal(count('SELECT COUNT(*) n FROM store_customers WHERE store_id = ?', big.store_id), 200);
assert.equal(count('SELECT COUNT(*) n FROM store_orders WHERE store_id = ?', big.store_id), 500);
const small = await worlds.generateWorld({ kind: 'sales', seed: 1, overrides: { name: 'Mi Demo', products: 5, customers: 4, orders: 6, priceMultiplier: 2, primary: '#112233' } });
assert.equal(small.name, 'Mi Demo');
assert.equal(small.brand.primary, '#112233');
assert.equal(count('SELECT COUNT(*) n FROM store_products WHERE store_id = ?', small.store_id), 5);
assert.equal(count('SELECT COUNT(*) n FROM store_orders WHERE store_id = ?', small.store_id), 6);
const normal = await worlds.generateWorld({ kind: 'sales', seed: 1, overrides: { products: 5, customers: 4, orders: 6 } });
const priceOf = (sid: number) => (db.prepare('SELECT MIN(price) p FROM store_products WHERE store_id = ?').get(sid) as { p: number }).p;
assert.ok(priceOf(small.store_id!) > priceOf(normal.store_id!), 'price multiplier applies');

// Regenerate: same id, no duplicates.
const sid = a.store_id!;
const items = count('SELECT COUNT(*) n FROM demo_world_items WHERE world_id = ?', a.id);
const prodBefore = count('SELECT COUNT(*) n FROM store_products WHERE store_id = ?', sid);
const ordersBefore = count('SELECT COUNT(*) n FROM store_orders WHERE store_id = ?', sid);
const worldsBefore = worlds.listWorlds().length;
const re = await worlds.regenerateWorld(a.id);
assert.equal(re.id, a.id);
assert.equal(worlds.listWorlds().length, worldsBefore);
assert.equal(count('SELECT COUNT(*) n FROM store_products WHERE store_id = ?', re.store_id), prodBefore);
assert.equal(count('SELECT COUNT(*) n FROM store_orders WHERE store_id = ?', re.store_id), ordersBefore);
assert.equal(count('SELECT COUNT(*) n FROM demo_world_items WHERE world_id = ?', a.id), items);
assert.equal(count('SELECT COUNT(*) n FROM stores WHERE is_demo = 1 AND name = ?', 'Det A'), 3, 'one per world (a, b, c), not duplicated');

// Isolation: no usage in stats, no plan limits, no real WhatsApp.
const owner = made.personal.owner_user_id!;
db.prepare("INSERT INTO ai_usage (user_id, operation, model, input_tokens, output_tokens) VALUES (?, 'chat', 'm', 10, 10)").run(owner);
db.prepare("INSERT INTO ai_usage (user_id, operation, model, input_tokens, output_tokens) VALUES (?, 'chat', 'm', 10, 10)").run(realUser.id);
const usage = aiUsageModel.summaryByUser(30);
assert.ok(usage.some((r) => r.user_id === realUser.id));
assert.ok(!usage.some((r) => r.user_id === owner), 'demo owner excluded from stats');
assert.equal(userPlanLimits(owner), null, 'demo owner has no plan caps');
const wa = new WaManager('test-session');
const outboxBefore = count('SELECT COUNT(*) n FROM demo_outbox');
await wa.sendText('demo-1-owner@simulator', 'hola demo'); // never touches a socket
assert.equal(count('SELECT COUNT(*) n FROM demo_outbox'), outboxBefore + 1);
assert.equal(count("SELECT COUNT(*) n FROM demo_outbox WHERE body = 'hola demo'"), 1);

// Delete: no orphans, real data untouched.
for (const w of worlds.listWorlds()) await worlds.deleteWorld(w.id);
assert.equal(worlds.listWorlds().length, 0);
assert.equal(count('SELECT COUNT(*) n FROM demo_world_items'), 0);
assert.equal(count('SELECT COUNT(*) n FROM demo_outbox WHERE world_id IS NOT NULL'), 0);
assert.equal(count('SELECT COUNT(*) n FROM stores WHERE is_demo = 1'), 0);
assert.equal(count('SELECT COUNT(*) n FROM users WHERE demo_world_id IS NOT NULL'), 0);
for (const t of ['store_products', 'store_orders', 'store_receipts', 'store_customers', 'store_categories']) {
  assert.equal(count(`SELECT COUNT(*) n FROM ${t} WHERE store_id NOT IN (SELECT id FROM stores)`), 0, `no orphans in ${t}`);
}
for (const t of ['reminders', 'todos', 'medications', 'garments', 'outfits']) {
  assert.equal(count(`SELECT COUNT(*) n FROM ${t} WHERE user_id NOT IN (SELECT id FROM users)`), 0, `no orphans in ${t}`);
}
assert.deepEqual(realSnapshot(), before, 'real data intact');
assert.ok(storesModel.get(realStore.id));

// Migration twice more after all that.
initSchema();
initDemoWorldsSchema(db);
permissionsModel.syncCatalog();
console.log('demo-worlds-test OK');
