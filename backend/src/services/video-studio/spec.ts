import { AccessError } from '../../models/permissions.model.js';

/** Contract shared with the Remotion taller (taller/src/lib/spec.ts). Keep both in sync. */
export const POSES = ['wave', 'point', 'celebrate', 'idle', 'none'] as const;
export const FORMATS = ['9x16', '16x9', '1x1'] as const;
export type Pose = (typeof POSES)[number];
export type Format = (typeof FORMATS)[number];

export interface Callout { x: number; y: number; text: string }
export interface Scene { image: string; title: string; sub?: string; callouts?: Callout[]; mascot?: { pose: Pose; side?: 'left' | 'right' }; seconds?: number; say?: string }
export interface Brand { name: string; from: string; mid: string; to: string; accent: string; bgFrom: string; bgTo: string; logo: string; mascot: string }
export interface VideoSpec {
  brand: Brand;
  format: Format;
  intro: { title: string; sub?: string; seconds?: number; say?: string };
  scenes: Scene[];
  outro: { title: string; cta: string; seconds?: number; say?: string };
  /** Step-by-step guide: "Paso N de M" badge and progress bar on every scene. */
  guide?: boolean;
}

const COLOR = /^#[0-9a-fA-F]{6}$/;
// Only files inside taller/public/proyectos/<project>/..., no traversal.
const ASSET = /^proyectos\/[a-z0-9_-]+\/[A-Za-z0-9_./-]+\.(png|jpe?g|webp)$/;

const text = (v: unknown, max: number, field: string, required = true): string => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s && required) throw new AccessError(`Falta ${field}.`);
  if (s.length > max) throw new AccessError(`${field} es demasiado largo (máximo ${max}).`);
  return s;
};
const num = (v: unknown, min: number, max: number, field: string): number | undefined => {
  if (v === undefined || v === null || v === '') return undefined;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new AccessError(`${field} debe estar entre ${min} y ${max}.`);
  return n;
};
const asset = (v: unknown, field: string): string => {
  const s = text(v, 200, field);
  if (!ASSET.test(s) || s.includes('..')) throw new AccessError(`${field} no es una imagen válida.`);
  return s;
};
const color = (v: unknown, field: string): string => {
  const s = text(v, 7, field);
  if (!COLOR.test(s)) throw new AccessError(`${field} debe ser un color #rrggbb.`);
  return s;
};

/** Validates and normalizes what the editor sends; anything unknown is dropped. */
export function parseSpec(raw: unknown): VideoSpec {
  const r = (raw ?? {}) as Record<string, any>;
  const b = (r.brand ?? {}) as Record<string, unknown>;
  const mascotRaw = text(b.mascot, 200, 'La mascota', false) || 'canix';
  const brand: Brand = {
    name: text(b.name, 40, 'El nombre de la marca'),
    from: color(b.from, 'Color inicial'), mid: color(b.mid, 'Color medio'), to: color(b.to, 'Color final'), accent: color(b.accent, 'Color de acento'),
    bgFrom: color(b.bgFrom, 'Fondo inicial'), bgTo: color(b.bgTo, 'Fondo final'),
    logo: asset(b.logo, 'El logo'),
    mascot: mascotRaw === 'canix' ? 'canix' : asset(mascotRaw, 'La mascota'),
  };
  const format = FORMATS.includes(r.format) ? (r.format as Format) : '9x16';
  if (!Array.isArray(r.scenes) || r.scenes.length < 1 || r.scenes.length > 10) throw new AccessError('El video necesita entre 1 y 10 escenas.');
  const scenes: Scene[] = r.scenes.map((s: Record<string, any>, i: number) => {
    const callouts = Array.isArray(s?.callouts) ? s.callouts : [];
    if (callouts.length > 5) throw new AccessError(`La escena ${i + 1} admite hasta 5 recuadros.`);
    const pose = POSES.includes(s?.mascot?.pose) ? (s.mascot.pose as Pose) : 'none';
    return {
      image: asset(s?.image, `La imagen de la escena ${i + 1}`),
      title: text(s?.title, 60, `El título de la escena ${i + 1}`),
      sub: text(s?.sub, 90, `El subtítulo de la escena ${i + 1}`, false) || undefined,
      callouts: callouts.map((c: Record<string, unknown>) => ({
        x: num(c?.x, 0, 100, 'La posición X') ?? 50,
        y: num(c?.y, 0, 100, 'La posición Y') ?? 50,
        text: text(c?.text, 60, `El texto de un recuadro de la escena ${i + 1}`),
      })),
      mascot: { pose, side: s?.mascot?.side === 'left' ? 'left' : 'right' },
      seconds: num(s?.seconds, 1.5, 15, 'Los segundos de la escena'),
      say: text(s?.say, 300, `Lo que dice la mascota en la escena ${i + 1}`, false) || undefined,
    };
  });
  return {
    brand,
    format,
    intro: { title: text(r.intro?.title, 50, 'El título de la intro'), sub: text(r.intro?.sub, 90, 'El subtítulo de la intro', false) || undefined, seconds: num(r.intro?.seconds, 1, 8, 'Los segundos de la intro'), say: text(r.intro?.say, 300, 'Lo que dice la mascota en la intro', false) || undefined },
    scenes,
    outro: { title: text(r.outro?.title, 60, 'El título del cierre'), cta: text(r.outro?.cta, 60, 'El llamado a la acción'), seconds: num(r.outro?.seconds, 1, 8, 'Los segundos del cierre'), say: text(r.outro?.say, 300, 'Lo que dice la mascota en el cierre', false) || undefined },
    guide: r.guide === true ? true : undefined,
  };
}

/** Starting point for a new Canix video; `mobile` picks the phone screenshots (vertical/square) or the desktop ones. */
export function canixTemplate(format: Format = '9x16', guide = false): VideoSpec {
  const wide = format === '16x9';
  const img = (n: string) => `proyectos/canix/imagenes/frontend_public_promo_screens_${wide ? '' : 'm-'}${n}.jpg`;
  return {
    brand: { name: 'Canix', from: '#2f8bff', mid: '#5b4cf5', to: '#8b3fe4', accent: '#5ff0ff', bgFrom: '#0d1030', bgTo: '#2a1566', logo: 'proyectos/canix/marca/frontend_public_logo-canix.png', mascot: 'canix' },
    format,
    intro: { title: 'Canix', sub: 'Tu asistente en WhatsApp' },
    scenes: [
      { image: img('home'), title: 'Todo en un solo lugar', sub: 'Escríbele a Canix por WhatsApp', callouts: [{ x: 50, y: 14, text: 'Tu día de un vistazo' }, { x: 50, y: 45, text: 'Tareas y recordatorios' }], mascot: { pose: 'wave', side: 'right' } },
      { image: img('reminders'), title: 'Recordatorios que sí llegan', callouts: [{ x: 50, y: 25, text: 'Pídelos por mensaje o voz' }], mascot: { pose: 'point', side: 'right' } },
      { image: img('agenda'), title: 'Tu agenda en orden', callouts: [{ x: 50, y: 30, text: 'Citas y eventos' }], mascot: { pose: 'point', side: 'left' } },
    ],
    outro: { title: 'Empieza hoy, gratis', cta: 'canix.cania.app' },
    guide: guide || undefined,
  };
}

// ---- trend videos: short (8-20 s), vertical 9:16 only, for TikTok / Instagram Reels ----

export const TREND_KINDS = ['song', 'meme', 'topic', 'challenge'] as const;
export const TREND_PLATFORMS = ['tiktok', 'instagram', 'both'] as const;
export interface Trend { id: number; kind: (typeof TREND_KINDS)[number]; title: string; artist_or_source: string; hook: string; notes: string; platform: (typeof TREND_PLATFORMS)[number]; active: boolean; created_at: string }
/** One Canix function to feature; `images` are taller assets (e.g. demo captures), optional. */
export interface TrendFeature { title: string; benefit?: string; images?: string[] }
export const TREND_MIN_SECONDS = 8;
export const TREND_MAX_SECONDS = 20;
export const TREND_CTA = 'Escríbele a Canix por WhatsApp';
export const SONG_NOTICE = 'Este video no lleva audio con derechos: añade la canción directamente en TikTok/Instagram al publicar.';
/** Used when a part has no explicit seconds (conservative: the taller's own default may differ). */
const DEFAULT_PART_SECONDS = 3;

export const specSeconds = (s: VideoSpec): number =>
  (s.intro.seconds ?? DEFAULT_PART_SECONDS) + s.scenes.reduce((n, x) => n + (x.seconds ?? DEFAULT_PART_SECONDS), 0) + (s.outro.seconds ?? DEFAULT_PART_SECONDS);

/** Trend videos: 8-20 s and 9:16 only. Throws AccessError with a message for the admin. */
export function assertTrendSpec(s: VideoSpec): void {
  if (s.format !== '9x16') throw new AccessError('Los videos de tendencia son solo verticales 9:16.');
  const total = specSeconds(s);
  if (total > TREND_MAX_SECONDS) throw new AccessError(`El video dura ${total.toFixed(1)} s; las tendencias admiten máximo ${TREND_MAX_SECONDS} s.`);
  if (total < TREND_MIN_SECONDS) throw new AccessError(`El video dura ${total.toFixed(1)} s; las tendencias necesitan al menos ${TREND_MIN_SECONDS} s.`);
}

/**
 * Builds a trend VideoSpec: hook in 1.5 s, big text, 3-5 very quick scenes, still mascot, pointing callouts,
 * CTA to WhatsApp. Songs get no audio at all (silent track; the song is added in TikTok/Instagram).
 */
export function trendTemplate(trend: Pick<Trend, 'kind' | 'title' | 'artist_or_source' | 'hook'>, feature?: TrendFeature): VideoSpec {
  const base = canixTemplate('9x16', false);
  const cut = (v: string, n: number) => (v.length > n ? `${v.slice(0, n - 1).trimEnd()}…` : v);
  const title = feature?.title?.trim() || 'Canix lo hace por ti';
  const benefit = feature?.benefit?.trim() || 'Escríbele por WhatsApp y listo';
  const imgs = (feature?.images ?? []).slice(0, 5);
  const fallback = base.scenes.map((s) => s.image);
  const steps = [
    { title, sub: benefit, callout: 'Tu asistente en WhatsApp', y: 20 },
    { title: 'Se lo pides como a un amigo', sub: 'Por mensaje o por voz', callout: 'Sin apps nuevas', y: 35 },
    { title: 'Él lo anota por ti', sub: 'Recordatorios, citas y tareas', callout: 'Todo en orden', y: 45 },
    { title: 'Y te avisa a tiempo', sub: 'Nada se te olvida', callout: 'Siempre a tiempo', y: 30 },
  ];
  const count = Math.min(5, Math.max(3, imgs.length || 4));
  const scenes: Scene[] = Array.from({ length: count }, (_, i) => {
    const st = steps[i % steps.length];
    return {
      image: imgs[i] ?? fallback[i % fallback.length],
      title: cut(st.title, 60),
      sub: cut(st.sub, 90),
      callouts: [{ x: 50, y: st.y, text: st.callout }],
      mascot: { pose: 'idle' as Pose, side: i % 2 ? 'left' : 'right' },
      seconds: 2.5,
    };
  });
  const credit = trend.kind === 'song' ? [trend.title, trend.artist_or_source].filter(Boolean).join(' · ') : trend.artist_or_source;
  return {
    brand: base.brand,
    format: '9x16',
    intro: { title: cut(trend.hook.trim() || trend.title, 50), sub: credit ? cut(credit, 90) : undefined, seconds: 1.5 },
    scenes,
    outro: { title: 'Pruébalo gratis', cta: TREND_CTA, seconds: 3 },
  };
}

/** The three videos of one "recuadros" request: Reel, Instagram post and guided tutorial. */
export const GROUP_KINDS = [
  { kind: 'reel', format: '9x16', guide: true, title: 'Reel (vertical)' },
  { kind: 'instagram', format: '1x1', guide: true, title: 'Instagram (cuadrado)' },
  { kind: 'tutorial', format: '16x9', guide: true, title: 'Tutorial guiado (horizontal)' },
] as const satisfies readonly { kind: string; format: Format; guide: boolean; title: string }[];
