import { deflateSync } from 'node:zlib';

/**
 * Local placeholder images for demo worlds: no external services. A tiny PNG encoder plus a 5x7
 * bitmap font, enough to render "EJEMPLO" receipts and initial-badges.
 */

// Each glyph: 7 rows of 5 bits (MSB = left pixel).
const FONT: Record<string, number[]> = {
  A: [14, 17, 17, 31, 17, 17, 17], B: [30, 17, 17, 30, 17, 17, 30], C: [14, 17, 16, 16, 16, 17, 14],
  D: [30, 17, 17, 17, 17, 17, 30], E: [31, 16, 16, 30, 16, 16, 31], F: [31, 16, 16, 30, 16, 16, 16],
  G: [14, 17, 16, 23, 17, 17, 15], H: [17, 17, 17, 31, 17, 17, 17], I: [14, 4, 4, 4, 4, 4, 14],
  J: [7, 2, 2, 2, 2, 18, 12], K: [17, 18, 20, 24, 20, 18, 17], L: [16, 16, 16, 16, 16, 16, 31],
  M: [17, 27, 21, 21, 17, 17, 17], N: [17, 25, 21, 19, 17, 17, 17], O: [14, 17, 17, 17, 17, 17, 14],
  P: [30, 17, 17, 30, 16, 16, 16], Q: [14, 17, 17, 17, 21, 18, 13], R: [30, 17, 17, 30, 20, 18, 17],
  S: [15, 16, 16, 14, 1, 1, 30], T: [31, 4, 4, 4, 4, 4, 4], U: [17, 17, 17, 17, 17, 17, 14],
  V: [17, 17, 17, 17, 17, 10, 4], W: [17, 17, 17, 21, 21, 27, 17], X: [17, 17, 10, 4, 10, 17, 17],
  Y: [17, 17, 10, 4, 4, 4, 4], Z: [31, 1, 2, 4, 8, 16, 31],
  '0': [14, 17, 19, 21, 25, 17, 14], '1': [4, 12, 4, 4, 4, 4, 14], '2': [14, 17, 1, 2, 4, 8, 31],
  '3': [30, 1, 1, 14, 1, 1, 30], '4': [2, 6, 10, 18, 31, 2, 2], '5': [31, 16, 30, 1, 1, 17, 14],
  '6': [6, 8, 16, 30, 17, 17, 14], '7': [31, 1, 2, 4, 8, 8, 8], '8': [14, 17, 17, 14, 17, 17, 14],
  '9': [14, 17, 17, 15, 1, 2, 12],
  '$': [4, 15, 20, 14, 5, 30, 4], '.': [0, 0, 0, 0, 0, 12, 12], ',': [0, 0, 0, 0, 12, 4, 8],
  '-': [0, 0, 0, 31, 0, 0, 0], ':': [0, 12, 12, 0, 12, 12, 0], '/': [1, 2, 2, 4, 8, 8, 16], ' ': [0, 0, 0, 0, 0, 0, 0],
};

export type Rgb = [number, number, number];

export function hexToRgb(hex: string, fallback: Rgb = [200, 80, 40]): Rgb {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return fallback;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

class Canvas {
  readonly data: Buffer;
  constructor(readonly w: number, readonly h: number, bg: Rgb) {
    this.data = Buffer.alloc(w * h * 3);
    this.rect(0, 0, w, h, bg);
  }
  rect(x: number, y: number, w: number, h: number, c: Rgb): void {
    for (let j = Math.max(0, y); j < Math.min(this.h, y + h); j++) {
      for (let i = Math.max(0, x); i < Math.min(this.w, x + w); i++) {
        const o = (j * this.w + i) * 3;
        this.data[o] = c[0];
        this.data[o + 1] = c[1];
        this.data[o + 2] = c[2];
      }
    }
  }
  text(s: string, x: number, y: number, scale: number, c: Rgb): void {
    let cx = x;
    for (const ch of s.toUpperCase()) {
      const g = FONT[ch] ?? FONT[' '];
      for (let r = 0; r < 7; r++) for (let b = 0; b < 5; b++) if (g[r] & (1 << (4 - b))) this.rect(cx + b * scale, y + r * scale, scale, scale, c);
      cx += 6 * scale;
    }
  }
  textWidth(s: string, scale: number): number {
    return s.length * 6 * scale;
  }
}

const CRC_TABLE = (() => {
  const t: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t.push(c >>> 0);
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, body: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(body.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), body]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function encodePng(cv: Canvas): Buffer {
  const raw = Buffer.alloc((cv.w * 3 + 1) * cv.h);
  for (let y = 0; y < cv.h; y++) {
    raw[y * (cv.w * 3 + 1)] = 0;
    cv.data.copy(raw, y * (cv.w * 3 + 1) + 1, y * cv.w * 3, (y + 1) * cv.w * 3);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(cv.w, 0);
  ihdr.writeUInt32BE(cv.h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** Strips accents and anything the font lacks. */
function plain(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9$.,:/ -]/g, '').toUpperCase();
}

/** Bank-transfer style receipt image, clearly marked EJEMPLO. */
export function renderReceiptPng(opts: { bank: string; amount: string; reference: string; payer: string; date: string; color: Rgb }): Buffer {
  const cv = new Canvas(360, 480, [250, 250, 250]);
  cv.rect(0, 0, 360, 70, opts.color);
  cv.text(plain(opts.bank), 20, 24, 4, [255, 255, 255]);
  cv.text('COMPROBANTE', 20, 100, 3, [40, 40, 40]);
  cv.text('PAGO EXITOSO', 20, 130, 2, [30, 130, 60]);
  cv.text('VALOR', 20, 190, 2, [120, 120, 120]);
  cv.text(plain(opts.amount), 20, 214, 4, [20, 20, 20]);
  cv.text('REFERENCIA', 20, 270, 2, [120, 120, 120]);
  cv.text(plain(opts.reference), 20, 292, 3, [20, 20, 20]);
  cv.text('DE', 20, 340, 2, [120, 120, 120]);
  cv.text(plain(opts.payer).slice(0, 26), 20, 360, 2, [20, 20, 20]);
  cv.text(plain(opts.date), 20, 400, 2, [90, 90, 90]);
  cv.rect(0, 436, 360, 44, [255, 224, 150]);
  cv.text('EJEMPLO - NO ES UN PAGO REAL', 14, 452, 2, [120, 60, 0]);
  return encodePng(cv);
}

/** Square photo placeholder: colored tile with initials and an EJEMPLO tag. */
export function renderBadgePng(label: string, color: Rgb, size = 320): Buffer {
  const cv = new Canvas(size, size, color);
  const initials = plain(label).split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('') || 'X';
  const scale = Math.floor(size / 36);
  cv.text(initials, Math.floor((size - cv.textWidth(initials, scale)) / 2), Math.floor(size / 2 - 3.5 * scale), scale, [255, 255, 255]);
  cv.text('EJEMPLO', 10, size - 24, 2, [255, 255, 255]);
  return encodePng(cv);
}

/** Inline SVG data URI for items whose image is stored as a URL (garments). */
export function badgeDataUri(label: string, hex: string): string {
  const clean = plain(label).slice(0, 18).replace(/&/g, '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="500"><rect width="400" height="500" fill="${hex}"/><text x="200" y="250" font-family="sans-serif" font-size="30" fill="#fff" text-anchor="middle">${clean}</text><text x="200" y="470" font-family="sans-serif" font-size="18" fill="#fff" text-anchor="middle">EJEMPLO</text></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}
