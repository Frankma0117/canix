// Run: DB_PATH=<temp>/test-plans-modes.db npx tsx scripts/plans-modes-test.ts  (temporary DB, never data/app.db)
import assert from 'node:assert/strict';
import { db } from '../src/database/connection.js';
import { initSchema } from '../src/database/migrate.js';
import { addPlanSchema } from '../src/database/migrations/plan-upgrades.js';
import { usersModel } from '../src/models/users.model.js';
import { PERMISSIONS } from '../src/services/permissions/catalog.js';
import { filterByLicense } from '../src/services/permissions/licenses.js';
import { familyPermissions, limitMessage, PLAN_FAMILIES, PLAN_KEYS, PLAN_LIMITS, planFamilyOf } from '../src/services/permissions/plans.js';
import { PlanLimitError, setUserPlan, userPlan } from '../src/services/permissions/plan.service.js';
import {
  assertStoreGenericWithinLimit,
  assertStoreWithinLimit,
  businessesOf,
  recordStoreUse,
  storeBatchBlock,
  storeLimitBlock,
  storeOwnerId,
  storePlanSnapshot,
} from '../src/services/permissions/store-plan.service.js';

if (!String(process.env.DB_PATH).includes('test')) throw new Error('Use a temporary DB_PATH (contains "test")');
initSchema();

let checks = 0;
const ok = (c: unknown, m: string) => {
  assert.ok(c, m);
  checks++;
};
const eq = <T>(a: T, b: T, m: string) => {
  assert.equal(a, b, m);
  checks++;
};
const throwsPlan = (fn: () => void, m: string) => {
  assert.throws(fn, (e) => e instanceof PlanLimitError, m);
  checks++;
};

const BILLABLE = ['reminders.calls', 'voice.premium', 'store.image_ai'];
const now = new Date().toISOString();
let n = 0;
const mkUser = (plan: string | undefined, license: string, demoWorld?: number) =>
  usersModel.create({ jid: `57311000${String(++n).padStart(4, '0')}@s.whatsapp.net`, name: `U${n}`, role: 'user', license, plan, ...(demoWorld ? { demo_world_id: demoWorld } : {}) } as never);
const mkStore = (kind: string, ownerId: number | null, isDemo = 0) => {
  const id = Number(db.prepare('INSERT INTO stores (name, kind, is_demo, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(`S${++n}`, kind, isDemo, now, now).lastInsertRowid);
  if (ownerId) db.prepare('INSERT INTO store_members (store_id, user_id, created_at) VALUES (?, ?, ?)').run(id, ownerId, now);
  return id;
};
const addProducts = (storeId: number, k: number) => {
  for (let i = 0; i < k; i++) db.prepare('INSERT INTO store_products (store_id, name, price, created_at, updated_at) VALUES (?, ?, 1000, ?, ?)').run(storeId, `P${i}`, now, now);
};

// ---- families and license inheritance
eq(planFamilyOf('personal'), 'personal', 'personal family');
for (const f of ['sales', 'services', 'delivery', 'fashion'] as const) eq(planFamilyOf(f), f, `${f} family`);
eq(planFamilyOf('store_services'), null, 'store_services is not one family');
ok(planFamilyOf('personal_store') === 'personal', 'personal_store inherits personal');

// ---- license x plan x permission matrix: billables never, only the family's permissions
const allKeys = PERMISSIONS.map((p) => p.key);
for (const family of PLAN_FAMILIES) {
  const fam = familyPermissions(family);
  for (const b of BILLABLE) ok(!fam.includes(b), `${family}: billable ${b} not in family permissions`);
  for (const plan of PLAN_KEYS) {
    const perms = PLAN_LIMITS[plan][family].permissions;
    for (const b of BILLABLE) ok(!perms.includes(b), `${plan}/${family}: billable ${b} never granted`);
    for (const p of perms) ok([...filterByLicense(family, allKeys)].includes(p) || fam.includes(p), `${plan}/${family}: ${p} belongs to the family`);
  }
  ok(PLAN_LIMITS.premium[family].permissions.length >= PLAN_LIMITS.basic[family].permissions.length, `${family}: premium >= basic permissions`);
  ok(PLAN_LIMITS.basic[family].permissions.length >= PLAN_LIMITS.free[family].permissions.length, `${family}: basic >= free permissions`);
  for (const [k, v] of Object.entries(PLAN_LIMITS.premium[family].caps)) eq(v, null, `premium ${family}.${k} unlimited`);
}

// ---- migration idempotent: existing stay premium, store_plan_usage exists
const legacy = mkUser(undefined, 'sales');
db.prepare('UPDATE users SET plan = NULL WHERE id = ?').run(legacy.id);
addPlanSchema(db);
addPlanSchema(db);
eq(userPlan(legacy.id), 'premium', 'existing user stays premium');
ok(db.prepare("SELECT name FROM sqlite_master WHERE name = 'store_plan_usage'").get(), 'store_plan_usage exists');
eq(userPlan(mkUser(undefined, 'sales').id), 'free', 'new user is free');

// ---- sales caps: products (free 30), members (free 1), imports (free 0)
const freeOwner = mkUser('free', 'sales');
const sales = mkStore('sales', freeOwner.id);
eq(storeOwnerId(sales), freeOwner.id, 'owner = first member');
addProducts(sales, 29);
assertStoreGenericWithinLimit(sales, 'products');
addProducts(sales, 1);
throwsPlan(() => assertStoreGenericWithinLimit(sales, 'products'), 'free sales: product 31 blocked');
const msg = storeLimitBlock(sales, 'products') ?? '';
ok(/wa\.me\//.test(msg), 'message includes wa.me link');
ok(/Free/.test(msg) && /Basic/.test(msg), 'message suggests upgrading to Basic');
throwsPlan(() => assertStoreGenericWithinLimit(sales, 'members'), 'free sales: second member blocked');
ok(storeLimitBlock(sales, 'imports'), 'free sales: import not included');
ok(storeBatchBlock(sales, 'products', 5), 'batch over cap blocked');

// upgrading the owner lifts it; basic still has a cap; premium none
setUserPlan(null, freeOwner.id, 'basic');
assertStoreGenericWithinLimit(sales, 'products');
eq(storeLimitBlock(sales, 'imports'), null, 'basic: import allowed');
for (let i = 0; i < 5; i++) recordStoreUse(sales, 'imports');
ok(storeLimitBlock(sales, 'imports'), 'basic: 6th import this month blocked');
addProducts(sales, 170);
throwsPlan(() => assertStoreGenericWithinLimit(sales, 'products'), 'basic: product 201 blocked');
setUserPlan(null, freeOwner.id, 'premium');
assertStoreGenericWithinLimit(sales, 'products');
eq(storeLimitBlock(sales, 'imports'), null, 'premium: imports unlimited');

// ---- services: professionals (free 1), services via products
const svcOwner = mkUser('free', 'services');
const svc = mkStore('services', svcOwner.id);
db.prepare("INSERT INTO store_staff (store_id, name, active, created_at) VALUES (?, 'Ana', 1, ?)").run(svc, now);
throwsPlan(() => assertStoreWithinLimit(svc, 'professionals'), 'free services: second professional blocked');
addProducts(svc, 5);
throwsPlan(() => assertStoreGenericWithinLimit(svc, 'products'), 'free services: 6th service blocked');

// ---- delivery: couriers/partners caps exist and are bounded for free
const dOwner = mkUser('free', 'delivery');
const dlv = mkStore('delivery', dOwner.id);
eq(PLAN_LIMITS.free.delivery.caps.partners, 3, 'free delivery partners 3');
eq(PLAN_LIMITS.free.delivery.caps.couriers, 2, 'free delivery couriers 2');
eq(storeLimitBlock(dlv, 'partners'), null, 'delivery: under cap');

// ---- fashion caps are per user
eq(PLAN_LIMITS.free.fashion.caps.garments, 30, 'free fashion garments 30');
eq(PLAN_LIMITS.premium.fashion.caps.outfits, null, 'premium fashion outfits unlimited');

// ---- exemptions: demo store, demo-world owner, store without members
const demoStore = mkStore('sales', mkUser('free', 'sales').id, 1);
addProducts(demoStore, 40);
eq(storeLimitBlock(demoStore, 'products'), null, 'demo store has no caps');
const orphan = mkStore('sales', null);
addProducts(orphan, 40);
eq(storeLimitBlock(orphan, 'products'), null, 'store without owner not restricted');
const nullPlan = mkUser('free', 'sales');
db.prepare('UPDATE users SET plan = NULL WHERE id = ?').run(nullPlan.id);
const nullStore = mkStore('sales', nullPlan.id);
addProducts(nullStore, 40);
eq(storeLimitBlock(nullStore, 'products'), null, 'NULL plan does not restrict');

// ---- snapshot and listing
const snap = storePlanSnapshot(svc)!;
eq(snap.family, 'services', 'snapshot family');
ok(snap.limits.some((l) => l.resource === 'professionals' && l.used === 1 && l.cap === 1), 'snapshot shows usage/cap');
ok(businessesOf(svcOwner.id).length === 1, 'businessesOf lists owned stores');

// ---- message
ok(/wa\.me\//.test(storeLimitBlock(svc, 'professionals') ?? ''), 'professional message has wa.me');
ok(/no incluye/.test(limitMessage('free', 'imports', 0)), 'cap 0 says not included');

console.log(`plans-modes-test OK (${checks} checks)`);
