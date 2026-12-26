import type { ReceiptReading } from './receipt-reader.js';

/**
 * Cross-checks a receipt reading against the order and the business. Pure: the caller supplies
 * the facts (duplicate references, accounts) so this never touches the database. It NEVER
 * approves anything: it only describes what a person should look at.
 */
export type FlagSeverity = 'info' | 'warn' | 'block';
export interface ReceiptFlag {
  code: string;
  severity: FlagSeverity;
  text: string;
}
export type ReceiptVerdict = 'ok' | 'revisar' | 'sospechoso';

export interface PayAccount {
  bank?: string;
  holder?: string;
  number?: string;
}

export interface CheckInput {
  reading: ReceiptReading;
  expectedTotal: number;
  /** Business payment accounts + extra digit runs found in free payment info. */
  accounts: PayAccount[];
  paymentInfoDigits?: string[];
  /** Another order already used this reference + bank. */
  duplicateOrderIds: number[];
  /** Uses of the same reference in other businesses (their order ids are never shown). */
  duplicateElsewhere?: number;
  now: Date;
}

export const MAX_RECEIPT_AGE_HOURS = 48;
const LOW_CONFIDENCE = 0.6;

const money = (n: number) => `$${n.toLocaleString('es-CO')}`;

export const normalizeName = (s: string): string =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

function sameName(a: string, b: string): boolean {
  const x = normalizeName(a);
  const y = normalizeName(b);
  if (!x || !y) return false;
  if (x === y || x.includes(y) || y.includes(x)) return true;
  // At least two words in common (names written in a different order or with a middle name).
  const wx = new Set(x.split(' ').filter((w) => w.length > 2));
  const common = y.split(' ').filter((w) => w.length > 2 && wx.has(w)).length;
  return common >= 2;
}

/** 'yes' | 'no' | 'unknown' (nothing to compare on one side). */
export function receiverMatches(reading: Pick<ReceiptReading, 'receiver_name' | 'receiver_account_hint'>, accounts: PayAccount[], extraDigits: string[] = []): 'yes' | 'no' | 'unknown' {
  const known = accounts.filter((a) => a.number || a.holder);
  if (!known.length && !extraDigits.length) return 'unknown';
  if (!reading.receiver_name && !reading.receiver_account_hint) return 'unknown';
  if (reading.receiver_account_hint) {
    const last4 = reading.receiver_account_hint.replace(/\D/g, '').slice(-4);
    const ours = [...known.map((a) => (a.number ?? '').replace(/\D/g, '')), ...extraDigits].filter((d) => d.length >= 4);
    if (ours.some((d) => d.endsWith(last4))) return 'yes';
    if (ours.length) {
      // The hint did not match a number; a matching holder name can still clear it.
      if (reading.receiver_name && known.some((a) => a.holder && sameName(reading.receiver_name!, a.holder))) return 'yes';
      return 'no';
    }
  }
  if (reading.receiver_name) {
    const holders = known.filter((a) => a.holder);
    if (!holders.length) return 'unknown';
    return holders.some((a) => sameName(reading.receiver_name!, a.holder!)) ? 'yes' : 'no';
  }
  return 'unknown';
}

const SUCCESS = /exitos|aprobad|aceptad|realizad|completad|enviaste|listo|éxito|exito/i;
const FAILURE = /fallid|rechazad|pendiente|declinad|error|no se pudo|cancelad|en proceso/i;

export function checkReceipt(input: CheckInput): { flags: ReceiptFlag[]; verdict: ReceiptVerdict } {
  const { reading: r, expectedTotal, now } = input;
  const flags: ReceiptFlag[] = [];
  const add = (code: string, severity: FlagSeverity, text: string) => flags.push({ code, severity, text });

  if (!r.looks_like_receipt) add('not_receipt', 'block', 'La imagen no parece un comprobante de pago.');
  if (r.confidence < LOW_CONFIDENCE) add('low_confidence', 'warn', `Lectura poco segura (${Math.round(r.confidence * 100)} %): revisa la imagen con cuidado.`);

  if (r.currency && r.currency !== 'COP') add('currency', 'warn', `La moneda del comprobante es ${r.currency}, no pesos.`);
  if (r.amount === null) add('amount_unread', 'warn', 'No se pudo leer el valor del comprobante.');
  else if (r.amount < expectedTotal) add('amount_short', 'block', `Pago incompleto: pagó ${money(r.amount)} y el pedido es de ${money(expectedTotal)} (faltan ${money(expectedTotal - r.amount)}).`);
  else if (r.amount > expectedTotal) add('amount_over', 'warn', `Pago de más: pagó ${money(r.amount)} y el pedido es de ${money(expectedTotal)} (sobran ${money(r.amount - expectedTotal)}).`);

  const dest = receiverMatches(r, input.accounts, input.paymentInfoDigits ?? []);
  if (dest === 'no') add('receiver_mismatch', 'block', 'El destinatario no coincide con la cuenta del negocio.');
  else if (dest === 'unknown') add('receiver_unverified', 'info', 'Sin verificar destino (falta el dato en el comprobante o en las cuentas del negocio).');

  if (!r.date_time) add('date_unread', 'warn', 'No se pudo leer la fecha del comprobante.');
  else {
    const t = new Date(r.date_time).getTime();
    if (!Number.isFinite(t)) add('date_unread', 'warn', 'La fecha del comprobante no es válida.');
    else if (t > now.getTime() + 10 * 60_000) add('date_future', 'block', 'La fecha del comprobante está en el futuro.');
    else if (now.getTime() - t > MAX_RECEIPT_AGE_HOURS * 3_600_000) add('date_old', 'block', `El comprobante tiene más de ${MAX_RECEIPT_AGE_HOURS} horas.`);
  }

  if (!r.reference) add('reference_missing', 'info', 'El comprobante no muestra una referencia.');
  if (!input.duplicateOrderIds.length && input.duplicateElsewhere) add('reference_duplicate', 'block', `La referencia ${r.reference} ya se usó en otro negocio.`);
  if (input.duplicateOrderIds.length) add('reference_duplicate', 'block', `La referencia ${r.reference} ya se usó en otro pedido (#${input.duplicateOrderIds.join(', #')}).`);

  if (r.status_text) {
    if (FAILURE.test(r.status_text) && !SUCCESS.test(r.status_text)) add('status_not_success', 'block', `El estado dice "${r.status_text}", no parece un pago exitoso.`);
  } else add('status_missing', 'info', 'No se ve el estado de la transacción.');

  const blocks = flags.filter((f) => f.severity === 'block').length;
  const warns = flags.filter((f) => f.severity === 'warn').length;
  const verdict: ReceiptVerdict = blocks ? 'sospechoso' : warns ? 'revisar' : 'ok';
  return { flags, verdict };
}
