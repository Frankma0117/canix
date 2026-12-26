// Run: DB_PATH=<temp>/test-plans.db npx tsx scripts/plans-test.ts  (temporary DB, never data/app.db)
import assert from 'node:assert/strict';
import { db } from '../src/database/connection.js';
import { initSchema } from '../src/database/migrate.js';
import { addPlanSchema } from '../src/database/migrations/plan-upgrades.js';
import { usersModel } from '../src/models/users.model.js';
import { permissionsModel } from '../src/models/permissions.model.js';
import { PERMISSIONS } from '../src/services/permissions/catalog.js';
import { filterByLicense } from '../src/services/permissions/licenses.js';
import { effectivePermissions } from '../src/services/permissions/permissions.service.js';
import { familyPermissions, PLAN_LIMITS } from '../src/services/permissions/plans.js';
import {
  assertWithinLimit,
  limitBlock,
  planLimit,
  PlanLimitError,
  planSnapshot,
  recordMessageSent,
  resetPlanCache,
  savePlanSettings,
  setUserPlan,
  usage,
  userPlan,
} from '../src/services/permissions/plan.service.js';

if (!String(process.env.DB_PATH).includes('test')) throw new Error('Use a temporary DB_PATH (contains "test")');
initSchema();
permissionsModel.syncCatalog();

let checks = 0;
const ok = (cond: unknown, msg: string) => {
  assert.ok(cond, msg);
  checks++;
};
const eq = <T>(a: T, b: T, msg: string) => {
  assert.equal(a, b, msg);
  checks++;
};

const BILLABLE = ['reminders.calls', 'voice.premium', 'store.image_ai'];
const allKeys = PERMISSIONS.map((p) => p.key);

const ADMIN_ID = usersModel.create({ jid: '573008888888@s.whatsapp.net', name: 'Adm', role: 'admin' }).id;

function mkUser(n: number, plan: string | undefined, license = 'personal') {
  const u = usersModel.create({ jid: `5730000000${n}@s.whatsapp.net`, name: `U${n}`, role: 'user', license, plan });
  // Everything granted by hand, so only license + plan decide what is left.
  permissionsModel.setUserAccess(ADMIN_ID, u.id, { packageIds: [], allow: [...filterByLicense(license, allKeys)], deny: [] });
  return u;
}

// ---- migration: existing users become premium, new ones free
const legacy = usersModel.create({ jid: '573009999999@s.whatsapp.net', name: 'Legacy', role: 'user', license: 'personal' });
db.prepare('UPDATE users SET plan = NULL WHERE id = ?').run(legacy.id);
addPlanSchema(db);
addPlanSchema(db); // twice: idempotent
eq(userPlan(legacy.id), 'premium', 'existing user stays premium');
const cols = (db.prepare("PRAGMA table_info('users')").all() as { name: string }[]).filter((c) => c.name === 'plan');
eq(cols.length, 1, 'plan column exists once');
ok(db.prepare("SELECT name FROM sqlite_master WHERE name = 'plan_settings'").get(), 'plan_settings exists');
const fresh = mkUser(1, undefined);
eq(userPlan(fresh.id), 'free', 'new user is free by default');
const admin = usersModel.getById(ADMIN_ID)!;
eq(userPlan(admin.id), 'premium', 'admin is premium');

// ---- plan x permission matrix
const free = mkUser(2, 'free');
const basic = mkUser(3, 'basic');
const premium = mkUser(4, 'premium');
const fam = familyPermissions();
const pf = effectivePermissions(free);
const pb = effectivePermissions(basic);
const pp = effectivePermissions(premium);
for (const p of PLAN_LIMITS.free.personal.permissions) ok(pf.has(p), `free has ${p}`);
for (const p of fam) {
  const inFree = PLAN_LIMITS.free.personal.permissions.includes(p);
  const inBasic = PLAN_LIMITS.basic.personal.permissions.includes(p);
  eq(pf.has(p), inFree, `free matrix ${p}`);
  eq(pb.has(p), inBasic, `basic matrix ${p}`);
  ok(pp.has(p), `premium has ${p}`);
}
ok(!pf.has('routines.manage') || PLAN_LIMITS.free.personal.permissions.includes('routines.manage'), 'free consistent');
ok(pb.size > pf.size && pp.size >= pb.size, 'free < basic <= premium');

// ---- billables never come from a plan
for (const b of BILLABLE) {
  if (!allKeys.includes(b)) continue;
  ok(!fam.includes(b), `${b} not a family permission`);
  for (const plan of ['free', 'basic', 'premium'] as const) ok(!PLAN_LIMITS[plan].personal.permissions.includes(b), `${b} not in ${plan}`);
  if (filterByLicense('personal', [b]).size) ok(pf.has(b), `${b} untouched by the plan (granted by hand)`);
}
const noBill = mkUser(5, 'premium');
permissionsModel.setUserAccess(ADMIN_ID, noBill.id, { packageIds: [], allow: [...filterByLicense('personal', allKeys)].filter((k) => !BILLABLE.includes(k)), deny: [] });
for (const b of BILLABLE) ok(!effectivePermissions(noBill).has(b), `premium does not grant ${b}`);

// ---- license + plan intersection
const lic = mkUser(6, 'premium', 'sales');
eq(effectivePermissions(lic).has('routines.manage'), false, 'license still blocks what plan allows');
const intersect = mkUser(7, 'premium');
for (const p of effectivePermissions(intersect)) ok(allKeys.includes(p), `known permission ${p}`);

// ---- caps at cap+1 (creation blocked), edit/delete allowed
const now = "datetime('now')";
db.prepare('INSERT INTO categories (user_id, name) VALUES (?, ?)').run(free.id, 'x');
const addNote = (uid: number) => db.prepare('INSERT INTO notes (user_id, content) VALUES (?, ?)').run(uid, 'n');
const notesCap = planLimit(free.id, 'notes')!;
eq(notesCap, 30, 'free notes cap 30');
for (let i = 0; i < notesCap; i++) {
  assertWithinLimit(free.id, 'notes');
  addNote(free.id);
}
eq(usage(free.id).notes, 30, 'usage counts notes');
assert.throws(() => assertWithinLimit(free.id, 'notes'), PlanLimitError);
checks++;
ok(/Free/.test(limitBlock(free.id, 'notes') ?? ''), 'friendly message names the plan');
db.prepare('UPDATE notes SET content = ? WHERE user_id = ?').run('edited', free.id); // edit never blocked
eq((db.prepare('SELECT COUNT(*) n FROM notes WHERE user_id = ? AND content = ?').get(free.id, 'edited') as { n: number }).n, 30, 'edit allowed at cap');
db.prepare('DELETE FROM notes WHERE id = (SELECT MIN(id) FROM notes WHERE user_id = ?)').run(free.id);
assertWithinLimit(free.id, 'notes');
checks++;
eq(limitBlock(premium.id, 'notes'), null, 'premium has no cap');
eq(limitBlock(legacy.id, 'notes'), null, 'unmigrated/legacy-premium has no cap');
ok(limitBlock(free.id, 'contacts') !== null, 'free cannot create contacts (cap 0)');

// ---- monthly messages
eq(planLimit(basic.id, 'messages'), 50, 'basic messages cap 50');
for (let i = 0; i < 50; i++) recordMessageSent(basic.id);
eq(usage(basic.id).messages, 50, 'message counter');
ok(limitBlock(basic.id, 'messages') !== null, 'message 51 blocked');
db.prepare("UPDATE plan_message_usage SET month = '2000-01' WHERE user_id = ?").run(basic.id);
eq(limitBlock(basic.id, 'messages'), null, 'new month resets the counter');

// ---- admin overrides + price
savePlanSettings(null, 'free', 'personal', { limits: { caps: { notes: 40 } }, price_cop: 15000 });
resetPlanCache();
eq(planLimit(free.id, 'notes'), 40, 'override applied');
savePlanSettings(null, 'free', 'personal', { price_cop: null });
eq(planLimit(free.id, 'notes'), 40, 'override kept after price edit');
assert.throws(() => savePlanSettings(null, 'free', 'personal', { limits: { caps: { notes: -3 } } }));
checks++;
assert.throws(() => savePlanSettings(null, 'free', 'personal', { limits: { permissions: ['reminders.calls'] } }));
checks++;
setUserPlan(null, free.id, 'basic');
eq(userPlan(free.id), 'basic', 'setUserPlan');
assert.throws(() => setUserPlan(null, free.id, 'gold'));
checks++;
ok(planSnapshot(free.id).limits.length > 0, 'snapshot lists limits');

console.log(`plans-test OK: ${checks} checks`);
void now;
