// Run: DB_PATH=<temp>/test-recovery.db npx tsx scripts/admin-recovery-test.ts  (temporary DB, never data/app.db)
import assert from 'node:assert/strict';
import { db } from '../src/database/connection.js';
import { initSchema } from '../src/database/migrate.js';
import { permissionsModel } from '../src/models/permissions.model.js';
import { usersModel } from '../src/models/users.model.js';
import { setRecoveryMailer, setRecoveryConfigForTests, requestRecovery, verifyRecovery, RecoveryError } from '../src/services/auth/admin-recovery.service.js';

if (!String(process.env.DB_PATH).includes('test')) throw new Error('Use a temporary DB_PATH (contains "test")');
initSchema();
permissionsModel.syncCatalog();

const ADMIN_PHONE = '573001110000';
usersModel.create({ jid: `${ADMIN_PHONE}@s.whatsapp.net`, name: 'Admin', role: 'admin' });
const admin = usersModel.getAdmin()!;
assert.ok(admin, 'admin exists');

const inbox: Array<{ to: string; text: string }> = [];
setRecoveryMailer(async (m) => { inbox.push({ to: m.to, text: m.text }); });
const lastCode = () => /: (\d{6})/.exec(inbox.at(-1)!.text)![1];
const fails = async (code: string, phone: string) => {
  await assert.rejects(() => verifyRecovery({ code, phone }), (e) => e instanceof RecoveryError && e.message === 'Código o número incorrectos.');
};

// Not configured: nothing sent, nothing stored, no error.
setRecoveryConfigForTests({ email: '', configured: false });
assert.deepEqual(await requestRecovery(), {});
assert.equal(inbox.length, 0);
assert.equal((db.prepare('SELECT COUNT(*) c FROM admin_recovery_codes').get() as { c: number }).c, 0);

setRecoveryConfigForTests({ email: 'owner@example.com', configured: true });

// Correct code + correct number -> temp password, must_change active, code single-use, only a hash stored.
let r = await requestRecovery();
assert.equal(r.maskedEmail, 'o***r@example.com');
assert.equal(inbox.at(-1)!.to, 'owner@example.com');
let code = lastCode();
const stored = db.prepare('SELECT code_hash FROM admin_recovery_codes ORDER BY id DESC LIMIT 1').get() as { code_hash: string };
assert.ok(!stored.code_hash.includes(code));
const pwd = await verifyRecovery({ code, phone: '300 111 0000' });
assert.ok(pwd.length >= 8);
assert.equal(usersModel.getById(admin.id)!.must_change_password, 1);
await fails(code, ADMIN_PHONE); // reuse

// Wrong code / wrong number: generic error.
await requestRecovery();
code = lastCode();
await fails(code === '000000' ? '111111' : '000000', ADMIN_PHONE);
await fails(code, '573009998888');
await fails(code, '');
assert.ok(await verifyRecovery({ code, phone: ADMIN_PHONE })); // still valid after 3 failures

// A new request invalidates the previous code.
await requestRecovery();
const old = lastCode();
await requestRecovery();
const fresh = lastCode();
if (old !== fresh) await fails(old, ADMIN_PHONE);
assert.ok(await verifyRecovery({ code: fresh, phone: ADMIN_PHONE }));

// Expiry.
await requestRecovery();
code = lastCode();
db.prepare(`UPDATE admin_recovery_codes SET expires_at = datetime('now', '-1 minute') WHERE used_at IS NULL`).run();
await fails(code, ADMIN_PHONE);

// 5 attempts kill the code, even for the right answer afterwards.
await requestRecovery();
code = lastCode();
const wrong = code === '123456' ? '654321' : '123456';
for (let i = 0; i < 5; i++) await fails(wrong, ADMIN_PHONE);
await fails(code, ADMIN_PHONE);

// Mail transport failure: no throw, no usable code left.
setRecoveryMailer(async () => { throw new Error('smtp down'); });
assert.deepEqual(await requestRecovery(), {});
assert.equal((db.prepare('SELECT COUNT(*) c FROM admin_recovery_codes WHERE used_at IS NULL').get() as { c: number }).c, 0);

console.log('admin-recovery-test OK');
