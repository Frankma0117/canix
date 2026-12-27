import { join } from 'node:path';
import { flushPendingAlerts, notifyAdmin } from '../../services/alerts/alert.service.js';
import { rm } from 'node:fs/promises';
import makeWASocket, { useMultiFileAuthState, fetchLatestBaileysVersion, downloadMediaMessage, normalizeMessageContent, Browsers, DisconnectReason, type WASocket, type ConnectionState, type WAMessage } from 'baileys';
import { Boom } from '@hapi/boom';
import qrcode from 'qrcode-terminal';
import { baileysLogger } from './logger.js';
import { toPcm16Mono16k } from '../../services/audio/ffmpeg.js';
import { transcribePcm } from '../../services/audio/stt.js';
import { usersModel } from '../../models/users.model.js';
import { contactsModel } from '../../models/contacts.model.js';
import { recordFirstConnect, stats as sendGuardStats } from './send-guard.js';
import { AUTH_DIR } from '../../config/paths.js';
import { isDemoJid, recordDemoMessage } from './demo-sink.js';
import { stripInternalRefs } from '../../shared/utils/wa-format.js';

/** After this many consecutive failed reconnects, stop retrying automatically (see start()). */
const MAX_RECONNECT_ATTEMPTS = 6;

export type IncomingHandler = (msg: {
  jid: string;
  /** The sender's phone jid when `jid` is an @lid (Baileys' key.remoteJidAlt) - WhatsApp's own
   *  mapping, available even when the local lid->phone store doesn't know this person yet. */
  altJid?: string;
  name?: string;
  text: string;
  /** True when `text` came from transcribing a voice note rather than being typed. */
  fromAudio?: boolean;
  /** The full WAMessage, present only when it carries an image - deliberately lazy: nothing here
   *  downloads the image bytes, only a caller that actually needs them (Fashion Mode mid-flow, see
   *  services/fashion/image/image-intake.ts) calls downloadMediaMessage() on it. Every other path ignores
   *  it exactly like before this field existed (only imageMessage.caption, via `text`, is used). */
  imageMessage?: WAMessage;
  /** Same laziness as imageMessage, for a document attachment (Fashion Mode's "send a PDF full of
   *  garment photos" bulk import, see services/fashion/image/pdf-intake.ts) - only downloaded if Fashion
   *  Mode actually consumes it as a PDF. */
  documentMessage?: WAMessage;
  /** Same laziness, for an incoming sticker - only downloaded when the sender is the admin
   *  teaching the bot a new one (see the sticker pack flow in bot-manager.ts). */
  stickerMessage?: WAMessage;
  /** Present for a WhatsApp "share contact" message (one or several at once) - no media download
   *  involved here, the vCard(s) are already inline on the message (see shared/utils/vcard.ts). */
  contactMessage?: WAMessage;
  /** Id of the message this one replies to (WhatsApp's "responder"), when it quotes one - lets a
   *  typed "sí"/"no" be tied to the exact reminder it answers (see services/reminders/reminder-prompts.service.ts). */
  quotedId?: string;
  /** A WhatsApp location pin (static or live). Only delivered on business numbers (see WaManagerOptions.business). */
  location?: IncomingLocation;
}) => Promise<void>;

/** A location message: coordinates plus the name/address WhatsApp attaches to a pinned place. */
export interface IncomingLocation {
  lat: number;
  lng: number;
  name?: string;
  address?: string;
  live: boolean;
}

/** Someone reacted to a message with an emoji (`targetId` = the message reacted to). */
export type ReactionHandler = (reaction: { jid: string; altJid?: string; targetId: string; emoji: string }) => Promise<void>;

/** A message written from the linked phone itself (or another linked device), not by this process. */
export type OwnMessageHandler = (msg: { jid: string; altJid?: string; text: string }) => Promise<void>;

export interface WaManagerOptions {
  /**
   * A business' own number (the order-taking assistant, see services/store/store-sessions.ts)
   * rather than Canix's: whoever writes is a customer, not a Canix user, so nothing learned from
   * this session's traffic is written to `users` / `contacts`.
   */
  business?: boolean;
}

/**
 * Manages ONE WhatsApp session: connection, QR, automatic reconnection and sending messages.
 * Canix itself runs on one (bot-manager.ts); each business of the order-taking assistant runs on
 * its own, with its own number and credentials folder (auth_info/<session>).
 */
export class WaManager {
  private sock: WASocket | undefined;
  private handler: IncomingHandler | undefined;
  private reactionHandler: ReactionHandler | undefined;
  private ownMessageHandler: OwnMessageHandler | undefined;
  private authDir: string;
  private readonly business: boolean;
  /** Log prefix: "[WA]" for Canix's own session, "[WA:<session>]" for a business'. */
  private readonly tag: string;
  /** Ids of the messages this process sent, to tell them apart from what a person typed on the phone. */
  private sentIds = new Set<string>();
  private stopping = false;
  private reconnectAttempt = 0;
  /** Guards against two overlapping start() calls opening two sockets on the same session at once. */
  private connecting = false;

  // WhatsApp itself can hand the same message to messages.upsert more than once (a reconnect
  // replaying its offline queue, a retry receipt, etc.) - with nothing tracking which message ids
  // were already handled, each redelivery ran the full agent loop again, which could genuinely
  // create a second reminder/message for one request (this is a real, separate cause of "duplicate
  // reminder" reports from the write-before-send race already fixed in task-scheduler.ts). Capped
  // at the last 500 ids (per jid+id, since ids aren't globally unique) so it can't grow unbounded.
  private seenMessageIds = new Set<string>();

  qr: string | undefined;
  connectionState: ConnectionState['connection'] = 'close';
  /**
   * Set when WhatsApp itself rejects the connection (HTTP 403 / DisconnectReason.forbidden).
   * This is the same signal that precedes number bans/restrictions, so we stop auto-retrying
   * and require an explicit manual reconnect instead of hammering the endpoint.
   */
  banSuspected = false;
  lastDisconnectCode: number | undefined;

  constructor(
    private session: string,
    options: WaManagerOptions = {},
  ) {
    this.authDir = join(AUTH_DIR, session);
    this.business = !!options.business;
    this.tag = this.business ? `[WA:${session}]` : '[WA]';
  }

  /** Registers the callback for messages a person sends from the linked phone itself. */
  onOwnMessage(handler: OwnMessageHandler): void {
    this.ownMessageHandler = handler;
  }

  private rememberSent(id: string | null | undefined): void {
    if (!id) return;
    this.sentIds.add(id);
    if (this.sentIds.size > 500) {
      const oldest = this.sentIds.values().next().value;
      if (oldest !== undefined) this.sentIds.delete(oldest);
    }
  }

  /** Registers the callback that processes incoming messages. */
  onMessage(handler: IncomingHandler): void {
    this.handler = handler;
  }

  /** Registers the callback that processes emoji reactions to messages. */
  onReaction(handler: ReactionHandler): void {
    this.reactionHandler = handler;
  }

  /**
   * fetchLatestBaileysVersion() hits a GitHub URL with no timeout of its own - on a flaky/blocked
   * network it can hang far longer than anyone will wait for a QR, silently stalling start()
   * (and therefore reconnect()/useNewNumber()). Race it against a timeout and fall back to
   * Baileys' own bundled default version (used automatically when `version` is omitted).
   */
  private async resolveVersion(): Promise<[number, number, number] | undefined> {
    try {
      const { version } = await Promise.race([
        fetchLatestBaileysVersion(),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 10_000)),
      ]);
      return version as [number, number, number];
    } catch {
      console.log('[WA] Could not fetch the latest Baileys version in time; using the bundled default.');
      return undefined;
    }
  }

  private async buildSocket() {
    const { state, saveCreds } = await useMultiFileAuthState(this.authDir);
    // Whether this session was ALREADY linked before this start() call (vs. a fresh QR pairing) -
    // captured here, before connecting, so the send-guard warm-up ramp (see recordFirstConnect()
    // below) knows not to restart its clock on an ordinary reconnect/restart of an established
    // number, only on a genuinely new pairing.
    const wasAlreadyLinked = Boolean(state.creds.registered);
    const version = await this.resolveVersion();
    const sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: state,
      logger: baileysLogger,
      printQRInTerminal: false,
      markOnlineOnConnect: false,
      // Baileys' own default is a fixed macOS/Chrome signature, but leaving it implicit means a
      // future Baileys upgrade can silently change it - WhatsApp seeing "the same linked device"
      // report a different browser across restarts is itself a suspicious-churn signal. Pinning it
      // here keeps the identity stable for the life of this session regardless of library updates.
      browser: Browsers.macOS('Chrome'),
      // Baileys defaults to `syncFullHistory: true`, which right after linking (or any reconnect)
      // makes WhatsApp push a heavy burst of historical chat data to the socket in one shot - a
      // real human's WhatsApp Web client does this too, but this bot never reads or uses any of
      // that history (see messages.upsert below, which only ever acts on type 'notify'), so for
      // this account it's pure unnecessary bulk traffic right after connecting, exactly the kind of
      // "unusual data pattern" that triggers WhatsApp's automated account reviews. Turning both of
      // these off skips requesting/downloading that history sync entirely.
      syncFullHistory: false,
      shouldSyncHistoryMessage: () => false,
    });
    return { sock, saveCreds, wasAlreadyLinked };
  }

  async start(): Promise<void> {
    if (this.connecting || this.isConnected()) return; // never open a second socket on top of a live/pending one
    this.connecting = true;
    this.stopping = false;

    const built = await this.buildSocket().catch((err) => {
      this.connecting = false;
      throw err;
    });
    const { sock, saveCreds, wasAlreadyLinked } = built;
    this.sock = sock;

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', (update) => {
      const { connection, lastDisconnect, qr } = update;
      if (qr) {
        this.qr = qr;
        console.log('%s Scan this QR with WhatsApp (Linked devices)%s', this.tag, this.business ? ' - also shown in the portal.' : ':');
        if (!this.business) qrcode.generate(qr, { small: true });
      }
      if (connection) this.connectionState = connection;

      if (connection === 'open') {
        this.connecting = false;
        this.qr = undefined;
        this.reconnectAttempt = 0;
        this.banSuspected = false;
        recordFirstConnect(this.session, wasAlreadyLinked);
        console.log('%s Connected to WhatsApp.', this.tag);
        if (!this.business) setTimeout(() => void flushPendingAlerts(), 5_000).unref();
      }

      if (connection === 'close') {
        this.connecting = false;
        if (this.stopping) return; // intentional disconnect/logout, don't auto-retry

        const code = (lastDisconnect?.error as Boom | undefined)?.output?.statusCode;
        this.lastDisconnectCode = code;
        const loggedOut = code === DisconnectReason.loggedOut;
        const forbidden = code === DisconnectReason.forbidden; // 403
        console.log('%s Connection closed (code=%s).', this.tag, code ?? '?');

        if (loggedOut) {
          console.log('[WA] Session closed. Deleting credentials so a new QR can be generated.');
          void rm(this.authDir, { recursive: true, force: true });
          if (!this.business) void notifyAdmin({ key: 'wa-logged-out', title: 'WhatsApp se desvinculó: hay que escanear el QR de nuevo', severity: 'critical', source: 'whatsapp' });
          return;
        }

        if (forbidden) {
          // A 403 means WhatsApp's servers rejected the connection outright - this is the same
          // signal that shows up right before/during a number ban or temporary restriction.
          // Auto-retrying in a loop here is exactly the "suspicious automated behaviour" pattern
          // that gets numbers flagged, so we stop and wait for a deliberate manual reconnect
          // (see /api/connection/reconnect) instead. Credentials are kept intact - this is not
          // a logout, so there is no new QR to generate.
          this.banSuspected = true;
          if (!this.business) void notifyAdmin({ key: 'wa-ban-suspected', title: 'WhatsApp respondió 403: posible bloqueo del número', detail: 'No se reintenta solo; revisa el número y reconecta desde el portal.', severity: 'critical', source: 'whatsapp' });
          console.log(
            '[WA] WhatsApp answered 403 (forbidden). It may be a temporary or permanent ban of the number. ' +
              'NOT retrying automatically: check the number in the official WhatsApp app before ' +
              'reconnecting manually from the portal.',
          );
          return;
        }

        if (this.reconnectAttempt >= MAX_RECONNECT_ATTEMPTS) {
          console.log('[WA] Too many failed attempts, giving up. Reconnect from the portal.');
          if (!this.business) void notifyAdmin({ key: 'wa-gave-up', title: 'WhatsApp no logra reconectar', detail: `Demasiados intentos fallidos (código ${code ?? '?'}). Reconecta desde el portal.`, severity: 'critical', source: 'whatsapp' });
        } else {
          const delay = Math.min(60_000, 2_000 * 2 ** this.reconnectAttempt);
          this.reconnectAttempt += 1;
          console.log('%s Retrying connection in %ds...', this.tag, delay / 1000);
          setTimeout(() => void this.start(), delay);
        }
      }
    });

    // WhatsApp's privacy-preserving id (@lid) for a contact/user is learned from traffic, not
    // looked up on demand - persist every pairing as we learn it so sends/identity checks can
    // use it later (see contactsModel.sendTarget / bot-manager's user lookup).
    sock.ev.on('lid-mapping.update', ({ pn, lid }) => {
      if (this.business) return; // a business' customers are not Canix users
      usersModel.setLid(pn, lid);
      contactsModel.setLidForPhoneJid(pn, lid);
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify') return;
      for (const m of messages) {
        const jid = m.key.remoteJid;
        if (!jid || jid === 'status@broadcast' || jid.endsWith('@g.us')) continue; // ignore groups/status
        if (m.key.fromMe) {
          // The bot's number is a dedicated one, so its own messages are normally nothing to act on.
          // On a business number, though, a person can answer a customer straight from the phone:
          // that is told apart from what this process sent and handed over (see store-engine.ts).
          if (this.ownMessageHandler && m.key.id && !this.sentIds.has(m.key.id)) {
            const own = normalizeMessageContent(m.message);
            const ownText = own?.conversation ?? own?.extendedTextMessage?.text ?? own?.imageMessage?.caption ?? (own?.imageMessage ? '📷 Imagen' : own?.audioMessage ? '🎤 Audio' : '');
            if (ownText) {
              await this.ownMessageHandler({ jid, altJid: m.key.remoteJidAlt ?? undefined, text: ownText }).catch((err) =>
                console.error('%s Error processing an own message:', this.tag, (err as Error).message),
              );
            }
          }
          continue;
        }

        if (m.key.id) {
          const dedupeKey = `${jid}:${m.key.id}`;
          if (this.seenMessageIds.has(dedupeKey)) {
            console.log('[WA] Duplicate message %s (already processed), ignoring it.', dedupeKey);
            continue;
          }
          this.seenMessageIds.add(dedupeKey);
          if (this.seenMessageIds.size > 500) {
            const oldest = this.seenMessageIds.values().next().value;
            if (oldest !== undefined) this.seenMessageIds.delete(oldest);
          }
        }

        // WhatsApp wraps a message's real content under `ephemeralMessage`/`viewOnceMessage*` in
        // several very common cases (disappearing messages turned on for the chat, "view once"
        // photos/stickers, some client versions' default). Reading `m.message?.stickerMessage`
        // directly missed every one of those - the sticker (or image/contact) was silently there,
        // just one level deeper, so it fell through the `!text.trim() && !imageMessage && ...`
        // check below and got dropped with no error, no log, nothing - exactly the "a veces no lee
        // el sticker" symptom this was. `normalizeMessageContent` (from baileys) unwraps all of
        // that in a loop, so every extraction below sees the real content either way.
        const content = normalizeMessageContent(m.message);

        // An emoji reaction (👍 on a reminder or on one of the bot's questions) - an answer, not a
        // chat message. An empty emoji means the reaction was taken back: nothing to do.
        const reaction = content?.reactionMessage;
        if (reaction) {
          const targetId = reaction.key?.id;
          if (targetId && reaction.text) {
            try {
              await this.reactionHandler?.({ jid, altJid: m.key.remoteJidAlt ?? undefined, targetId, emoji: reaction.text });
            } catch (err) {
              console.error('[WA] Error processing a reaction:', (err as Error).message);
            }
          }
          continue;
        }

        let text = content?.conversation ?? content?.extendedTextMessage?.text ?? content?.imageMessage?.caption ?? '';
        let fromAudio = false;
        // Present only when this message carries an image - see IncomingHandler's comment. Passed
        // through as-is (never downloaded here); a bare image with no caption used to be silently
        // dropped by the `continue` below - now it reaches the handler, which restores that same
        // silent-drop behavior itself whenever Fashion Mode doesn't consume it (flag off, or the
        // user isn't actually waiting on one) - see bot-manager.ts. Still passed as the original
        // `m` (not `content`): downloadMediaMessage() unwraps ephemeral/view-once itself given the
        // full message, so nothing downstream needs to change.
        const imageMessage = content?.imageMessage ? m : undefined;
        // Same idea for documents (Fashion Mode's PDF bulk-import) - passed through untouched for
        // anything that isn't a fashion PDF, exactly like a document was ignored before this field
        // existed.
        const documentMessage = content?.documentMessage ? m : undefined;
        // Same idea for stickers (the bot's sticker pack, see bot-manager.ts) - passed through
        // untouched; only an admin's incoming sticker is ever actually downloaded.
        const stickerMessage = content?.stickerMessage ? m : undefined;
        // A shared contact (or several at once) - see shared/utils/vcard.ts / bot-manager.ts's save-with-
        // confirmation flow. No media download involved, the vCard(s) are already inline.
        const contactMessage = content?.contactMessage || content?.contactsArrayMessage ? m : undefined;

        // A location pin (static or live). Only a business number acts on it (customers' addresses
        // and couriers' places); Canix's own number keeps ignoring it exactly like before.
        const loc = content?.locationMessage ?? content?.liveLocationMessage;
        const location: IncomingLocation | undefined =
          this.business && loc && typeof loc.degreesLatitude === 'number' && typeof loc.degreesLongitude === 'number'
            ? {
                lat: loc.degreesLatitude,
                lng: loc.degreesLongitude,
                name: (content?.locationMessage?.name ?? undefined) || undefined,
                address: (content?.locationMessage?.address ?? undefined) || undefined,
                live: !content?.locationMessage,
              }
            : undefined;
        if (location && !text.trim()) text = (content?.liveLocationMessage?.caption ?? '').trim();

        if (!text.trim() && content?.audioMessage) {
          const transcribed = await this.transcribeIncomingAudio(m);
          if (transcribed) {
            text = transcribed;
            fromAudio = true;
          } else {
            await this.sendText(jid, 'No pude entender el audio 🙈 ¿me lo escribes o lo repites?').catch(() => {});
            continue;
          }
        }

        if (!text.trim() && !imageMessage && !documentMessage && !stickerMessage && !contactMessage && !location) continue;

        const name = m.pushName || undefined;

        // Mark it read (blue ticks) right as we start actually handling it - mirrors a person
        // opening the chat and reading the message before typing a reply. Best-effort: a failed
        // read receipt shouldn't stop the message from being answered.
        await sock.readMessages([m.key]).catch((err) => {
          console.error('[WA] Could not mark as read:', (err as Error).message);
        });

        try {
          const altJid = m.key.remoteJidAlt ?? undefined;
          const quotedId = content?.extendedTextMessage?.contextInfo?.stanzaId ?? undefined;
          await this.handler?.({ jid, altJid, name, text: text.trim(), fromAudio, imageMessage, documentMessage, stickerMessage, contactMessage, quotedId, location });
        } catch (err) {
          console.error('[WA] Error processing message:', (err as Error).message);
        }
      }
    });
  }

  /** Downloads a voice note and transcribes it locally (Vosk). Returns null if unavailable/failed. */
  private async transcribeIncomingAudio(m: WAMessage): Promise<string | null> {
    try {
      const buffer = await downloadMediaMessage(m, 'buffer', {});
      const pcm = await toPcm16Mono16k(buffer);
      return transcribePcm(pcm);
    } catch (err) {
      console.error('[WA] Error transcribing audio:', (err as Error).message);
      return null;
    }
  }

  /**
   * Actively looks up and persists a phone jid's @lid (if WhatsApp has one for it), instead of
   * only waiting to learn it passively from that person's incoming traffic. Used to enrich
   * contacts/users records for identification purposes (see add-contact.tool.ts,
   * grant-access.tool.ts, bot-manager's incoming-sender resolution).
   *
   * Deliberately NOT used to pick the *send* target anymore (see sendText/sendAudio below) - an
   * earlier version of this code forced every send through a lid resolved this way, on the theory
   * that phone-jid sends could fail for lid-primary accounts. In practice that made things worse:
   * real traffic showed messages only actually arrived for people who'd already written to the
   * bot (whose lid we'd learned from a real, live conversation - see the 'lid-mapping.update'
   * listener), while a *speculatively queried* lid for someone who'd never messaged first would
   * get accepted by sendMessage() with no error, yet silently never arrive. Baileys already knows
   * how to route a plain phone-jid send correctly on its own; forcing our own guessed lid in front
   * of it was actively harmful for exactly the "message someone cold" case that matters most here.
   */
  async prefetchLid(jid: string): Promise<string | null> {
    if (!this.sock || !jid.endsWith('@s.whatsapp.net')) return null;
    try {
      const lid = await this.sock.signalRepository.lidMapping.getLIDForPN(jid);
      if (lid) {
        if (!this.business) {
          usersModel.setLid(jid, lid);
          contactsModel.setLidForPhoneJid(jid, lid);
        }
        return lid;
      }
    } catch (err) {
      console.error('[WA] Could not resolve the lid of %s:', jid, (err as Error).message);
    }
    return null;
  }

  /**
   * Checks whether a phone jid is an actual, reachable WhatsApp account - useful right when
   * saving a contact/granting access, to catch a bad number (missing indicativo, typo, etc.)
   * immediately instead of only failing later when someone finally tries to message it.
   * Returns null (unknown, never blocks on it) if unconnected or the check itself fails.
   */
  async checkOnWhatsApp(jid: string): Promise<boolean | null> {
    if (!this.sock) return null;
    try {
      const results = await this.sock.onWhatsApp(jid);
      return results?.[0]?.exists ?? null;
    } catch (err) {
      console.error('[WA] Could not check %s on WhatsApp:', jid, (err as Error).message);
      return null;
    }
  }

  /**
   * Same lookup as checkOnWhatsApp(), but also returns the normalized jid WhatsApp itself resolved
   * for that number - better than building it by hand (see phoneToJid in shared/utils/jid.ts) for a
   * raw number just typed, because WhatsApp sometimes routes an account through an @lid instead of
   * the plain phone jid, and only this lookup knows which one is right. Null if the socket isn't
   * connected, the lookup fails, or the number doesn't exist on WhatsApp.
   */
  async resolveOnWhatsApp(numberOrJid: string): Promise<{ jid: string; exists: boolean } | null> {
    if (!this.sock) return null;
    try {
      const results = await this.sock.onWhatsApp(numberOrJid);
      const match = results?.[0];
      return match ?? null;
    } catch (err) {
      console.error('[WA] Could not resolve %s on WhatsApp:', numberOrJid, (err as Error).message);
      return null;
    }
  }

  /**
   * WhatsApp requires a "trusted_contact" privacy token to exist between you and a jid for
   * messages to reliably reach them - Baileys normally issues this itself, but only as a
   * fire-and-forget call made AFTER the message is already sent (see messages-send.js), which
   * races the very first message to someone new against the token actually landing server-side.
   * Awaiting it here first closes that race for a first-contact send; it's a no-op-ish cheap call
   * for someone already trusted (an existing conversation), so it's safe to do on every send.
   */
  private async ensurePrivacyToken(jid: string): Promise<void> {
    if (!this.sock || jid.endsWith('@g.us') || jid === 'status@broadcast') return;
    try {
      await this.sock.issuePrivacyTokens([jid]);
    } catch (err) {
      // Best-effort - if this fails we still attempt the actual send below rather than blocking it.
      console.error('[WA] Could not issue the privacy token for %s:', jid, (err as Error).message);
    }
    try {
      // Subscribing to presence is the other half of "cold" first-contact sends actually landing
      // reliably: on its own issuePrivacyTokens() sometimes isn't enough to make a brand new jid
      // (one that has never messaged this number before) resolve a session in time for the very
      // first sendMessage() right after - real traffic showed a subscribe here noticeably reduces
      // that "sent without error but never arrived" failure mode. Also best-effort/non-blocking.
      await this.sock.presenceSubscribe(jid);
    } catch (err) {
      console.error('[WA] Could not subscribe to the presence of %s:', jid, (err as Error).message);
    }
  }

  /** Sends a text message to a JID (e.g. 573001234567@s.whatsapp.net) - sent exactly as given,
   *  no lid substitution (see prefetchLid's comment for why). */
  async sendText(jid: string, text: string): Promise<void> {
    if (isDemoJid(jid)) return recordDemoMessage(jid, text);
    if (!this.sock) throw new Error('WhatsApp no está conectado');
    await this.ensurePrivacyToken(jid);
    console.log('[WA] Sending text to %s', jid);
    const sent = await this.sock.sendMessage(jid, { text: stripInternalRefs(text) });
    this.rememberSent(sent?.key.id);
  }

  /** Same as sendText, returning the sent message's id (null if WhatsApp didn't give one back) so
   *  a later quoted reply to it can be recognized. */
  async sendTextWithId(jid: string, text: string): Promise<string | null> {
    if (isDemoJid(jid)) { recordDemoMessage(jid, text); return null; }
    if (!this.sock) throw new Error('WhatsApp no está conectado');
    await this.ensurePrivacyToken(jid);
    console.log('[WA] Sending text to %s', jid);
    const sent = await this.sock.sendMessage(jid, { text: stripInternalRefs(text) });
    this.rememberSent(sent?.key.id);
    return sent?.key.id ?? null;
  }

  /** Sends a WhatsApp voice note (ogg/opus, played inline like a recorded ptt message). */
  async sendAudio(jid: string, audio: Buffer): Promise<void> {
    if (isDemoJid(jid)) return recordDemoMessage(jid, '[nota de voz]', 'audio');
    if (!this.sock) throw new Error('WhatsApp no está conectado');
    await this.ensurePrivacyToken(jid);
    console.log('[WA] Sending audio to %s', jid);
    const sent = await this.sock.sendMessage(jid, { audio, mimetype: 'audio/ogg; codecs=opus', ptt: true });
    this.rememberSent(sent?.key.id);
  }

  /** Sends a WhatsApp sticker (static webp). Best-effort - a sticker send failing should never
   *  block the actual text reply/confirmation that already went out alongside it. */
  async sendSticker(jid: string, webp: Buffer): Promise<void> {
    if (isDemoJid(jid)) return recordDemoMessage(jid, '[sticker]', 'sticker');
    if (!this.sock) throw new Error('WhatsApp no está conectado');
    await this.ensurePrivacyToken(jid);
    console.log('[WA] Sending sticker to %s', jid);
    const sent = await this.sock.sendMessage(jid, { sticker: webp });
    this.rememberSent(sent?.key.id);
  }

  /** Sends an image by its public URL (Baileys/WhatsApp fetches it directly - no need to
   *  download+reupload) with an optional caption. Used by Fashion Mode to show a recommended
   *  outfit's actual garment photos (see services/fashion/flows/outfit.flow.ts). Best-effort at the call
   *  site - never let an image failing to send block the text summary that goes with it. */
  /** Sends an image by URL; returns the message id (null if WhatsApp didn't give one back) so a
   *  reaction to it can be recognized later. */
  async sendImage(jid: string, url: string, caption?: string): Promise<string | null> {
    if (isDemoJid(jid)) { recordDemoMessage(jid, caption ?? '[imagen]', 'image'); return null; }
    if (!this.sock) throw new Error('WhatsApp no está conectado');
    await this.ensurePrivacyToken(jid);
    console.log('[WA] Sending image to %s', jid);
    const sent = await this.sock.sendMessage(jid, { image: { url }, caption: caption === undefined ? undefined : stripInternalRefs(caption) });
    this.rememberSent(sent?.key.id);
    return sent?.key.id ?? null;
  }

  /** Sends an image from its bytes (a product photo kept on this server) with an optional caption. */
  async sendImageBuffer(jid: string, image: Buffer, caption?: string): Promise<string | null> {
    if (isDemoJid(jid)) { recordDemoMessage(jid, caption ?? '[imagen]', 'image'); return null; }
    if (!this.sock) throw new Error('WhatsApp no está conectado');
    await this.ensurePrivacyToken(jid);
    console.log('%s Sending image to %s', this.tag, jid);
    const sent = await this.sock.sendMessage(jid, { image, caption: caption === undefined ? undefined : stripInternalRefs(caption) });
    this.rememberSent(sent?.key.id);
    return sent?.key.id ?? null;
  }

  /** Downloads the bytes of an incoming media message (image, document...). */
  async downloadMedia(message: WAMessage): Promise<Buffer> {
    return downloadMediaMessage(message, 'buffer', {});
  }

  /** This bot's own phone number (digits only), once connected - e.g. for "write to +57..." texts. */
  ownPhone(): string | null {
    const id = this.sock?.user?.id;
    return id ? id.split('@')[0].split(':')[0] : null;
  }

  /** Briefly shows "typing..." (feedback to the user). */
  async sendTyping(jid: string): Promise<void> {
    try {
      await this.sock?.sendPresenceUpdate('composing', jid);
    } catch {
      /* no critico */
    }
  }

  isConnected(): boolean {
    return this.connectionState === 'open';
  }

  /** Current send-guard budget snapshot for this session (see send-guard.ts) - used by the admin
   *  panel's Connection page so the daily caps/warm-up ramp are actually visible, not just trusted. */
  sendGuardStats() {
    return sendGuardStats(this.session);
  }

  /**
   * Resolves a "@lid" jid to its underlying phone-number jid via Baileys' own PN<->LID mapping
   * store, for the (rare) case a known user's very first message arrives via lid before the
   * 'lid-mapping.update' event has had a chance to persist the pairing (see bot-manager.ts).
   * Returns null if unconnected or the mapping isn't known yet.
   */
  async resolveLidToPhoneJid(lid: string): Promise<string | null> {
    if (!this.sock) return null;
    try {
      return await this.sock.signalRepository.lidMapping.getPNForLID(lid);
    } catch {
      return null;
    }
  }

  /**
   * Manually re-establishes the connection without restarting the whole process, e.g. from the
   * admin panel's "Reconectar" button. Only does something when the socket is actually idle -
   * calling it while already connected/connecting is a no-op, and the reconnect() itself needs
   * to be explicit rather than automatic once a 403 has been seen (see connection.update above).
   */
  async reconnect(): Promise<void> {
    if (this.connecting || this.isConnected()) return;
    this.reconnectAttempt = 0;
    this.banSuspected = false;
    await this.start();
  }

  /** Logs the session out and deletes its stored credentials, so the next start() shows a fresh QR. */
  async logout(): Promise<void> {
    this.stopping = true;
    if (this.isConnected()) {
      // Only worth telling WhatsApp's servers about the logout when the socket is actually live -
      // sending it over a connection they already closed (e.g. after a 403) just waits on a
      // request that can never get a reply, delaying everything behind it for no reason.
      try {
        await Promise.race([
          this.sock?.logout(),
          new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 8_000)),
        ]);
      } catch {
        /* the socket may already be closed, or WhatsApp didn't answer in time - either way, proceed */
      }
    }
    this.sock = undefined;
    this.qr = undefined;
    this.connectionState = 'close';
    this.reconnectAttempt = 0;
    this.banSuspected = false;
    await rm(this.authDir, { recursive: true, force: true });
  }

  /**
   * Abandons the current number and starts fresh: discards stored credentials and immediately
   * shows a new QR, so a *different* phone number can be linked instead. This is the deliberate,
   * manual escape hatch for when the linked number is flagged/blocked (banSuspected) and waiting
   * on it (via reconnect()) isn't an option - it is never triggered automatically, only by an
   * explicit admin action, since repeatedly discarding/relinking on its own would itself look
   * like the kind of churn that gets numbers flagged.
   */
  async useNewNumber(): Promise<void> {
    await this.logout();
    await this.start();
  }
}
