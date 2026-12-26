import { NOTIFICATION_EVENT_KEYS } from '../../database/schema/store-notifications.schema.js';

/**
 * Pure data and text helpers of the customer notices (no database, no WhatsApp): the events, their
 * default texts in Spanish, the variables a business may use and the safe renderer.
 */
export type NotificationEvent = (typeof NOTIFICATION_EVENT_KEYS)[number];
export const NOTIFICATION_EVENTS: readonly NotificationEvent[] = NOTIFICATION_EVENT_KEYS;

export interface NotificationEventInfo {
  event: NotificationEvent;
  label: string;
  /** When it is sent, in plain words. */
  when: string;
  body: string;
}

export const NOTIFICATION_INFO: NotificationEventInfo[] = [
  { event: 'order_received', label: 'Pedido recibido', when: 'Apenas el cliente confirma su pedido.', body: '🧾 ¡Recibimos tu pedido {pedido}, {cliente}! Total: {total}. En un momento lo revisamos y te confirmamos.' },
  { event: 'payment_received', label: 'Comprobante recibido', when: 'Cuando el cliente envía la foto del comprobante.', body: '💳 Recibimos tu comprobante del pedido {pedido}. Lo estamos revisando, te avisamos apenas esté validado.' },
  { event: 'payment_approved', label: 'Pago aprobado', when: 'Cuando el negocio valida el pago.', body: '✅ ¡Tu pago del pedido {pedido} fue validado! Gracias, {cliente}.' },
  { event: 'payment_rejected', label: 'Pago rechazado', when: 'Cuando el negocio no puede validar el comprobante.', body: '⚠️ No pudimos validar el comprobante de tu pedido {pedido}. {motivo}\n\n¿Nos envías de nuevo la foto del comprobante de la transferencia?' },
  { event: 'preparing', label: 'Pedido confirmado y en preparación', when: 'Cuando el negocio confirma el pedido.', body: '✅ *¡Tu pedido {pedido} ha sido confirmado!* Ya lo estamos preparando. {tiempo}' },
  { event: 'ready', label: 'Pedido listo', when: 'Cuando sale de cocina o, si es para recoger, está listo en el local.', body: '🍽️ *¡Tu pedido {pedido} está listo!* Si es para recoger, te esperamos en {negocio}; si es a domicilio, ya sale hacia ti.' },
  { event: 'courier_assigned', label: 'Repartidor asignado', when: 'Cuando un repartidor acepta llevar el pedido.', body: '🛵 {repartidor} será quien lleve tu pedido {pedido}.' },
  { event: 'on_the_way', label: 'Pedido en camino', when: 'Cuando el pedido sale hacia la dirección del cliente.', body: '🛵 *¡Tu pedido {pedido} va en camino!* {tiempo}' },
  { event: 'delivered', label: 'Pedido entregado', when: 'Cuando el pedido se marca como entregado.', body: '🎉 Pedido {pedido} entregado. ¡Gracias por comprar en {negocio}!' },
  { event: 'thanks', label: 'Agradecimiento', when: 'Un rato después de la entrega.', body: '🙏 {cliente}, gracias por tu pedido en {negocio}. ¿Todo salió bien? Si quieres pedir de nuevo, mira la carta aquí: {enlace_carta}' },
  { event: 'cancelled', label: 'Pedido cancelado', when: 'Cuando el pedido se cancela o se rechaza.', body: '❌ Tu pedido {pedido} fue cancelado. {motivo}\n\nCualquier duda, escríbenos por aquí.' },
];

export const DEFAULT_THANKS_DELAY_MIN = 30;

export function isNotificationEvent(v: unknown): v is NotificationEvent {
  return typeof v === 'string' && (NOTIFICATION_EVENT_KEYS as readonly string[]).includes(v);
}

export const defaultBody = (event: NotificationEvent): string => NOTIFICATION_INFO.find((i) => i.event === event)!.body;

export interface NotificationVariable {
  key: string;
  label: string;
  example: string;
}

export const NOTIFICATION_VARIABLES: NotificationVariable[] = [
  { key: 'cliente', label: 'Nombre del cliente', example: 'Laura' },
  { key: 'pedido', label: 'Número del pedido', example: '#42' },
  { key: 'total', label: 'Total', example: '$ 58.000' },
  { key: 'negocio', label: 'Nombre del negocio', example: 'Brasa Burger' },
  { key: 'tiempo', label: 'Tiempo estimado', example: 'Tiempo estimado: ~35 min.' },
  { key: 'repartidor', label: 'Nombre del repartidor', example: 'Carlos' },
  { key: 'enlace_carta', label: 'Enlace de la carta', example: 'https://canix.cania.app/carta/brasa-burger' },
  { key: 'motivo', label: 'Motivo (si lo hay)', example: 'Motivo: se agotó un producto.' },
];

export const SAMPLE_VARIABLES: Record<string, string> = Object.fromEntries(NOTIFICATION_VARIABLES.map((v) => [v.key, v.example]));

export const MAX_TEMPLATE_LENGTH = 1000;

/**
 * Replaces {variable} with its value. An unknown variable (or one without value) becomes empty:
 * nothing is evaluated. The result has no trailing spaces and no more than one blank line in a row.
 */
export function renderTemplate(body: string, vars: Record<string, string | number | null | undefined>): string {
  const filled = body.replace(/\{([a-z_]{1,30})\}/gi, (_m, key: string) => {
    const v = Object.prototype.hasOwnProperty.call(vars, key.toLowerCase()) ? vars[key.toLowerCase()] : '';
    return v === null || v === undefined ? '' : String(v);
  });
  return filled
    .split('\n')
    .map((l) => l.replace(/[ \t]+$/g, '').replace(/ {2,}/g, ' '))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
