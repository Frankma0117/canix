import { db } from '../../database/connection.js';
import { storesModel } from '../../models/store.model.js';
import { addMinutes, nowLocal, parseWall } from '../../shared/utils/datetime.js';
import { distanceKm, isNear, zoneKeyOf, DEFAULT_RADIUS_KM, type GeoPoint } from './delivery-geo.service.js';
import { markAllPickupsReady, pickupsModel } from './store-partners.service.js';
import { notifyCustomer } from './store-notifications.service.js';
import type { Store } from '../../entities/index.js';

/**
 * Safe accumulation of deliveries: which confirmed orders can travel together.
 *
 * Rules:
 *  - Only orders that are near each other (pins within the radius; without pins, the same
 *    neighborhood/zone), up to `batch_max_orders` per batch.
 *  - Perishables: an order's life = min(shelf_life_min) of its products, counted from `ready_at`
 *    (when it left the kitchen). A batch of k stops needs `k * avg_stop_min` minutes of route, so
 *    every order of it must still have at least that much life left. This also covers "never make
 *    the first order out of the kitchen exceed its shelf life".
 *  - Cold-chain orders and very short lives (<= 25 min) only travel with the same kind of order.
 *  - A batch leaves when it is full, when its oldest order waited `batch_max_wait_min`, or when
 *    waiting any longer would cost a perishable its life.
 */

export const SHORT_SHELF_MIN = 25;

export type PerishClass = 'cold' | 'short' | 'normal';

export interface DeliverySettings {
  maxOrders: number;
  maxWaitMin: number;
  avgStopMin: number;
  radiusKm: number;
}

export function settingsOf(store: Pick<Store, 'batch_max_orders' | 'batch_max_wait_min' | 'avg_stop_min' | 'batch_radius_km'>): DeliverySettings {
  return {
    maxOrders: store.batch_max_orders >= 1 ? store.batch_max_orders : 4,
    maxWaitMin: store.batch_max_wait_min >= 0 ? store.batch_max_wait_min : 20,
    avgStopMin: store.avg_stop_min >= 1 ? store.avg_stop_min : 8,
    radiusKm: store.batch_radius_km > 0 ? store.batch_radius_km : DEFAULT_RADIUS_KM,
  };
}

/** What the batching needs to know about an order. */
export interface BatchInput extends GeoPoint {
  id: number;
  number: number | null;
  customerName: string | null;
  address: string | null;
  reference: string | null;
  total: number;
  paymentOk: boolean;
  readyAt: string;
  /** Minimum shelf life of its products, null when none is perishable. */
  shelfMin: number | null;
  cold: boolean;
  items: string;
  /** Delivery companies: the partners to pick up from before delivering (empty = no pickups, as in sales). */
  pickups?: PickupInfo[];
  /** Why the order cannot be dispatched yet (a partner is still preparing it). */
  blockedReason?: string;
}

export interface PickupInfo {
  pickupId: number;
  partnerId: number;
  partnerName: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
  status: 'pending' | 'ready' | 'picked_up';
  readyAt: string | null;
}

/** A stop to pick up from a partner (one per partner, even when several orders of the batch come from it). */
export interface PickupStop {
  partnerId: number;
  partnerName: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
  orderIds: number[];
  allReady: boolean;
  readyAt: string | null;
}

/** Distinct partners to visit for a group of orders. */
function pickupStopsOf(members: { id: number; pickups?: PickupInfo[] }[]): PickupStop[] {
  const by = new Map<number, PickupStop>();
  for (const m of members) {
    for (const p of m.pickups ?? []) {
      const cur = by.get(p.partnerId) ?? { partnerId: p.partnerId, partnerName: p.partnerName, address: p.address, lat: p.lat, lng: p.lng, orderIds: [], allReady: true, readyAt: null };
      cur.orderIds.push(m.id);
      if (p.status === 'pending') cur.allReady = false;
      if (p.readyAt && (!cur.readyAt || p.readyAt < cur.readyAt)) cur.readyAt = p.readyAt;
      by.set(p.partnerId, cur);
    }
  }
  return [...by.values()].sort((a, b) => (a.readyAt ?? '9').localeCompare(b.readyAt ?? '9') || a.partnerId - b.partnerId);
}

export type AlertLevel = 'red' | 'amber';
export interface DeliveryAlert {
  orderId: number;
  level: AlertLevel;
  message: string;
}

export interface BatchStop extends BatchInput {
  stop: number;
  perishClass: PerishClass;
  /** Minutes of life left right now (null = not perishable). */
  remainingMin: number | null;
  /** Km from the previous stop when both have a pin. */
  fromPrevKm: number | null;
}

export interface Batch {
  key: string;
  stops: BatchStop[];
  /** Partners to pick up from before the deliveries (empty for orders without partners). */
  pickupStops: PickupStop[];
  perishClass: PerishClass;
  routeMin: number;
  /** Most minutes the batch can still wait to leave (null = nothing perishable inside). */
  maxHoldMin: number | null;
  expiresAt: string | null;
  /** Minutes until it should leave (0 = now). */
  dispatchInMin: number;
  dispatchNow: boolean;
  why: string;
  excluded: { orderId: number; number: number | null; reason: string }[];
  alerts: DeliveryAlert[];
}

export interface BatchPlan {
  now: string;
  settings: DeliverySettings;
  batches: Batch[];
  /** Orders that can't be dispatched yet, with the reason. */
  blocked: { orderId: number; number: number | null; reason: string }[];
  alerts: DeliveryAlert[];
}

const minutesBetween = (from: string, to: string): number => (parseWall(to).getTime() - parseWall(from).getTime()) / 60_000;
const label = (o: { id: number; number: number | null }) => `#${o.number ?? o.id}`;

export function classOf(o: Pick<BatchInput, 'cold' | 'shelfMin'>): PerishClass {
  if (o.cold) return 'cold';
  return o.shelfMin !== null && o.shelfMin <= SHORT_SHELF_MIN ? 'short' : 'normal';
}

/** Distance between stops for the route: pin distance, else same zone ~0.5 km, else unknown 5 km. */
function legKm(a: GeoPoint, b: GeoPoint): number {
  return distanceKm(a, b) ?? (a.zone && a.zone === b.zone ? 0.5 : 5);
}

/** Nearest neighbor from the first stop (the most urgent one). */
function routeOrder<T extends GeoPoint>(first: T, rest: T[]): T[] {
  const route = [first];
  const left = [...rest];
  while (left.length) {
    const last = route[route.length - 1];
    let best = 0;
    for (let i = 1; i < left.length; i++) if (legKm(last, left[i]) < legKm(last, left[best])) best = i;
    route.push(left.splice(best, 1)[0]);
  }
  return route;
}

/** Pure batching: no database. `now` is a wall-clock 'YYYY-MM-DD HH:mm:ss'. */
export function computeBatches(orders: BatchInput[], settings: DeliverySettings, now: string): BatchPlan {
  const { maxOrders, maxWaitMin, avgStopMin, radiusKm } = settings;
  const blocked: BatchPlan['blocked'] = [];
  const pool: (BatchInput & { cls: PerishClass; remaining: number | null; waited: number })[] = [];

  for (const o of orders) {
    if (o.blockedReason) blocked.push({ orderId: o.id, number: o.number, reason: o.blockedReason });
    else if (!o.address?.trim()) blocked.push({ orderId: o.id, number: o.number, reason: 'Falta la dirección de entrega.' });
    else if (!o.paymentOk) blocked.push({ orderId: o.id, number: o.number, reason: 'El pago por transferencia aún no está verificado.' });
    else {
      const waited = Math.max(0, minutesBetween(o.readyAt, now));
      pool.push({ ...o, cls: classOf(o), remaining: o.shelfMin === null ? null : o.shelfMin - waited, waited });
    }
  }
  // Most urgent first: least life left, then the one waiting longest.
  pool.sort((a, b) => (a.remaining ?? Infinity) - (b.remaining ?? Infinity) || b.waited - a.waited || a.id - b.id);

  // Route stops = deliveries + one pickup per distinct partner (no partners: just the deliveries, as in sales).
  const legs = (ms: typeof pool) => ms.length + pickupStopsOf(ms).length;
  const fits = (members: typeof pool) => members.find((m) => m.remaining !== null && m.remaining < legs(members) * avgStopMin);

  const batches: Batch[] = [];
  const taken = new Set<number>();
  for (const seed of pool) {
    if (taken.has(seed.id)) continue;
    taken.add(seed.id);
    const members = [seed];
    const excluded: Batch['excluded'] = [];

    const candidates = pool
      .filter((c) => !taken.has(c.id) && isNear(seed, c, radiusKm))
      .sort((a, b) => legKm(seed, a) - legKm(seed, b) || (a.remaining ?? Infinity) - (b.remaining ?? Infinity));
    for (const c of candidates) {
      if (c.cls !== seed.cls) {
        excluded.push({ orderId: c.id, number: c.number, reason: c.cls === 'cold' || seed.cls === 'cold' ? 'Lleva frío y viaja aparte de lo que no lo necesita.' : 'Producto de vida útil muy corta: viaja aparte o con otros iguales.' });
        continue;
      }
      if (members.length >= maxOrders) {
        excluded.push({ orderId: c.id, number: c.number, reason: `Tope de ${maxOrders} pedidos por lote.` });
        continue;
      }
      const next = [...members, c];
      const breaks = fits(next);
      if (breaks) {
        excluded.push({ orderId: c.id, number: c.number, reason: `Sumarlo haría vencer el pedido ${label(breaks)} (le quedan ${Math.max(0, Math.round(breaks.remaining as number))} min).` });
        continue;
      }
      members.push(c);
      taken.add(c.id);
    }

    const route = routeOrder(seed, members.filter((m) => m !== seed));
    const k = route.length;
    const stops: BatchStop[] = route.map((m, i) => ({
      id: m.id,
      number: m.number,
      customerName: m.customerName,
      address: m.address,
      reference: m.reference,
      total: m.total,
      paymentOk: m.paymentOk,
      readyAt: m.readyAt,
      shelfMin: m.shelfMin,
      cold: m.cold,
      items: m.items,
      pickups: m.pickups,
      lat: m.lat,
      lng: m.lng,
      zone: m.zone,
      stop: i + 1,
      perishClass: m.cls,
      remainingMin: m.remaining === null ? null : Math.round(m.remaining),
      fromPrevKm: i === 0 ? null : (() => { const d = distanceKm(route[i - 1], m); return d === null ? null : Math.round(d * 100) / 100; })(),
    }));

    const pickupStops = pickupStopsOf(members);
    const routeMin = legs(members) * avgStopMin;
    const remainings = members.filter((m) => m.remaining !== null).map((m) => m.remaining as number);
    const maxHoldMin = remainings.length ? Math.floor(Math.min(...remainings) - routeMin) : null;
    const oldestWait = Math.max(...members.map((m) => m.waited));
    const dispatchInMin = Math.max(0, Math.min(maxWaitMin - oldestWait, maxHoldMin ?? Infinity));
    const full = k >= maxOrders;
    const urgent = maxHoldMin !== null && maxHoldMin <= maxWaitMin - oldestWait;
    const dispatchNow = full || dispatchInMin <= 0;

    const alerts: DeliveryAlert[] = [];
    for (const m of members) {
      if (m.remaining === null) continue;
      const slack = m.remaining - routeMin;
      const left = Math.max(0, Math.round(m.remaining));
      if (m.remaining < avgStopMin) alerts.push({ orderId: m.id, level: 'red', message: m.remaining <= 0 ? `El pedido ${label(m)} ya superó su vida útil: decide si se entrega o se repone.` : `El pedido ${label(m)} vence en ${left} min y ya no alcanza a llegar.` });
      else if (slack <= 0) alerts.push({ orderId: m.id, level: 'red', message: `El pedido ${label(m)} vence en ${left} min: despáchalo ya o sepáralo del lote.` });
      else if (slack <= 10) alerts.push({ orderId: m.id, level: 'amber', message: `El pedido ${label(m)} vence en ${left} min.` });
    }

    let why: string;
    if (full) why = `Lote completo (${k} pedidos).`;
    else if (dispatchInMin <= 0 && urgent && maxHoldMin !== null && maxHoldMin <= 0) why = 'Sale ya: esperar más vencería un perecedero.';
    else if (dispatchInMin <= 0) why = `Salió de cocina hace ${Math.round(oldestWait)} min: ya no conviene esperar más pedidos.`;
    else why = `Puede esperar ${Math.floor(dispatchInMin)} min por más pedidos cercanos${urgent ? ' (limitado por vida útil)' : ''}.`;

    batches.push({
      key: stops.map((s) => s.id).join('-'),
      stops,
      pickupStops,
      perishClass: seed.cls,
      routeMin,
      maxHoldMin,
      expiresAt: remainings.length ? addMinutes(now, Math.floor(Math.min(...remainings))) : null,
      dispatchInMin: Math.floor(dispatchInMin),
      dispatchNow,
      why,
      excluded,
      alerts,
    });
  }

  // Those that must leave first go first.
  batches.sort((a, b) => Number(b.dispatchNow) - Number(a.dispatchNow) || a.dispatchInMin - b.dispatchInMin);
  return { now, settings, batches, blocked, alerts: batches.flatMap((b) => b.alerts) };
}

// ------------------------------------------------------------------ from the database

interface OrderRow {
  id: number;
  number: number | null;
  total: number;
  address: string | null;
  address_reference: string | null;
  lat: number | null;
  lng: number | null;
  payment_method: string | null;
  payment_status: string;
  ready_at: string | null;
  confirmed_at: string | null;
  placed_at: string | null;
  created_at: string;
  customer_name: string | null;
  recipient_name: string | null;
  saved_lat: number | null;
  saved_lng: number | null;
}

/** The batches of the confirmed delivery orders of a store, right now (or at `now`). */
export function deliveryBatches(store: Store, now: string = nowLocal()): BatchPlan {
  const rows = db
    .prepare(
      `SELECT o.id, o.number, o.total, o.address, o.address_reference, o.lat, o.lng, o.payment_method, o.payment_status, o.ready_at, o.confirmed_at,
              o.placed_at, o.created_at, c.name AS customer_name, o.recipient_name, a.lat AS saved_lat, a.lng AS saved_lng
       FROM store_orders o JOIN store_customers c ON c.id = o.customer_id LEFT JOIN store_customer_addresses a ON a.id = o.address_id
       WHERE o.store_id = ? AND o.status = 'confirmed' AND o.delivery_type = 'delivery' ORDER BY o.id`,
    )
    .all(store.id) as OrderRow[];

  const lifeStmt = db.prepare(
    `SELECT i.name, i.quantity, p.shelf_life_min, p.needs_cold, COALESCE(p.partner_id, c.partner_id) AS partner_id
     FROM store_order_items i LEFT JOIN store_products p ON p.id = i.product_id LEFT JOIN store_categories c ON c.id = p.category_id WHERE i.order_id = ?`,
  );
  const inputs: BatchInput[] = rows.map((r) => {
    const items = lifeStmt.all(r.id) as { name: string; quantity: number; shelf_life_min: number | null; needs_cold: number | null; partner_id: number | null }[];
    const lives = items.map((i) => i.shelf_life_min).filter((v): v is number => typeof v === 'number' && v > 0);
    const pickups: PickupInfo[] = pickupsModel.ofOrder(r.id).map((k) => ({ pickupId: k.id, partnerId: k.partner_id, partnerName: k.partner_name, address: k.partner_address, lat: k.partner_lat, lng: k.partner_lng, status: k.status, readyAt: k.ready_at }));
    const orderReady = r.ready_at ?? r.confirmed_at ?? r.placed_at ?? r.created_at;
    // The life clock of each perishable item starts when ITS partner had it ready; the order's binding item is the one that expires first.
    let readyAt = orderReady;
    let shelfMin: number | null = lives.length ? Math.min(...lives) : null;
    if (pickups.length && lives.length) {
      let best: { due: number; ready: string; shelf: number } | null = null;
      for (const it of items) {
        if (!it.shelf_life_min || it.shelf_life_min <= 0) continue;
        const ready = pickups.find((k) => k.partnerId === it.partner_id)?.readyAt ?? orderReady;
        const due = parseWall(ready).getTime() + it.shelf_life_min * 60_000;
        if (!best || due < best.due) best = { due, ready, shelf: it.shelf_life_min };
      }
      if (best) { readyAt = best.ready; shelfMin = best.shelf; }
    }
    const waiting = pickups.filter((k) => k.status === 'pending');
    const blockedReason = waiting.length ? `Esperando a que ${waiting.map((k) => k.partnerName).join(' y ')} tenga(n) listo el pedido.` : undefined;
    const lat = r.lat ?? r.saved_lat;
    const lng = r.lng ?? r.saved_lng;
    return {
      id: r.id,
      number: r.number,
      customerName: r.recipient_name ?? r.customer_name,
      address: r.address,
      reference: r.address_reference,
      total: r.total,
      paymentOk: r.payment_method !== 'transfer' || r.payment_status === 'verified',
      readyAt,
      shelfMin,
      pickups,
      blockedReason,
      cold: items.some((i) => i.needs_cold === 1),
      items: items.map((i) => `${i.quantity} × ${i.name}`).join(', '),
      lat: lat ?? null,
      lng: lng ?? null,
      zone: zoneKeyOf(store, r.address, r.address_reference),
    };
  });
  return computeBatches(inputs, settingsOf(store), now);
}

/** The order left the kitchen now: its perishable clock restarts from this moment. */
export function markOrderReady(storeId: number, orderId: number): boolean {
  const store = storesModel.get(storeId);
  if (!store) return false;
  const ok = db.prepare(`UPDATE store_orders SET ready_at = ?, updated_at = ? WHERE store_id = ? AND id = ? AND status = 'confirmed'`).run(nowLocal(), nowLocal(), storeId, orderId).changes > 0;
  if (ok) {
    markAllPickupsReady(orderId);
    void notifyCustomer(storeId, orderId, 'ready');
  }
  return ok;
}
