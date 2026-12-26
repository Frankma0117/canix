// Run: DB_PATH=data/test-delivery-company.db npx tsx scripts/delivery-company-test.ts  (temporary DB, never data/app.db)
// WhatsApp is simulated (partner and courier senders record messages); no LLM is involved.
import assert from 'node:assert/strict';
import { db } from '../src/database/connection.js';
import { initSchema } from '../src/database/migrate.js';
import { storesModel } from '../src/models/store.model.js';
import { setCourierSender } from '../src/services/store/courier.service.js';
import { deliveryBatches } from '../src/services/store/delivery-batching.service.js';
import { storeOrdersModel } from '../src/models/store.model.js';
import { confirmOrder, orderSummaryText, orderView } from '../src/services/store/store-orders.service.js';
import {
  farthestPartnerKm,
  handlePartnerReaction,
  orderDeliveryFee,
  partnersModel,
  pickupsModel,
  markPickupReady,
  setPartnerSender,
} from '../src/services/store/store-partners.service.js';
import { onWhatsAppMessage } from '../src/services/store/store-engine.js';
import { licenseAllowsKind } from '../src/services/permissions/licenses.js';
import type { IncomingHandler } from '../src/channels/whatsapp/wa-manager.js';

if (!String(process.env.DB_PATH).includes('test')) throw new Error('Use a temporary DB_PATH (contains "test")');
initSchema();

let checks = 0;
const ok = (c: unknown, m: string) => { assert.ok(c, m); checks++; };
const eq = <T>(a: T, b: T, m: string) => { assert.equal(a, b, m); checks++; };

const sent: { phone: string; text: string; id: string }[] = [];
let seq = 0;
const send = async (_s: unknown, phone: string, text: string) => { const id = `wamid-${++seq}`; sent.push({ phone, text, id }); return id; };
setPartnerSender(send as never);
setCourierSender(send as never);
const lastTo = (p: string) => [...sent].reverse().find((m) => m.phone === p);

const now = '2030-01-01 10:00:00';
const mk = (name: string, kind: string) => Number(db.prepare('INSERT INTO stores (name, kind, created_at, updated_at) VALUES (?, ?, ?, ?)').run(name, kind, now, now).lastInsertRowid);
const storeId = mk('Domicilios SA', 'delivery');
db.prepare('UPDATE stores SET delivery_fee = 3000, delivery_per_km = 1000 WHERE id = ?').run(storeId);
const store = () => storesModel.get(storeId)!;

// partners ~ (6.20,-75.57) and (6.25,-75.57); customer at (6.21,-75.57)
const PA = '573001110001';
const PB = '573001110002';
const A = partnersModel.create(storeId, { name: 'Heladeria', phone: PA, lat: 6.2, lng: -75.57, prep_time_min: 10 });
const B = partnersModel.create(storeId, { name: 'Pizzeria', phone: PB, lat: 6.25, lng: -75.57, prep_time_min: 20 });
eq(A.phone, PA, 'partner phone normalized');

const prod = (name: string, partner: number | null, shelf: number | null) =>
  Number(db.prepare('INSERT INTO store_products (store_id, name, price, shelf_life_min, partner_id, created_at, updated_at) VALUES (?, ?, 8000, ?, ?, ?, ?)').run(storeId, name, shelf, partner, now, now).lastInsertRowid);
const pHelado = prod('Helado', A.id, 45);
const pPizza = prod('Pizza', B.id, 120);

function order(sid: number, items: number[], status = 'pending', lat = 6.21, lng = -75.57): number {
  const c = Number(db.prepare("INSERT INTO store_customers (store_id, jid, phone, name, created_at, is_simulator) VALUES (?, ?, ?, 'Cli', ?, 1)").run(sid, `sim-${++seq}@simulator`, `5732000000${seq}`, now).lastInsertRowid);
  const id = Number(db.prepare(
    `INSERT INTO store_orders (store_id, customer_id, number, status, subtotal, total, delivery_type, address, payment_method, lat, lng, created_at, placed_at, updated_at)
     VALUES (?, ?, ?, ?, 16000, 16000, 'delivery', 'Calle 1', 'cash', ?, ?, ?, ?, ?)`).run(sid, c, seq, status, lat, lng, now, now, now).lastInsertRowid);
  for (const p of items) db.prepare("INSERT INTO store_order_items (order_id, product_id, name, unit_price, list_price, quantity) SELECT ?, id, name, 8000, 8000, 1 FROM store_products WHERE id = ?").run(id, p);
  return id;
}

// ---- distance fee
const o1 = order(storeId, [pHelado, pPizza]);
const km = farthestPartnerKm([A, B], 6.21, -75.57)!;
ok(km > 4 && km < 5, `farthest km ~4.4 (${km.toFixed(2)})`);
const fee = orderDeliveryFee(store(), { id: o1, lat: 6.21, lng: -75.57 }, 16000);
eq(fee, 7400, 'fee = 3000 + 1000*4.45 rounded to 100');
eq(orderDeliveryFee(store(), { id: o1, lat: null, lng: null }, 16000), 3000, 'no pin -> base fee');

// ---- confirm: 2 pickups + partner notifications
await confirmOrder(storeId, o1, null);
const ks = pickupsModel.ofOrder(o1);
eq(ks.length, 2, 'two pickups');
ok(ks.every((k) => k.status === 'pending' && k.notice_wa_id), 'pending with notice id');
ok(lastTo(PA)?.text.includes('Helado') && !lastTo(PA)?.text.includes('Pizza'), 'partner A told only about its items');
ok(lastTo(PB)?.text.includes('Pizza'), 'partner B notified');
let plan = deliveryBatches(store(), '2030-01-01 10:05:00');
eq(plan.batches.length, 0, 'not dispatchable while pickups are pending');
ok(plan.blocked.some((b) => b.orderId === o1), 'blocked with reason');

// ---- ready by reaction (A) and by text (B)
const noticeA = ks.find((k) => k.partner_id === A.id)!.notice_wa_id!;
eq(await handlePartnerReaction(store(), noticeA, true), true, 'reaction handled');
eq(pickupsModel.get(ks.find((k) => k.partner_id === A.id)!.id)!.status, 'ready', 'A ready by thumbs up');
const msg = (phone: string, text: string) => ({ jid: `${phone}@s.whatsapp.net`, text }) as unknown as Parameters<IncomingHandler>[0];
const customers = (db.prepare('SELECT COUNT(*) n FROM store_customers').get() as { n: number }).n;
await onWhatsAppMessage(storeId, msg(PB, 'listo'));
eq(pickupsModel.ofOrder(o1).find((k) => k.partner_id === B.id)!.status, 'ready', 'B ready by text');
eq((db.prepare('SELECT COUNT(*) n FROM store_customers').get() as { n: number }).n, customers, 'partner did not become a customer');
eq(await handlePartnerReaction(store(), 'unknown', true), false, 'unknown reaction ignored');

// ---- shelf life counts from the partner's ready_at
db.prepare("UPDATE store_order_pickups SET ready_at = '2030-01-01 10:00:00' WHERE order_id = ? AND partner_id = ?").run(o1, A.id); // helado, 45 min
db.prepare("UPDATE store_order_pickups SET ready_at = '2030-01-01 10:30:00' WHERE order_id = ? AND partner_id = ?").run(o1, B.id); // pizza, 120 min
plan = deliveryBatches(store(), '2030-01-01 10:20:00');
eq(plan.batches.length, 1, 'one batch');
const b = plan.batches[0];
eq(b.stops.length, 1, '1 delivery');
eq(b.pickupStops?.length, 2, '2 pickup stops');
ok(b.stops[0].remainingMin !== null && b.stops[0].remainingMin <= 25, `life clock from ready_at (remaining ${b.stops[0].remainingMin})`);

// ---- panel button on an already-ready pickup is idempotent
await markPickupReady(storeId, ks[0].id, null);
eq(pickupsModel.ofOrder(o1).length, 2, 'still two pickups');
ok(orderSummaryText(store(), orderView(storeOrdersModel.get(storeId, o1)!)).length > 0, 'summary renders');

// ---- sales unchanged
const salesId = mk('Tienda', 'sales');
db.prepare('UPDATE stores SET delivery_fee = 3000, delivery_per_km = 1000 WHERE id = ?').run(salesId);
const sp = Number(db.prepare("INSERT INTO store_products (store_id, name, price, created_at, updated_at) VALUES (?, 'Pan', 8000, ?, ?)").run(salesId, now, now).lastInsertRowid);
const so = order(salesId, [sp]);
await confirmOrder(salesId, so, null);
eq(pickupsModel.ofOrder(so).length, 0, 'sales creates no pickups');
// A single partner behaves like sales: no pickup stop requirement beyond one
const solo = order(storeId, [pHelado]);
await confirmOrder(storeId, solo, null);
eq(pickupsModel.ofOrder(solo).length, 1, 'single partner -> one pickup');

// ---- licenses
ok(licenseAllowsKind('delivery', 'delivery'), 'delivery license allows delivery');
ok(!licenseAllowsKind('delivery', 'sales') && !licenseAllowsKind('delivery', 'services'), 'delivery license is only delivery');
ok(!licenseAllowsKind('sales', 'delivery') && !licenseAllowsKind('services', 'delivery'), 'sales/services licenses cannot run delivery');

console.log(`OK: ${checks} checks`);
