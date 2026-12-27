/**
 * Plantilla HTML de los correos de Canix: tablas e estilos en línea (los clientes de correo no
 * soportan CSS moderno), con la misma paleta y tipografía que el portal. Siempre se envía junto
 * a una versión de texto plano.
 */
const NAVY = '#1b2160';
const INK = '#141a45';
const PRIMARY = '#4b5cf6';
const SOFT = '#eef1ff';
const LINE = '#e2e7f3';
const MUTED = '#69718f';
const SITE = 'https://canix.cania.app';

export const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface EmailParts {
  /** Texto corto que se ve en la lista de la bandeja antes de abrir el correo. */
  preheader: string;
  title: string;
  /** Párrafos ya escapados o de texto simple (se escapan aquí). */
  paragraphs: string[];
  /** Bloque destacado, p. ej. un código. */
  highlight?: { label: string; value: string };
  /** Nota pequeña al pie de la tarjeta. */
  note?: string;
}

const FONT = "'Nunito','Segoe UI',Arial,sans-serif";

export function renderEmail(p: EmailParts): { html: string; text: string } {
  const paragraphs = p.paragraphs
    .map((t) => `<p style="margin:0 0 16px;font:400 16px/1.6 ${FONT};color:${INK};">${escapeHtml(t)}</p>`)
    .join('');
  const highlight = p.highlight
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 24px;"><tr><td align="center" style="background:${SOFT};border:1px solid ${LINE};border-radius:16px;padding:22px 12px;">
        <div style="font:700 13px/1 ${FONT};color:${MUTED};letter-spacing:.04em;text-transform:uppercase;margin-bottom:12px;">${escapeHtml(p.highlight.label)}</div>
        <div style="font:800 40px/1 'Courier New',Consolas,monospace;color:${NAVY};letter-spacing:.28em;padding-left:.28em;">${escapeHtml(p.highlight.value)}</div>
      </td></tr></table>`
    : '';
  const note = p.note
    ? `<p style="margin:0;padding-top:16px;border-top:1px solid ${LINE};font:400 13px/1.55 ${FONT};color:${MUTED};">${escapeHtml(p.note)}</p>`
    : '';

  const html = `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(p.title)}</title></head>
<body style="margin:0;padding:0;background:#f4f6fc;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#f4f6fc;">${escapeHtml(p.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6fc;"><tr><td align="center" style="padding:28px 14px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;">
    <tr><td style="background:${NAVY};border-radius:20px 20px 0 0;padding:22px 28px;">
      <a href="${SITE}" style="text-decoration:none;"><img src="${SITE}/logo-canix.png" width="44" height="44" alt="" style="vertical-align:middle;border:0;border-radius:10px;"><span style="vertical-align:middle;margin-left:12px;font:900 24px/1 ${FONT};color:#ffffff;">Canix</span></a>
    </td></tr>
    <tr><td style="background:#ffffff;border:1px solid ${LINE};border-top:0;border-radius:0 0 20px 20px;padding:30px 28px 26px;">
      <h1 style="margin:0 0 16px;font:900 24px/1.25 ${FONT};color:${NAVY};">${escapeHtml(p.title)}</h1>
      ${paragraphs}${highlight}${note}
    </td></tr>
    <tr><td align="center" style="padding:18px 8px 0;font:400 12px/1.6 ${FONT};color:${MUTED};">
      Tu asistente personal en WhatsApp · <a href="${SITE}" style="color:${PRIMARY};text-decoration:none;">canix.cania.app</a>
    </td></tr>
  </table>
</td></tr></table></body></html>`;

  const text = [
    p.title,
    '',
    ...p.paragraphs.flatMap((t) => [t, '']),
    ...(p.highlight ? [`${p.highlight.label}: ${p.highlight.value}`, ''] : []),
    ...(p.note ? [p.note, ''] : []),
    `Canix · ${SITE}`,
  ].join('\n');

  return { html, text };
}
