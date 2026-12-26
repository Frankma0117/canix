import { isDemoStore, recordDemoMessage } from '../../channels/whatsapp/demo-sink.js';
import { db } from '../../database/connection.js';
import { storeOrdersModel, storesModel } from '../../models/store.model.js';
import { usersModel } from '../../models/users.model.js';
import { addMinutes, nowLocal, parseWall } from '../../shared/utils/datetime.js';
import { normalizePhoneDigits, phoneToJid } from '../../shared/utils/jid.js';
import { StoreError, deliverOrder, orderLabel, shipOrder } from './store-orders.service.js';
import { notifyMembers } from './store-outbox.js';
import { notifyCustomer } from './store-notifications.service.js';
import { storeSession } from './store-sessions.js';
import { validCoords } from './store-addresses.service.js';
import { haversineKm, nearestAddresses } from './delivery-geo.service.js';
import { markPickupPickedUp, pickupsModel, setPickupReadyListener, type PickupView } from './store-partners.service.js';
import type { Store } from '../../entities/index.js';

/**
 * Couriers (domiciliarios) of a business and the assignment of delivery batches to them.
 *
 *   queued ─► assigned ──(👍)──► accepted ─► picked_up ─► delivering ─► done
 *                 └──(👎)──► offered to the next courier, or back to the queue
 *
 * The WhatsApp side (what the courier writes) is in courier-agent.ts; the panel side is in
 * api/routes/store-courier.routes.ts. Both end up here, so the rules live in one place.
 */

export type CourierStatus = 'offline' | 'available' | 'busy';
export type AssignmentStatus = 'queued' | 'assigned' | 'accepted' | 'picked_up' | 'delivering' | 'done' | 'cancelled';

export interface Courier {
  id: number;
  store_id: number;
  name: string;
  phone: string;
  active: number;
  status: CourierStatus;
  vehicle: string | null;
  created_at: string;
}

export interface CourierPlace {
  id: number;
  store_id: number;
  courier_id: number;
  label: string;
  lat: number;
  lng: number;
  address: string | null;
  note: string | null;
  created_at: string;
}

export interface Assignment {
  id: number;
  store_id: number;
  courier_id: number | null;
  batch_key: string;
  order_ids: string;
  status: AssignmentStatus;
  declined_ids: string;
  offer_wa_id: string | null;
  assigned_at: string;
  accepted_at: string | null;
  picked_up_at: string | null;
  done_at: string | null;
}

const ACTIVE: AssignmentStatus[] = ['queued', 'assigned', 'accepted', 'picked_up', 'delivering'];
const ACTIVE_SQL = ACTIVE.map((s) => `'${s}'`).join(',');
const TERMINAL_ORDER = ['delivered', 'cancelled', 'rejected'];

const clean = (v: string | null | undefined, max: number): string | null => (v === undefined || v === null ? null : v.trim().slice(0, max) || null);
export const mapsLink = (lat: number, lng: number): string => `https://maps.google.com/?q=${lat},${lng}`;
const money = (n: number): string => `$${Math.round(n).toLocaleString('es-CO')}`;
const hhmm = (s: string): string => s.slice(11, 16);
export const idsOf = (a: Pick<Assignment, 'order_ids'>): number[] => {
  try {
    const v = JSON.parse(a.order_ids) as unknown;
    return Array.isArray(v) ? v.map(Number).filter((n) => Number.isInteger(n)) : [];
  } catch {
    return [];
  }
};
const declinedOf = (a: Pick<Assignment, 'declined_ids'>): number[] => {
  try {
    const v = JSON.parse(a.declined_ids) as unknown;
    return Array.isArray(v) ? v.map(Number) : [];
  } catch {
    return [];
  }
};

// ------------------------------------------------------------------ outbound seam

/** Sends a WhatsApp text to a courier; the WhatsApp id of the message, or null when it did not go out. */
export type CourierSender = (store: Store, phone: string, text: string) => Promise<string | null>;

const defaultSender: CourierSender = async (store, phone, text) => {
  if (isDemoStore(store.id)) { recordDemoMessage(`demo-${store.id}-courier-${phone}@simulator`, text, 'courier', store.id); return null; }
  const wa = storeSession(store.id);
  if (!wa.isConnected()) return null;
  return wa.sendTextWithId(phoneToJid(phone), text);
};
let sender: CourierSender = defaultSender;
/** For tests: replaces how messages reach the couriers. */
export function setCourierSender(fn: CourierSender | null): void {
  sender = fn ?? defaultSender;
}

export async function tell(store: Store, courier: Courier, text: string): Promise<string | null> {
  try {
    return await sender(store, courier.phone, text);
  } catch (err) {
    console.error('[COURIER] Could not message courier #%d of store #%d:', courier.id, store.id, (err as Error).message);
    return null;
  }
}

// ------------------------------------------------------------------ models

export const couriersModel = {
  get(storeId: number, id: number): Courier | undefined {
    return db.prepare('SELECT * FROM store_couriers WHERE store_id = ? AND id = ?').get(storeId, id) as Courier | undefined;
  },
  byPhone(storeId: number, phone: string): Courier | undefined {
    return db.prepare('SELECT * FROM store_couriers WHERE store_id = ? AND phone = ?').get(storeId, phone) as Courier | undefined;
  },
  list(storeId: number): Courier[] {
    return db.prepare('SELECT * FROM store_couriers WHERE store_id = ? ORDER BY active DESC, name COLLATE NOCASE').all(storeId) as Courier[];
  },
  setStatus(id: number, status: CourierStatus): void {
    db.prepare('UPDATE store_couriers SET status = ? WHERE id = ?').run(status, id);
  },
  remove(storeId: number, id: number): void {
    db.prepare('DELETE FROM store_couriers WHERE store_id = ? AND id = ?').run(storeId, id);
  },
};

export const courierPlacesModel = {
  get(storeId: number, id: number): CourierPlace | undefined {
    return db.prepare('SELECT * FROM store_courier_places WHERE store_id = ? AND id = ?').get(storeId, id) as CourierPlace | undefined;
  },
  ofCourier(courierId: number): CourierPlace[] {
    return db.prepare('SELECT * FROM store_courier_places WHERE courier_id = ? ORDER BY label COLLATE NOCASE').all(courierId) as CourierPlace[];
  },
  ofStore(storeId: number): (CourierPlace & { courier_name: string })[] {
    return db
      .prepare('SELECT p.*, c.name AS courier_name FROM store_courier_places p JOIN store_couriers c ON c.id = p.courier_id WHERE p.store_id = ? ORDER BY c.name COLLATE NOCASE, p.label COLLATE NOCASE')
      .all(storeId) as (CourierPlace & { courier_name: string })[];
  },
  remove(storeId: number, id: number): boolean {
    return db.prepare('DELETE FROM store_courier_places WHERE store_id = ? AND id = ?').run(storeId, id).changes > 0;
  },
};

export const assignmentsModel = {
  get(storeId: number, id: number): Assignment | undefined {
    return db.prepare('SELECT * FROM store_courier_assignments WHERE store_id = ? AND id = ?').get(storeId, id) as Assignment | undefined;
  },
  byOffer(waId: string): Assignment | undefined {
    return db.prepare('SELECT * FROM store_courier_assignments WHERE offer_wa_id = ?').get(waId) as Assignment | undefined;
  },
  active(storeId: number): Assignment[] {
    return db.prepare(`SELECT * FROM store_courier_assignments WHERE store_id = ? AND status IN (${ACTIVE_SQL}) ORDER BY id`).all(storeId) as Assignment[];
  },
  activeOfCourier(courierId: number): Assignment[] {
    return db.prepare(`SELECT * FROM store_courier_assignments WHERE courier_id = ? AND status IN (${ACTIVE_SQL}) ORDER BY id`).all(courierId) as Assignment[];
  },
  queued(storeId: number): Assignment[] {
    return db.prepare(`SELECT * FROM store_courier_assignments WHERE store_id = ? AND status = 'queued' ORDER BY id`).all(storeId) as Assignment[];
  },
  patch(id: number, fields: Partial<Omit<Assignment, 'id' | 'store_id'>>): void {
    const keys = Object.keys(fields) as (keyof typeof fields)[];
    if (!keys.length) return;
    db.prepare(`UPDATE store_courier_assignments SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => fields[k] ?? null), id);
  },
};

// ------------------------------------------------------------------ couriers CRUD

export function normalizeCourierPhone(raw: string): string {
  const phone = normalizePhoneDigits(raw ?? '');
  if (phone.length < 8 || phone.length > 15) throw new StoreError('El teléfono del repartidor no es válido: escríbelo con indicativo de país.');
  return phone;
}

/** Throws when the phone belongs to the owner or to the store's own number; returns soft warnings. */
export function checkCourierPhone(store: Store, phone: string, exceptCourierId?: number): string[] {
  for (const m of storesModel.members(store.id)) {
    const user = usersModel.getById(m.id);
    if (user && user.jid.startsWith(`${phone}@`)) throw new StoreError('Ese teléfono es de una persona que administra el negocio: usa el de quien reparte.');
  }
  if (storeSession(store.id).ownPhone() === phone) throw new StoreError('Ese es el número del propio negocio.');
  const other = couriersModel.byPhone(store.id, phone);
  if (other && other.id !== exceptCourierId) throw new StoreError(`Ese teléfono ya es de ${other.name}.`);
  const warnings: string[] = [];
  const open = db
    .prepare(`SELECT COUNT(*) AS n FROM store_orders o JOIN store_customers c ON c.id = o.customer_id WHERE o.store_id = ? AND c.phone = ? AND o.status IN ('pending', 'confirmed', 'shipped')`)
    .get(store.id, phone) as { n: number };
  if (open.n > 0) warnings.push('Ese número tiene un pedido activo como cliente: sus mensajes pasarán a ser de repartidor y el asistente ya no le atenderá como cliente.');
  return warnings;
}

export function createCourier(store: Store, input: { name: string; phone: string; vehicle?: string | null }): { courier: Courier; warnings: string[] } {
  const name = clean(input.name, 60);
  if (!name) throw new StoreError('Escribe el nombre del repartidor.');
  const phone = normalizeCourierPhone(input.phone);
  const warnings = checkCourierPhone(store, phone);
  const id = Number(db.prepare('INSERT INTO store_couriers (store_id, name, phone, vehicle, created_at) VALUES (?, ?, ?, ?, ?)').run(store.id, name, phone, clean(input.vehicle, 40), nowLocal()).lastInsertRowid);
  return { courier: couriersModel.get(store.id, id)!, warnings };
}

export async function updateCourier(
  store: Store,
  id: number,
  patch: { name?: string; phone?: string; vehicle?: string | null; active?: boolean; status?: CourierStatus },
): Promise<{ courier: Courier; warnings: string[] }> {
  const current = couriersModel.get(store.id, id);
  if (!current) throw new StoreError('Ese repartidor no existe.');
  let warnings: string[] = [];
  const name = patch.name === undefined ? current.name : clean(patch.name, 60);
  if (!name) throw new StoreError('Escribe el nombre del repartidor.');
  let phone = current.phone;
  if (patch.phone !== undefined) {
    phone = normalizeCourierPhone(patch.phone);
    if (phone !== current.phone) warnings = checkCourierPhone(store, phone, id);
  }
  const hasRoute = assignmentsModel.activeOfCourier(id).some((a) => a.status !== 'queued');
  if (patch.active === false && hasRoute) throw new StoreError('Tiene un lote en curso: reasígnalo o espera a que termine.');
  if (patch.status !== undefined) {
    if (!['offline', 'available', 'busy'].includes(patch.status)) throw new StoreError('Estado no válido.');
    if (patch.status !== 'busy' && hasRoute) throw new StoreError('Tiene un lote en curso: no puede cambiar su estado todavía.');
  }
  const active = patch.active === undefined ? current.active : patch.active ? 1 : 0;
  const status: CourierStatus = active === 0 ? 'offline' : (patch.status ?? current.status);
  db.prepare('UPDATE store_couriers SET name = ?, phone = ?, vehicle = ?, active = ?, status = ? WHERE id = ?').run(
    name,
    phone,
    patch.vehicle === undefined ? current.vehicle : clean(patch.vehicle, 40),
    active,
    status,
    id,
  );
  if (status === 'available') await dispatchQueued(store.id);
  return { courier: couriersModel.get(store.id, id)!, warnings };
}

export function deleteCourier(store: Store, id: number): void {
  if (!couriersModel.get(store.id, id)) throw new StoreError('Ese repartidor no existe.');
  if (assignmentsModel.activeOfCourier(id).some((a) => a.status !== 'queued')) throw new StoreError('Tiene un lote en curso: reasígnalo antes de quitarlo.');
  couriersModel.remove(store.id, id);
}

/** Courier's own availability from WhatsApp. */
export async function setAvailability(store: Store, courier: Courier, available: boolean): Promise<string> {
  const running = assignmentsModel.activeOfCourier(courier.id).filter((a) => a.status !== 'queued');
  if (running.length) return 'Tienes un lote en curso: cuando termines las entregas vuelves a quedar disponible solo.';
  couriersModel.setStatus(courier.id, available ? 'available' : 'offline');
  if (!available) return 'Listo, quedaste *no disponible*. No te llegarán lotes nuevos.';
  const offered = await dispatchQueued(store.id);
  return offered ? 'Listo, quedaste *disponible*. Te acabo de enviar un lote en espera.' : 'Listo, quedaste *disponible*. Te aviso apenas haya un lote.';
}

// ------------------------------------------------------------------ places

export function savePlace(store: Store, courier: Courier, input: { label: string; lat: number; lng: number; address?: string | null; note?: string | null }): CourierPlace {
  const label = clean(input.label, 60);
  if (!label) throw new StoreError('El lugar necesita un nombre.');
  if (!validCoords(input.lat, input.lng)) throw new StoreError('La ubicación no es válida.');
  const count = (db.prepare('SELECT COUNT(*) AS n FROM store_courier_places WHERE courier_id = ?').get(courier.id) as { n: number }).n;
  if (count >= 200) throw new StoreError('Ya tienes demasiados lugares guardados: borra alguno.');
  // Same name again = update (the courier fixes a point instead of duplicating it).
  const same = courierPlacesModel.ofCourier(courier.id).find((p) => p.label.toLowerCase() === label.toLowerCase());
  if (same) {
    db.prepare('UPDATE store_courier_places SET lat = ?, lng = ?, address = COALESCE(?, address), note = COALESCE(?, note) WHERE id = ?').run(input.lat, input.lng, clean(input.address, 200), clean(input.note, 200), same.id);
    return courierPlacesModel.get(store.id, same.id)!;
  }
  const id = Number(
    db
      .prepare('INSERT INTO store_courier_places (store_id, courier_id, label, lat, lng, address, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(store.id, courier.id, label, input.lat, input.lng, clean(input.address, 200), clean(input.note, 200), nowLocal()).lastInsertRowid,
  );
  return courierPlacesModel.get(store.id, id)!;
}

export interface NearItem {
  kind: 'place' | 'address';
  name: string;
  detail: string | null;
  distance_km: number;
  link: string;
}

/** Saved places of the courier + addresses of the business' customers (no names), nearest first. */
export function placesNear(store: Store, courier: Courier, lat: number, lng: number, n = 6): NearItem[] {
  const places: NearItem[] = courierPlacesModel.ofCourier(courier.id).map((p) => ({
    kind: 'place',
    name: p.label,
    detail: [p.address, p.note].filter(Boolean).join(' · ') || null,
    distance_km: Math.round(haversineKm(lat, lng, p.lat, p.lng) * 100) / 100,
    link: mapsLink(p.lat, p.lng),
  }));
  const addresses: NearItem[] = nearestAddresses(store.id, lat, lng, n).map((a) => ({
    kind: 'address',
    name: a.label ? `${a.label} · ${a.address}` : a.address,
    detail: a.reference,
    distance_km: a.distance_km,
    link: mapsLink(a.lat, a.lng),
  }));
  return [...places, ...addresses].sort((a, b) => a.distance_km - b.distance_km).slice(0, Math.max(1, Math.min(15, n)));
}

// ------------------------------------------------------------------ stops

export interface Stop {
  orderId: number;
  number: number | null;
  label: string;
  status: string;
  customerName: string | null;
  phone: string | null;
  address: string | null;
  reference: string | null;
  lat: number | null;
  lng: number | null;
  total: number;
  cashDue: number;
  items: string;
  shelfMin: number | null;
  /** Wall-clock time after which the product is past its shelf life (null = no limit). */
  deadline: string | null;
  /** Delivery companies: where to pick the order up before delivering (empty = nothing to pick up). */
  pickups: PickupView[];
}

interface StopRow {
  id: number;
  number: number | null;
  status: string;
  total: number;
  address: string | null;
  address_reference: string | null;
  recipient_name: string | null;
  phone: string | null;
  payment_method: string | null;
  lat: number | null;
  lng: number | null;
  ready_at: string | null;
  confirmed_at: string | null;
  placed_at: string | null;
  created_at: string;
  customer_name: string | null;
  saved_lat: number | null;
  saved_lng: number | null;
}

export function stopsOf(storeId: number, orderIds: number[]): Stop[] {
  const stmt = db.prepare(
    `SELECT o.id, o.number, o.status, o.total, o.address, o.address_reference, o.recipient_name, o.phone, o.payment_method, o.lat, o.lng, o.ready_at, o.confirmed_at,
            o.placed_at, o.created_at, c.name AS customer_name, a.lat AS saved_lat, a.lng AS saved_lng
     FROM store_orders o JOIN store_customers c ON c.id = o.customer_id LEFT JOIN store_customer_addresses a ON a.id = o.address_id
     WHERE o.store_id = ? AND o.id = ?`,
  );
  const items = db.prepare('SELECT i.name, i.quantity, p.shelf_life_min, COALESCE(p.partner_id, c.partner_id) AS partner_id FROM store_order_items i LEFT JOIN store_products p ON p.id = i.product_id LEFT JOIN store_categories c ON c.id = p.category_id WHERE i.order_id = ?');
  const out: Stop[] = [];
  for (const id of orderIds) {
    const r = stmt.get(storeId, id) as StopRow | undefined;
    if (!r) continue;
    const lines = items.all(id) as { name: string; quantity: number; shelf_life_min: number | null; partner_id: number | null }[];
    const pickups = pickupsModel.ofOrder(id);
    const lives = lines.map((l) => l.shelf_life_min).filter((v): v is number => typeof v === 'number' && v > 0);
    let shelfMin = lives.length ? Math.min(...lives) : null;
    let readyAt = r.ready_at ?? r.confirmed_at ?? r.placed_at ?? r.created_at;
    // With partners, each perishable's clock starts when its partner had it ready; the first to expire rules.
    if (pickups.length && lives.length) {
      const orderReady = readyAt;
      let best: { due: number; ready: string; shelf: number } | null = null;
      for (const l of lines) {
        if (!l.shelf_life_min || l.shelf_life_min <= 0) continue;
        const ready = pickups.find((k) => k.partner_id === l.partner_id)?.ready_at ?? orderReady;
        const due = parseWall(ready).getTime() + l.shelf_life_min * 60_000;
        if (!best || due < best.due) best = { due, ready, shelf: l.shelf_life_min };
      }
      if (best) { readyAt = best.ready; shelfMin = best.shelf; }
    }
    out.push({
      orderId: r.id,
      number: r.number,
      label: orderLabel(r),
      status: r.status,
      customerName: r.recipient_name ?? r.customer_name,
      phone: r.phone,
      address: r.address,
      reference: r.address_reference,
      lat: r.lat ?? r.saved_lat,
      lng: r.lng ?? r.saved_lng,
      total: r.total,
      cashDue: r.payment_method === 'cash' && r.status !== 'delivered' && r.status !== 'cancelled' ? r.total : 0,
      items: lines.map((l) => `${l.quantity} × ${l.name}`).join(', '),
      shelfMin,
      deadline: shelfMin === null ? null : addMinutes(readyAt, shelfMin),
      pickups,
    });
  }
  return out;
}

function stopLines(s: Stop, index: number, now: string): string[] {
  const where = s.lat !== null && s.lng !== null ? mapsLink(s.lat, s.lng) : s.address ? `https://maps.google.com/?q=${encodeURIComponent(s.address)}` : null;
  const left = s.deadline ? Math.round((parseWall(s.deadline).getTime() - parseWall(now).getTime()) / 60_000) : null;
  return [
    `*${index + 1}. Pedido ${s.label}* · ${s.customerName ?? 'Cliente'}${s.phone ? ` · ${s.phone}` : ''}`,
    `📍 ${s.address ?? 'Sin dirección'}${s.reference ? ` (${s.reference})` : ''}`,
    ...(where ? [`🗺️ ${where}`] : []),
    `📦 ${s.items || '—'}`,
    s.cashDue > 0 ? `💵 Cobra ${money(s.cashDue)} en efectivo` : '✅ Ya está pagado',
    ...(s.deadline ? [`⏱️ Entrégalo antes de las ${hhmm(s.deadline)} (${left !== null && left > 0 ? `te quedan ~${left} min` : 'ya pasó su vida útil: avisa al negocio'})`] : []),
  ];
}

/** The route as a WhatsApp message (stops in order). */
export function routeText(storeId: number, a: Assignment, title: string): string {
  const now = nowLocal();
  const stops = stopsOf(storeId, idsOf(a));
  const cash = stops.reduce((sum, s) => sum + s.cashDue, 0);
  const partnerStops = pickupLines(stops);
  return [
    title,
    `${stops.length} ${stops.length === 1 ? 'parada' : 'paradas'}${partnerStops.count ? ` · ${partnerStops.count} ${partnerStops.count === 1 ? 'recogida' : 'recogidas'}` : ''} · efectivo por cobrar: ${money(cash)}`,
    '',
    ...(partnerStops.lines.length ? [...partnerStops.lines, '*Entregas*', ''] : []),
    ...stops.map((s, i) => [...stopLines(s, i, now), `Estado: ${STATUS_WORD[s.status] ?? s.status}`, ''].join('\n')),
  ]
    .join('\n')
    .trim();
}

/** The "recoger en X" stops (one per partner, with the orders to take) that come before the deliveries. */
function pickupLines(stops: Stop[]): { lines: string[]; count: number } {
  const by = new Map<number, { p: PickupView; orders: string[]; pending: boolean }>();
  for (const s of stops) {
    if (s.status !== 'confirmed') continue;
    for (const k of s.pickups) {
      if (k.status === 'picked_up') continue;
      const cur = by.get(k.partner_id) ?? { p: k, orders: [], pending: false };
      cur.orders.push(s.label);
      if (k.status === 'pending') cur.pending = true;
      by.set(k.partner_id, cur);
    }
  }
  const lines: string[] = [];
  let i = 0;
  for (const { p, orders, pending } of by.values()) {
    i += 1;
    const where = p.partner_lat !== null && p.partner_lng !== null ? mapsLink(p.partner_lat, p.partner_lng) : p.partner_address ? `https://maps.google.com/?q=${encodeURIComponent(p.partner_address)}` : null;
    lines.push(`*Recoger ${i}: en ${p.partner_name}* · pedidos ${orders.join(', ')}`, ...(p.partner_address ? [`📍 ${p.partner_address}`] : []), ...(where ? [`🗺️ ${where}`] : []), pending ? '⏳ Aún lo están preparando: te aviso cuando esté listo.' : '✅ Ya está listo para recoger.', '');
  }
  return { lines: lines.length ? ['*Recogidas*', '', ...lines] : [], count: by.size };
}

const STATUS_WORD: Record<string, string> = { confirmed: 'por recoger', shipped: 'en camino', delivered: 'entregado', cancelled: 'cancelado', rejected: 'rechazado' };

// ------------------------------------------------------------------ assignment

/** Orders already inside an active assignment (including queued ones). */
function busyOrderIds(storeId: number): Set<number> {
  return new Set(assignmentsModel.active(storeId).flatMap(idsOf));
}

/** The available courier with the lightest load that has not declined this batch. */
export function suggestCourier(storeId: number, excluded: number[] = []): Courier | undefined {
  const rows = db
    .prepare(
      `SELECT c.*, (SELECT COUNT(*) FROM store_courier_assignments a WHERE a.courier_id = c.id AND a.status IN (${ACTIVE_SQL})) AS load
       FROM store_couriers c WHERE c.store_id = ? AND c.active = 1 AND c.status = 'available' ORDER BY load, c.id`,
    )
    .all(storeId) as (Courier & { load: number })[];
  return rows.find((c) => !excluded.includes(c.id));
}

function freeCourier(courierId: number | null): void {
  if (courierId === null) return;
  const courier = db.prepare('SELECT * FROM store_couriers WHERE id = ?').get(courierId) as Courier | undefined;
  if (!courier || !courier.active) return;
  if (!assignmentsModel.activeOfCourier(courierId).some((a) => a.status !== 'queued')) couriersModel.setStatus(courierId, 'available');
}

/** Gives the batch to the courier and sends the offer. False when the message did not reach them. */
async function offerTo(store: Store, a: Assignment, courier: Courier): Promise<boolean> {
  const ids = idsOf(a);
  const now = nowLocal();
  db.prepare(`UPDATE store_orders SET courier_id = ?, updated_at = ? WHERE store_id = ? AND id IN (${ids.map(() => '?').join(',')})`).run(courier.id, now, store.id, ...ids);
  assignmentsModel.patch(a.id, { courier_id: courier.id, status: 'assigned', assigned_at: now, accepted_at: null, offer_wa_id: null });
  couriersModel.setStatus(courier.id, 'busy');
  const fresh = assignmentsModel.get(store.id, a.id)!;
  const text = `${routeText(store.id, fresh, `🛵 *Nuevo lote para ti* · ${store.name}`)}\n\nReacciona con ${store.courier_accept_emoji} para aceptarlo o ${store.courier_reject_emoji} si no puedes. También puedes escribirme "acepto" o "no puedo".`;
  const waId = await tell(store, courier, text);
  if (waId) assignmentsModel.patch(a.id, { offer_wa_id: waId });
  return waId !== null;
}

export interface AssignResult {
  assignment: Assignment;
  courier: Courier | null;
  /** No courier was available: the batch waits in the queue. */
  queued: boolean;
  /** The offer reached the courier's WhatsApp. */
  notified: boolean;
}

/**
 * Assigns a batch of confirmed delivery orders (in route order) to a courier. Without `courierId`,
 * the available courier with the least load; if none is available the batch is queued.
 */
export async function assignBatch(store: Store, orderIds: number[], opts: { courierId?: number | null } = {}): Promise<AssignResult> {
  const ids = [...new Set(orderIds.filter((n) => Number.isInteger(n)))];
  if (!ids.length || ids.length > 20) throw new StoreError('Elige los pedidos del lote.');
  const rows = db
    .prepare(`SELECT id, status, delivery_type FROM store_orders WHERE store_id = ? AND id IN (${ids.map(() => '?').join(',')})`)
    .all(store.id, ...ids) as { id: number; status: string; delivery_type: string | null }[];
  if (rows.length !== ids.length || rows.some((r) => r.status !== 'confirmed' || r.delivery_type !== 'delivery')) throw new StoreError('Algún pedido del lote ya no está listo para despachar. Actualiza el tablero.');
  const busy = busyOrderIds(store.id);
  if (ids.some((id) => busy.has(id))) throw new StoreError('Algún pedido ya está asignado a un repartidor.');

  let courier: Courier | undefined;
  if (opts.courierId) {
    courier = couriersModel.get(store.id, opts.courierId);
    if (!courier || !courier.active) throw new StoreError('Ese repartidor no existe o está inactivo.');
    if (courier.status === 'offline') throw new StoreError(`${courier.name} está no disponible. Elige otro o espera a que se conecte.`);
  } else courier = suggestCourier(store.id);

  const now = nowLocal();
  const id = Number(
    db
      .prepare(`INSERT INTO store_courier_assignments (store_id, courier_id, batch_key, order_ids, status, assigned_at) VALUES (?, NULL, ?, ?, 'queued', ?)`)
      .run(store.id, ids.join('-'), JSON.stringify(ids), now).lastInsertRowid,
  );
  const a = assignmentsModel.get(store.id, id)!;
  if (!courier) {
    await warnQueued(store, a);
    return { assignment: a, courier: null, queued: true, notified: false };
  }
  const notified = await offerTo(store, a, courier);
  return { assignment: assignmentsModel.get(store.id, id)!, courier, queued: false, notified };
}

async function warnQueued(store: Store, a: Assignment): Promise<void> {
  const labels = stopsOf(store.id, idsOf(a)).map((s) => s.label).join(', ');
  await notifyMembers(store, `🛵 Un lote (${labels}) quedó en cola: no hay repartidores disponibles. Se asignará solo apenas uno se conecte.`).catch(() => undefined);
}

/** Offers the queued batches to the available couriers. Returns how many were offered. */
export async function dispatchQueued(storeId: number): Promise<number> {
  const store = storesModel.get(storeId);
  if (!store) return 0;
  let offered = 0;
  for (const a of assignmentsModel.queued(storeId)) {
    // Orders that left the board meanwhile (shipped by hand, cancelled) no longer travel.
    const still = idsOf(a).filter((id) => storeOrdersModel.get(storeId, id)?.status === 'confirmed');
    if (!still.length) {
      assignmentsModel.patch(a.id, { status: 'cancelled', done_at: nowLocal() });
      continue;
    }
    if (still.length !== idsOf(a).length) assignmentsModel.patch(a.id, { order_ids: JSON.stringify(still) });
    const courier = suggestCourier(storeId, declinedOf(a));
    if (!courier) continue;
    await offerTo(store, assignmentsModel.get(storeId, a.id)!, courier);
    offered++;
  }
  return offered;
}

function releaseOrders(a: Assignment): void {
  const ids = idsOf(a);
  if (ids.length) db.prepare(`UPDATE store_orders SET courier_id = NULL, updated_at = ? WHERE store_id = ? AND id IN (${ids.map(() => '?').join(',')})`).run(nowLocal(), a.store_id, ...ids);
}

function ownedBy(a: Assignment | undefined, courier: Courier): Assignment {
  if (!a || a.store_id !== courier.store_id || a.courier_id !== courier.id) throw new StoreError('Ese lote no es tuyo.');
  return a;
}

/** Tells each customer of the batch who is bringing the order (never throws; runs in the background). */
function announceCourier(a: Assignment, courier: Courier): void {
  for (const id of idsOf(a)) void notifyCustomer(a.store_id, id, 'courier_assigned', { courierName: courier.name });
}

export function acceptAssignment(courier: Courier, assignmentId: number): string {
  const a = ownedBy(assignmentsModel.get(courier.store_id, assignmentId), courier);
  if (a.status !== 'assigned') throw new StoreError(a.status === 'accepted' ? 'Ya habías aceptado este lote.' : 'Este lote ya no está esperando tu respuesta.');
  assignmentsModel.patch(a.id, { status: 'accepted', accepted_at: nowLocal() });
  announceCourier(a, courier);
  return '✅ Lote aceptado. Cuando recojas los pedidos escribe "recogí" y al entregar cada uno "entregué".';
}

/** 👎 or "no puedo": the batch goes to the next courier, or back to the queue. */
export async function declineAssignment(courier: Courier, assignmentId: number): Promise<string> {
  const a = ownedBy(assignmentsModel.get(courier.store_id, assignmentId), courier);
  if (a.status !== 'assigned' && a.status !== 'accepted') throw new StoreError('Ese lote ya está en marcha: avisa al negocio si no puedes terminarlo.');
  const store = storesModel.get(courier.store_id)!;
  releaseOrders(a);
  const declined = [...new Set([...declinedOf(a), courier.id])];
  assignmentsModel.patch(a.id, { courier_id: null, status: 'queued', declined_ids: JSON.stringify(declined), offer_wa_id: null, accepted_at: null });
  freeCourier(courier.id);
  const next = suggestCourier(store.id, declined);
  if (next) {
    await offerTo(store, assignmentsModel.get(store.id, a.id)!, next);
    return 'Entendido, se lo pasé a otro repartidor.';
  }
  await warnQueued(store, assignmentsModel.get(store.id, a.id)!);
  return 'Entendido, el lote vuelve a la cola.';
}

async function refreshAssignment(store: Store, a: Assignment): Promise<Assignment> {
  const stops = stopsOf(store.id, idsOf(a));
  const now = nowLocal();
  if (!stops.length || stops.every((s) => TERMINAL_ORDER.includes(s.status))) {
    assignmentsModel.patch(a.id, { status: 'done', done_at: now });
    releaseOrders(a);
    freeCourier(a.courier_id);
    await dispatchQueued(store.id);
  } else if (stops.some((s) => s.status === 'delivered')) {
    assignmentsModel.patch(a.id, { status: 'delivering', picked_up_at: a.picked_up_at ?? now });
  } else if (stops.some((s) => s.status === 'shipped')) {
    assignmentsModel.patch(a.id, { status: 'picked_up', picked_up_at: a.picked_up_at ?? now });
  }
  return assignmentsModel.get(store.id, a.id)!;
}

/** "Recogí": the orders go out (shipOrder tells each customer). Without `orderIds`, all of the batch. */
export async function pickUp(courier: Courier, assignmentId: number, orderIds?: number[], partnerName?: string | null): Promise<string> {
  const store = storesModel.get(courier.store_id)!;
  let a = ownedBy(assignmentsModel.get(store.id, assignmentId), courier);
  if (a.status === 'assigned') {
    assignmentsModel.patch(a.id, { status: 'accepted', accepted_at: nowLocal() }); // picking up is accepting
    announceCourier(a, courier);
  }
  else if (a.status === 'queued' || a.status === 'done' || a.status === 'cancelled') throw new StoreError('Ese lote no está activo.');
  const inBatch = idsOf(a);
  const targets = (orderIds?.length ? orderIds : inBatch).filter((id) => inBatch.includes(id));
  if (!targets.length) throw new StoreError('Ese pedido no está en tu lote.');
  const done: string[] = [];
  const skipped: string[] = [];
  const partial: string[] = [];
  for (const id of targets) {
    const order = storeOrdersModel.get(store.id, id);
    if (!order) continue;
    if (order.status !== 'confirmed') {
      skipped.push(`${orderLabel(order)} (${STATUS_WORD[order.status] ?? order.status})`);
      continue;
    }
    // Delivery companies: the courier collects partner by partner; the order goes out when every partner handed over its part.
    const ks = pickupsModel.ofOrder(id);
    if (ks.length) {
      const wanted = partnerName ? ks.filter((k) => k.partner_name.toLowerCase().includes(partnerName.trim().toLowerCase())) : ks;
      if (partnerName && !wanted.length) {
        skipped.push(`${orderLabel(order)} (no lleva nada de ${partnerName})`);
        continue;
      }
      for (const k of wanted) markPickupPickedUp(k.id);
      const missing = pickupsModel.ofOrder(id).filter((k) => k.status !== 'picked_up');
      if (missing.length) {
        partial.push(`${orderLabel(order)} (falta recoger en ${missing.map((k) => k.partner_name).join(' y ')})`);
        if (wanted.length) storeOrdersModel.addEvent(id, 'pickup_picked_up', `${courier.name}: ${wanted.map((k) => k.partner_name).join(', ')}`, null);
        continue;
      }
    }
    await shipOrder(store.id, id, null);
    done.push(orderLabel(order));
  }
  a = await refreshAssignment(store, assignmentsModel.get(store.id, a.id)!);
  return [done.length ? `🛵 Recogidos: ${done.join(', ')}. Ya avisé a los clientes.` : partial.length ? '' : 'No había nada nuevo por recoger.', partial.length ? `Recogida registrada, aún incompletos: ${partial.join(', ')}.` : '', skipped.length ? `Sin cambio: ${skipped.join(', ')}.` : ''].filter(Boolean).join('\n');
}

/** "Entregué" one order, with an optional note/proof text. */
export async function deliver(courier: Courier, assignmentId: number, orderId: number, note?: string | null): Promise<string> {
  const store = storesModel.get(courier.store_id)!;
  const a = ownedBy(assignmentsModel.get(store.id, assignmentId), courier);
  if (!idsOf(a).includes(orderId)) throw new StoreError('Ese pedido no está en tu lote.');
  if (a.status === 'queued' || a.status === 'done' || a.status === 'cancelled') throw new StoreError('Ese lote no está activo.');
  const order = storeOrdersModel.get(store.id, orderId);
  if (!order) throw new StoreError('Ese pedido no existe.');
  if (order.status === 'delivered') return `El pedido ${orderLabel(order)} ya estaba entregado.`;
  await deliverOrder(store.id, orderId, null);
  const cleanNote = clean(note, 300);
  storeOrdersModel.addEvent(orderId, 'courier_delivered', cleanNote ? `${courier.name}: ${cleanNote}` : courier.name, null);
  const after = await refreshAssignment(store, a);
  const left = stopsOf(store.id, idsOf(after)).filter((s) => !TERMINAL_ORDER.includes(s.status));
  if (after.status === 'done') return `✅ Pedido ${orderLabel(order)} entregado. ¡Lote completo! Quedaste *disponible* de nuevo.`;
  return `✅ Pedido ${orderLabel(order)} entregado. Faltan: ${left.map((s) => s.label).join(', ')}.`;
}

/** Panel: take the batch away from its courier and queue it again or give it to another one. */
export async function reassignAssignment(store: Store, assignmentId: number, newCourierId: number | null): Promise<AssignResult> {
  const a = assignmentsModel.get(store.id, assignmentId);
  if (!a || !ACTIVE.includes(a.status)) throw new StoreError('Ese lote ya no está activo.');
  if (a.status === 'picked_up' || a.status === 'delivering') throw new StoreError('El repartidor ya recogió el pedido: no se puede reasignar.');
  const previous = a.courier_id ? couriersModel.get(store.id, a.courier_id) : undefined;
  let next: Courier | undefined;
  if (newCourierId) {
    next = couriersModel.get(store.id, newCourierId);
    if (!next || !next.active) throw new StoreError('Ese repartidor no existe o está inactivo.');
    if (next.status === 'offline') throw new StoreError(`${next.name} está no disponible.`);
    if (previous && previous.id === next.id) throw new StoreError('Ya está asignado a ese repartidor.');
  } else next = suggestCourier(store.id, [...declinedOf(a), ...(previous ? [previous.id] : [])]);
  releaseOrders(a);
  assignmentsModel.patch(a.id, { courier_id: null, status: 'queued', offer_wa_id: null, accepted_at: null });
  if (previous) {
    freeCourier(previous.id);
    await tell(store, previous, `ℹ️ El lote de ${stopsOf(store.id, idsOf(a)).map((s) => s.label).join(', ')} fue reasignado: ya no es tuyo.`);
  }
  const fresh = assignmentsModel.get(store.id, a.id)!;
  if (!next) {
    await warnQueued(store, fresh);
    return { assignment: fresh, courier: null, queued: true, notified: false };
  }
  const notified = await offerTo(store, fresh, next);
  return { assignment: assignmentsModel.get(store.id, a.id)!, courier: next, queued: false, notified };
}

export async function cancelAssignment(store: Store, assignmentId: number): Promise<void> {
  const a = assignmentsModel.get(store.id, assignmentId);
  if (!a || !ACTIVE.includes(a.status)) throw new StoreError('Ese lote ya no está activo.');
  const courier = a.courier_id ? couriersModel.get(store.id, a.courier_id) : undefined;
  releaseOrders(a);
  assignmentsModel.patch(a.id, { status: 'cancelled', done_at: nowLocal() });
  if (courier) {
    freeCourier(courier.id);
    await tell(store, courier, `❌ El negocio canceló el lote de ${stopsOf(store.id, idsOf(a)).map((s) => s.label).join(', ')}.`);
  }
  await dispatchQueued(store.id);
}

/** A 👍 / 👎 on an offer message. True when the message was an offer. */
export async function handleOfferReaction(storeId: number, waId: string, positive: boolean): Promise<{ handled: boolean; reply?: string }> {
  const a = assignmentsModel.byOffer(waId);
  if (!a || a.store_id !== storeId) return { handled: false };
  const courier = a.courier_id ? couriersModel.get(storeId, a.courier_id) : undefined;
  if (!courier || a.status !== 'assigned') return { handled: true };
  try {
    if (positive) return { handled: true, reply: acceptAssignment(courier, a.id) };
    return { handled: true, reply: await declineAssignment(courier, a.id) };
  } catch (err) {
    if (err instanceof StoreError) return { handled: true, reply: err.message };
    throw err;
  }
}

// ------------------------------------------------------------------ panel views

export interface AssignmentView {
  id: number;
  status: AssignmentStatus;
  batch_key: string;
  courier: { id: number; name: string; phone: string; status: CourierStatus } | null;
  assigned_at: string;
  accepted_at: string | null;
  picked_up_at: string | null;
  declined_by: string[];
  /** The courier was offered the batch but the WhatsApp message did not go out (no connection). */
  unreached: boolean;
  stops: { orderId: number; label: string; customerName: string | null; address: string | null; status: string; cashDue: number; pickups: { partner: string; address: string | null; status: string; ready_at: string | null }[] }[];
}

export function assignmentView(a: Assignment): AssignmentView {
  const courier = a.courier_id ? (db.prepare('SELECT * FROM store_couriers WHERE id = ?').get(a.courier_id) as Courier | undefined) : undefined;
  const declined = declinedOf(a)
    .map((id) => (db.prepare('SELECT name FROM store_couriers WHERE id = ?').get(id) as { name: string } | undefined)?.name)
    .filter((n): n is string => !!n);
  return {
    id: a.id,
    status: a.status,
    batch_key: a.batch_key,
    courier: courier ? { id: courier.id, name: courier.name, phone: courier.phone, status: courier.status } : null,
    assigned_at: a.assigned_at,
    accepted_at: a.accepted_at,
    picked_up_at: a.picked_up_at,
    declined_by: declined,
    unreached: a.status === 'assigned' && !a.offer_wa_id,
    stops: stopsOf(a.store_id, idsOf(a)).map((s) => ({ orderId: s.orderId, label: s.label, customerName: s.customerName, address: s.address, status: s.status, cashDue: s.cashDue, pickups: s.pickups.map((k) => ({ partner: k.partner_name, address: k.partner_address, status: k.status, ready_at: k.ready_at })) })),
  };
}

export function couriersView(storeId: number): (Courier & { load: number; places: number })[] {
  return couriersModel.list(storeId).map((c) => ({
    ...c,
    load: assignmentsModel.activeOfCourier(c.id).length,
    places: courierPlacesModel.ofCourier(c.id).length,
  }));
}

// A partner marked an order ready: tell the courier who is already on that batch.
setPickupReadyListener(async (store, orderId, partnerName) => {
  const a = assignmentsModel.active(store.id).find((x) => x.courier_id && idsOf(x).includes(orderId));
  const courier = a?.courier_id ? couriersModel.get(store.id, a.courier_id) : undefined;
  if (!a || !courier || a.status === 'queued') return;
  const order = storeOrdersModel.get(store.id, orderId);
  if (order) await tell(store, courier, `✅ ${partnerName} ya tiene listo el pedido ${orderLabel(order)}: puedes recogerlo.`);
});
