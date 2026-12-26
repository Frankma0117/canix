import { db } from '../../database/connection.js';
import { PlanLimitError } from '../permissions/plan.service.js';
import { limitMessage } from '../permissions/plans.js';
import { storeCap, storePlanLimits, storeUsageOf, upgradeLine } from '../permissions/store-plan.service.js';
import { storeCustomersModel, storeOrdersModel, storesModel } from '../../models/store.model.js';
import { addMinutes, nowLocal } from '../../shared/utils/datetime.js';
import { money } from './store-pricing.js';
import { etaLine } from './store-partners.service.js';
import { publicMenuUrl } from './store-public-menu.js';
import { sendToCustomer } from './store-outbox.js';
import {
  DEFAULT_THANKS_DELAY_MIN,
  MAX_TEMPLATE_LENGTH,
  NOTIFICATION_EVENTS,
  NOTIFICATION_INFO,
  NOTIFICATION_VARIABLES,
  SAMPLE_VARIABLES,
  defaultBody,
  isNotificationEvent,
  renderTemplate,
  type NotificationEvent,
} from './store-notifications-defaults.js';
import type { Store, StoreCustomer, StoreOrder } from '../../entities/index.js';

/**
 * Notices to the customer after each event of an order, written by the business (or the defaults).
 *
 * `notifyCustomer` renders the template and sends it through the store's WhatsApp number. It never
 * throws and sends each event once per order (store_notification_log). A business that has the
 * event switched off gets `'disabled'`: the caller then keeps whatever fixed message it sent before.
 */
export type NotifyResult = 'sent' | 'disabled' | 'duplicate' | 'failed';

interface TemplateRow {
  store_id: number;
  event: string;
  enabled: number;
  body: string;
  delay_min: number | null;
}

const orderNumber = (o: Pick<StoreOrder, 'number' | 'id'>) => `#${o.number ?? o.id}`;

function rowOf(storeId: number, event: NotificationEvent): TemplateRow | undefined {
  return db.prepare('SELECT * FROM store_notification_templates WHERE store_id = ? AND event = ?').get(storeId, event) as TemplateRow | undefined;
}

/** Without a row the event is on with its default text (businesses created after the feature). */
export function templateOf(storeId: number, event: NotificationEvent): { enabled: boolean; body: string; delayMin: number } {
  const row = rowOf(storeId, event);
  return { enabled: row ? row.enabled === 1 : true, body: row?.body.trim() ? row.body : defaultBody(event), delayMin: row?.delay_min ?? DEFAULT_THANKS_DELAY_MIN };
}

export interface NotifyExtra {
  reason?: string | null;
  courierName?: string | null;
  /** Makes the event repeatable for the same order (e.g. the receipt image of a second try). */
  variant?: string | null;
  /** A line added after the rendered text (e.g. what the customer pays in cash). */
  append?: string | null;
}

export function variablesOf(store: Store, order: StoreOrder, customer: StoreCustomer, extra: NotifyExtra = {}): Record<string, string> {
  let link = '';
  try {
    link = publicMenuUrl(store);
  } catch {
    link = '';
  }
  return {
    cliente: order.recipient_name ?? customer.name ?? 'cliente',
    pedido: orderNumber(order),
    total: money(order.total),
    negocio: store.name,
    tiempo: etaLine(store, order).trim(),
    repartidor: extra.courierName ?? '',
    enlace_carta: link,
    motivo: extra.reason ? `Motivo: ${extra.reason}` : '',
  };
}

export async function notifyCustomer(storeId: number, orderId: number, event: NotificationEvent, extra: NotifyExtra = {}): Promise<NotifyResult> {
  let reserved: string | null = null;
  try {
    const store = storesModel.get(storeId);
    const order = storeOrdersModel.get(storeId, orderId);
    if (!store || !order || store.kind === 'services' || order.status === 'draft') return 'disabled';
    const tpl = templateOf(storeId, event);
    if (!tpl.enabled) return 'disabled';
    const customer = storeCustomersModel.get(storeId, order.customer_id);
    if (!customer) return 'failed';
    const key = extra.variant ? `${event}:${extra.variant}` : event;
    if (db.prepare('INSERT OR IGNORE INTO store_notification_log (order_id, event, sent_at) VALUES (?, ?, ?)').run(orderId, key, nowLocal()).changes === 0) return 'duplicate';
    reserved = key;
    const text = [renderTemplate(tpl.body, variablesOf(store, order, customer, extra)), extra.append?.trim()].filter(Boolean).join('\n');
    if (!text) return 'failed';
    await sendToCustomer(customer, { role: 'system', text });
    return 'sent';
  } catch (err) {
    if (reserved) db.prepare('DELETE FROM store_notification_log WHERE order_id = ? AND event = ?').run(orderId, reserved);
    console.error('[STORE] Notice "%s" of order #%d failed:', event, orderId, (err as Error).message);
    return 'failed';
  }
}

/**
 * Sends the notice or, when the business has it off, the fixed text this event used before.
 * Nothing is sent twice: a duplicate stays quiet.
 */
export async function notifyOrLegacy(storeId: number, orderId: number, event: NotificationEvent, extra: NotifyExtra, legacy: () => Promise<unknown>): Promise<void> {
  const result = await notifyCustomer(storeId, orderId, event, extra);
  if (result === 'disabled') await legacy();
}

// ------------------------------------------------------------------ settings (panel)

export interface NotificationSetting {
  event: NotificationEvent;
  label: string;
  when: string;
  enabled: boolean;
  body: string;
  defaultBody: string;
  custom: boolean;
  delayMin: number | null;
}

export function listNotificationSettings(storeId: number): { events: NotificationSetting[]; variables: typeof NOTIFICATION_VARIABLES } {
  const events = NOTIFICATION_INFO.map((info) => {
    const row = rowOf(storeId, info.event);
    const custom = !!row?.body.trim();
    return {
      event: info.event,
      label: info.label,
      when: info.when,
      enabled: row ? row.enabled === 1 : true,
      body: custom ? row!.body : info.body,
      defaultBody: info.body,
      custom,
      delayMin: info.event === 'thanks' ? (row?.delay_min ?? DEFAULT_THANKS_DELAY_MIN) : null,
    };
  });
  return { events, variables: NOTIFICATION_VARIABLES };
}

export class NotificationInputError extends Error {}

export function saveNotificationSettings(storeId: number, input: unknown): void {
  const list = (input as { events?: unknown })?.events;
  if (!Array.isArray(list)) throw new NotificationInputError('Falta la lista de avisos.');
  const now = nowLocal();
  const customBefore = storeUsageOf(storeId, 'notices');
  db.transaction(() => {
    for (const item of list as Record<string, unknown>[]) {
      if (!isNotificationEvent(item?.event)) throw new NotificationInputError('Aviso desconocido.');
      const event = item.event;
      const prev = rowOf(storeId, event);
      const enabled = item.enabled === undefined ? (prev ? prev.enabled : 1) : item.enabled === true || item.enabled === 1 ? 1 : 0;
      let body = prev?.body ?? '';
      if (item.body !== undefined) {
        if (typeof item.body !== 'string') throw new NotificationInputError('El texto no es válido.');
        body = item.body.trim().slice(0, MAX_TEMPLATE_LENGTH + 1);
        if (body.length > MAX_TEMPLATE_LENGTH) throw new NotificationInputError(`El texto de "${event}" pasa de ${MAX_TEMPLATE_LENGTH} caracteres.`);
        if (body === defaultBody(event)) body = '';
      }
      let delay = prev?.delay_min ?? null;
      if (event === 'thanks' && item.delayMin !== undefined && item.delayMin !== null) {
        const n = Number(item.delayMin);
        if (!Number.isInteger(n) || n < 1 || n > 1440) throw new NotificationInputError('Los minutos del agradecimiento van de 1 a 1440.');
        delay = n;
      }
      db.prepare(
        `INSERT INTO store_notification_templates (store_id, event, enabled, body, delay_min, updated_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(store_id, event) DO UPDATE SET enabled = excluded.enabled, body = excluded.body, delay_min = excluded.delay_min, updated_at = excluded.updated_at`,
      ).run(storeId, event, enabled, body, delay, now);
    }
    // Plan cap on custom notices: only blocks when this save adds more than the plan allows.
    const customAfter = storeUsageOf(storeId, 'notices');
    const cap = storeCap(storeId, 'notices');
    if (cap !== null && customAfter > cap && customAfter > customBefore) {
      throw new PlanLimitError(limitMessage(storePlanLimits(storeId)!.plan, 'notices', cap) + upgradeLine());
    }
  })();
}

export function previewNotification(body: unknown): string {
  if (typeof body !== 'string') throw new NotificationInputError('Escribe el texto del aviso.');
  return renderTemplate(body.slice(0, MAX_TEMPLATE_LENGTH), SAMPLE_VARIABLES);
}

// ------------------------------------------------------------------ "thanks" after delivery

/** Sends the thanks notice to orders delivered at least `delay` minutes ago (within the last day). Returns how many. */
export async function sweepThanks(now: string = nowLocal()): Promise<number> {
  const rows = db
    .prepare(`SELECT id, store_id, delivered_at FROM store_orders WHERE status = 'delivered' AND delivered_at IS NOT NULL AND delivered_at > ? AND delivered_at <= ?`)
    .all(addMinutes(now, -24 * 60), now) as { id: number; store_id: number; delivered_at: string }[];
  let sent = 0;
  for (const r of rows) {
    const tpl = templateOf(r.store_id, 'thanks');
    if (!tpl.enabled || addMinutes(r.delivered_at, tpl.delayMin) > now) continue;
    if ((await notifyCustomer(r.store_id, r.id, 'thanks')) === 'sent') sent++;
  }
  return sent;
}

export const ALL_NOTIFICATION_EVENTS = NOTIFICATION_EVENTS;
