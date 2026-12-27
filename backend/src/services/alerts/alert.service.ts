import { env } from '../../config/env.js';
import { adminAlertsModel, type AdminAlert } from '../../models/admin-alerts.model.js';
import { sendAdminEmail } from '../auth/admin-recovery.service.js';
import { getTwilioClient, isTwilioConfigured } from '../calls/twilio-client.js';

/**
 * Alerts for the administrator. notifyAdmin() never throws: it stores the alert, then tries
 * WhatsApp -> e-mail -> (critical only) a phone call, and leaves it pending for flushPendingAlerts()
 * when nothing worked. The same key inside the cooldown only counts one more occurrence.
 */
export type AlertSeverity = 'warning' | 'critical';

export interface AlertInput {
  key: string;
  title: string;
  detail?: string;
  severity?: AlertSeverity;
  source?: string;
  /** Ignores the cooldown (the admin's test alert). */
  force?: boolean;
}

export interface AlertTransports {
  whatsapp: (text: string) => Promise<void>;
  email: (subject: string, text: string) => Promise<void>;
  call: (message: string) => Promise<void>;
  now: () => number;
}

const COOLDOWN_MS: Record<AlertSeverity, number> = { warning: 30 * 60_000, critical: 10 * 60_000 };
const MAX_ATTEMPTS = 10;
const CRASH_KEYS = ['crash:uncaught', 'crash:startup'];

let whatsappSender: ((text: string) => Promise<void>) | null = null;
/** index.ts wires the WhatsApp session here; the sender must throw when the bot is not connected. */
export function setAlertWhatsAppSender(fn: ((text: string) => Promise<void>) | null): void {
  whatsappSender = fn;
}

const xmlEscape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!);

const realTransports: AlertTransports = {
  whatsapp: async (text) => {
    if (!whatsappSender) throw new Error('WhatsApp no disponible.');
    await whatsappSender(text);
  },
  email: (subject, text) => sendAdminEmail({ subject, text }),
  call: async (message) => {
    const to = env.alerts.callPhone;
    if (!to || !isTwilioConfigured()) throw new Error('Llamada de alerta no configurada.');
    await getTwilioClient().calls.create({
      to,
      from: env.twilio.phoneNumber,
      twiml: `<Response><Say language="es-MX">${xmlEscape(message)}</Say></Response>`,
    });
  },
  now: () => Date.now(),
};
let transports: AlertTransports = realTransports;
/** Tests inject fake transports / a clock here; call with null to restore the real ones. */
export function setAlertTransportsForTests(t: Partial<AlertTransports> | null): void {
  transports = t ? { ...realTransports, ...t } : realTransports;
  if (!t) lastByKey.clear();
}

const lastByKey = new Map<string, { at: number; id: number }>();

/** Clears secrets and long opaque strings, keeps at most 8 stack lines and `max` characters. */
export function sanitizeDetail(raw: string, max = 500): string {
  let s = String(raw ?? '');
  for (const secret of [env.twilio.authToken, env.adminRecovery.smtp.pass, env.adminToken, env.alerts.webhookSecret]) {
    if (secret && secret.length >= 6) s = s.split(secret).join('[oculto]');
  }
  s = s
    .replace(/(bearer\s+)[A-Za-z0-9._~+\/=-]+/gi, '$1[oculto]')
    .replace(/((?:token|secret|password|passwd|pass|api[_-]?key|authorization|key)["']?\s*[:=]\s*["']?)[^\s"',;]+/gi, '$1[oculto]')
    .replace(/[A-Za-z0-9_\-]{32,}/g, '[oculto]');
  const lines = s.split('\n');
  if (lines.length > 8) s = lines.slice(0, 8).join('\n');
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

const bogota = (ms: number) =>
  new Date(ms).toLocaleString('es-CO', { timeZone: 'America/Bogota', hour12: false, dateStyle: 'short', timeStyle: 'short' });

function sqliteToMs(s: string): number {
  return new Date(`${s.replace(' ', 'T')}Z`).getTime();
}

function formatMessage(row: AdminAlert, retry: boolean): string {
  const lines = [`⚠️ Canix: ${row.title}`];
  if (row.detail) lines.push(row.detail);
  if (row.source && row.source !== 'canix') lines.push(`Origen: ${row.source}`);
  if (row.occurrences > 1) lines.push(`Se repitió ${row.occurrences} veces.`);
  if (retry) lines.push(`(Aviso retrasado; ocurrió el ${bogota(sqliteToMs(row.created_at))})`);
  lines.push(`Hora: ${bogota(transports.now())}`);
  return lines.join('\n');
}

/** Tries the channels in order and records how it went. Returns true when someone was told. */
async function deliver(row: AdminAlert, retry = false): Promise<boolean> {
  try {
    adminAlertsModel.markAttempt(row.id);
    const text = formatMessage(row, retry);
    let waOk = false;
    let mailOk = false;
    let callOk = false;
    try {
      await transports.whatsapp(text);
      waOk = true;
    } catch {
      /* next channel */
    }
    if (waOk) {
      adminAlertsModel.markDelivered(row.id, 'whatsapp');
      return true;
    }
    try {
      await transports.email(`Canix: ${row.title}`.slice(0, 150), text);
      mailOk = true;
    } catch {
      /* next channel */
    }
    // Critical and nobody could be told, or WhatsApp itself is the problem and e-mail is all that worked.
    if (row.severity === 'critical' && (!mailOk || row.alert_key.startsWith('wa-'))) {
      try {
        await transports.call(`Canix reporta una falla crítica: ${row.title}`);
        callOk = true;
      } catch {
        /* nothing left to try */
      }
    }
    if (callOk) adminAlertsModel.markDelivered(row.id, 'call');
    else if (mailOk) adminAlertsModel.markDelivered(row.id, 'email');
    return callOk || mailOk;
  } catch (err) {
    console.error('[ALERTS] Delivery failed:', (err as Error).message);
    return false;
  }
}

/** Stores the alert and tells the administrator. Never throws; resolves when delivery was attempted. */
export async function notifyAdmin(input: AlertInput): Promise<void> {
  try {
    const severity: AlertSeverity = input.severity === 'critical' ? 'critical' : 'warning';
    const key = String(input.key || 'unknown').slice(0, 120);
    const now = transports.now();
    const last = lastByKey.get(key);
    if (!input.force && last && now - last.at < COOLDOWN_MS[severity]) {
      adminAlertsModel.bumpOccurrences(last.id);
      return;
    }
    const row = adminAlertsModel.create({
      key,
      severity,
      title: sanitizeDetail(input.title, 150),
      detail: sanitizeDetail(input.detail ?? ''),
      source: sanitizeDetail(input.source ?? 'canix', 60),
    });
    lastByKey.set(key, { at: now, id: row.id });
    await deliver(row);
  } catch (err) {
    console.error('[ALERTS] Could not record the alert:', (err as Error).message);
  }
}

let flushing = false;
/** Retries the undelivered alerts (max 20 per pass, 10 attempts each). Returns how many got through. */
export async function flushPendingAlerts(): Promise<number> {
  if (flushing) return 0;
  flushing = true;
  let sent = 0;
  try {
    for (const row of adminAlertsModel.listPending(20, MAX_ATTEMPTS)) {
      if (await deliver(row, true)) sent += 1;
    }
  } catch (err) {
    console.error('[ALERTS] Flush failed:', (err as Error).message);
  } finally {
    flushing = false;
  }
  return sent;
}

let started = false;
/** Called from index.ts after the bot starts: periodic retry + the "Canix volvió a iniciar" notice after a recent crash. */
export function startAlertJobs(): void {
  if (started) return;
  started = true;
  setInterval(() => void flushPendingAlerts(), 2 * 60_000).unref();
  try {
    const crash = CRASH_KEYS.map((k) => adminAlertsModel.recentByKey(k, 15)).find(Boolean);
    if (crash && !adminAlertsModel.recentByKey('startup', 15)) {
      void notifyAdmin({
        key: 'startup',
        title: 'Canix volvió a iniciar',
        detail: `Se reinició tras una falla: ${crash.title}`,
        severity: 'warning',
      });
    }
  } catch (err) {
    console.error('[ALERTS] Startup check failed:', (err as Error).message);
  }
}

/** Waits for a promise at most `ms` (used before process.exit so the notice has a chance to leave). */
export async function waitAtMost(p: Promise<unknown>, ms: number): Promise<void> {
  await Promise.race([p.catch(() => {}), new Promise((r) => setTimeout(r, ms).unref())]);
}
