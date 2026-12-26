// Run: DB_PATH=data/test-courier.db npx tsx scripts/courier-test.ts  (temporary DB, never data/app.db)
// The LLM and WhatsApp are simulated: the completer picks tools from the text, the sender records messages.
import assert from 'node:assert/strict';
import type OpenAI from 'openai';
import { db } from '../src/database/connection.js';
import { initSchema } from '../src/database/migrate.js';
import { __setCourierCompleter } from '../src/services/store/courier-agent.js';
import {
  acceptAssignment,
  assignBatch,
  assignmentsModel,
  cancelAssignment,
  couriersModel,
  createCourier,
  reassignAssignment,
  setAvailability,
  setCourierSender,
  updateCourier,
} from '../src/services/store/courier.service.js';
import { handleCourierReaction, onWhatsAppMessage, receiveCustomerLocation } from '../src/services/store/store-engine.js';
import { storeAddressesModel } from '../src/services/store/store-addresses.service.js';
import { storesModel } from '../src/models/store.model.js';
import { StoreError } from '../src/services/store/store-orders.service.js';
import type { IncomingHandler } from '../src/channels/whatsapp/wa-manager.js';

if (!String(process.env.DB_PATH).includes('test')) throw new Error('Use a temporary DB_PATH (contains "test")');
initSchema();

let checks = 0;
const ok = (cond: unknown, msg: string) => {
  assert.ok(cond, msg);
  checks++;
};
const eq = <T>(a: T, b: T, msg: string) => {
  assert.equal(a, b, msg);
  checks++;
};

// ---- simulated WhatsApp output
const sent: { phone: string; text: string; id: string }[] = [];
let seq = 0;
setCourierSender(async (_store, phone, text) => {
  const id = `wamid-${++seq}`;
  sent.push({ phone, text, id });
  return id;
});
const lastTo = (phone: string) => [...sent].reverse().find((m) => m.phone === phone);
const waitFor = async (cond: () => boolean, what: string) => {
  for (let i = 0; i < 100; i++) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Timeout waiting for ${what}`);
};

// ---- simulated LLM: scripted by what the courier wrote
const call = (name: string, args: Record<string, unknown>) =>
  ({ id: `c${++seq}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }) as OpenAI.Chat.Completions.ChatCompletionMessageToolCall;
const reply = (content: string | null, tool_calls?: OpenAI.Chat.Completions.ChatCompletionMessageToolCall[]) =>
  ({ choices: [{ message: { role: 'assistant', content, tool_calls, refusal: null } }] }) as unknown as OpenAI.Chat.Completions.ChatCompletion;
__setCourierCompleter(async ({ messages }) => {
  const last = messages[messages.length - 1];
  if (last.role === 'tool') return reply(String(last.content));
  const text = String((last as { content: string }).content);
  let m: RegExpMatchArray | null;
  if ((m = text.match(/guarda este punto como ([^\n[]+)/i))) return reply(null, [call('save_place', { name: m[1].trim() })]);
  if ((m = text.match(/lugares cerca de ([^\n]+)/i))) return reply(null, [call('places_near', { near: m[1].trim() })]);
  if (/recog/i.test(text)) return reply(null, [call('mark_picked_up', {})]);
  if ((m = text.match(/entregu[eé]\s*(\d+)?/i))) return reply(null, [call('mark_delivered', m[1] ? { order_number: m[1] } : {})]);
  return reply('No entendí.');
});

// ---- fixtures
const now = '2030-01-01 10:00:00';
const storeId = Number(db.prepare("INSERT INTO stores (name, kind, created_at, updated_at) VALUES ('Tienda', 'sales', ?, ?)").run(now, now).lastInsertRowid);
const store = storesModel.get(storeId)!;
const product = Number(db.prepare("INSERT INTO store_products (store_id, name, price, shelf_life_min, created_at, updated_at) VALUES (?, 'Helado', 8000, 45, ?, ?)").run(storeId, now, now).lastInsertRowid);
const customerOf = (n: number) => Number(db.prepare("INSERT INTO store_customers (store_id, jid, phone, name, created_at, is_simulator) VALUES (?, ?, ?, ?, ?, 1)").run(storeId, `sim-${n}@simulator`, `57320000000${n}`, `Cliente ${n}`, now).lastInsertRowid);
let orderNo = 0;
function makeOrder(address: string, lat: number, lng: number, cash = true): number {
  const c = customerOf(++orderNo);
  const id = Number(
    db
      .prepare(
        `INSERT INTO store_orders (store_id, customer_id, number, status, subtotal, total, delivery_type, address, address_reference, payment_method, lat, lng, created_at, placed_at, confirmed_at, ready_at, updated_at)
         VALUES (?, ?, ?, 'confirmed', 8000, 8000, 'delivery', ?, 'Casa azul', ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(storeId, c, orderNo, address, cash ? 'cash' : 'transfer', lat, lng, now, now, now, now, now).lastInsertRowid,
  );
  db.prepare("INSERT INTO store_order_items (order_id, product_id, name, unit_price, list_price, quantity) VALUES (?, ?, 'Helado', 8000, 8000, 1)").run(id, product);
  return id;
}
const orderStatus = (id: number) => (db.prepare('SELECT status FROM store_orders WHERE id = ?').get(id) as { status: string }).status;
const orderCourier = (id: number) => (db.prepare('SELECT courier_id FROM store_orders WHERE id = ?').get(id) as { courier_id: number | null }).courier_id;
const msg = (phone: string, text: string, location?: { lat: number; lng: number; name?: string }) =>
  ({ jid: `${phone}@s.whatsapp.net`, text, location: location ? { ...location, live: false } : undefined }) as unknown as Parameters<IncomingHandler>[0];

const PA = '573001110001';
const PB = '573001110002';
const A = createCourier(store, { name: 'Ana', phone: `+${PA}`, vehicle: 'Moto' }).courier;
const B = createCourier(store, { name: 'Beto', phone: PB }).courier;
eq(A.phone, PA, 'phone is normalized');
assert.throws(() => createCourier(store, { name: 'Dup', phone: PA }), StoreError);
checks++;
assert.throws(() => createCourier(store, { name: '', phone: '573009999999' }), StoreError);
checks++;

// ---- 1. routing: a courier is never a customer
const customersBefore = (db.prepare('SELECT COUNT(*) n FROM store_customers').get() as { n: number }).n;
await onWhatsAppMessage(storeId, msg(PA, 'disponible'));
await waitFor(() => couriersModel.get(storeId, A.id)!.status === 'available', 'courier available');
eq((db.prepare('SELECT COUNT(*) n FROM store_customers').get() as { n: number }).n, customersBefore, 'courier did not become a customer');
await waitFor(() => !!lastTo(PA), 'confirmation');
ok(lastTo(PA)?.text.includes('disponible'), 'courier got a confirmation');
await onWhatsAppMessage(storeId, msg(PB, 'disponible'));
await waitFor(() => couriersModel.get(storeId, B.id)!.status === 'available', 'B available');

// ---- 2. save a place from a location (agent flow with the simulated LLM)
await onWhatsAppMessage(storeId, msg(PA, 'guarda este punto como Parqueadero Sur', { lat: 6.2, lng: -75.57, name: 'Parqueadero' }));
await waitFor(() => (db.prepare('SELECT COUNT(*) n FROM store_courier_places WHERE courier_id = ?').get(A.id) as { n: number }).n === 1, 'place saved');
const place = db.prepare('SELECT * FROM store_courier_places WHERE courier_id = ?').get(A.id) as { label: string; lat: number; lng: number };
eq(place.label, 'Parqueadero Sur', 'place label');
eq(place.lat, 6.2, 'place lat');

// ---- 3. nearby places: saved place + customer addresses, with distance and map link
const o1 = makeOrder('Calle 10 # 5-5', 6.2005, -75.5705);
const o2 = makeOrder('Carrera 20 # 8-8', 6.201, -75.571);
const c1 = (db.prepare('SELECT customer_id c FROM store_orders WHERE id = ?').get(o1) as { c: number }).c;
db.prepare("INSERT INTO store_customer_addresses (store_id, customer_id, address, lat, lng, last_used_at, created_at) VALUES (?, ?, 'Calle 10 # 5-5', 6.2005, -75.5705, ?, ?)").run(storeId, c1, now, now);
const before = sent.length;
await onWhatsAppMessage(storeId, msg(PA, 'lugares cerca de Parqueadero Sur'));
await waitFor(() => sent.length > before, 'nearby reply');
const near = lastTo(PA)!.text;
ok(near.includes('Calle 10 # 5-5') && near.includes('https://maps.google.com/?q=6.2005,-75.5705'), 'nearby lists the address with a map link');
ok(!near.includes('Cliente 1'), 'nearby does not leak customer names');

// ---- 4. assign a batch: suggests the least-loaded available courier (A), offer message to A
const r1 = await assignBatch(store, [o1, o2]);
eq(r1.courier?.id, A.id, 'suggested courier');
eq(r1.assignment.status, 'assigned', 'assigned');
eq(orderCourier(o1), A.id, 'order carries courier_id');
const offer = lastTo(PA)!;
ok(offer.text.includes('Calle 10 # 5-5') && offer.text.includes('Carrera 20 # 8-8') && offer.text.includes('Cobra $8.000') && offer.text.includes('antes de las'), 'offer has stops, cash and shelf-life deadline');
eq(assignmentsModel.get(storeId, r1.assignment.id)!.offer_wa_id, offer.id, 'offer id stored for the reaction');
await assert.rejects(assignBatch(store, [o1]), StoreError); // already assigned
checks++;

// ---- 5. 👎: reassigned to B
eq(await handleCourierReaction(storeId, offer.id, '👎'), true, 'reaction handled');
const a1 = assignmentsModel.get(storeId, r1.assignment.id)!;
eq(a1.courier_id, B.id, 'went to the next courier');
eq(a1.status, 'assigned', 'waiting for B');
eq(couriersModel.get(storeId, A.id)!.status, 'available', 'A is free again');
eq(couriersModel.get(storeId, B.id)!.status, 'busy', 'B is busy');
eq(orderCourier(o1), B.id, 'order moved to B');
ok(a1.declined_ids.includes(String(A.id)), 'A remembered as declined');

// ---- 6. a courier only touches their own assignments
assert.throws(() => acceptAssignment(couriersModel.get(storeId, A.id)!, a1.id), StoreError);
checks++;

// ---- 7. 👍 accept, then "recogí" and "entregué"
const offerB = lastTo(PB)!;
eq(await handleCourierReaction(storeId, offerB.id, '👍'), true, 'accept handled');
eq(assignmentsModel.get(storeId, a1.id)!.status, 'accepted', 'accepted');
await onWhatsAppMessage(storeId, msg(PB, 'recogí los pedidos'));
await waitFor(() => orderStatus(o1) === 'shipped' && orderStatus(o2) === 'shipped', 'orders shipped');
eq(assignmentsModel.get(storeId, a1.id)!.status, 'picked_up', 'picked_up');
await onWhatsAppMessage(storeId, msg(PB, 'entregué 1'));
await waitFor(() => orderStatus(o1) === 'delivered', 'order 1 delivered');
eq(assignmentsModel.get(storeId, a1.id)!.status, 'delivering', 'delivering');
eq(couriersModel.get(storeId, B.id)!.status, 'busy', 'still busy');
await onWhatsAppMessage(storeId, msg(PB, 'entregué'));
await waitFor(() => orderStatus(o2) === 'delivered', 'order 2 delivered');
eq(assignmentsModel.get(storeId, a1.id)!.status, 'done', 'done');
eq(couriersModel.get(storeId, B.id)!.status, 'available', 'B available again');
eq(orderCourier(o1), null, 'courier_id released');
ok((db.prepare("SELECT COUNT(*) n FROM store_order_events WHERE order_id = ? AND event = 'courier_delivered'").get(o2) as { n: number }).n === 1, 'delivery event recorded');

// ---- 8. queue when nobody is available; picked up when a courier connects
await updateCourier(store, A.id, { status: 'offline' });
await updateCourier(store, B.id, { status: 'offline' });
const o3 = makeOrder('Calle 30 # 1-1', 6.21, -75.58, false);
const r3 = await assignBatch(store, [o3]);
eq(r3.queued, true, 'queued without couriers');
eq(r3.assignment.status, 'queued', 'queued status');
await onWhatsAppMessage(storeId, msg(PA, 'disponible'));
await waitFor(() => assignmentsModel.get(storeId, r3.assignment.id)!.status === 'assigned', 'queued batch offered');
eq(assignmentsModel.get(storeId, r3.assignment.id)!.courier_id, A.id, 'queued batch went to A');
ok(sent.some((m) => m.phone === PA && m.text.includes('Ya está pagado')), 'offer says it is already paid');
await waitFor(() => lastTo(PA)!.text.startsWith('Listo, quedaste'), 'availability reply');

// ---- 9. panel: reassign and cancel
await updateCourier(store, B.id, { status: 'available' });
const rr = await reassignAssignment(store, r3.assignment.id, B.id);
eq(rr.courier?.id, B.id, 'reassigned from the panel');
eq(couriersModel.get(storeId, A.id)!.status, 'available', 'A freed by reassign');
ok(lastTo(PA)!.text.includes('reasignado'), 'previous courier told: ' + lastTo(PA)!.text.slice(0, 80));
await cancelAssignment(store, r3.assignment.id);
eq(assignmentsModel.get(storeId, r3.assignment.id)!.status, 'cancelled', 'cancelled');
eq(orderCourier(o3), null, 'orders released on cancel');
eq(orderStatus(o3), 'confirmed', 'order stays confirmed');
eq(couriersModel.get(storeId, B.id)!.status, 'available', 'B freed by cancel');

// ---- 10. customer shares a location: address with pin + note for the agent
const cust = db.prepare('SELECT * FROM store_customers WHERE id = ?').get(customerOf(99)) as import('../src/entities/index.js').StoreCustomer;
await receiveCustomerLocation(store, cust, { lat: 6.25, lng: -75.6, name: 'Mi casa', address: 'Calle 1 # 2-3', live: false }, '');
const addr = storeAddressesModel.ofCustomer(cust.id)[0];
ok(addr && addr.lat === 6.25 && addr.lng === -75.6, 'customer location saved as an address with a pin');
ok((db.prepare("SELECT COUNT(*) n FROM store_messages WHERE customer_id = ? AND internal = 1 AND body LIKE ?").get(cust.id, `%saved_address_id=${addr.id}%`) as { n: number }).n === 1, 'agent told which saved address to use');

// ---- 11. availability while on a route is refused
const o4 = makeOrder('Calle 40 # 1-1', 6.22, -75.59);
await assignBatch(store, [o4], { courierId: A.id });
ok((await setAvailability(store, couriersModel.get(storeId, A.id)!, false)).includes('lote en curso'), 'cannot go offline mid-route');

console.log(`OK: ${checks} checks`);
process.exit(0);
