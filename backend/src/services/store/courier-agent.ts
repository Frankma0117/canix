import type OpenAI from 'openai';
import { getAiClient } from '../../agent/llm-provider.js';
import { env } from '../../config/env.js';
import type { IncomingLocation } from '../../channels/whatsapp/wa-manager.js';
import { db } from '../../database/connection.js';
import { aiUsageModel } from '../../models/ai-usage.model.js';
import { storesModel } from '../../models/store.model.js';
import { nowLocal } from '../../shared/utils/datetime.js';
import type { Store } from '../../entities/index.js';
import { normText } from './store-addresses.service.js';
import {
  acceptAssignment,
  assignmentsModel,
  courierPlacesModel,
  declineAssignment,
  deliver,
  idsOf,
  pickUp,
  placesNear,
  routeText,
  savePlace,
  setAvailability,
  stopsOf,
  tell,
  type Courier,
} from './courier.service.js';
import { StoreError } from './store-orders.service.js';

/**
 * The short assistant a courier talks to from their own phone, on the store's WhatsApp number.
 * Same LLM client as the store assistant but its own tools: a courier is never a customer and
 * only ever touches their own assignments.
 */

const MAX_ITERATIONS = 5;
const TURN_BUDGET_MS = 60_000;
const MODEL_CALL_MAX_MS = 30_000;
const HISTORY = 12;
const LOCATION_TTL_MS = 30 * 60_000;

interface CourierState {
  history: { role: 'user' | 'assistant'; content: string }[];
  location: (IncomingLocation & { at: number }) | null;
}
const states = new Map<number, CourierState>();
const stateOf = (courierId: number): CourierState => {
  let s = states.get(courierId);
  if (!s) states.set(courierId, (s = { history: [], location: null }));
  return s;
};
const freshLocation = (s: CourierState): CourierState['location'] => (s.location && Date.now() - s.location.at < LOCATION_TTL_MS ? s.location : null);

const fn = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []): OpenAI.Chat.Completions.ChatCompletionTool => ({
  type: 'function',
  function: { name, description, parameters: { type: 'object', properties, required } },
});

const TOOLS: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  fn('set_availability', 'Marca al repartidor como disponible (recibirá lotes) o no disponible.', { available: { type: 'boolean' } }, ['available']),
  fn('my_deliveries', 'Muestra los lotes y entregas actuales del repartidor, con paradas, direcciones, mapa y efectivo por cobrar.', {}),
  fn('answer_assignment', 'Acepta o rechaza el lote que se le ofreció (equivale a 👍 / 👎).', { accept: { type: 'boolean' } }, ['accept']),
  fn(
    'mark_picked_up',
    'El repartidor recogió los pedidos en el negocio (avisa a los clientes que van en camino). Sin order_numbers recoge todos los pendientes de su lote. Si el lote tiene recogidas en varios aliados, usa partner con el nombre del lugar donde recogió; el pedido sale solo cuando recogió en todos.',
    { order_numbers: { type: 'array', items: { type: 'string' }, description: 'Números de pedido, opcional' }, partner: { type: 'string', description: 'Nombre del aliado donde recogió (empresas de domicilios); opcional' } },
  ),
  fn(
    'mark_delivered',
    'El repartidor entregó un pedido (avisa al cliente). Opcionalmente una nota o comprobante en texto.',
    { order_number: { type: 'string', description: 'Número del pedido; opcional si solo queda uno pendiente' }, note: { type: 'string' } },
  ),
  fn(
    'save_place',
    'Guarda un lugar del repartidor (parqueadero, punto de encuentro…) con un nombre corto. Usa la última ubicación que compartió; si no hay, pídesela.',
    { name: { type: 'string', description: 'Nombre corto, p. ej. "Parqueadero Sur"' }, note: { type: 'string' } },
    ['name'],
  ),
  fn(
    'places_near',
    'Lugares guardados y direcciones de entrega cercanas a un punto, con distancia y enlace al mapa. Sin "near" usa la última ubicación compartida.',
    { near: { type: 'string', description: 'Dirección o nombre de un lugar guardado; opcional si compartió ubicación' }, count: { type: 'integer' } },
  ),
];

function systemPrompt(store: Store, courier: Courier): string {
  const s = stateOf(courier.id);
  const loc = freshLocation(s);
  return [
    `Eres el asistente de reparto de "${store.name}". Hablas con ${courier.name}, repartidor del negocio, por WhatsApp. Español colombiano, muy breve (1 a 3 líneas), tono cordial y directo.`,
    `Qué puede hacer: ponerse disponible / no disponible, ver sus entregas, aceptar o rechazar un lote, marcar "recogí" y "entregué" cada pedido, guardar lugares y ver lugares cercanos.`,
    `Estado actual: ${courier.status === 'available' ? 'disponible' : courier.status === 'busy' ? 'con lote' : 'no disponible'}.`,
    loc ? `Compartió una ubicación hace poco (${loc.lat}, ${loc.lng}${loc.name ? `, "${loc.name}"` : ''}). Si pide guardar "este lugar" y no dio nombre, pregúntale cómo llamarlo (una sola pregunta); si ya lo dio, llama save_place.` : 'No hay ubicación reciente.',
    `Reglas: usa SIEMPRE las herramientas para actuar; nunca afirmes que algo quedó hecho si no llamaste la herramienta. No inventes pedidos, clientes ni direcciones. No hables de ventas, precios ni de temas fuera del reparto: redirige amable. Hora actual: ${nowLocal()}.`,
  ].join('\n');
}

interface Ctx {
  store: Store;
  courier: Courier;
}

const currentAssignment = (courier: Courier) => assignmentsModel.activeOfCourier(courier.id).find((a) => a.status !== 'queued');

function resolveOrder(ctx: Ctx, number: unknown): { assignmentId: number; orderId: number } {
  const a = currentAssignment(ctx.courier);
  if (!a) throw new StoreError('No tienes ningún lote activo.');
  const stops = stopsOf(ctx.store.id, idsOf(a));
  const want = typeof number === 'string' || typeof number === 'number' ? String(number).replace(/[^\d]/g, '') : '';
  if (want) {
    const hit = stops.find((s) => String(s.number ?? s.orderId) === want || String(s.orderId) === want);
    if (!hit) throw new StoreError(`El pedido ${want} no está en tu lote.`);
    return { assignmentId: a.id, orderId: hit.orderId };
  }
  const pending = stops.filter((s) => s.status === 'shipped' || s.status === 'confirmed');
  const shipped = pending.filter((s) => s.status === 'shipped');
  const pool = shipped.length ? shipped : pending;
  if (pool.length !== 1) throw new StoreError(`Dime cuál pedido: ${pool.map((s) => s.label).join(', ') || 'no hay pendientes'}.`);
  return { assignmentId: a.id, orderId: pool[0].orderId };
}

/** Center for "lugares cerca de ...": last shared location, or text matched against saved places / known addresses. */
function centerFor(ctx: Ctx, near: unknown): { lat: number; lng: number; label: string } | null {
  const text = typeof near === 'string' ? near.trim() : '';
  if (!text) {
    const loc = freshLocation(stateOf(ctx.courier.id));
    return loc ? { lat: loc.lat, lng: loc.lng, label: loc.name ?? 'tu ubicación' } : null;
  }
  const want = normText(text);
  const place = courierPlacesModel.ofCourier(ctx.courier.id).find((p) => normText(p.label).includes(want) || want.includes(normText(p.label)));
  if (place) return { lat: place.lat, lng: place.lng, label: place.label };
  const rows = db
    .prepare('SELECT address, lat, lng FROM store_customer_addresses a JOIN store_customers c ON c.id = a.customer_id WHERE c.store_id = ? AND a.lat IS NOT NULL AND a.lng IS NOT NULL')
    .all(ctx.store.id) as { address: string; lat: number; lng: number }[];
  const hit = rows.find((r) => normText(r.address).includes(want));
  return hit ? { lat: hit.lat, lng: hit.lng, label: hit.address } : null;
}

async function runTool(name: string, args: Record<string, unknown>, ctx: Ctx): Promise<string> {
  const { store, courier } = ctx;
  const state = stateOf(courier.id);
  switch (name) {
    case 'set_availability': {
      const fresh = db.prepare('SELECT * FROM store_couriers WHERE id = ?').get(courier.id) as Courier;
      return setAvailability(store, fresh, args.available === true);
    }
    case 'my_deliveries': {
      const list = assignmentsModel.activeOfCourier(courier.id).filter((a) => a.status !== 'queued');
      if (!list.length) return 'No tienes lotes activos.';
      return list.map((a) => routeText(store.id, a, `Lote #${a.id} · ${a.status === 'assigned' ? 'esperando tu respuesta' : a.status}`)).join('\n\n');
    }
    case 'answer_assignment': {
      const a = assignmentsModel.activeOfCourier(courier.id).find((x) => x.status === 'assigned');
      if (!a) return 'No tienes ningún lote esperando respuesta.';
      return args.accept === true ? acceptAssignment(courier, a.id) : declineAssignment(courier, a.id);
    }
    case 'mark_picked_up': {
      const a = currentAssignment(ctx.courier);
      if (!a) throw new StoreError('No tienes ningún lote activo.');
      const nums = Array.isArray(args.order_numbers) ? args.order_numbers : [];
      const ids = nums.length ? nums.map((n) => resolveOrder(ctx, n).orderId) : undefined;
      return pickUp(courier, a.id, ids, typeof args.partner === 'string' ? args.partner : null);
    }
    case 'mark_delivered': {
      const { assignmentId, orderId } = resolveOrder(ctx, args.order_number);
      return deliver(courier, assignmentId, orderId, typeof args.note === 'string' ? args.note : null);
    }
    case 'save_place': {
      const loc = freshLocation(state);
      if (!loc) throw new StoreError('Primero compárteme la ubicación del lugar (clip → Ubicación) y luego dime el nombre.');
      const place = savePlace(store, courier, {
        label: String(args.name ?? ''),
        lat: loc.lat,
        lng: loc.lng,
        address: loc.address ?? loc.name ?? null,
        note: typeof args.note === 'string' ? args.note : null,
      });
      state.location = null;
      return `📌 Guardé "${place.label}". Ahora puedes pedirme "lugares cerca de ${place.label}".`;
    }
    case 'places_near': {
      const center = centerFor(ctx, args.near);
      if (!center) throw new StoreError('No sé desde dónde buscar: comparte tu ubicación o dime el nombre de un lugar guardado.');
      const count = typeof args.count === 'number' ? args.count : 6;
      const items = placesNear(store, courier, center.lat, center.lng, count);
      if (!items.length) return `No encontré lugares cerca de ${center.label}.`;
      return [`Cerca de ${center.label}:`, ...items.map((i, n) => `${n + 1}. ${i.kind === 'place' ? '📌 ' : ''}${i.name} · ${i.distance_km < 1 ? `${Math.round(i.distance_km * 1000)} m` : `${i.distance_km.toFixed(1)} km`}${i.detail ? ` (${i.detail})` : ''}\n   ${i.link}`)].join('\n');
    }
    default:
      return 'Herramienta desconocida.';
  }
}

// ------------------------------------------------------------------ LLM seam

export type CourierCompleter = (params: OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming) => Promise<OpenAI.Chat.Completions.ChatCompletion | null>;
let completer: CourierCompleter | null = null;
/** For tests: replaces the LLM call. */
export function __setCourierCompleter(fn: CourierCompleter | null): void {
  completer = fn;
}

async function complete(client: OpenAI | null, params: OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming, deadline: number, usageUserId: number | null): Promise<OpenAI.Chat.Completions.ChatCompletion | null> {
  if (completer) return completer(params);
  if (!client) return null;
  const remaining = deadline - Date.now();
  if (remaining < 3_000) return null;
  try {
    const res = await client.chat.completions.create(params, { timeout: Math.min(MODEL_CALL_MAX_MS, remaining) });
    if (res.usage && usageUserId !== null) {
      try {
        aiUsageModel.log(usageUserId, 'store_chat', res.model ?? env.ai.model, res.usage.prompt_tokens, res.usage.completion_tokens);
      } catch {
        /* usage is informative only */
      }
    }
    return res;
  } catch (err) {
    console.error('[COURIER] Error calling the model:', (err as Error).message);
    return null;
  }
}

// Simple, unambiguous commands are answered without spending a model call.
const QUICK: { re: RegExp; run: (ctx: Ctx) => Promise<string> }[] = [
  { re: /^\s*(estoy\s+)?(disponible|conectado|listo)\s*[.!]*\s*$/i, run: ({ store, courier }) => setAvailability(store, courier, true) },
  { re: /^\s*(no\s+(estoy\s+)?disponible|desconectado|me\s+desconecto)\s*[.!]*\s*$/i, run: ({ store, courier }) => setAvailability(store, courier, false) },
];

/**
 * One message from a courier (text and/or a shared location). Replies to the courier's phone.
 * Never throws: a failure becomes a short apology so the courier is not left hanging.
 */
export async function receiveCourierMessage(store: Store, courier: Courier, input: { text: string; location?: IncomingLocation }): Promise<void> {
  const state = stateOf(courier.id);
  const ctx: Ctx = { store, courier: (db.prepare('SELECT * FROM store_couriers WHERE id = ?').get(courier.id) as Courier | undefined) ?? courier };
  let text = input.text.trim().slice(0, 1000);
  if (input.location) {
    state.location = { ...input.location, at: Date.now() };
    text = `${text ? `${text}\n` : ''}[Compartí mi ubicación: ${input.location.lat}, ${input.location.lng}${input.location.name ? `, "${input.location.name}"` : ''}]`;
  }
  if (!text) return;

  const reply = await answer(ctx, state, text, !!input.location);
  state.history.push({ role: 'user', content: text }, { role: 'assistant', content: reply });
  if (state.history.length > HISTORY) state.history.splice(0, state.history.length - HISTORY);
  await tell(store, ctx.courier, reply);
}

async function answer(ctx: Ctx, state: CourierState, text: string, hasLocation: boolean): Promise<string> {
  if (!hasLocation) {
    for (const q of QUICK) {
      if (q.re.test(text)) {
        try {
          return await q.run(ctx);
        } catch (err) {
          if (err instanceof StoreError) return err.message;
          throw err;
        }
      }
    }
  }
  let client: OpenAI | null = null;
  let model = env.ai.model;
  if (!completer) {
    try {
      const ai = getAiClient();
      client = ai.client;
      model = ai.model;
    } catch (err) {
      console.error('[COURIER] %s', (err as Error).message);
      return 'Ahora mismo no puedo atenderte por aquí. Avisa al negocio por llamada.';
    }
  }
  const deadline = Date.now() + TURN_BUDGET_MS;
  const usageUserId = storesModel.members(ctx.store.id)[0]?.id ?? null;
  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [{ role: 'system', content: systemPrompt(ctx.store, ctx.courier) }, ...state.history, { role: 'user', content: text }];

  for (let i = 0; i < MAX_ITERATIONS; i++) {
    const res = await complete(client, { model, messages, tools: TOOLS, tool_choice: 'auto', temperature: 0.2, max_tokens: 500 }, deadline, usageUserId);
    const choice = res?.choices[0]?.message;
    if (!choice) return 'No pude procesar eso. Inténtalo de nuevo en un momento.';
    const calls = (choice.tool_calls ?? []).filter((c) => c.type === 'function');
    if (!calls.length) return (choice.content ?? '').trim() || 'Listo.';
    messages.push({ role: 'assistant', content: choice.content ?? '', tool_calls: calls });
    for (const call of calls) {
      let result: string;
      try {
        const args = call.function.arguments ? (JSON.parse(call.function.arguments) as Record<string, unknown>) : {};
        result = await runTool(call.function.name, args, ctx);
      } catch (err) {
        if (!(err instanceof StoreError) && !(err instanceof SyntaxError)) console.error('[COURIER] Tool %s failed:', call.function.name, (err as Error).message);
        result = err instanceof StoreError ? `No se pudo: ${err.message}` : err instanceof SyntaxError ? 'Argumentos inválidos.' : 'Error interno. No afirmes que se hizo.';
      }
      messages.push({ role: 'tool', tool_call_id: call.id, content: result });
    }
  }
  return 'No logré terminar eso. Dímelo de otra forma, por favor.';
}
