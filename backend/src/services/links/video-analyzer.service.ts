import { execFile } from 'node:child_process';
import { existsSync, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { env } from '../../config/env.js';
import { transcribePcm } from '../audio/stt.js';
import { mimeOfMedia } from '../store/store-media.service.js';

export interface VideoAnalysis {
  transcript: string;
  frameNotes: string;
}

const VIDEO_HOST_RE = /(^|\.)(youtube\.com|youtu\.be|tiktok\.com|instagram\.com|facebook\.com|fb\.watch|x\.com|twitter\.com)$/i;
const DOWNLOAD_TIMEOUT_MS = 90_000;
const FFMPEG_TIMEOUT_MS = 90_000;
const MAX_SECONDS = 180;
const MAX_FRAMES = 6;
const MAX_PCM_BYTES = MAX_SECONDS * 16_000 * 2 + 64_000;
const MAX_NOTES = 1500;
const MAX_TRANSCRIPT = 3000;

export function isVideoHost(hostname: string): boolean {
  return VIDEO_HOST_RE.test(hostname);
}

const DEFAULT_TOOLS = '/opt/canix/tools';
const toolCache = new Map<string, string | null>();

async function findTool(name: 'yt-dlp' | 'ffmpeg' | 'ffprobe'): Promise<string | null> {
  if (toolCache.has(name)) return toolCache.get(name)!;
  const envKey = name === 'yt-dlp' ? 'YTDLP_PATH' : name === 'ffmpeg' ? 'FFMPEG_PATH' : 'FFPROBE_PATH';
  const def = path.posix.join(DEFAULT_TOOLS, name);
  const candidate = process.env[envKey]?.trim() || (existsSync(def) ? def : name);
  const versionArg = name === 'yt-dlp' ? '--version' : '-version';
  const found = await new Promise<string | null>((resolve) => {
    try {
      execFile(candidate, [versionArg], { timeout: 10_000, windowsHide: true }, (err) => resolve(err ? null : candidate));
    } catch {
      resolve(null);
    }
  });
  toolCache.set(name, found);
  return found;
}

const NICE = ['/usr/bin/nice', '/bin/nice'].find((p) => existsSync(p)) ?? null;

function run(bin: string, args: string[], opts: { timeout: number; cwd: string; encoding?: 'utf8' | 'buffer'; maxBuffer?: number }): Promise<string> {
  return new Promise((resolve, reject) => {
    const [cmd, cmdArgs] = NICE ? [NICE, ['-n', '19', bin, ...args]] : [bin, args];
    try {
      execFile(
        cmd,
        cmdArgs,
        {
          timeout: opts.timeout,
          cwd: opts.cwd,
          windowsHide: true,
          maxBuffer: opts.maxBuffer ?? 2_000_000,
          env: { ...process.env, XDG_CACHE_HOME: path.join(opts.cwd, 'cache') },
        },
        (err, stdout) => (err ? reject(err) : resolve(String(stdout))),
      );
    } catch (err) {
      reject(err);
    }
  });
}

// One video at a time: downloading and decoding is heavy for a shared server.
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn, fn);
  queue = next.catch(() => undefined);
  return next;
}

const FRAME_PROMPT =
  'Describe en español, en 1 o 2 frases cortas, qué se ve en este fotograma de un video (personas, objetos, lugar, acción) ' +
  'y transcribe cualquier texto visible en pantalla. No inventes nada que no se vea.';

async function describeFrame(image: Buffer): Promise<string> {
  const { endpoint, model, timeoutMs } = env.fashion.llmVision;
  if (!env.fal.apiKey) return '';
  try {
    const res = await fetch(`https://fal.run/${endpoint}`, {
      method: 'POST',
      headers: { Authorization: `Key ${env.fal.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: FRAME_PROMPT, image_url: `data:${mimeOfMedia('frame.jpg')};base64,${image.toString('base64')}`, model }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return '';
    const out = ((await res.json()) as { output?: string }).output;
    return typeof out === 'string' ? out.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
  } catch {
    return '';
  }
}

async function analyzeVideoNow(url: string): Promise<VideoAnalysis> {
  const empty: VideoAnalysis = { transcript: '', frameNotes: '' };
  const [ytdlp, ffmpeg] = await Promise.all([findTool('yt-dlp'), findTool('ffmpeg')]);
  if (!ytdlp || !ffmpeg) return empty;
  const ffprobe = await findTool('ffprobe');

  const dir = path.join(os.tmpdir(), `canix-video-${crypto.randomBytes(6).toString('hex')}`);
  try {
    await fs.mkdir(dir, { recursive: true });

    try {
      await run(
        ytdlp,
        [
          '-f', 'worst[ext=mp4]/worst', '--no-playlist', '--no-warnings', '--max-filesize', '50M',
          '--match-filter', `duration<=?${MAX_SECONDS}`, '-o', path.join(dir, 'video.%(ext)s'), url,
        ],
        { timeout: DOWNLOAD_TIMEOUT_MS, cwd: dir },
      );
    } catch {
      return empty;
    }
    const videoFile = (await fs.readdir(dir)).find((f) => f.startsWith('video.') && !f.endsWith('.part'));
    if (!videoFile) return empty;
    const video = path.join(dir, videoFile);

    // Audio -> raw PCM16 mono 16 kHz (what Vosk expects).
    let transcript = '';
    try {
      const pcmPath = path.join(dir, 'audio.pcm');
      await run(ffmpeg, ['-nostdin', '-y', '-i', video, '-t', String(MAX_SECONDS), '-vn', '-ac', '1', '-ar', '16000', '-f', 's16le', pcmPath], {
        timeout: FFMPEG_TIMEOUT_MS,
        cwd: dir,
      });
      const pcm = await fs.readFile(pcmPath);
      if (pcm.length > 8000) transcript = transcribePcm(pcm.subarray(0, MAX_PCM_BYTES)) ?? '';
    } catch {
      transcript = '';
    }

    // Up to MAX_FRAMES evenly spaced frames, 512 px wide.
    let duration = 0;
    if (ffprobe) {
      try {
        duration = Number((await run(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', video], { timeout: 15_000, cwd: dir })).trim());
      } catch {
        duration = 0;
      }
    }
    if (!Number.isFinite(duration) || duration <= 0) duration = 30;
    duration = Math.min(duration, MAX_SECONDS);
    const count = Math.max(1, Math.min(MAX_FRAMES, Math.floor(duration / 3)));
    const notes: string[] = [];
    for (let i = 0; i < count; i++) {
      const at = (duration * (i + 0.5)) / count;
      const frame = path.join(dir, `f${i}.jpg`);
      try {
        await run(ffmpeg, ['-nostdin', '-y', '-ss', at.toFixed(2), '-i', video, '-frames:v', '1', '-vf', 'scale=512:-2', '-q:v', '5', frame], {
          timeout: 30_000,
          cwd: dir,
        });
        const note = await describeFrame(await fs.readFile(frame));
        if (note) notes.push(`[${Math.round(at)}s] ${note}`);
      } catch {
        // skip this frame
      }
    }

    return { transcript: transcript.slice(0, MAX_TRANSCRIPT), frameNotes: notes.join('\n').slice(0, MAX_NOTES) };
  } catch {
    return empty;
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Downloads a short video (<=180 s, <=50 MB), transcribes its audio and describes some frames. Never throws. */
export function analyzeVideo(url: string): Promise<VideoAnalysis> {
  return serial(() => analyzeVideoNow(url));
}
