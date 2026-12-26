import { isDemoStore, recordDemoMessage } from '../../channels/whatsapp/demo-sink.js';
import { db } from '../../database/connection.js';
import { storeOrdersModel, storesModel } from '../../models/store.model.js';
import { nowLocal } from '../../shared/utils/datetime.js';
import { normalizePhoneDigits, phoneToJid } from '../../shared/utils/jid.js';
import { StoreError, orderLabel } from './store-orders.service.js';
import { deliveryFeeFor } from './store-pricing.js';
import { storeSession } from './store-sessions.js';
import { validCoords } from './store-addresses.service.js';
import { haversineKm } from './delivery-geo.service.js';
import { notifyMembers } from './store-outbox.js';
import type { Store, StoreOrder } from '../../entities/index.js';

/**
 * Delivery companies (stores.kind = 'delivery'). The company delivers the menu of partner
 * businesses: an order with items from several partners generates one pickup per partner, the
 * partner is told by WhatsApp and confirms when it is ready, and the courier passes through each
 * partner before delivering. An order whose items have no partner behaves exactly like a sales order.
 */

export interface Partner {
  id: number;
  store_id: number;
  name: string;
  phone: string | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
  prep_time_min: number;
  active: number;
  commission_pct: number | null;
  created_at: string;
}

export type PickupStatus = 'pending' | 'ready' | 'picked_up';

export interface Pickup {
  id: number;
  order_id: number;
  partner_id: number;
  status: PickupStatus;
  ready_at: string | null;
  picked_up_at: string | null;
  notice_wa_id: string | null;
  created_at: string;
}

export interface PickupView extends Pickup {
  partner_name: string;
  partner_address: string | null;
  partner_lat: number | null;
  partner_lng: number | null;
  partner_phone: string | null;
}

// ------------------------------------------------------------------ outbound seam

export type PartnerSender = (store: Store, phone: string, text: string) => Promise<string | null>;
const defaultSender: PartnerSender = async (store, phone, text) => {
  if (isDemoStore(store.id)) { recordDemoMessage(`demo-${store.id}-partner-${phone}@simulator`, text, 'partner', store.id); return null; }
  const wa = storeSession(store.id);
  if (!wa.isConnected()) return null;
  return wa.sendTextWithId(phoneToJid(phone), text);
};
let sender: PartnerSender = defaultSender;
/** For tests: replaces how messages reach the partners. */
export function setPartnerSender(fn: PartnerSender | null): void {
  sender = fn ?? defaultSender;
}

/** Hook (set by the courier service) to tell the courier a partner has the order ready. */
type ReadyListener = (store: Store, orderId: number, partnerName: string) => Promise<void>;
let readyListener: ReadyListener | null = null;
export function setPickupReadyListener(fn: ReadyListener | null): void {
  readyListener = fn;
}

// ------------------------------------------------------------------ partners

export interface PartnerInput {
  name?: string;
  phone?: string | null;
  address?: string | null;
  lat?: number | null;
  lng?: number | null;
  prep_time_min?: number;
  active?: boolean;
  commission_pct?: number | null;
}

function cleanPhone(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined || String(raw).trim() === '') return null;
  const phone = normalizePhoneDigits(String(raw));
  if (phone.length < 8 || phone.length > 15) throw new StoreError('El teléfono del aliado no es válido: escríbelo con indicativo de país.');
  return phone;
}

export const partnersModel = {
  list(storeId: number): Partner[] {
    return db.prepare('SELECT * FROM delivery_partners WHERE store_id = ? ORDER BY active DESC, name COLLATE NOCASE').all(storeId) as Partner[];
  },
  get(storeId: number, id: number): Partner | undefined {
    return db.prepare('SELECT * FROM delivery_partners WHERE store_id = ? AND id = ?').get(storeId, id) as Partner | undefined;
  },
  byPhone(storeId: number, phone: string): Partner | undefined {
    return db.prepare('SELECT * FROM delivery_partners WHERE store_id = ? AND phone = ? AND active = 1').get(storeId, phone) as Partner | undefined;
  },
  create(storeId: number, input: PartnerInput): Partner {
    const name = (input.name ?? '').trim().slice(0, 80);
    if (!name) throw new StoreError('Escribe el nombre del aliado.');
    const id = Number(
      db.prepare('INSERT INTO delivery_partners (store_id, name, created_at) VALUES (?, ?, ?)').run(storeId, name, nowLocal()).lastInsertRowid,
    );
    this.update(storeId, id, { ...input, name });
    return this.get(storeId, id)!;
  },
  update(storeId: number, id: number, input: PartnerInput): Partner {
    const current = this.get(storeId, id);
    if (!current) throw new StoreError('Ese aliado no existe.');
    const lat = input.lat === undefined ? current.lat : input.lat;
    const lng = input.lng === undefined ? current.lng : input.lng;
    if ((lat === null) !== (lng === null) || (lat !== null && lng !== null && !validCoords(lat, lng))) throw new StoreError('Las coordenadas del aliado no son válidas.');
    const prep = input.prep_time_min === undefined ? current.prep_time_min : Math.round(input.prep_time_min);
    if (!Number.isFinite(prep) || prep < 0 || prep > 240) throw new StoreError('El tiempo de preparación debe estar entre 0 y 240 minutos.');
    const commission = input.commission_pct === undefined ? current.commission_pct : input.commission_pct;
    if (commission !== null && (!Number.isFinite(commission) || commission < 0 || commission > 100)) throw new StoreError('La comisión debe estar entre 0 y 100.');
    const name = input.name === undefined ? current.name : input.name.trim().slice(0, 80);
    if (!name) throw new StoreError('Escribe el nombre del aliado.');
    const phone = input.phone === undefined ? current.phone : cleanPhone(input.phone);
    if (phone && phone !== current.phone) {
      if (storeSession(storeId).ownPhone() === phone) throw new StoreError('Ese es el número del propio negocio: usa el del aliado.');
    }
    const address = input.address === undefined ? current.address : (input.address ?? '').trim().slice(0, 200) || null;
    const active = input.active === undefined ? current.active : input.active ? 1 : 0;
    db.prepare(
      'UPDATE delivery_partners SET name = ?, phone = ?, address = ?, lat = ?, lng = ?, prep_time_min = ?, active = ?, commission_pct = ? WHERE store_id = ? AND id = ?',
    ).run(name, phone, address, lat, lng, prep, active, commission, storeId, id);
    return this.get(storeId, id)!;
  },
  remove(storeId: number, id: number): void {
    const open = db
      .prepare(
        `SELECT COUNT(*) AS n FROM store_order_pickups k JOIN store_orders o ON o.id = k.order_id
         WHERE k.partner_id = ? AND o.store_id = ? AND o.status IN ('pending', 'confirmed', 'shipped') AND k.status != 'picked_up'`,
      )
      .get(id, storeId) as { n: number };
    if (open.n) throw new StoreError('Ese aliado tiene pedidos en curso: desactívalo en vez de borrarlo.');
    db.prepare('DELETE FROM delivery_partners WHERE store_id = ? AND id = ?').run(storeId, id);
  },
};

// ------------------------------------------------------------------ items -> partners

/** partner_id of each item of an order: the product's own, else its category's, else null. */
export function itemPartners(orderId: number): { itemId: number; name: string; quantity: number; notes: string | null; partnerId: number | null }[] {
  return db
    .prepare(
      `SELECT i.id AS itemId, i.name AS name, i.quantity AS quantity, i.notes AS notes,
              COALESCE(p.partner_id, c.partner_id) AS partnerId
       FROM store_order_items i
       LEFT JOIN store_products p ON p.id = i.product_id
       LEFT JOIN store_categories c ON c.id = p.category_id
       WHERE i.order_id = ? ORDER BY i.id`,
    )
    .all(orderId) as { itemId: number; name: string; quantity: number; notes: string | null; partnerId: number | null }[];
}

export function partnersOfOrder(storeId: number, orderId: number): Partner[] {
  const ids = [...new Set(itemPartners(orderId).map((i) => i.partnerId).filter((v): v is number => v !== null))];
  return ids.map((id) => partnersModel.get(storeId, id)).filter((p): p is Partner => !!p);
}

// ------------------------------------------------------------------ fee and time

const roundTo100 = (n: number) => Math.round(n / 100) * 100;

/** Km from the farthest partner (with coordinates) to the pin; null when it cannot be measured. */
export function farthestPartnerKm(partners: Pick<Partner, 'lat' | 'lng'>[], lat: number | null, lng: number | null): number | null {
  if (lat === null || lng === null) return null;
  const kms = partners.filter((p) => p.lat !== null && p.lng !== null).map((p) => haversineKm(p.lat!, p.lng!, lat, lng));
  return kms.length ? Math.max(...kms) : null;
}

/**
 * Delivery fee of an order: the fixed fee, plus delivery_per_km x km (farthest partner -> pin) when
 * the company charges by distance and the distance is known; otherwise the fixed fee / zone fee.
 * "Domicilio gratis desde" still applies.
 */
export function orderDeliveryFee(store: Store, order: Pick<StoreOrder, 'id' | 'lat' | 'lng'>, subtotal: number): number {
  const base = deliveryFeeFor(store, subtotal);
  if (base === 0 && store.free_delivery_from !== null && subtotal >= store.free_delivery_from) return 0;
  if (!store.delivery_per_km || store.delivery_per_km <= 0) return base;
  const km = farthestPartnerKm(partnersOfOrder(store.id, order.id), order.lat, order.lng);
  if (km === null) return base;
  return roundTo100(store.delivery_fee + store.delivery_per_km * km);
}

/** Estimated minutes to the door: slowest partner's prep + the route (avg_stop_min per stop + travel at ~20 km/h). */
export function orderEtaMin(store: Store, order: Pick<StoreOrder, 'id' | 'lat' | 'lng'>): number | null {
  const partners = partnersOfOrder(store.id, order.id);
  if (!partners.length) return null;
  const prep = Math.max(...partners.map((p) => p.prep_time_min));
  const km = farthestPartnerKm(partners, order.lat, order.lng);
  const travel = km === null ? 15 : Math.round((km / 20) * 60);
  return prep + travel + partners.length * Math.max(1, store.avg_stop_min ?? 3);
}

/** One line for the customer's summary; empty for orders without partners. */
export function etaLine(store: Store, order: Pick<StoreOrder, 'id' | 'lat' | 'lng' | 'delivery_type'>): string {
  if (order.delivery_type !== 'delivery') return '';
  const eta = orderEtaMin(store, order);
  return eta === null ? '' : `\nTiempo estimado: ~${eta} min.`;
}

// ------------------------------------------------------------------ pickups

export const pickupsModel = {
  ofOrder(orderId: number): PickupView[] {
    return db
      .prepare(
        `SELECT k.*, p.name AS partner_name, p.address AS partner_address, p.lat AS partner_lat, p.lng AS partner_lng, p.phone AS partner_phone
         FROM store_order_pickups k JOIN delivery_partners p ON p.id = k.partner_id WHERE k.order_id = ? ORDER BY k.id`,
      )
      .all(orderId) as PickupView[];
  },
  ofOrders(orderIds: number[]): PickupView[] {
    if (!orderIds.length) return [];
    return db
      .prepare(
        `SELECT k.*, p.name AS partner_name, p.address AS partner_address, p.lat AS partner_lat, p.lng AS partner_lng, p.phone AS partner_phone
         FROM store_order_pickups k JOIN delivery_partners p ON p.id = k.partner_id WHERE k.order_id IN (${orderIds.map(() => '?').join(',')}) ORDER BY k.id`,
      )
      .all(...orderIds) as PickupView[];
  },
  get(id: number): Pickup | undefined {
    return db.prepare('SELECT * FROM store_order_pickups WHERE id = ?').get(id) as Pickup | undefined;
  },
  byNotice(waId: string): Pickup | undefined {
    return db.prepare('SELECT * FROM store_order_pickups WHERE notice_wa_id = ?').get(waId) as Pickup | undefined;
  },
  /** Open pickups of a partner (the order is confirmed and the partner has not handed it over yet). */
  pendingOfPartner(partnerId: number): (Pickup & { number: number | null; order_store_id: number })[] {
    return db
      .prepare(
        `SELECT k.*, o.number AS number, o.store_id AS order_store_id FROM store_order_pickups k JOIN store_orders o ON o.id = k.order_id
         WHERE k.partner_id = ? AND k.status = 'pending' AND o.status = 'confirmed' ORDER BY k.id`,
      )
      .all(partnerId) as (Pickup & { number: number | null; order_store_id: number })[];
  },
};

/** The ready time of the order (all its pickups ready) or null when something is still being prepared. */
export function pickupsReadyAt(orderId: number): string | null {
  const ks = pickupsModel.ofOrder(orderId);
  if (!ks.length || ks.some((k) => k.status === 'pending')) return null;
  return ks.map((k) => k.ready_at ?? '').sort().pop() || null;
}

function partnerNotice(order: StoreOrder, partner: Partner, lines: string[]): string {
  return (
    `🛍️ *Nuevo pedido ${orderLabel(order)} para ${partner.name}*\n${lines.map((l) => `• ${l}`).join('\n')}\n\n` +
    `Cuando esté listo para que lo recoja el repartidor, reacciona con 👍 a este mensaje o responde *listo*.`
  );
}

/**
 * Splits a confirmed order into pickups (one per partner involved) and tells each partner by
 * WhatsApp. Idempotent. Returns the pickups created (empty = the order has no partners).
 */
export async function createPickupsAndNotify(store: Store, order: StoreOrder): Promise<PickupView[]> {
  const items = itemPartners(order.id);
  const byPartner = new Map<number, string[]>();
  for (const it of items) {
    if (it.partnerId === null) continue;
    const list = byPartner.get(it.partnerId) ?? [];
    list.push(`${it.quantity} x ${it.name}${it.notes ? ` (${it.notes})` : ''}`);
    byPartner.set(it.partnerId, list);
  }
  const now = nowLocal();
  for (const [partnerId, lines] of byPartner) {
    const partner = partnersModel.get(store.id, partnerId);
    if (!partner) continue;
    const inserted = db.prepare('INSERT OR IGNORE INTO store_order_pickups (order_id, partner_id, created_at) VALUES (?, ?, ?)').run(order.id, partnerId, now);
    if (!inserted.changes) continue;
    const pickupId = Number(inserted.lastInsertRowid);
    if (!partner.phone) {
      storeOrdersModel.addEvent(order.id, 'partner_no_whatsapp', `${partner.name}: márcalo listo desde el panel.`, null);
      continue;
    }
    try {
      const waId = await sender(store, partner.phone, partnerNotice(order, partner, lines));
      if (waId) db.prepare('UPDATE store_order_pickups SET notice_wa_id = ? WHERE id = ?').run(waId, pickupId);
      else storeOrdersModel.addEvent(order.id, 'partner_not_notified', `No pudimos avisar a ${partner.name}.`, null);
    } catch (err) {
      console.error('[PARTNER] Could not message partner #%d of store #%d:', partner.id, store.id, (err as Error).message);
    }
  }
  return pickupsModel.ofOrder(order.id);
}

/** Marks a pickup as ready (idempotent). Tells the business when the whole order is ready. */
export async function markPickupReady(storeId: number, pickupId: number, actorId: number | null = null): Promise<PickupView> {
  const pickup = pickupsModel.get(pickupId);
  const order = pickup ? storeOrdersModel.get(storeId, pickup.order_id) : undefined;
  if (!pickup || !order) throw new StoreError('Esa recogida no existe.');
  if (order.status !== 'confirmed') throw new StoreError(`El pedido ${orderLabel(order)} ya no está en preparación.`);
  if (pickup.status === 'pending') {
    db.prepare("UPDATE store_order_pickups SET status = 'ready', ready_at = ? WHERE id = ?").run(nowLocal(), pickupId);
    const partner = partnersModel.get(storeId, pickup.partner_id);
    storeOrdersModel.addEvent(order.id, 'pickup_ready', partner?.name ?? null, actorId);
    const own = storesModel.get(storeId);
    if (own && readyListener) await readyListener(own, order.id, partner?.name ?? 'El aliado').catch(() => undefined);
    if (!pickupsModel.ofOrder(order.id).some((k) => k.status === 'pending')) {
      const store = storesModel.get(storeId);
      if (store) await notifyMembers(store, `📦 El pedido ${orderLabel(order)} ya está listo en todos los aliados: puede salir.`).catch(() => undefined);
    }
  }
  return pickupsModel.ofOrder(order.id).find((k) => k.id === pickupId)!;
}

/** Marks every pickup of an order ready (used by the generic "pedido listo" button). */
export function markAllPickupsReady(orderId: number): void {
  db.prepare("UPDATE store_order_pickups SET status = 'ready', ready_at = ? WHERE order_id = ? AND status = 'pending'").run(nowLocal(), orderId);
}

export function markPickupPickedUp(pickupId: number): void {
  db.prepare("UPDATE store_order_pickups SET status = 'picked_up', picked_up_at = ?, ready_at = COALESCE(ready_at, ?) WHERE id = ? AND status != 'picked_up'").run(nowLocal(), nowLocal(), pickupId);
}

// ------------------------------------------------------------------ partner replies

/** A 👍 on the notice a partner received marks that pickup ready. True when the reaction was one. */
export async function handlePartnerReaction(store: Store, targetWaId: string, positive: boolean): Promise<boolean> {
  const pickup = pickupsModel.byNotice(targetWaId);
  if (!pickup) return false;
  if (positive) await markPickupReady(store.id, pickup.id).catch(() => undefined);
  return true;
}

export function partnerOfChat(storeId: number, phoneDigits: string): Partner | null {
  return partnersModel.byPhone(storeId, normalizePhoneDigits(phoneDigits)) ?? null;
}

const READY_RE = /^(?:ya\s+)?(?:est[aá]\s+)?(?:listo|lista)(?:\s+el)?\s*(?:pedido\s*)?#?(\d+)?[\s.!]*$/i;

/**
 * Text from a partner. "listo" (optionally with the order number) marks the pickup ready; with
 * several open pickups and no number it asks which. No LLM involved. Returns the reply.
 */
export async function receivePartnerMessage(store: Store, partner: Partner, text: string): Promise<string> {
  const open = pickupsModel.pendingOfPartner(partner.id);
  const m = text.trim().match(READY_RE);
  if (!m) {
    return open.length
      ? `Tienes ${open.length} pedido(s) por preparar: ${open.map((k) => `#${k.number ?? k.order_id}`).join(', ')}. Responde *listo* cuando estén, o *listo 12* con el número.`
      : 'No tienes pedidos pendientes por ahora. Te avisamos por aquí cuando llegue uno.';
  }
  if (!open.length) return 'No tienes pedidos pendientes por preparar.';
  let target = open;
  if (m[1]) {
    target = open.filter((k) => (k.number ?? k.order_id) === Number(m[1]));
    if (!target.length) return `No encuentro el pedido #${m[1]} entre tus pendientes: ${open.map((k) => `#${k.number ?? k.order_id}`).join(', ')}.`;
  } else if (open.length > 1) {
    return `Tienes varios pedidos pendientes (${open.map((k) => `#${k.number ?? k.order_id}`).join(', ')}). Dime cuál está listo, por ejemplo: *listo ${open[0].number ?? open[0].order_id}*.`;
  }
  for (const k of target) await markPickupReady(store.id, k.id);
  return `✅ Listo, avisamos al repartidor del pedido ${target.map((k) => `#${k.number ?? k.order_id}`).join(', ')}. ¡Gracias!`;
}

export async function tellPartner(store: Store, partner: Partner, text: string): Promise<void> {
  if (!partner.phone) return;
  try {
    await sender(store, partner.phone, text);
  } catch (err) {
    console.error('[PARTNER] Could not reply to partner #%d:', partner.id, (err as Error).message);
  }
}

// ------------------------------------------------------------------ shelf life

/**
 * Start of the perishable clock of an order: pickups readiness when it has partners, else the
 * order's own ready_at (falling back to its confirmation). Used by batching and the courier.
 */
export function pickupReadyFor(orderId: number, partnerId: number | null): string | null {
  if (partnerId === null) return null;
  const k = db.prepare('SELECT ready_at FROM store_order_pickups WHERE order_id = ? AND partner_id = ?').get(orderId, partnerId) as { ready_at: string | null } | undefined;
  return k?.ready_at ?? null;
}

