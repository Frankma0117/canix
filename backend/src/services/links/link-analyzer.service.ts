import { execFile } from 'node:child_process';
import { existsSync, promises as fs } from 'node:fs';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { getAiClient } from '../../agent/llm-provider.js';
import { analyzeVideo } from './video-analyzer.service.js';
import { normalizeLinkKind, type LinkKind } from '../../entities/link.entity.js';

export interface LinkAnalysis {
  title: string;
  description: string;
  text: string;
  source: string;
  /** True when the video itself (audio + frames) was analyzed. */
  deepVideo?: boolean;
}

export interface LinkSummary {
  title: string;
  description: string;
  summary: string;
  keywords: string;
  kind: LinkKind | null;
  suggestedCategory: string | null;
}

const FETCH_TIMEOUT_MS = 10_000;
const MAX_BYTES = 1_500_000;
const MAX_TEXT = 4000;
const YTDLP_TIMEOUT_MS = 60_000;
const VIDEO_HOST = /(^|\.)(youtube\.com|youtu\.be|tiktok\.com|instagram\.com|facebook\.com|fb\.watch|x\.com|twitter\.com)$/i;

function isPrivateIp(ip: string): boolean {
  if (ip.includes(':')) {
    const l = ip.toLowerCase();
    if (l === '::1' || l === '::' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80')) return true;
    const mapped = l.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    return mapped ? isPrivateIp(mapped[1]) : false;
  }
  const [a, b] = ip.split('.').map(Number);
  return (
    a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
  );
}

async function assertPublicUrl(raw: string): Promise<URL> {
  const url = new URL(raw);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Solo se permiten links http/https.');
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Host no permitido.');
  }
  if (isIP(host)) {
    if (isPrivateIp(host)) throw new Error('Host no permitido.');
  } else {
    const addrs = await lookup(host, { all: true });
    if (addrs.length === 0 || addrs.some((a) => isPrivateIp(a.address))) throw new Error('Host no permitido.');
  }
  return url;
}

async function fetchLimited(url: string, accept = 'text/html,application/xhtml+xml,application/json'): Promise<string> {
  let current = url;
  for (let hop = 0; hop < 4; hop++) {
    await assertPublicUrl(current);
    const res = await fetch(current, {
      redirect: 'manual',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; CanixBot/1.0)', accept, 'accept-language': 'es,en;q=0.8' },
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      current = new URL(res.headers.get('location')!, current).toString();
      continue;
    }
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = res.body.getReader();
    while (total < MAX_BYTES) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      chunks.push(value);
      total += value.length;
    }
    await reader.cancel().catch(() => undefined);
    return Buffer.concat(chunks).toString('utf8').slice(0, MAX_BYTES);
  }
  throw new Error('Demasiadas redirecciones.');
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&nbsp;/g, ' ');
}

function metaContent(html: string, key: string): string {
  const tags = html.match(/<meta\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    const name = tag.match(/\b(?:property|name)\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase();
    if (name !== key) continue;
    const content = tag.match(/\bcontent\s*=\s*"([^"]*)"|\bcontent\s*=\s*'([^']*)'/i);
    const value = content?.[1] ?? content?.[2];
    if (value) return decodeEntities(value).trim();
  }
  return '';
}

function visibleText(html: string): string {
  const body = html
    .replace(/<(script|style|noscript|svg|head|template)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ');
  return decodeEntities(body).replace(/\s+/g, ' ').trim();
}

function oembedEndpoint(url: URL): string | null {
  const host = url.hostname.toLowerCase();
  if (/(^|\.)(youtube\.com|youtu\.be)$/.test(host)) {
    return `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url.toString())}`;
  }
  if (/(^|\.)tiktok\.com$/.test(host)) return `https://www.tiktok.com/oembed?url=${encodeURIComponent(url.toString())}`;
  return null;
}

const DEFAULT_YTDLP = '/opt/canix/tools/yt-dlp';
let ytdlpBinary: string | null | undefined;

async function findYtdlp(): Promise<string | null> {
  if (ytdlpBinary !== undefined) return ytdlpBinary;
  const candidate = process.env.YTDLP_PATH?.trim() || (existsSync(DEFAULT_YTDLP) ? DEFAULT_YTDLP : 'yt-dlp');
  ytdlpBinary = await new Promise<string | null>((resolve) => {
    try {
      execFile(candidate, ['--version'], { timeout: 10_000, windowsHide: true }, (err) => resolve(err ? null : candidate));
    } catch {
      resolve(null);
    }
  });
  return ytdlpBinary;
}

function cleanVtt(raw: string): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t === 'WEBVTT' || /-->/.test(t) || /^(Kind|Language|NOTE|STYLE)\b/.test(t) || /^\d+$/.test(t)) continue;
    const clean = decodeEntities(t.replace(/<[^>]+>/g, '')).trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out.join(' ');
}

async function fetchSubtitles(bin: string, url: string): Promise<string> {
  const dir = path.join(os.tmpdir(), `canix-link-${crypto.randomBytes(6).toString('hex')}`);
  try {
    await fs.mkdir(dir, { recursive: true });
    await new Promise<void>((resolve) => {
      execFile(
        bin,
        [
          '--skip-download', '--write-auto-subs', '--write-subs', '--sub-langs', 'es.*,en.*',
          '--convert-subs', 'vtt', '--no-playlist', '--no-warnings', '-o', path.join(dir, 'sub'), url,
        ],
        { timeout: YTDLP_TIMEOUT_MS, windowsHide: true, maxBuffer: 2_000_000, env: { ...process.env, XDG_CACHE_HOME: path.join(dir, 'cache') } },
        () => resolve(),
      );
    });
    const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.vtt'));
    if (files.length === 0) return '';
    files.sort((a, b) => Number(!/\.es/.test(a)) - Number(!/\.es/.test(b)));
    return cleanVtt(await fs.readFile(path.join(dir, files[0]), 'utf8'));
  } catch {
    return '';
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function analyzeLink(rawUrl: string, opts: { deepVideo?: boolean } = {}): Promise<LinkAnalysis> {
  const url = await assertPublicUrl(rawUrl);
  let title = '';
  let description = '';
  let text = '';
  const sources: string[] = [];

  try {
    const html = await fetchLimited(url.toString());
    title = decodeEntities(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '').replace(/\s+/g, ' ').trim();
    title = metaContent(html, 'og:title') || title;
    description = metaContent(html, 'og:description') || metaContent(html, 'description');
    text = visibleText(html);
    sources.push('página');
  } catch {
    // page unreachable: continue with oEmbed / subtitles
  }

  const oembed = oembedEndpoint(url);
  if (oembed) {
    try {
      const data = JSON.parse(await fetchLimited(oembed, 'application/json')) as { title?: string; author_name?: string };
      if (data.title) {
        title = title || data.title;
        text = `${data.title}${data.author_name ? ` (por ${data.author_name})` : ''}. ${text}`;
        sources.push('oembed');
      }
    } catch {
      // oEmbed is optional
    }
  }

  if (VIDEO_HOST.test(url.hostname)) {
    const bin = await findYtdlp();
    if (bin) {
      const subs = await fetchSubtitles(bin, url.toString());
      if (subs) {
        text = subs;
        sources.push('subtítulos');
      }
    }
  }

  let deepDone = false;
  if (opts.deepVideo && VIDEO_HOST.test(url.hostname)) {
    const video = await analyzeVideo(url.toString());
    if (video.transcript || video.frameNotes) {
      deepDone = true;
      text =
        (video.transcript ? `Transcripción del audio: ${video.transcript}\n` : '') +
        (video.frameNotes ? `Fotogramas:\n${video.frameNotes}\n` : '') +
        `Texto de la página: ${text}`;
      sources.push('video');
    }
  }

  return {
    title: title.slice(0, 200),
    description: description.slice(0, 500),
    text: text.slice(0, deepDone ? MAX_TEXT + 3000 : MAX_TEXT),
    source: sources.join('+') || 'ninguna',
    deepVideo: deepDone,
  };
}

export function isVideoLink(rawUrl: string): boolean {
  try {
    return VIDEO_HOST.test(new URL(rawUrl).hostname);
  } catch {
    return false;
  }
}

function parseJsonLoose(raw: string): Record<string, unknown> | null {
  const cleaned = raw.replace(/```(?:json)?/gi, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function str(v: unknown, max: number): string {
  if (Array.isArray(v)) v = v.join(', ');
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

export async function summarizeLink(
  url: string,
  analysis: LinkAnalysis,
  categories: string[],
): Promise<LinkSummary> {
  const fallback: LinkSummary = {
    title: analysis.title.slice(0, 80),
    description: analysis.description.slice(0, 300),
    summary: (analysis.description || analysis.text).slice(0, 600),
    keywords: '',
    kind: isVideoLink(url) ? 'video' : analysis.title || analysis.text ? 'article' : null,
    suggestedCategory: null,
  };
  if (!analysis.title && !analysis.description && !analysis.text) return fallback;
  try {
    const { client, model } = getAiClient();
    const prompt =
      `Analiza este contenido de un link y responde SOLO un JSON con las claves: title (máx 80 caracteres), ` +
      `description (1-2 frases), summary (hasta 600 caracteres con lo importante), keywords (5 a 10 palabras separadas por coma), ` +
      `kind (exactamente una de: video | article | product | other), ` +
      `suggestedCategory (exactamente una de [${categories.join(' | ')}] o null si ninguna encaja). Todo en español.\n\n` +
      `URL: ${url}\nTítulo: ${analysis.title}\nDescripción: ${analysis.description}\nTexto: ${analysis.text}`;
    const res = await client.chat.completions.create({
      model,
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.2,
      max_tokens: 700,
      response_format: { type: 'json_object' },
    });
    const data = parseJsonLoose(res.choices[0]?.message?.content ?? '');
    if (!data) return fallback;
    const suggested = str(data.suggestedCategory, 80);
    const match = categories.find((c) => c.toLowerCase() === suggested.toLowerCase());
    return {
      title: str(data.title, 80) || fallback.title,
      description: str(data.description, 300) || fallback.description,
      summary: str(data.summary, 600) || fallback.summary,
      keywords: str(data.keywords, 200),
      kind: normalizeLinkKind(data.kind) ?? fallback.kind,
      suggestedCategory: match ?? null,
    };
  } catch {
    return fallback;
  }
}
