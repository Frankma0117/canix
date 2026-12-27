import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import nodemailer from 'nodemailer';
import { db } from '../../database/connection.js';
import { env } from '../../config/env.js';
import { usersModel } from '../../models/users.model.js';
import { permissionsModel } from '../../models/permissions.model.js';
import { phoneToJid } from '../../shared/utils/jid.js';
import { issueTemporaryPassword } from './web-auth.service.js';
import { renderEmail } from '../mail/email-template.js';

/**
 * Administrator password recovery by e-mail. Two factors: a 6-digit code mailed to ADMIN_EMAIL and
 * the administrator's WhatsApp number. Only a salted SHA-256 of the code is stored; it expires in
 * 10 minutes, allows 5 attempts and a new request invalidates the previous one. Every failure gets
 * the same generic answer so nothing is revealed about which factor failed.
 */
const CODE_TTL_MIN = 10;
const MAX_ATTEMPTS = 5;
export const RECOVERY_FAILURE = 'Código o número incorrectos.';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}
export type Mailer = (msg: MailMessage) => Promise<void>;

const smtpMailer: Mailer = async (msg) => {
  const { smtp } = env.adminRecovery;
  const transport = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    auth: smtp.user ? { user: smtp.user, pass: smtp.pass } : undefined,
    // Servidor propio en el mismo equipo (loopback): su certificado es autofirmado.
    ...(/^(127\.0\.0\.1|localhost)$/.test(smtp.host) ? { tls: { rejectUnauthorized: false } } : {}),
  });
  await transport.sendMail({ from: smtp.from || smtp.user, ...msg });
};

/** True when ADMIN_EMAIL and SMTP are filled in (shared with the alert service). */
export function isAdminMailConfigured(): boolean {
  return config().configured;
}

/** Sends one e-mail to the administrator (ADMIN_EMAIL) through the same SMTP transport. Throws if not configured or on failure. */
export async function sendAdminEmail(msg: { subject: string; text: string }): Promise<void> {
  const c = config();
  if (!c.configured) throw new Error('Correo del administrador no configurado.');
  await mailer({ to: c.email, subject: msg.subject, text: msg.text });
}

let mailer: Mailer = smtpMailer;
/** Tests inject a fake transport here; call with no argument to restore SMTP. */
export function setRecoveryMailer(m?: Mailer): void {
  mailer = m ?? smtpMailer;
}

/** Test seam: the settings are read through this so a test can enable/disable the feature. */
let configOverride: { email: string; configured: boolean } | null = null;
export function setRecoveryConfigForTests(c: { email: string; configured: boolean } | null): void {
  configOverride = c;
}
function config(): { email: string; configured: boolean } {
  if (configOverride) return configOverride;
  const { email, smtp } = env.adminRecovery;
  return { email, configured: !!(email && smtp.host && (smtp.from || smtp.user)) };
}

const utc = (offsetMs = 0) => new Date(Date.now() + offsetMs).toISOString().replace('T', ' ').slice(0, 19);
const hashCode = (code: string, salt: string) => createHash('sha256').update(`${salt}:${code}`).digest();

/** f***u@gmail.com - enough for the owner to recognise it, not enough to leak it. */
export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  const head = local.slice(0, 1);
  const tail = local.length > 2 ? local.slice(-1) : '';
  return `${head}***${tail}@${domain}`;
}

export async function requestRecovery(): Promise<{ maskedEmail?: string }> {
  const cfg = config();
  if (!cfg.configured) {
    console.warn('[AUTH] Recuperación de administrador solicitada pero ADMIN_EMAIL/SMTP_* no están configurados.');
    return {};
  }
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const salt = randomBytes(16).toString('hex');
  db.transaction(() => {
    db.prepare(`UPDATE admin_recovery_codes SET used_at = datetime('now') WHERE used_at IS NULL`).run();
    db.prepare('INSERT INTO admin_recovery_codes (code_hash, salt, expires_at) VALUES (?, ?, ?)').run(
      hashCode(code, salt).toString('hex'),
      salt,
      utc(CODE_TTL_MIN * 60_000),
    );
  })();
  try {
    const mail = renderEmail({
      preheader: `Tu código es ${code}. Vence en ${CODE_TTL_MIN} minutos.`,
      title: 'Recupera tu acceso a Canix',
      paragraphs: [
        `Usa este código para recuperar tu acceso. Vence en ${CODE_TTL_MIN} minutos.`,
        'Para usarlo también necesitas el número de WhatsApp del administrador.',
      ],
      highlight: { label: 'Tu código de recuperación', value: code },
      note: 'Si no fuiste tú, ignora este correo: nadie podrá entrar sin ese código y tu número de WhatsApp.',
    });
    await mailer({ to: cfg.email, subject: 'Código para recuperar tu acceso a Canix', ...mail });
    permissionsModel.recordAudit(null, usersModel.getAdmin()?.id ?? null, 'auth.admin_recovery_requested');
    return { maskedEmail: maskEmail(cfg.email) };
  } catch (err) {
    console.error('[AUTH] No se pudo enviar el correo de recuperación:', (err as Error).message);
    db.prepare(`UPDATE admin_recovery_codes SET used_at = datetime('now') WHERE used_at IS NULL`).run();
    return {};
  }
}

export class RecoveryError extends Error {
  constructor(message = RECOVERY_FAILURE) {
    super(message);
  }
}

/** Resolves the typed number to a user the same way the login does. */
function userByPhone(phone: string) {
  const digits = String(phone ?? '').replace(/\D/g, '');
  if (digits.length < 7) return undefined;
  return (
    usersModel.getByJidOrLid(phoneToJid(digits)) ??
    usersModel.getByJidOrLid(`${digits}@s.whatsapp.net`) ??
    usersModel.getByJidOrLid(`${digits}@lid`)
  );
}

/** Returns the one-time temporary password (must be changed at the next login). Throws RecoveryError. */
export async function verifyRecovery(input: { code: string; phone: string }, meta: { ip?: string } = {}): Promise<string> {
  const code = String(input.code ?? '').replace(/\D/g, '');
  const row = db
    .prepare(
      `SELECT * FROM admin_recovery_codes WHERE used_at IS NULL AND expires_at > ? AND attempts < ? ORDER BY id DESC LIMIT 1`,
    )
    .get(utc(), MAX_ATTEMPTS) as { id: number; code_hash: string; salt: string; attempts: number } | undefined;
  if (!row) throw new RecoveryError();

  const admin = usersModel.getAdmin();
  const typed = userByPhone(input.phone);
  const phoneOk = !!admin && !!typed && typed.id === admin.id;
  const a = hashCode(code.padStart(6, '0').slice(0, 6), row.salt);
  const codeOk = code.length === 6 && timingSafeEqual(a, Buffer.from(row.code_hash, 'hex'));

  if (!(codeOk && phoneOk)) {
    db.prepare(
      `UPDATE admin_recovery_codes SET attempts = attempts + 1,
         used_at = CASE WHEN attempts + 1 >= ? THEN datetime('now') ELSE used_at END WHERE id = ?`,
    ).run(MAX_ATTEMPTS, row.id);
    permissionsModel.recordAudit(null, admin?.id ?? null, 'auth.admin_recovery_failed', { ip: meta.ip });
    throw new RecoveryError();
  }

  // Claim the code atomically so two parallel requests can't both use it.
  const claimed = db.prepare(`UPDATE admin_recovery_codes SET used_at = datetime('now') WHERE id = ? AND used_at IS NULL`).run(row.id);
  if (claimed.changes !== 1) throw new RecoveryError();
  const pwd = await issueTemporaryPassword(admin!.id, null); // also closes the previous sessions
  permissionsModel.recordAudit(null, admin!.id, 'auth.admin_recovery_used', { ip: meta.ip });
  return pwd;
}
