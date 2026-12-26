import type { Store } from '../../entities/index.js';

/**
 * The emojis a business answers with by WhatsApp reaction (approve / reject a receipt, accept /
 * decline a delivery batch). Pure functions: no database here.
 */
export const DEFAULT_APPROVE = '👍';
export const DEFAULT_REJECT = '👎';

/** Variation selector and skin tones removed, so 👍🏽 = 👍 and ❤️ = ❤. */
export function normalizeEmoji(raw: string): string {
  return raw.replace(/️|︎|[\u{1F3FB}-\u{1F3FF}]/gu, '').trim();
}

/** A single emoji (one visible symbol), at most 8 characters. Returns it trimmed, or an error text. */
export function validateEmoji(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') return { ok: false, error: 'Elige un emoji.' };
  const value = raw.trim();
  if (!value) return { ok: false, error: 'Elige un emoji.' };
  if (value.length > 8) return { ok: false, error: 'Usa un solo emoji.' };
  const Seg = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: string }) => { segment(s: string): Iterable<unknown> } }).Segmenter;
  const count = Seg ? [...new Seg(undefined, { granularity: 'grapheme' }).segment(value)].length : [...value].length;
  if (count !== 1) return { ok: false, error: 'Usa un solo emoji.' };
  if (!/\p{Extended_Pictographic}/u.test(value)) return { ok: false, error: 'Eso no es un emoji.' };
  return { ok: true, value };
}

/** Both emojis valid and different (compared normalized). Returns the error text or null. */
export function validateEmojiPair(a: unknown, b: unknown): string | null {
  const x = validateEmoji(a);
  if (!x.ok) return x.error;
  const y = validateEmoji(b);
  if (!y.ok) return y.error;
  if (normalizeEmoji(x.value) === normalizeEmoji(y.value)) return 'Los dos emojis deben ser distintos.';
  return null;
}

export const sameEmoji = (a: string, b: string): boolean => normalizeEmoji(a) === normalizeEmoji(b);

export type ReactionKind = 'approve' | 'reject' | null;

type EmojiConfig = Pick<Store, 'approve_emoji' | 'reject_emoji' | 'courier_accept_emoji' | 'courier_reject_emoji'>;

function kindOf(emoji: string, yes: string | undefined, no: string | undefined): ReactionKind {
  if (sameEmoji(emoji, yes || DEFAULT_APPROVE)) return 'approve';
  if (sameEmoji(emoji, no || DEFAULT_REJECT)) return 'reject';
  return null;
}

/** What a reaction of a receipt validator means for this business. */
export const receiptReactionKind = (store: EmojiConfig, emoji: string): ReactionKind => kindOf(emoji, store.approve_emoji, store.reject_emoji);
/** What a reaction of a courier means (accept = approve, decline = reject). */
export const courierReactionKind = (store: EmojiConfig, emoji: string): ReactionKind => kindOf(emoji, store.courier_accept_emoji, store.courier_reject_emoji);
