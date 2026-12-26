import { env } from '../../config/env.js';
import { db } from '../../database/connection.js';
import { storeCap } from '../permissions/store-plan.service.js';
import { nowLocal } from '../../shared/utils/datetime.js';
import { mimeOfMedia } from './store-media.service.js';

/**
 * Reads a payment receipt image with the configured vision model and returns a strict, validated
 * structure. It only READS: the business validator always decides. Nothing is invented: what the
 * model does not see stays null, and anything malformed is rejected here before it reaches the rest.
 */
export const RECEIPT_BANKS = [
  'bancolombia', 'nequi', 'davivienda', 'daviplata', 'bre_b', 'nu', 'banco_bogota', 'bbva',
  'scotiabank_colpatria', 'av_villas', 'banco_popular', 'caja_social', 'pse', 'otro', 'desconocido',
] as const;
export type ReceiptBank = (typeof RECEIPT_BANKS)[number];

export interface ReceiptReading {
  bank: ReceiptBank;
  amount: number | null;
  currency: string;
  date_time: string | null;
  reference: string | null;
  payer_name: string | null;
  payer_account_hint: string | null;
  receiver_name: string | null;
  receiver_account_hint: string | null;
  status_text: string | null;
  confidence: number;
  looks_like_receipt: boolean;
}

/** Injectable for tests: gets the image, returns the raw text of the model (or null when it fails). */
export type ReceiptVisionCall = (image: Buffer, fileName: string) => Promise<string | null>;

const PROMPT = `Eres el asistente de caja de un negocio en Colombia. Analiza esta imagen que envió un cliente. Di si es un COMPROBANTE DE PAGO colombiano y extrae sus datos.

Cómo se ven los comprobantes en Colombia:
- Bancolombia / App Bancolombia: "Transferencia exitosa" o "Comprobante de transferencia", valor con "$", producto de origen y destino.
- Nequi: fondo morado/rosado, "¡Listo! Enviaste" o "Envío exitoso", número de celular, "Referencia" tipo M1234567, "Disponible".
- Daviplata: fondo rojo, "Transacción exitosa", número de aprobación.
- Davivienda: fondo rojo, "Transacción exitosa", "Número de aprobación".
- Bre-B (llaves): "Envío con Bre-B", la llave (celular, correo o alias) del destinatario.
- Nu, Banco de Bogotá, BBVA, Scotiabank Colpatria, AV Villas, Banco Popular, Caja Social: constancia de transferencia con valor, fecha, referencia.
- PSE: "Transacción aprobada", CUS o número de ticket.
Los montos usan punto para miles y coma para decimales ("$ 45.000" o "45.000,00"); a veces al revés ("45,000").

Responde SOLO un objeto JSON, sin texto alrededor, con estas claves:
{
  "bank": uno de ${RECEIPT_BANKS.map((b) => `"${b}"`).join(', ')},
  "amount": entero en pesos sin puntos ni símbolos, o null,
  "currency": "COP" u otra moneda si se ve,
  "date_time": fecha y hora ISO 8601 (YYYY-MM-DDTHH:MM:SS) o null si no se lee con claridad,
  "reference": número de comprobante, referencia o aprobación, o null,
  "payer_name": quien envía, o null,
  "payer_account_hint": solo los últimos 4 dígitos de la cuenta o celular de quien envía, o null,
  "receiver_name": quien recibe, o null,
  "receiver_account_hint": solo los últimos 4 dígitos de la cuenta, celular o llave de quien recibe, o null,
  "status_text": el texto de estado que aparece (ej. "Transferencia exitosa"), o null,
  "confidence": número de 0 a 1 de qué tan seguro estás de la lectura,
  "looks_like_receipt": true o false
}

REGLAS: no inventes nada; lo que no se lea con claridad va en null. Nunca devuelvas números de cuenta completos, solo los últimos 4 dígitos. Si la imagen es otra cosa (producto, dirección, pantallazo de chat, captura editada o recortada de forma sospechosa), "looks_like_receipt" es false.`;

/**
 * Colombian amounts: "$ 45.000", "45.000,00", "45,000", "$45.000.000", "1.250.000,50", 45000.
 * Returns whole pesos or null when it does not look like an amount.
 */
export function parseColombianAmount(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
  if (typeof value !== 'string') return null;
  const s = value.replace(/COP|cop|pesos?|\$|\s/g, '');
  if (!s || /[^\d.,]/.test(s)) return null;
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  const last = Math.max(lastDot, lastComma);
  let intPart = s;
  if (last !== -1) {
    const after = s.length - last - 1;
    const both = lastDot !== -1 && lastComma !== -1;
    const sepCount = s.split(s[last]).length - 1;
    // The last separator is the decimal one when: both kinds appear, or 1-2 digits follow it (single use).
    const decimal = both ? true : sepCount === 1 && after > 0 && after <= 2;
    if (decimal) intPart = s.slice(0, last);
  }
  const digits = intPart.replace(/[.,]/g, '');
  if (!digits || !/^\d+$/.test(digits)) return null;
  const n = Number(digits);
  return Number.isSafeInteger(n) ? n : null;
}

function jsonOf(text: string): Record<string, unknown> | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const v = JSON.parse(text.slice(start, end + 1)) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const text = (v: unknown, max = 100): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

/** Last 4 digits only: full account numbers are never stored. */
export function hintOf(v: unknown): string | null {
  const digits = typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\D/g, '') : '';
  return digits.length >= 4 ? digits.slice(-4) : null;
}

function isoOf(v: unknown): string | null {
  if (typeof v !== 'string' || !v.trim()) return null;
  const m = v.trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return null;
  const [, y, mo, d, h = '00', mi = '00', se = '00'] = m;
  if (Number(mo) < 1 || Number(mo) > 12 || Number(d) < 1 || Number(d) > 31 || Number(h) > 23 || Number(mi) > 59) return null;
  return `${y}-${mo}-${d}T${h}:${mi}:${se}`;
}

/** Validates the model's answer by hand. Returns null when it is not usable JSON at all. */
export function parseReceiptReading(rawText: string): ReceiptReading | null {
  const raw = jsonOf(rawText);
  if (!raw) return null;
  const bankRaw = typeof raw.bank === 'string' ? raw.bank.trim().toLowerCase().replace(/[\s-]+/g, '_') : '';
  const bank = (RECEIPT_BANKS as readonly string[]).includes(bankRaw) ? (bankRaw as ReceiptBank) : bankRaw ? 'otro' : 'desconocido';
  const conf = typeof raw.confidence === 'number' && Number.isFinite(raw.confidence) ? Math.min(1, Math.max(0, raw.confidence)) : 0;
  const reference = text(raw.reference, 60);
  return {
    bank,
    amount: parseColombianAmount(raw.amount),
    currency: text(raw.currency, 6)?.toUpperCase() ?? 'COP',
    date_time: isoOf(raw.date_time),
    reference: reference ? reference.replace(/\s+/g, '') : null,
    payer_name: text(raw.payer_name),
    payer_account_hint: hintOf(raw.payer_account_hint),
    receiver_name: text(raw.receiver_name),
    receiver_account_hint: hintOf(raw.receiver_account_hint),
    status_text: text(raw.status_text, 80),
    confidence: conf,
    looks_like_receipt: raw.looks_like_receipt === true,
  };
}

const realVision: ReceiptVisionCall = async (image, fileName) => {
  const { endpoint, model, timeoutMs } = env.fashion.llmVision;
  try {
    const res = await fetch(`https://fal.run/${endpoint}`, {
      method: 'POST',
      headers: { Authorization: `Key ${env.fal.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: PROMPT, image_url: `data:${mimeOfMedia(fileName)};base64,${image.toString('base64')}`, model }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      console.error('[STORE] Receipt reader failed: HTTP %d', res.status);
      return null;
    }
    return ((await res.json()) as { output?: string }).output ?? null;
  } catch (err) {
    console.error('[STORE] Receipt reader failed:', (err as Error).message);
    return null;
  }
};

let vision: ReceiptVisionCall = realVision;
/** Tests replace the model call with a simulated one (pass null to restore the real one). */
export function setReceiptVision(fn: ReceiptVisionCall | null): void {
  vision = fn ?? realVision;
}

export function receiptReaderAvailable(): boolean {
  return vision !== realVision || !!env.fal.apiKey;
}

// ------------------------------------------------------------------ monthly cap

const monthOf = () => nowLocal().slice(0, 7);

export function receiptReadsThisMonth(storeId: number): number {
  return (db.prepare("SELECT COUNT(*) AS n FROM store_ai_usage WHERE store_id = ? AND month = ? AND kind = 'receipt'").get(storeId, monthOf()) as { n: number }).n;
}

/** Monthly cap in force: the lower of the global cap and the business' plan cap (null plan cap = global only). */
export function receiptMonthlyCap(storeId: number): number {
  const plan = storeCap(storeId, 'receipts');
  return plan === null ? env.storeReceiptAi.monthlyCap : Math.min(env.storeReceiptAi.monthlyCap, plan);
}

export function receiptReadsLeft(storeId: number): number {
  return Math.max(0, receiptMonthlyCap(storeId) - receiptReadsThisMonth(storeId));
}

export type ReadOutcome = { status: 'read'; reading: ReceiptReading } | { status: 'unreadable' } | { status: 'cap' } | { status: 'unavailable' };

/** Reads one image. Counts it against the month's cap; a failed call is not counted. */
export async function readReceipt(storeId: number, image: Buffer, fileName: string): Promise<ReadOutcome> {
  if (!receiptReaderAvailable()) return { status: 'unavailable' };
  if (receiptReadsLeft(storeId) <= 0) return { status: 'cap' };
  const usageId = Number(db.prepare("INSERT INTO store_ai_usage (store_id, product_id, month, kind, created_at) VALUES (?, NULL, ?, 'receipt', ?)").run(storeId, monthOf(), nowLocal()).lastInsertRowid);
  const out = await vision(image, fileName);
  const reading = out ? parseReceiptReading(out) : null;
  if (!reading) {
    if (!out) db.prepare('DELETE FROM store_ai_usage WHERE id = ?').run(usageId);
    return { status: 'unreadable' };
  }
  return { status: 'read', reading };
}
