import { isDemoStore, recordDemoMessage } from '../../channels/whatsapp/demo-sink.js';
import { db } from '../../database/connection.js';
import { storeCustomersModel, storeOrdersModel, storesModel } from '../../models/store.model.js';
import { usersModel } from '../../models/users.model.js';
import { nowLocal } from '../../shared/utils/datetime.js';
import { jidToPhone, normalizePhoneDigits, phoneToJid } from '../../shared/utils/jid.js';
import type { WaManager } from '../../channels/whatsapp/wa-manager.js';
import type { PaymentProofReading, Store, StoreCustomer, StoreOrder } from '../../entities/index.js';
import { readReceipt, receiptMonthlyCap, receiptReadsLeft, type ReceiptReading } from './receipt-reader.js';
import { checkReceipt, type PayAccount, type ReceiptFlag, type ReceiptVerdict } from './receipt-checks.js';
import { receiptReactionKind } from './store-emoji.js';
import { getMainSession, storeSession } from './store-sessions.js';
import { readStoreImage } from './store-media.service.js';
import { StoreError, attachPaymentProof, orderLabel, reviewPayment } from './store-orders.service.js';
import { money } from './store-pricing.js';

/**
 * Payment receipts the customers send. The reading (receipt-reader) and the cross-checks
 * (receipt-checks) only SUGGEST; a person of the business decides, by WhatsApp reaction or from the
 * portal, and either way it ends in the same `reviewPayment` the manual flow already uses.
 */
export type ReceiptStatus = 'pending' | 'approved' | 'rejected';

export interface ReceiptRow {
  id: number;
  order_id: number;
  store_id: number;
  image_path: string | null;
  bank: string | null;
  amount: number | null;
  reference: string | null;
  payer_name: string | null;
  payer_hint: string | null;
  receiver_name: string | null;
  receiver_hint: string | null;
  paid_at: string | null;
  confidence: number | null;
  flags_json: string;
  verdict: ReceiptVerdict | null;
  status: ReceiptStatus;
  decided_by: string | null;
  decided_at: string | null;
  notified: number;
  created_at: string;
}

const BANK_LABEL: Record<string, string> = {
  bancolombia: 'Bancolombia', nequi: 'Nequi', davivienda: 'Davivienda', daviplata: 'Daviplata', bre_b: 'Bre-B', nu: 'Nu',
  banco_bogota: 'Banco de Bogotá', bbva: 'BBVA', scotiabank_colpatria: 'Scotiabank Colpatria', av_villas: 'AV Villas',
  banco_popular: 'Banco Popular', caja_social: 'Caja Social', pse: 'PSE', otro: 'Otro banco', desconocido: 'Banco sin identificar',
};
export const bankLabel = (b: string | null): string => (b ? (BANK_LABEL[b] ?? b) : 'Banco sin identificar');

export const receiptsModel = {
  get(storeId: number, id: number): ReceiptRow | undefined {
    return db.prepare('SELECT * FROM store_receipts WHERE store_id = ? AND id = ?').get(storeId, id) as ReceiptRow | undefined;
  },
  byId(id: number): ReceiptRow | undefined {
    return db.prepare('SELECT * FROM store_receipts WHERE id = ?').get(id) as ReceiptRow | undefined;
  },
  ofOrder(orderId: number): ReceiptRow[] {
    return db.prepare('SELECT * FROM store_receipts WHERE order_id = ? ORDER BY id DESC').all(orderId) as ReceiptRow[];
  },
  list(storeId: number, status?: ReceiptStatus): ReceiptRow[] {
    return (status
      ? db.prepare('SELECT * FROM store_receipts WHERE store_id = ? AND status = ? ORDER BY id DESC LIMIT 200').all(storeId, status)
      : db.prepare('SELECT * FROM store_receipts WHERE store_id = ? ORDER BY id DESC LIMIT 200').all(storeId)) as ReceiptRow[];
  },
  pendingCount(storeId: number): number {
    return (db.prepare("SELECT COUNT(*) AS n FROM store_receipts r JOIN store_orders o ON o.id = r.order_id WHERE r.store_id = ? AND r.status = 'pending' AND o.status != 'draft'").get(storeId) as { n: number }).n;
  },
};

// ------------------------------------------------------------------ business payment data

export function accountsOf(store: Pick<Store, 'payment_accounts'>): PayAccount[] {
  if (!store.payment_accounts) return [];
  try {
    const v = JSON.parse(store.payment_accounts) as unknown;
    return Array.isArray(v) ? (v as PayAccount[]) : [];
  } catch {
    return [];
  }
}

/** Digit runs of 7+ in the free "payment info" text (phone numbers, account numbers). */
export function digitsOfPaymentInfo(text: string | null | undefined): string[] {
  return (text ?? '').match(/\d[\d\s.-]{5,}\d/g)?.map((d) => d.replace(/\D/g, '')).filter((d) => d.length >= 7) ?? [];
}

// ------------------------------------------------------------------ validators

export interface Validator {
  phone: string;
  name: string | null;
}

export function listValidators(storeId: number): Validator[] {
  return db.prepare('SELECT phone, name FROM store_receipt_validators WHERE store_id = ? ORDER BY rowid').all(storeId) as Validator[];
}

/** The people who decide receipts: the ones set in the panel, else the members who get notices. */
export function effectiveValidators(storeId: number): Validator[] {
  const own = listValidators(storeId);
  if (own.length) return own;
  const out: Validator[] = [];
  for (const m of storesModel.members(storeId)) {
    if (!m.notify) continue;
    const user = usersModel.getById(m.id);
    if (!user || user.jid.endsWith('@simulator')) continue;
    const phone = jidToPhone(user.jid);
    if (phone) out.push({ phone, name: user.name ?? null });
  }
  return out;
}

export function setValidators(storeId: number, list: unknown): Validator[] {
  if (!Array.isArray(list)) throw new StoreError('Falta la lista de números.');
  if (list.length > 10) throw new StoreError('Máximo 10 personas validadoras.');
  const clean = new Map<string, Validator>();
  for (const item of list as Record<string, unknown>[]) {
    const phone = normalizePhoneDigits(String(item?.phone ?? ''));
    if (phone.length < 8 || phone.length > 15) throw new StoreError(`El número "${String(item?.phone ?? '')}" no es válido.`);
    const name = typeof item?.name === 'string' && item.name.trim() ? item.name.trim().slice(0, 60) : null;
    clean.set(phone, { phone, name });
  }
  db.transaction(() => {
    db.prepare('DELETE FROM store_receipt_validators WHERE store_id = ?').run(storeId);
    for (const v of clean.values()) db.prepare('INSERT INTO store_receipt_validators (store_id, phone, name) VALUES (?, ?, ?)').run(storeId, v.phone, v.name);
  })();
  return listValidators(storeId);
}

const sameTail = (a: string, b: string): boolean => a === b || (a.length >= 8 && b.length >= 8 && (a.endsWith(b.slice(-10)) || b.endsWith(a.slice(-10))));

export const isValidator = (storeId: number, phone: string): boolean => effectiveValidators(storeId).some((v) => sameTail(v.phone, phone));

// ------------------------------------------------------------------ create + summary

function checksFor(store: Store, order: StoreOrder, reading: ReceiptReading, orderId: number, now = new Date()) {
  let same: number[] = [];
  let elsewhere = 0;
  if (reading.reference) {
    const rows = db
      .prepare('SELECT DISTINCT r.order_id, r.store_id FROM store_receipts r WHERE r.reference = ? AND r.bank = ? AND r.order_id != ?')
      .all(reading.reference, reading.bank, orderId) as { order_id: number; store_id: number }[];
    same = rows.filter((r) => r.store_id === store.id).map((r) => r.order_id);
    elsewhere = rows.filter((r) => r.store_id !== store.id).length;
  }
  return checkReceipt({ reading, expectedTotal: order.total, accounts: accountsOf(store), paymentInfoDigits: digitsOfPaymentInfo(store.payment_info), duplicateOrderIds: same, duplicateElsewhere: elsewhere, now });
}

function legacyReading(r: ReceiptReading | null, order: StoreOrder): PaymentProofReading {
  if (!r) return { isProof: true, amount: null, bank: null, reference: null, date: null, payer: null, recipient: null, seen: null, amountMatches: null };
  return {
    isProof: r.looks_like_receipt,
    amount: r.amount,
    bank: bankLabel(r.bank),
    reference: r.reference,
    date: r.date_time,
    payer: r.payer_name,
    recipient: r.receiver_name,
    seen: r.status_text,
    amountMatches: r.amount !== null ? r.amount === order.total : null,
  };
}

const flagsOf = (row: ReceiptRow): ReceiptFlag[] => {
  try {
    return JSON.parse(row.flags_json) as ReceiptFlag[];
  } catch {
    return [];
  }
};

const VERDICT_TEXT: Record<ReceiptVerdict, string> = { ok: '✅ Parece correcto', revisar: '🔎 Conviene revisarlo', sospechoso: '🚩 Sospechoso' };

export function summaryText(store: Store, order: StoreOrder, row: ReceiptRow): string {
  const flags = flagsOf(row).filter((f) => f.severity !== 'info' || f.code === 'receiver_unverified');
  const lines = [
    `💳 *Comprobante · pedido ${orderLabel(order)}* · ${store.name}`,
    `Banco: ${bankLabel(row.bank)}`,
    `Valor: ${row.amount !== null ? money(row.amount) : 'no se pudo leer'} · Pedido: ${money(order.total)}`,
    `Pagó: ${row.payer_name ?? 'no se ve'}${row.payer_hint ? ` (…${row.payer_hint})` : ''}`,
    `Referencia: ${row.reference ?? 'no se ve'}`,
    `Fecha: ${row.paid_at ? row.paid_at.replace('T', ' ').slice(0, 16) : 'no se ve'}`,
  ];
  if (flags.length) lines.push('', ...flags.map((f) => `${f.severity === 'block' ? '⚠️' : f.severity === 'warn' ? '⚠️' : 'ℹ️'} ${f.text}`));
  if (row.verdict) lines.push('', `Sugerencia: ${VERDICT_TEXT[row.verdict]} (la decisión es tuya).`);
  lines.push('', `Reacciona con ${store.approve_emoji} para validar el pago o con ${store.reject_emoji} para rechazarlo.`);
  return lines.join('\n');
}

/** Sends the image + summary to every validator and remembers the message so their reaction decides. */
async function sendToValidators(store: Store, row: ReceiptRow, order: StoreOrder): Promise<number> {
  if (isDemoStore(store.id)) {
    recordDemoMessage(`demo-${store.id}-validator@simulator`, summaryText(store, order, row), 'receipt', store.id);
    return 0;
  }
  const validators = effectiveValidators(store.id);
  if (!validators.length) return 0;
  const text = summaryText(store, order, row);
  const image = row.image_path ? await readStoreImage(store.id, row.image_path).catch(() => null) : null;
  let reached = 0;
  for (const v of validators) {
    const own = storeSession(store.id);
    const main = getMainSession();
    const ownIsValidator = own.ownPhone() !== null && sameTail(own.ownPhone()!, v.phone);
    const wa = own.isConnected() && !ownIsValidator ? own : main?.isConnected() ? main : undefined;
    if (!wa) continue;
    try {
      const jid = phoneToJid(v.phone);
      const id = image ? await wa.sendImageBuffer(jid, image, text) : await wa.sendTextWithId(jid, text);
      if (!id) continue;
      db.prepare('INSERT OR REPLACE INTO store_receipt_notices (wa_message_id, receipt_id, store_id, phone, created_at) VALUES (?, ?, ?, ?, ?)').run(id, row.id, store.id, v.phone, nowLocal());
      reached++;
    } catch (err) {
      console.error('[STORE] Could not send receipt #%d to a validator of store #%d:', row.id, store.id, (err as Error).message);
    }
  }
  if (reached) db.prepare('UPDATE store_receipts SET notified = 1 WHERE id = ?').run(row.id);
  return reached;
}

/** After the cart became an order: the receipts it already had go to the validators now. */
export async function dispatchPendingReceipts(storeId: number, orderId: number): Promise<void> {
  try {
    const store = storesModel.get(storeId);
    const order = storeOrdersModel.get(storeId, orderId);
    if (!store || !order || order.status === 'draft') return;
    for (const row of receiptsModel.ofOrder(orderId).filter((r) => r.status === 'pending' && !r.notified).reverse()) await sendToValidators(store, row, order);
  } catch (err) {
    console.error('[STORE] dispatchPendingReceipts failed:', (err as Error).message);
  }
}

export type ReceiptProcessResult = { kind: 'attached'; receiptId: number; verdict: ReceiptVerdict; reached: number; capped: boolean } | { kind: 'not_receipt'; reading: ReceiptReading };

/**
 * A customer image for an order that waits for payment. Reads it (when the monthly cap allows),
 * stores the receipt with its flags, tells the validators and attaches it to the order.
 */
export async function processReceiptImage(store: Store, customer: StoreCustomer, order: StoreOrder, media: string, image: Buffer): Promise<ReceiptProcessResult> {
  const outcome = await readReceipt(store.id, image, media);
  const reading = outcome.status === 'read' ? outcome.reading : null;
  if (reading && !reading.looks_like_receipt) return { kind: 'not_receipt', reading };

  let flags: ReceiptFlag[];
  let verdict: ReceiptVerdict;
  if (reading) ({ flags, verdict } = checksFor(store, order, reading, order.id));
  else {
    const why = outcome.status === 'cap' ? 'Se acabaron las lecturas automáticas de este mes: revisa el comprobante a ojo.' : 'No se pudo leer el comprobante automáticamente: revísalo a ojo.';
    flags = [{ code: 'no_reading', severity: 'warn', text: why }];
    verdict = 'revisar';
  }
  const now = nowLocal();
  const id = Number(
    db
      .prepare(
        `INSERT INTO store_receipts (order_id, store_id, image_path, bank, amount, reference, payer_name, payer_hint, receiver_name, receiver_hint, paid_at, confidence, flags_json, verdict, status, notified, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?)`,
      )
      .run(order.id, store.id, media, reading?.bank ?? null, reading?.amount ?? null, reading?.reference ?? null, reading?.payer_name ?? null, reading?.payer_account_hint ?? null, reading?.receiver_name ?? null, reading?.receiver_account_hint ?? null, reading?.date_time ?? null, reading?.confidence ?? null, JSON.stringify(flags), verdict, now).lastInsertRowid,
  );
  const row = receiptsModel.byId(id)!;
  const placed = order.status !== 'draft';
  const reached = placed ? await sendToValidators(store, row, order) : 0;
  await attachPaymentProof(store, customer, order, media, legacyReading(reading, order), { skipNotice: reached > 0 });
  return { kind: 'attached', receiptId: id, verdict, reached, capped: outcome.status === 'cap' };
}

// ------------------------------------------------------------------ decisions

/** Marks the pending receipts of an order (used by the payment review, which settles the order itself). */
export function settleReceiptsOfOrder(orderId: number, status: 'approved' | 'rejected', actorId: number | string | null): void {
  db.prepare("UPDATE store_receipts SET status = ?, decided_by = ?, decided_at = ? WHERE order_id = ? AND status = 'pending'").run(status, actorId === null ? 'sistema' : String(actorId).includes(':') ? String(actorId) : `user:${actorId}`, nowLocal(), orderId);
}

export interface DecideResult {
  changed: boolean;
  status: ReceiptStatus;
}

/** Approve or reject. Idempotent: a receipt already decided is left as it is. */
export async function decideReceipt(storeId: number, receiptId: number, approve: boolean, by: { userId?: number | null; label: string }): Promise<DecideResult> {
  const row = receiptsModel.get(storeId, receiptId);
  if (!row) throw new StoreError('Ese comprobante no existe.');
  if (row.status !== 'pending') return { changed: false, status: row.status };
  const status: ReceiptStatus = approve ? 'approved' : 'rejected';
  const won = db.prepare("UPDATE store_receipts SET status = ?, decided_by = ?, decided_at = ? WHERE id = ? AND status = 'pending'").run(status, by.label, nowLocal(), row.id).changes > 0;
  if (!won) return { changed: false, status: receiptsModel.byId(row.id)!.status };
  try {
    await reviewPayment(storeId, row.order_id, by.userId ?? null, approve ? 'verified' : 'rejected', approve ? null : 'El comprobante no pudo validarse.');
  } catch (err) {
    db.prepare("UPDATE store_receipts SET status = 'pending', decided_by = NULL, decided_at = NULL WHERE id = ?").run(row.id);
    throw err;
  }
  return { changed: true, status };
}

/**
 * A reaction on a summary sent to a validator. True when the message was a receipt summary (even
 * when the reaction is ignored: someone else's, or an emoji that means nothing).
 */
export async function handleReceiptReaction(wa: WaManager, jid: string, targetId: string, emoji: string): Promise<boolean> {
  const notice = db.prepare('SELECT receipt_id, store_id, phone FROM store_receipt_notices WHERE wa_message_id = ?').get(targetId) as { receipt_id: number; store_id: number; phone: string } | undefined;
  if (!notice) return false;
  const store = storesModel.get(notice.store_id);
  if (!store) return true;
  let phone = jidToPhone(jid);
  if (!phone && jid.endsWith('@lid')) phone = jidToPhone((await wa.resolveLidToPhoneJid(jid).catch(() => null)) ?? '');
  if (!phone || !isValidator(store.id, phone)) return true; // only the validators decide
  const kind = receiptReactionKind(store, emoji);
  if (!kind) return true;
  try {
    const res = await decideReceipt(store.id, notice.receipt_id, kind === 'approve', { label: `wa:${phone}` });
    const reply = !res.changed ? `Ese comprobante ya estaba ${res.status === 'approved' ? 'validado' : 'rechazado'}.` : kind === 'approve' ? '✅ Pago validado. Ya le avisé al cliente.' : '❌ Comprobante rechazado. Le pedí al cliente que lo envíe de nuevo.';
    await wa.sendText(jid, reply).catch(() => undefined);
  } catch (err) {
    await wa.sendText(jid, err instanceof StoreError ? err.message : 'No pude registrar tu respuesta, inténtalo desde el portal.').catch(() => undefined);
  }
  return true;
}

// ------------------------------------------------------------------ panel view

export function receiptView(row: ReceiptRow) {
  const order = storeOrdersModel.get(row.store_id, row.order_id);
  const customer = order ? storeCustomersModel.get(row.store_id, order.customer_id) : undefined;
  return {
    id: row.id,
    order_id: row.order_id,
    order_label: order ? orderLabel(order) : `#${row.order_id}`,
    customer_name: customer?.name ?? null,
    expected_total: order?.total ?? null,
    image_url: row.image_path ? `/api/stores/${row.store_id}/media/${row.image_path}` : null,
    bank: row.bank,
    bank_label: bankLabel(row.bank),
    amount: row.amount,
    reference: row.reference,
    payer_name: row.payer_name,
    payer_hint: row.payer_hint,
    receiver_name: row.receiver_name,
    receiver_hint: row.receiver_hint,
    paid_at: row.paid_at,
    confidence: row.confidence,
    flags: flagsOf(row),
    verdict: row.verdict,
    status: row.status,
    decided_by: row.decided_by,
    decided_at: row.decided_at,
    created_at: row.created_at,
  };
}

export const receiptCapInfo = (storeId: number) => ({ monthlyCap: receiptMonthlyCap(storeId), remaining: receiptReadsLeft(storeId) });
