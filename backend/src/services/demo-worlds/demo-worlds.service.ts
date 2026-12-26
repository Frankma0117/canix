import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { db } from '../../database/connection.js';
import { fromRoot } from '../../config/paths.js';
import { storesModel, storeCatalogModel } from '../../models/store.model.js';
import { usersModel } from '../../models/users.model.js';
import { permissionsModel } from '../../models/permissions.model.js';
import { licenseDef } from '../permissions/licenses.js';
import { saveStoreImage, deleteStoreMedia } from '../store/store-media.service.js';
import { StoreError } from '../store/store-orders.service.js';
import { issueTemporaryPassword } from '../auth/web-auth.service.js';
import { badgeDataUri, hexToRgb, renderBadgePng, renderReceiptPng } from './demo-images.js';
import {
  BANKS, CAPS, CITIES, DEFAULT_CITY, DEFAULT_COUNTS, DELIVERY_TEMPLATE, FASHION_TEMPLATE, FIRST_NAMES, KIND_LICENSE, LAST_NAMES,
  PERSONAL_TEMPLATE, SALES_CATEGORIES, SERVICES_TEMPLATE, STREET_KINDS, WORLD_KINDS,
  type DemoCity, type SalesProduct, type WorldKind,
} from './demo-templates.js';

export class DemoWorldError extends StoreError {}

export interface DemoOverrides {
  name?: string;
  city?: string;
  primary?: string;
  accent?: string;
  logoPath?: string | null;
  /** Multiplies every price (e.g. 1.2 for a pricier business). */
  priceMultiplier?: number;
  currency?: string;
  locale?: string;
  products?: number;
  customers?: number;
  orders?: number;
}

export interface DemoWorld {
  id: number;
  key: string;
  kind: WorldKind;
  name: string;
  brand: { primary: string; accent: string; logo_path: string | null };
  locale: string;
  params: { seed: number; overrides: DemoOverrides };
  owner_user_id: number | null;
  store_id: number | null;
  created_at: string;
  updated_at: string;
  counts: Record<string, number>;
}

interface WorldRow {
  id: number; key: string; kind: WorldKind; name: string; brand_json: string; locale: string; params_json: string;
  owner_user_id: number | null; store_id: number | null; created_at: string; updated_at: string;
}

// ------------------------------------------------------------------ helpers

function rngFrom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Rand {
  next: () => number;
  constructor(seed: number) {
    this.next = rngFrom(seed);
  }
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }
  pick<T>(list: readonly T[]): T {
    return list[Math.floor(this.next() * list.length)];
  }
}

function fmt(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
const dayStr = (d: Date): string => fmt(d).slice(0, 10);
const minutesAgo = (m: number): Date => new Date(Date.now() - m * 60000);

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

const HEX = /^#[0-9a-f]{6}$/i;

function cityOf(name: string | undefined): DemoCity {
  return CITIES[name ?? ''] ?? CITIES[DEFAULT_CITY];
}

function roundPrice(v: number): number {
  return v >= 1000 ? Math.round(v / 100) * 100 : Math.max(1, Math.round(v));
}

function toWorld(r: WorldRow): DemoWorld {
  const counts: Record<string, number> = {};
  if (r.store_id) {
    const c = (sql: string): number => (db.prepare(sql).get(r.store_id) as { n: number }).n;
    counts.products = c('SELECT COUNT(*) n FROM store_products WHERE store_id = ?');
    counts.customers = c('SELECT COUNT(*) n FROM store_customers WHERE store_id = ?');
    counts.orders = c('SELECT COUNT(*) n FROM store_orders WHERE store_id = ?');
    counts.appointments = c('SELECT COUNT(*) n FROM store_appointments WHERE store_id = ?');
    counts.receipts = c('SELECT COUNT(*) n FROM store_receipts WHERE store_id = ?');
  } else {
    counts.items = (db.prepare('SELECT COUNT(*) n FROM demo_world_items WHERE world_id = ?').get(r.id) as { n: number }).n;
  }
  return {
    id: r.id, key: r.key, kind: r.kind, name: r.name, brand: JSON.parse(r.brand_json), locale: r.locale, params: JSON.parse(r.params_json),
    owner_user_id: r.owner_user_id, store_id: r.store_id, created_at: r.created_at, updated_at: r.updated_at, counts,
  };
}

function rowOf(id: number): WorldRow {
  const r = db.prepare('SELECT * FROM demo_worlds WHERE id = ?').get(id) as WorldRow | undefined;
  if (!r) throw new DemoWorldError('Ese mundo de ejemplo no existe.');
  return r;
}

export function listWorlds(): DemoWorld[] {
  return (db.prepare('SELECT * FROM demo_worlds ORDER BY id DESC').all() as WorldRow[]).map(toWorld);
}
export function getWorld(id: number): DemoWorld {
  return toWorld(rowOf(id));
}

/** Normalizes overrides (caps, colors, multiplier). Pure. */
export function normalizeOverrides(raw: DemoOverrides | undefined): DemoOverrides {
  const o = raw ?? {};
  const out: DemoOverrides = {};
  if (typeof o.name === 'string' && o.name.trim()) out.name = o.name.trim().slice(0, 80);
  if (typeof o.city === 'string' && CITIES[o.city]) out.city = o.city;
  if (typeof o.primary === 'string' && HEX.test(o.primary)) out.primary = o.primary;
  if (typeof o.accent === 'string' && HEX.test(o.accent)) out.accent = o.accent;
  if (typeof o.logoPath === 'string' && o.logoPath.trim()) out.logoPath = o.logoPath.trim().slice(0, 200);
  if (o.priceMultiplier !== undefined) out.priceMultiplier = Math.min(1000, Math.max(0.0001, Number(o.priceMultiplier) || 1));
  if (typeof o.currency === 'string' && o.currency.trim()) out.currency = o.currency.trim().slice(0, 5).toUpperCase();
  out.locale = typeof o.locale === 'string' && /^[a-z]{2}-[A-Z]{2}$/.test(o.locale) ? o.locale : 'es-CO';
  if (o.products !== undefined) out.products = clampInt(o.products, 1, CAPS.products, DEFAULT_COUNTS.products);
  if (o.customers !== undefined) out.customers = clampInt(o.customers, 1, CAPS.customers, DEFAULT_COUNTS.customers);
  if (o.orders !== undefined) out.orders = clampInt(o.orders, 0, CAPS.orders, DEFAULT_COUNTS.orders);
  return out;
}

function track(worldId: number, table: string, rowId: number): void {
  db.prepare('INSERT INTO demo_world_items (world_id, table_name, row_id) VALUES (?, ?, ?)').run(worldId, table, rowId);
}

// ------------------------------------------------------------------ generation

const DEFAULT_NAMES: Record<WorldKind, string> = {
  personal: 'Valentina Gómez', sales: 'Brasa Burger', services: 'Barbería El Corte', delivery: 'Rutas Express', fashion: 'Armario de Camila',
};

interface Ctx {
  world: WorldRow;
  kind: WorldKind;
  seed: number;
  o: DemoOverrides;
  rand: Rand;
  city: DemoCity;
  mult: number;
  ownerId: number;
  storeId: number | null;
}

type Addr = { text: string; lat: number; lng: number };

function address(rand: Rand, city: DemoCity): Addr {
  const road = `${rand.pick(STREET_KINDS)} ${rand.int(10, 99)}`;
  const text = `${road} # ${rand.int(10, 80)}-${rand.int(1, 99)}, ${rand.pick(city.barrios)}, ${city.name}`;
  return { text, lat: +(city.lat + (rand.next() - 0.5) * 0.06).toFixed(6), lng: +(city.lng + (rand.next() - 0.5) * 0.06).toFixed(6) };
}

function customerName(rand: Rand, i: number): string {
  return `${FIRST_NAMES[(i * 7 + rand.int(0, 3)) % FIRST_NAMES.length]} ${LAST_NAMES[(i * 5 + rand.int(0, 3)) % LAST_NAMES.length]}`;
}

function phoneOf(rand: Rand): string {
  return `3${rand.int(10, 24)}${rand.int(1000000, 9999999)}`;
}

function insertCustomers(ctx: Ctx, count: number): { id: number; name: string; phone: string; addr: Addr }[] {
  const out: { id: number; name: string; phone: string; addr: Addr }[] = [];
  const now = fmt(new Date());
  const ins = db.prepare(
    `INSERT INTO store_customers (store_id, jid, phone, name, address, mode, last_message_at, last_message_preview, is_simulator, created_at) VALUES (?, ?, ?, ?, ?, 'bot', ?, ?, 1, ?)`,
  );
  for (let i = 0; i < count; i++) {
    const name = customerName(ctx.rand, i);
    const phone = phoneOf(ctx.rand);
    const addr = address(ctx.rand, ctx.city);
    const id = Number(ins.run(ctx.storeId, `demo-${ctx.world.id}-${i + 1}@simulator`, phone, name, addr.text, fmt(minutesAgo(ctx.rand.int(5, 4000))), 'Hola, quiero hacer un pedido', now).lastInsertRowid);
    out.push({ id, name, phone, addr });
  }
  return out;
}

async function buildSales(ctx: Ctx, kind: 'sales' | 'delivery'): Promise<void> {
  const storeId = ctx.storeId!;
  const productCount = ctx.o.products ?? DEFAULT_COUNTS.products;
  const customerCount = ctx.o.customers ?? DEFAULT_COUNTS.customers;
  const orderCount = ctx.o.orders ?? DEFAULT_COUNTS.orders;
  const brand = hexToRgb(ctx.o.primary ?? '#d9541e');

  // Catalog: the base list first; extra products are size variants of the base ones.
  const base: { cat: string; p: SalesProduct }[] = SALES_CATEGORIES.flatMap((c) => c.products.map((p) => ({ cat: c.name, p })));
  const catIds = new Map<string, number>();
  for (const c of SALES_CATEGORIES) catIds.set(c.name, storeCatalogModel.createCategory(storeId, c.name));
  const photoCache = new Map<string, Buffer>();
  const products: { id: number; name: string; price: number }[] = [];
  for (let i = 0; i < productCount; i++) {
    const { cat, p } = base[i % base.length];
    const round = Math.floor(i / base.length);
    const suffix = round === 0 ? '' : ` ${['Grande', 'Familiar', 'Premium', 'Light', 'Doble', 'Mini'][(round - 1) % 6]}${round > 6 ? ` ${round}` : ''}`;
    let photo = photoCache.get(p.photo);
    if (!photo) {
      try {
        photo = await readFile(fromRoot('backend', 'assets', 'store-demo', `${p.photo}.jpg`));
      } catch {
        photo = renderBadgePng(p.name, brand);
      }
      photoCache.set(p.photo, photo);
    }
    const image = await saveStoreImage(storeId, photo, 'public');
    const price = roundPrice(p.price * (1 + round * 0.15) * ctx.mult);
    const id = storeCatalogModel.createProduct(storeId, {
      name: p.name + suffix, price, category_id: catIds.get(cat)!, description: p.description, featured: p.featured && round === 0 ? 1 : 0, image,
      flavor_profile: p.flavor ? JSON.stringify(p.flavor) : null, flavor_notes: p.notes ?? null, ingredients: p.ingredients ?? null,
      allergens: p.allergens ?? null, needs_cold: p.cold ? 1 : 0, shelf_life_min: p.cold ? 25 : 45,
    } as never);
    products.push({ id, name: p.name + suffix, price });
  }
  storeCatalogModel.createPromotion(storeId, {
    title: 'Promo de la semana', description: 'Un producto destacado con precio especial.', product_id: products[0].id,
    promo_price: roundPrice(products[0].price * 0.85), weekdays: JSON.stringify([2, 3]),
  } as never);

  const customers = insertCustomers(ctx, customerCount);
  const partnerIds: number[] = [];
  const courierIds: number[] = [];
  if (kind === 'delivery') {
    const now = fmt(new Date());
    for (const p of DELIVERY_TEMPLATE.partners) {
      const a = address(ctx.rand, ctx.city);
      partnerIds.push(Number(db.prepare('INSERT INTO delivery_partners (store_id, name, phone, address, lat, lng, prep_time_min, active, commission_pct, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)')
        .run(storeId, p.name, phoneOf(ctx.rand), a.text, a.lat, a.lng, p.prep, p.commission, now).lastInsertRowid));
    }
    const statuses = ['available', 'busy', 'available', 'offline', 'available'];
    DELIVERY_TEMPLATE.couriers.forEach((c, i) => {
      courierIds.push(Number(db.prepare('INSERT INTO store_couriers (store_id, name, phone, active, status, vehicle, created_at) VALUES (?, ?, ?, 1, ?, ?, ?)')
        .run(storeId, c.name, phoneOf(ctx.rand), statuses[i % statuses.length], c.vehicle, now).lastInsertRowid));
    });
  }

  // Orders in every state, spread over the last two weeks.
  const states: { status: string; pay: string; method: string; type: string }[] = [
    { status: 'delivered', pay: 'verified', method: 'transfer', type: 'delivery' },
    { status: 'delivered', pay: 'on_delivery', method: 'cash', type: 'delivery' },
    { status: 'delivered', pay: 'verified', method: 'transfer', type: 'pickup' },
    { status: 'pending', pay: 'pending', method: 'transfer', type: 'delivery' },
    { status: 'pending', pay: 'proof_received', method: 'transfer', type: 'delivery' },
    { status: 'confirmed', pay: 'verified', method: 'transfer', type: 'delivery' },
    { status: 'confirmed', pay: 'on_delivery', method: 'cash', type: 'pickup' },
    { status: 'shipped', pay: 'verified', method: 'transfer', type: 'delivery' },
    { status: 'cancelled', pay: 'pending', method: 'cash', type: 'delivery' },
    { status: 'rejected', pay: 'rejected', method: 'transfer', type: 'delivery' },
  ];
  const insOrder = db.prepare(
    `INSERT INTO store_orders (store_id, customer_id, number, status, subtotal, delivery_fee, total, delivery_type, recipient_name, phone, address, notes, payment_method, payment_status,
       created_at, placed_at, confirmed_at, shipped_at, delivered_at, closed_at, updated_at, lat, lng, courier_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insItem = db.prepare('INSERT INTO store_order_items (order_id, product_id, name, unit_price, list_price, quantity, notes) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const insEvent = db.prepare('INSERT INTO store_order_events (order_id, event, note, created_at) VALUES (?, ?, ?, ?)');
  const insReceipt = db.prepare(
    `INSERT INTO store_receipts (order_id, store_id, image_path, bank, amount, reference, payer_name, payer_hint, receiver_name, paid_at, confidence, flags_json, verdict, status, decided_by, decided_at, notified, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
  );
  const fee = roundPrice(5000 * ctx.mult);
  for (let n = 1; n <= orderCount; n++) {
    const st = states[(n - 1 + ctx.rand.int(0, 2)) % states.length];
    const cust = customers[(n * 3 + ctx.rand.int(0, 4)) % customers.length];
    const ageMin = Math.round(((orderCount - n + 1) / orderCount) * 14 * 24 * 60) + ctx.rand.int(0, 50);
    const active = ['pending', 'confirmed', 'shipped'].includes(st.status);
    const created = minutesAgo(active ? ctx.rand.int(3, 180) : ageMin + 20);
    const lines = ctx.rand.int(1, 3);
    const chosen = Array.from({ length: lines }, () => products[ctx.rand.int(0, products.length - 1)]);
    const qty = chosen.map(() => ctx.rand.int(1, 3));
    const subtotal = chosen.reduce((s, p, i) => s + p.price * qty[i], 0);
    const deliveryFee = st.type === 'delivery' ? fee : 0;
    const total = subtotal + deliveryFee;
    const t = (m: number): string => fmt(new Date(created.getTime() + m * 60000));
    const done = st.status === 'delivered';
    const closed = done || st.status === 'cancelled' || st.status === 'rejected';
    const orderId = Number(insOrder.run(
      storeId, cust.id, n, st.status, subtotal, deliveryFee, total, st.type, cust.name, cust.phone, st.type === 'delivery' ? cust.addr.text : null,
      ctx.rand.next() < 0.2 ? 'Sin cebolla, por favor' : null, st.method, st.pay, fmt(created), t(1),
      st.status === 'pending' ? null : t(6), st.status === 'shipped' || done ? t(25) : null, done ? t(50) : null,
      closed ? t(55) : null, t(55),
      st.type === 'delivery' ? cust.addr.lat : null, st.type === 'delivery' ? cust.addr.lng : null,
      kind === 'delivery' && st.type === 'delivery' && courierIds.length ? courierIds[n % courierIds.length] : null,
    ).lastInsertRowid);
    chosen.forEach((p, i) => insItem.run(orderId, p.id, p.name, p.price, p.price, qty[i], null));
    insEvent.run(orderId, 'placed', 'Pedido creado (ejemplo)', t(1));
    if (st.status !== 'pending') insEvent.run(orderId, st.status, null, t(6));
    if (kind === 'delivery' && partnerIds.length) {
      db.prepare('INSERT OR IGNORE INTO store_order_pickups (order_id, partner_id, status, ready_at, picked_up_at, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(orderId, partnerIds[n % partnerIds.length], done || st.status === 'shipped' ? 'picked_up' : st.status === 'confirmed' ? 'ready' : 'pending', done ? t(15) : null, done ? t(22) : null, t(2));
    }
    // Receipts for the transfers: approved, pending, and a few with alerts.
    if (st.method === 'transfer' && st.pay !== 'pending' && st.status !== 'cancelled') {
      const bank = BANKS[(n + ctx.seed) % BANKS.length];
      const suspicious = n % 7 === 0;
      const lowConf = n % 5 === 0;
      const decided = st.pay === 'verified' || st.pay === 'rejected';
      const paid = suspicious ? total - 2000 : total;
      const flags = suspicious
        ? [{ code: 'amount_mismatch', severity: 'block', text: 'El valor del comprobante no coincide con el total del pedido.' }]
        : lowConf ? [{ code: 'low_quality', severity: 'warn', text: 'La imagen está borrosa; revisa los datos.' }] : [];
      const ref = `M${ctx.rand.int(100000, 999999)}`;
      const png = renderReceiptPng({ bank: bank.label, amount: `$${paid.toLocaleString('es-CO')}`, reference: ref, payer: cust.name, date: dayStr(created), color: hexToRgb(bank.color) });
      const image = await saveStoreImage(storeId, png, 'private');
      db.prepare('UPDATE store_orders SET proof_media = ? WHERE id = ?').run(image, orderId);
      insReceipt.run(orderId, storeId, image, bank.key, paid, ref, cust.name, null, ctx.world.name, t(3), lowConf ? 0.55 : 0.93,
        JSON.stringify(flags), suspicious ? 'sospechoso' : lowConf ? 'revisar' : 'ok', decided ? (st.pay === 'verified' ? 'approved' : 'rejected') : 'pending', decided ? 'demo' : null, decided ? t(5) : null, t(3));
    }
  }
  db.prepare('UPDATE stores SET next_order_number = ? WHERE id = ?').run(orderCount + 1, storeId);
  const insMsg = db.prepare("INSERT INTO store_messages (store_id, customer_id, role, kind, body, internal, created_at) VALUES (?, ?, ?, 'text', ?, 0, ?)");
  customers.slice(0, 8).forEach((c, i) => {
    insMsg.run(storeId, c.id, 'customer', 'Hola, ¿tienen domicilio hasta mi barrio?', fmt(minutesAgo(40 + i * 9)));
    insMsg.run(storeId, c.id, 'bot', '¡Hola! Sí, cubrimos toda la zona urbana. ¿Qué te provoca hoy?', fmt(minutesAgo(39 + i * 9)));
  });
}

function buildServices(ctx: Ctx): void {
  const storeId = ctx.storeId!;
  const T = SERVICES_TEMPLATE;
  const catId = storeCatalogModel.createCategory(storeId, 'Servicios');
  const count = Math.min(ctx.o.products ?? T.services.length, CAPS.products);
  const services: { id: number; minutes: number }[] = [];
  for (let i = 0; i < count; i++) {
    const s = T.services[i % T.services.length];
    const id = storeCatalogModel.createProduct(storeId, {
      name: i < T.services.length ? s.name : `${s.name} ${Math.floor(i / T.services.length) + 1}`, price: roundPrice(s.price * ctx.mult), category_id: catId,
      description: s.description, duration_min: s.minutes,
    } as never);
    services.push({ id, minutes: s.minutes });
  }
  const now = fmt(new Date());
  const staff: { id: number; def: (typeof T.staff)[number] }[] = [];
  for (const def of T.staff) {
    const id = Number(db.prepare('INSERT INTO store_staff (store_id, name, specialty, active, created_at) VALUES (?, ?, ?, 1, ?)').run(storeId, def.name, def.specialty, now).lastInsertRowid);
    for (const si of def.services) db.prepare('INSERT OR IGNORE INTO store_staff_services (staff_id, product_id) VALUES (?, ?)').run(id, services[si % services.length].id);
    for (const d of def.days) db.prepare('INSERT INTO store_staff_hours (staff_id, weekday, start_time, end_time) VALUES (?, ?, ?, ?)').run(id, d, def.from, def.to);
    staff.push({ id, def });
  }
  const customers = insertCustomers(ctx, ctx.o.customers ?? DEFAULT_COUNTS.customers);
  // Appointments over the week around today, no overlaps per professional.
  const target = ctx.o.orders ?? 24;
  let made = 0;
  const taken = new Set<string>();
  for (let day = -2; day <= 5 && made < target; day++) {
    for (const s of staff) {
      const date = new Date();
      date.setDate(date.getDate() + day);
      if (!s.def.days.includes(date.getDay())) continue;
      let minute = Number(s.def.from.slice(0, 2)) * 60;
      const end = Number(s.def.to.slice(0, 2)) * 60;
      while (minute + 30 <= end && made < target) {
        const si = s.def.services[ctx.rand.int(0, s.def.services.length - 1)] % services.length;
        const svc = services[si];
        if (ctx.rand.next() < 0.45 && minute + svc.minutes <= end) {
          const start = new Date(date);
          start.setHours(Math.floor(minute / 60), minute % 60, 0, 0);
          const stop = new Date(start.getTime() + svc.minutes * 60000);
          const key = `${s.id}|${fmt(start)}`;
          if (!taken.has(key)) {
            taken.add(key);
            const past = start.getTime() < Date.now();
            const status = past ? (ctx.rand.next() < 0.1 ? 'no_show' : 'completed') : ctx.rand.next() < 0.08 ? 'cancelled' : 'confirmed';
            db.prepare('INSERT INTO store_appointments (store_id, customer_id, staff_id, product_id, start_at, end_at, status, notes, reminded, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)')
              .run(storeId, customers[made % customers.length].id, s.id, svc.id, fmt(start), fmt(stop), status, ctx.rand.next() < 0.3 ? ctx.rand.pick(T.notes) : null, now, now);
            made++;
            minute += svc.minutes;
            continue;
          }
        }
        minute += 30;
      }
    }
  }
}

function buildPersonal(ctx: Ctx): void {
  const T = PERSONAL_TEMPLATE;
  const uid = ctx.ownerId;
  const wid = ctx.world.id;
  const today = new Date();
  const when = (dayOffset: number, hhmm: string): string => {
    const d = new Date(today);
    d.setDate(d.getDate() + dayOffset);
    return `${dayStr(d)} ${hhmm}:00`;
  };
  T.reminders.forEach((msg, i) => {
    const id = Number(db.prepare("INSERT INTO reminders (user_id, message, run_at, recurrence_freq, status, kind) VALUES (?, ?, ?, 'none', 'pending', 'reminder')").run(uid, msg, when(1 + (i % 6), `${String(9 + (i % 8)).padStart(2, '0')}:00`)).lastInsertRowid);
    track(wid, 'reminders', id);
  });
  T.tasks.forEach((title, i) => {
    const id = Number(db.prepare("INSERT INTO todos (user_id, title, scope, due_date, status) VALUES (?, ?, ?, ?, 'pending')").run(uid, title, i < 3 ? 'today' : 'later', i < 3 ? dayStr(today) : null).lastInsertRowid);
    track(wid, 'todos', id);
  });
  T.routines.forEach((r) => {
    const id = Number(db.prepare("INSERT INTO todos (user_id, title, scope, recurrence_freq, weekdays, start_date, reminder_time, duration_minutes, workout_kind, status) VALUES (?, ?, 'routine', 'weekly', ?, ?, ?, ?, ?, 'pending')")
      .run(uid, r.title, r.weekdays, dayStr(today), r.time, r.minutes, r.kind).lastInsertRowid);
    track(wid, 'todos', id);
  });
  T.medications.forEach((m) => {
    const id = Number(db.prepare('INSERT INTO medications (user_id, name, kind, dose, instructions, times, weekdays, start_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(uid, m.name, m.kind, m.dose, m.instructions, JSON.stringify(m.times), '0,1,2,3,4,5,6', dayStr(today)).lastInsertRowid);
    track(wid, 'medications', id);
  });
  for (let d = 0; d < 3; d++) {
    for (const slot of T.meals) {
      const id = Number(db.prepare('INSERT INTO meal_plans (user_id, plan_date, meal_slot, title, meal_time, prep_minutes) VALUES (?, ?, ?, ?, ?, ?)')
        .run(uid, dayStr(new Date(today.getTime() + d * 86400000)), slot.slot, slot.titles[(d + ctx.seed) % slot.titles.length], slot.time, 20).lastInsertRowid);
      track(wid, 'meal_plans', id);
    }
  }
}

function buildFashion(ctx: Ctx): void {
  const T = FASHION_TEMPLATE;
  const wid = ctx.world.id;
  const ids: number[] = [];
  for (const g of T.garments) {
    const pub = `demo-${wid}-${randomBytes(5).toString('hex')}`;
    const id = Number(db.prepare('INSERT INTO garments (user_id, public_id, storage_key, image_url, type, category, color, style, formality) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(ctx.ownerId, pub, `demo-world/${pub}`, badgeDataUri(g.name, g.hex), g.type, g.category, g.color, g.style, g.formality).lastInsertRowid);
    track(wid, 'garments', id);
    ids.push(id);
  }
  for (const o of T.outfits) {
    const id = Number(db.prepare('INSERT INTO outfits (user_id, name, occasion, formality, favorite) VALUES (?, ?, ?, ?, ?)').run(ctx.ownerId, o.name, o.occasion, o.formality, 1).lastInsertRowid);
    track(wid, 'outfits', id);
    o.pieces.forEach((p) => db.prepare('INSERT OR IGNORE INTO outfit_garments (outfit_id, garment_id, role) VALUES (?, ?, ?)').run(id, ids[p], T.garments[p].type.toLowerCase()));
  }
}

export interface GenerateInput {
  kind: WorldKind;
  overrides?: DemoOverrides;
  seed?: number;
}

/** Builds a world's data into an existing world row (used by create and regenerate). */
async function populate(world: WorldRow, kind: WorldKind, seed: number, o: DemoOverrides): Promise<void> {
  const city = cityOf(o.city);
  const name = o.name ?? DEFAULT_NAMES[kind];
  const license = KIND_LICENSE[kind];
  const jid = `demo-${world.id}-owner@simulator`;
  const created = usersModel.create({ jid, name: `${name} (demo)`, role: 'user', license });
  const owner = usersModel.getByJidOrLid(jid) ?? created;
  db.prepare('UPDATE users SET demo_world_id = ? WHERE id = ?').run(world.id, owner.id);
  permissionsModel.setUserAccess(null, owner.id, { packageIds: [], allow: licenseDef(license).permissions, deny: [] });
  track(world.id, 'users', owner.id);
  const ctx: Ctx = { world, kind, seed, o, rand: new Rand(seed), city, mult: o.priceMultiplier ?? 1, ownerId: owner.id, storeId: null };
  if (kind === 'sales' || kind === 'services' || kind === 'delivery') {
    const tpl = kind === 'services' ? SERVICES_TEMPLATE : kind === 'delivery' ? DELIVERY_TEMPLATE : null;
    const store = storesModel.create({
      name, is_demo: 1, kind,
      business_type: tpl?.businessType ?? 'Restaurante con domicilios',
      description: tpl?.description ?? `Comida casera y hamburguesas a la parrilla en ${city.name}.`,
      assistant_name: tpl?.assistantName ?? 'Brasi',
      address: `Calle 45 # 27-18, ${city.barrios[0]}, ${city.name}`,
      hours_text: kind === 'services' ? SERVICES_TEMPLATE.hoursText : 'Todos los días de 12:00 m. a 10:00 p. m.',
      payment_info: `Nequi 300 123 4567 a nombre de ${name}`,
      delivery_fee: roundPrice(5000 * ctx.mult),
    } as never);
    ctx.storeId = store.id;
    storesModel.addMember(store.id, owner.id);
    db.prepare('UPDATE demo_worlds SET store_id = ? WHERE id = ?').run(store.id, world.id);
    track(world.id, 'stores', store.id);
    if (kind === 'services') buildServices(ctx);
    else await buildSales(ctx, kind);
  } else if (kind === 'personal') buildPersonal(ctx);
  else buildFashion(ctx);
  db.prepare('UPDATE demo_worlds SET owner_user_id = ?, name = ?, updated_at = ? WHERE id = ?').run(owner.id, name, fmt(new Date()), world.id);
}

function uniqueKey(kind: string, seed: number): string {
  let key = `${kind}-${seed}`;
  for (let n = 2; db.prepare('SELECT 1 FROM demo_worlds WHERE key = ?').get(key); n++) key = `${kind}-${seed}-${n}`;
  return key;
}

export async function generateWorld(input: GenerateInput): Promise<DemoWorld> {
  if (!WORLD_KINDS.includes(input.kind)) throw new DemoWorldError('Ese tipo de mundo no existe.');
  const seed = clampInt(input.seed, 0, 2147483647, Math.floor(Math.random() * 100000));
  const o = normalizeOverrides(input.overrides);
  const name = o.name ?? DEFAULT_NAMES[input.kind];
  const brand = { primary: o.primary ?? '#d9541e', accent: o.accent ?? '#1f6f5c', logo_path: o.logoPath ?? null };
  const id = Number(db.prepare('INSERT INTO demo_worlds (key, kind, name, brand_json, locale, params_json) VALUES (?, ?, ?, ?, ?, ?)')
    .run(uniqueKey(input.kind, seed), input.kind, name, JSON.stringify(brand), o.locale ?? 'es-CO', JSON.stringify({ seed, overrides: o })).lastInsertRowid);
  try {
    await populate(rowOf(id), input.kind, seed, o);
  } catch (err) {
    await deleteWorld(id).catch(() => {});
    throw err;
  }
  return getWorld(id);
}

/** Removes everything the world created (store cascade, media, owner, tracked rows); keeps the world row when `keepRow`. */
async function wipe(id: number, keepRow: boolean): Promise<void> {
  const w = rowOf(id);
  db.transaction(() => {
    if (w.store_id) db.prepare('DELETE FROM stores WHERE id = ?').run(w.store_id);
    const owners = db.prepare("SELECT row_id FROM demo_world_items WHERE world_id = ? AND table_name = 'users'").all(id) as { row_id: number }[];
    for (const t of ['outfits', 'garments', 'meal_plans', 'medications', 'reminders', 'todos']) {
      const rows = db.prepare('SELECT row_id FROM demo_world_items WHERE world_id = ? AND table_name = ?').all(id, t) as { row_id: number }[];
      for (const r of rows) db.prepare(`DELETE FROM ${t} WHERE id = ?`).run(r.row_id);
    }
    // Deleting the owner cascades whatever personal data is left.
    for (const o of owners) db.prepare('DELETE FROM users WHERE id = ? AND demo_world_id = ?').run(o.row_id, id);
    db.prepare('DELETE FROM demo_outbox WHERE world_id = ?').run(id);
    db.prepare('DELETE FROM demo_world_items WHERE world_id = ?').run(id);
    if (keepRow) db.prepare('UPDATE demo_worlds SET store_id = NULL, owner_user_id = NULL WHERE id = ?').run(id);
    else db.prepare('DELETE FROM demo_worlds WHERE id = ?').run(id);
  })();
  if (w.store_id) await deleteStoreMedia(w.store_id).catch(() => {});
}

export async function deleteWorld(id: number): Promise<void> {
  await wipe(id, false);
}

/** Same seed and parameters again (or new ones): the data is rebuilt from scratch, nothing is duplicated. */
export async function regenerateWorld(id: number, patch?: { overrides?: DemoOverrides; seed?: number }): Promise<DemoWorld> {
  const w = rowOf(id);
  const params = JSON.parse(w.params_json) as { seed: number; overrides: DemoOverrides };
  const seed = patch?.seed !== undefined ? clampInt(patch.seed, 0, 2147483647, params.seed) : params.seed;
  const o = normalizeOverrides({ ...params.overrides, ...(patch?.overrides ?? {}) });
  await wipe(id, true);
  const brand = { primary: o.primary ?? '#d9541e', accent: o.accent ?? '#1f6f5c', logo_path: o.logoPath ?? null };
  db.prepare('UPDATE demo_worlds SET brand_json = ?, locale = ?, params_json = ?, name = ? WHERE id = ?')
    .run(JSON.stringify(brand), o.locale ?? 'es-CO', JSON.stringify({ seed, overrides: o }), o.name ?? DEFAULT_NAMES[w.kind], id);
  await populate(rowOf(id), w.kind, seed, o);
  return getWorld(id);
}

/** Edits the label/brand without rebuilding the data. */
export function updateWorld(id: number, patch: { name?: string; brand?: Partial<{ primary: string; accent: string; logo_path: string | null }> }): DemoWorld {
  const w = rowOf(id);
  const brand = { ...JSON.parse(w.brand_json), ...(patch.brand ?? {}) };
  if (brand.primary && !HEX.test(brand.primary)) throw new DemoWorldError('El color principal no es válido.');
  const name = patch.name?.trim() ? patch.name.trim().slice(0, 80) : w.name;
  db.prepare('UPDATE demo_worlds SET name = ?, brand_json = ?, updated_at = ? WHERE id = ?').run(name, JSON.stringify(brand), fmt(new Date()), id);
  if (w.store_id && name !== w.name) db.prepare('UPDATE stores SET name = ? WHERE id = ?').run(name, w.store_id);
  return getWorld(id);
}

export function simulatedOutbox(id: number, limit = 100): { id: number; to_jid: string; kind: string; body: string; created_at: string }[] {
  return db.prepare('SELECT id, to_jid, kind, body, created_at FROM demo_outbox WHERE world_id = ? ORDER BY id DESC LIMIT ?').all(id, limit) as never;
}

/** Temporary web login for worlds without a store (personal / fashion), so they can be opened in the portal. */
export async function accessFor(id: number): Promise<{ loginId: string; password: string }> {
  const w = rowOf(id);
  if (!w.owner_user_id) throw new DemoWorldError('Este mundo no tiene dueño.');
  const user = usersModel.getById(w.owner_user_id);
  const password = await issueTemporaryPassword(w.owner_user_id, null);
  return { loginId: user?.username ?? user?.jid ?? '', password };
}

export const DEMO_TEMPLATES = WORLD_KINDS.map((k) => ({ kind: k, name: DEFAULT_NAMES[k], license: KIND_LICENSE[k], defaults: DEFAULT_COUNTS, caps: CAPS, cities: Object.keys(CITIES) }));

/** Portal routes and key data per scene, to drive captures for videos (documented in docs/FEATURES.md). */
export function screensOf(id: number): { world: number; kind: WorldKind; storeId: number | null; scenes: { scene: string; route: string; data: Record<string, unknown> }[] } {
  const w = toWorld(rowOf(id));
  const c = w.counts;
  const scenes: { scene: string; route: string; data: Record<string, unknown> }[] = [];
  const add = (scene: string, route: string, data: Record<string, unknown> = {}): void => void scenes.push({ scene, route, data });
  if (w.store_id) {
    const sid = w.store_id;
    const one = (sql: string): Record<string, unknown> => db.prepare(sql).get(sid) as Record<string, unknown>;
    if (w.kind === 'services') {
      add('Agenda de la semana', 'store-agenda', { appointments: c.appointments });
      add('Servicios', 'store-services', { services: c.products });
      add('Profesionales', 'store-staff', one('SELECT COUNT(*) AS staff FROM store_staff WHERE store_id = ?'));
    } else {
      add('Pedidos', 'store-orders', { orders: c.orders, ...one("SELECT COUNT(*) AS pending FROM store_orders WHERE status = 'pending' AND store_id = ?") });
      add('Comprobantes', 'store-receipts', { receipts: c.receipts, ...one("SELECT COUNT(*) AS to_review FROM store_receipts WHERE status = 'pending' AND store_id = ?") });
      add('Catálogo', 'store-products', { products: c.products });
      add('Chats', 'store-chats', { customers: c.customers });
      if (w.kind === 'delivery') {
        add('Aliados', 'store-partners', one('SELECT COUNT(*) AS partners FROM delivery_partners WHERE store_id = ?'));
        add('Domicilios y repartidores', 'store-delivery', one('SELECT COUNT(*) AS couriers FROM store_couriers WHERE store_id = ?'));
      }
    }
  } else if (w.kind === 'personal') {
    add('Hoy', 'today');
    add('Recordatorios', 'reminders');
    add('Rutinas', 'routines');
    add('Medicinas', 'medications');
    add('Comidas', 'meals');
  } else {
    add('Armario', 'wardrobe', { items: c.items });
  }
  return { world: w.id, kind: w.kind, storeId: w.store_id, scenes };
}
