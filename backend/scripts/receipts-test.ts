// Run: DB_PATH=<tmp>/test-receipts.db npx tsx scripts/receipts-test.ts  (temporary DB, never data/app.db)
// Vision and WhatsApp are simulated.
import assert from 'node:assert/strict';
import { db } from '../src/database/connection.js';
import { env } from '../src/config/env.js';
import { initSchema } from '../src/database/migrate.js';
import { initStoreNotificationsSchema } from '../src/database/schema/store-notifications.schema.js';
import { parseColombianAmount, parseReceiptReading, setReceiptVision, readReceipt, receiptReadsThisMonth } from '../src/services/store/receipt-reader.js';
import { checkReceipt, receiverMatches } from '../src/services/store/receipt-checks.js';
import { defaultBody, renderTemplate, NOTIFICATION_EVENTS } from '../src/services/store/store-notifications-defaults.js';
import { listNotificationSettings, notifyCustomer, saveNotificationSettings, sweepThanks, templateOf } from '../src/services/store/store-notifications.service.js';
import { normalizeEmoji, validateEmojiPair, receiptReactionKind, courierReactionKind } from '../src/services/store/store-emoji.js';
import { decideReceipt, effectiveValidators, handleReceiptReaction, processReceiptImage, receiptsModel, setValidators } from '../src/services/store/store-receipts.service.js';
import { saveStoreImage } from '../src/services/store/store-media.service.js';
import { confirmOrder, StoreError } from '../src/services/store/store-orders.service.js';
import { setMainSession } from '../src/services/store/store-sessions.js';
import { storeCustomersModel, storeMessagesModel, storeOrdersModel, storesModel } from '../src/models/store.model.js';
import type { WaManager } from '../src/channels/whatsapp/wa-manager.js';

if (!String(process.env.DB_PATH).includes('test')) throw new Error('Use a temporary DB_PATH (contains "test")');
initSchema();

let checks = 0;
const ok = (c: unknown, m: string) => { assert.ok(c, m); checks++; };
const eq = <T>(a: T, b: T, m: string) => { assert.deepEqual(a, b, m); checks++; };

const now = '2030-01-01 10:00:00';
const mkStore = (name: string, kind = 'sales') => Number(db.prepare('INSERT INTO stores (name, kind, created_at, updated_at) VALUES (?, ?, ?, ?)').run(name, kind, now, now).lastInsertRowid);

// ---------------------------------------------------------------- amount parser
const amounts: [unknown, number | null][] = [
  ['$ 45.000', 45000], ['45.000,00', 45000], ['45,000', 45000], ['$45.000.000', 45000000], ['1.250.000,50', 1250000],
  ['$ 8.500', 8500], ['45000', 45000], [45000, 45000], ['45.000 COP', 45000], ['1,250,000', 1250000], ['abc', null], ['', null], [null, null], ['12,5', 12], [-5, null],
];
for (const [i, o] of amounts) eq(parseColombianAmount(i), o, `amount ${String(i)}`);

// ---------------------------------------------------------------- reader: one JSON per bank, malformed, non-receipt
const banks = ['bancolombia', 'nequi', 'davivienda', 'daviplata', 'bre_b', 'nu', 'banco_bogota', 'bbva', 'scotiabank_colpatria', 'av_villas', 'banco_popular', 'caja_social', 'pse', 'otro', 'desconocido'];
for (const b of banks) {
  const r = parseReceiptReading(JSON.stringify({ bank: b, amount: '$ 45.000', currency: 'cop', date_time: '2030-01-01T09:30:00', reference: 'M 123 45', payer_name: 'Ana', payer_account_hint: '3001234567', receiver_name: 'Tienda', receiver_account_hint: '9876', status_text: 'Transferencia exitosa', confidence: 0.9, looks_like_receipt: true }));
  ok(r && r.bank === b && r.amount === 45000 && r.currency === 'COP' && r.reference === 'M12345' && r.payer_account_hint === '4567', `reader ${b}`);
}
eq(parseReceiptReading('esto no es json'), null, 'malformed text');
eq(parseReceiptReading('{"bank": '), null, 'truncated json');
const wrapped = parseReceiptReading('Claro:\n```json\n{"bank":"Mi Banco Raro","amount":12000,"confidence":7,"looks_like_receipt":true}\n```');
ok(wrapped && wrapped.bank === 'otro' && wrapped.confidence === 1 && wrapped.date_time === null, 'wrapped json, unknown bank, clamped confidence');
ok(parseReceiptReading('{"bank":"nequi","looks_like_receipt":"yes"}')!.looks_like_receipt === false, 'looks_like_receipt must be boolean true');
ok(parseReceiptReading('{"receiver_account_hint":"123"}')!.receiver_account_hint === null, 'hints need 4 digits');

// ---------------------------------------------------------------- checks (pure)
const base = { bank: 'nequi' as const, amount: 45000, currency: 'COP', date_time: '2030-01-01T09:30:00', reference: 'M123', payer_name: 'Ana', payer_account_hint: '4567', receiver_name: 'Tienda Luna', receiver_account_hint: '9876', status_text: 'Transferencia exitosa', confidence: 0.9, looks_like_receipt: true };
const NOW = new Date('2030-01-01T10:00:00');
const chk = (over: Partial<typeof base>, extra: Partial<Parameters<typeof checkReceipt>[0]> = {}) =>
  checkReceipt({ reading: { ...base, ...over }, expectedTotal: 45000, accounts: [{ bank: 'Nequi', holder: 'Tienda Luna SAS', number: '3109876' }], duplicateOrderIds: [], now: NOW, ...extra });
const codes = (r: ReturnType<typeof chk>) => r.flags.map((f) => f.code);
eq(chk({}).verdict, 'ok', 'clean receipt is ok');
ok(codes(chk({ amount: 40000 })).includes('amount_short') && chk({ amount: 40000 }).verdict === 'sospechoso', 'short payment');
ok(codes(chk({ amount: 50000 })).includes('amount_over') && chk({ amount: 50000 }).verdict === 'revisar', 'over payment');
ok(codes(chk({ date_time: '2029-12-20T09:00:00' })).includes('date_old'), 'old receipt');
ok(codes(chk({ date_time: '2030-01-02T09:00:00' })).includes('date_future'), 'future receipt');
ok(codes(chk({}, { duplicateOrderIds: [7] })).includes('reference_duplicate'), 'duplicate reference');
ok(codes(chk({ looks_like_receipt: false })).includes('not_receipt'), 'not a receipt');
ok(codes(chk({ confidence: 0.3 })).includes('low_confidence'), 'low confidence');
ok(codes(chk({ status_text: 'Transacción fallida' })).includes('status_not_success'), 'failed status');
ok(codes(chk({ receiver_account_hint: '1111', receiver_name: 'Otro Señor' })).includes('receiver_mismatch'), 'receiver mismatch');
ok(codes(chk({ receiver_account_hint: null, receiver_name: null })).includes('receiver_unverified'), 'receiver unverified');
eq(receiverMatches({ receiver_name: 'TIENDA LUNA', receiver_account_hint: null }, [{ holder: 'Tienda Luna SAS' }]), 'yes', 'name match, accent/case insensitive');
eq(receiverMatches({ receiver_name: 'x', receiver_account_hint: '1234' }, []), 'unknown', 'no accounts configured');

// ---------------------------------------------------------------- emojis
eq(normalizeEmoji('👍🏽'), '👍', 'skin tone');
eq(normalizeEmoji('❤️'), normalizeEmoji('❤'), 'FE0F');
eq(validateEmojiPair('👍', '👎'), null, 'valid pair');
ok(!!validateEmojiPair('👍', '👍🏽'), 'same emoji after normalizing');
ok(!!validateEmojiPair('a', '👎'), 'not an emoji');
ok(!!validateEmojiPair('👍👎', '❌'), 'two emojis');
ok(!!validateEmojiPair('', '❌'), 'empty');
eq(receiptReactionKind({ approve_emoji: '👍', reject_emoji: '👎', courier_accept_emoji: '👍', courier_reject_emoji: '👎' }, '👍🏽'), 'approve', 'default + tone');
eq(courierReactionKind({ approve_emoji: '👍', reject_emoji: '👎', courier_accept_emoji: '✅', courier_reject_emoji: '❌' }, '👍'), null, 'courier old emoji ignored');

// ---------------------------------------------------------------- templates: existing store OFF, new store ON
const oldStore = mkStore('Viejo');
db.prepare('DELETE FROM store_notification_init WHERE store_id = 0').run();
initStoreNotificationsSchema(db);
initStoreNotificationsSchema(db);
const newStore = mkStore('Nuevo');
ok(NOTIFICATION_EVENTS.every((e) => !templateOf(oldStore, e).enabled), 'existing store: all notices OFF');
ok(NOTIFICATION_EVENTS.every((e) => templateOf(newStore, e).enabled), 'new store: all notices ON');
const rows = (db.prepare('SELECT COUNT(*) AS n FROM store_notification_templates WHERE store_id = ?').get(oldStore) as { n: number }).n;
initSchema();
initSchema();
eq((db.prepare('SELECT COUNT(*) AS n FROM store_notification_templates WHERE store_id = ?').get(oldStore) as { n: number }).n, rows, 'migrations twice: no duplicates');
ok(NOTIFICATION_EVENTS.every((e) => !templateOf(oldStore, e).enabled), 'old store still OFF after running twice');
eq(renderTemplate('Hola {cliente} {nada} {total}', { cliente: 'Ana', total: '$1' }), 'Hola Ana $1', 'unknown variable becomes empty');
ok(!renderTemplate('{constructor} {__proto__}', {}).includes('function'), 'no prototype leaks');

// ---------------------------------------------------------------- fixtures: customers / orders (simulator: only written to the chat)
let seq = 0;
const customerOf = (storeId: number) => { seq++; return Number(db.prepare('INSERT INTO store_customers (store_id, jid, phone, name, created_at, is_simulator) VALUES (?, ?, ?, ?, ?, 1)').run(storeId, `sim-${seq}@simulator`, `5732000000${seq}`, `Cliente ${seq}`, now).lastInsertRowid); };
const orderOf = (storeId: number, total = 45000, status = 'pending', pay = 'transfer') => {
  const c = customerOf(storeId);
  const id = Number(db.prepare(`INSERT INTO store_orders (store_id, customer_id, number, status, subtotal, total, delivery_type, address, payment_method, payment_status, created_at, placed_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'delivery', 'Calle 1', ?, 'pending', ?, ?, ?)`).run(storeId, c, seq, status, total, total, pay, now, now, now).lastInsertRowid);
  return { id, c };
};
const chatOf = (storeId: number, customerId: number) => storeMessagesModel.recent(customerId, 50).map((m) => m.body);

// ---------------------------------------------------------------- notifyCustomer
{
  const { id, c } = orderOf(newStore);
  eq(await notifyCustomer(newStore, id, 'preparing'), 'sent', 'sent');
  eq(await notifyCustomer(newStore, id, 'preparing'), 'duplicate', 'idempotent');
  eq(chatOf(newStore, c).filter((t) => t.includes('preparando') || t.includes('confirmado')).length, 1, 'one message only');
  eq(await notifyCustomer(oldStore, orderOf(oldStore).id, 'preparing'), 'disabled', 'off store sends nothing');
  saveNotificationSettings(newStore, { events: [{ event: 'delivered', body: 'Gracias {cliente}, pedido {pedido} de {negocio} {raro}' }, { event: 'ready', enabled: false }] });
  eq(await notifyCustomer(newStore, id, 'ready'), 'disabled', 'switched off event');
  eq(await notifyCustomer(newStore, id, 'delivered'), 'sent', 'custom body sent');
  ok(chatOf(newStore, c).some((t) => t.startsWith('Gracias Cliente') && t.includes('Nuevo') && !t.includes('{')), 'custom body rendered');
  saveNotificationSettings(newStore, { events: [{ event: 'delivered', body: '' }] });
  ok(!listNotificationSettings(newStore).events.find((e) => e.event === 'delivered')!.custom && templateOf(newStore, 'delivered').body === defaultBody('delivered'), 'restore default');
  let threw = false;
  try { saveNotificationSettings(newStore, { events: [{ event: 'nope' }] }); } catch { threw = true; }
  ok(threw, 'unknown event rejected');
  // draft orders and services stores are skipped
  const d = orderOf(newStore, 1000, 'draft');
  eq(await notifyCustomer(newStore, d.id, 'order_received'), 'disabled', 'draft skipped');
  eq(await notifyCustomer(newStore, 99999, 'delivered'), 'disabled', 'unknown order never throws');
}
// thanks X min after delivery
{
  const { id, c } = orderOf(newStore, 1000, 'delivered');
  db.prepare("UPDATE store_orders SET delivered_at = '2030-01-01 09:00:00' WHERE id = ?").run(id);
  await sweepThanks('2030-01-01 09:10:00');
  eq(chatOf(newStore, c).length, 0, 'thanks not before the delay');
  await sweepThanks('2030-01-01 10:00:00');
  await sweepThanks('2030-01-01 10:05:00');
  eq(chatOf(newStore, c).length, 1, 'thanks once, after the delay');
}

// ---------------------------------------------------------------- receipts end to end
const sentToValidator: { jid: string; text: string; id: string; image: boolean }[] = [];
const replies: string[] = [];
let wid = 0;
const fakeWa = {
  isConnected: () => true,
  ownPhone: () => null,
  sendTextWithId: async (jid: string, text: string) => { const id = `W${++wid}`; sentToValidator.push({ jid, text, id, image: false }); return id; },
  sendImageBuffer: async (jid: string, _b: Buffer, text?: string) => { const id = `W${++wid}`; sentToValidator.push({ jid, text: text ?? '', id, image: true }); return id; },
  sendText: async (_j: string, t: string) => { replies.push(t); },
  resolveLidToPhoneJid: async () => null,
} as unknown as WaManager;
setMainSession(fakeWa);

const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('fake-image-bytes')]);
const pad = (n: number) => String(n).padStart(2, '0');
const hourAgo = () => { const d = new Date(Date.now() - 3_600_000); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00`; };
let nextReading: Record<string, unknown> | string = {};
setReceiptVision(async () => (typeof nextReading === 'string' ? nextReading : JSON.stringify({ ...base, date_time: hourAgo(), ...nextReading })));

const OWNER = '573001112222';
const STRANGER = '573009998888';
db.prepare("UPDATE stores SET payment_accounts = ? WHERE id = ?").run(JSON.stringify([{ bank: 'Nequi', holder: 'Tienda Luna SAS', number: '3109876' }]), newStore);
setValidators(newStore, [{ phone: `+${OWNER}`, name: 'Dueño' }]);
eq(effectiveValidators(newStore).map((v) => v.phone), [OWNER], 'validators stored normalized');

const submit = async (reading: Record<string, unknown> | string, total = 45000) => {
  nextReading = reading;
  const { id, c } = orderOf(newStore, total);
  const media = await saveStoreImage(newStore, png, 'private');
  const store = storesModel.get(newStore)!;
  const order = storeOrdersModel.get(newStore, id)!;
  const res = await processReceiptImage(store, storeCustomersModel.get(newStore, c)!, order, media, png);
  return { id, c, res };
};
const react = (phone: string, id: string, emoji: string) => handleReceiptReaction(fakeWa, `${phone}@s.whatsapp.net`, id, emoji);
const payStatus = (id: number) => (db.prepare('SELECT payment_status FROM store_orders WHERE id = ?').get(id) as { payment_status: string }).payment_status;
const lastNotice = () => sentToValidator[sentToValidator.length - 1];

{
  const a = await submit({ reference: 'REF-A' });
  ok(a.res.kind === 'attached' && a.res.verdict === 'ok' && a.res.reached === 1, 'receipt read, ok verdict, sent to validator');
  const n = lastNotice();
  ok(n.image && n.jid.startsWith(OWNER) && n.text.includes('Nequi') && n.text.includes('$45.000') && n.text.includes('Reacciona con 👍') && n.text.includes('👎'), 'summary with image + reactions text');
  eq(payStatus(a.id), 'proof_received', 'order has proof_received');
  // stranger: ignored
  eq(await react(STRANGER, n.id, '👍'), true, 'summary message recognised');
  eq(payStatus(a.id), 'proof_received', 'third party cannot decide');
  eq(receiptsModel.ofOrder(a.id)[0].status, 'pending', 'still pending after stranger');
  // unknown emoji: ignored
  await react(OWNER, n.id, '😂');
  eq(receiptsModel.ofOrder(a.id)[0].status, 'pending', 'other emoji ignored');
  // validator approves
  await react(OWNER, n.id, '👍');
  eq(receiptsModel.ofOrder(a.id)[0].status, 'approved', 'approved');
  eq(payStatus(a.id), 'verified', 'payment verified');
  ok(chatOf(newStore, a.c).some((t) => /pago/i.test(t)), 'customer told about the approval');
  const before = chatOf(newStore, a.c).length;
  await react(OWNER, n.id, '👍');
  await react(OWNER, n.id, '👎');
  eq(receiptsModel.ofOrder(a.id)[0].status, 'approved', 'idempotent: stays approved');
  eq(chatOf(newStore, a.c).length, before, 'idempotent: no duplicate message');
  ok(replies.some((t) => t.includes('ya estaba')), 'second decision answered as already decided');
}
{
  // duplicate reference + lower amount + rejection
  const b = await submit({ reference: 'REF-A', amount: 30000 });
  ok(b.res.kind === 'attached' && b.res.verdict === 'sospechoso', 'duplicate + short is suspicious');
  const flags = receiptsModel.ofOrder(b.id)[0].flags_json;
  ok(flags.includes('reference_duplicate') && flags.includes('amount_short'), 'duplicate and short flagged');
  ok(lastNotice().text.includes('⚠️') && lastNotice().text.includes('Pago incompleto'), 'alerts in the summary');
  await react(OWNER, lastNotice().id, '👎');
  eq(receiptsModel.ofOrder(b.id)[0].status, 'rejected', 'rejected');
  eq(payStatus(b.id), 'rejected', 'payment rejected');
  ok(chatOf(newStore, b.c).some((t) => /comprobante/i.test(t)), 'customer asked to resend');
}
{
  const old = await submit({ reference: 'REF-OLD', date_time: '2020-12-01T09:00:00' });
  ok(old.res.kind === 'attached' && receiptsModel.ofOrder(old.id)[0].flags_json.includes('date_old'), 'old receipt flagged');
  const nr = await submit({ looks_like_receipt: false, reference: 'REF-X' });
  eq(nr.res.kind, 'not_receipt', 'non-receipt is not attached');
  eq(receiptsModel.ofOrder(nr.id).length, 0, 'no receipt row for a non-receipt');
  const bad = await submit('no json at all');
  ok(bad.res.kind === 'attached' && receiptsModel.ofOrder(bad.id)[0].flags_json.includes('no_reading'), 'unreadable: kept for manual review');
}
{
  // panel decision (same service), idempotent
  const p = await submit({ reference: 'REF-P' });
  const rid = receiptsModel.ofOrder(p.id)[0].id;
  eq((await decideReceipt(newStore, rid, true, { userId: null, label: 'user:1' })).changed, true, 'panel approves');
  eq((await decideReceipt(newStore, rid, false, { userId: null, label: 'user:1' })).changed, false, 'panel second decision does nothing');
  let threw = false;
  try { await decideReceipt(oldStore, rid, true, { userId: null, label: 'x' }); } catch (e) { threw = e instanceof StoreError; }
  ok(threw, 'another business cannot decide it');
}
{
  // confirming the order with the receipt in front settles the receipt too
  const q = await submit({ reference: 'REF-Q' });
  await confirmOrder(newStore, q.id, null);
  eq(receiptsModel.ofOrder(q.id)[0].status, 'approved', 'confirmOrder approves its pending receipts');
}
{
  // custom emoji
  db.prepare("UPDATE stores SET approve_emoji = '✅', reject_emoji = '❌' WHERE id = ?").run(newStore);
  const e = await submit({ reference: 'REF-E' });
  ok(lastNotice().text.includes('✅') && lastNotice().text.includes('❌'), 'summary uses configured emojis');
  await react(OWNER, lastNotice().id, '👍');
  eq(receiptsModel.ofOrder(e.id)[0].status, 'pending', 'the old emoji no longer approves');
  await react(OWNER, lastNotice().id, '✅');
  eq(receiptsModel.ofOrder(e.id)[0].status, 'approved', 'the custom emoji approves');
  db.prepare("UPDATE stores SET approve_emoji = '👍', reject_emoji = '👎' WHERE id = ?").run(newStore);
}
{
  // receipt sent while the order is still a cart: validators hear about it only after placing
  const { id, c } = orderOf(newStore, 45000, 'draft');
  nextReading = { reference: 'REF-D' };
  const media = await saveStoreImage(newStore, png, 'private');
  const count = sentToValidator.length;
  const res = await processReceiptImage(storesModel.get(newStore)!, storeCustomersModel.get(newStore, c)!, storeOrdersModel.get(newStore, id)!, media, png);
  ok(res.kind === 'attached' && res.reached === 0 && sentToValidator.length === count, 'draft: nothing sent yet');
}
{
  // monthly counter
  const before = receiptReadsThisMonth(newStore);
  const prev = env.storeReceiptAi.monthlyCap;
  env.storeReceiptAi.monthlyCap = before + 1;
  nextReading = {};
  eq((await readReceipt(newStore, png, 'x-aa.png')).status, 'read', 'last read of the month');
  eq((await readReceipt(newStore, png, 'x-aa.png')).status, 'cap', 'cap reached');
  eq(receiptReadsThisMonth(newStore), before + 1, 'counter counts reads');
  const cap = await submit({ reference: 'REF-CAP' });
  ok(cap.res.kind === 'attached' && cap.res.capped && receiptsModel.ofOrder(cap.id)[0].flags_json.includes('no_reading'), 'cap: continues manually without reading');
  env.storeReceiptAi.monthlyCap = prev;
}

setReceiptVision(null);
console.log(`receipts-test OK (${checks} checks)`);
