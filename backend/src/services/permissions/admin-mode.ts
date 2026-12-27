/**
 * "Modo administrador" of the WhatsApp chat: the administrator is an ordinary client of the
 * platform (their own packages/permissions, managed from the panel) until they type
 * "modo administrador"; only then do the admin-only tools and menu open. In memory with a sliding
 * expiry on purpose: a restart or a long silence drops back to the safe client view.
 */
const IDLE_MS = 2 * 60 * 60 * 1000;
const active = new Map<number, number>();

export function isAdminModeActive(userId: number): boolean {
  const until = active.get(userId);
  if (!until) return false;
  if (until < Date.now()) {
    active.delete(userId);
    return false;
  }
  return true;
}

/** Refreshes the idle timer while the administrator keeps working in the mode. */
export function touchAdminMode(userId: number): void {
  if (isAdminModeActive(userId)) active.set(userId, Date.now() + IDLE_MS);
}

export function enterAdminMode(userId: number): void {
  active.set(userId, Date.now() + IDLE_MS);
}

export function exitAdminMode(userId: number): void {
  active.delete(userId);
}

function norm(text: string): string {
  return text.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z\s]/g, '').replace(/\s+/g, ' ');
}

export type AdminModeCommand = 'enter' | 'exit' | null;

export function parseAdminModeCommand(text: string): AdminModeCommand {
  const t = norm(text);
  if (t === 'modo administrador' || t === 'modo admin' || t === 'entrar modo administrador') return 'enter';
  if (t === 'salir modo administrador' || t === 'salir del modo administrador' || t === 'modo cliente' || t === 'salir modo admin') return 'exit';
  return null;
}
