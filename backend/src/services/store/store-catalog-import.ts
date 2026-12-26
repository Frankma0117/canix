import { inflateRawSync } from 'node:zlib';
import { PlanLimitError } from '../permissions/plan.service.js';
import { assertStoreWithinLimit, recordStoreUse, storeBatchBlock, storeResourceFor } from '../permissions/store-plan.service.js';
import { env } from '../../config/env.js';
import { db } from '../../database/connection.js';
import { storeCatalogModel } from '../../models/store.model.js';
import { nowLocal } from '../../shared/utils/datetime.js';
import { can } from '../permissions/permissions.service.js';
import { generateImageBytes, imageCostCents, imageGenerationAvailable } from '../publisher/generation/generation.service.js';
import { StoreError } from './store-orders.service.js';
import { deleteStoreImage, saveStoreImage } from './store-media.service.js';
import type { Store, StoreProduct, User } from '../../entities/index.js';

/**
 * Catalog import ("Subir mi carta") and AI photos for products without one.
 *
 * Import is two steps: `readCatalogFile` turns a file (menu photo, PDF, CSV, XLSX) into editable
 * rows - nothing is saved - and `confirmCatalogImport` creates what the person kept, without
 * duplicating products or categories (compared by normalized name).
 *
 * AI photos are only ever started from the panel by an explicit click (never by the chat agent),
 * need the billable permission `store.image_ai`, have a monthly cap per business (the
 * administrator is exempt) and never replace an existing photo.
 */

export const MAX_IMPORT_ROWS = 150;
export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
const MAX_PDF_PAGES = 10;

export interface ImportRow {
  name: string;
  category: string | null;
  price: number;
  description: string | null;
  flavor_notes: string | null;
}
export interface ImportPreviewRow extends ImportRow {
  /** Already in the catalog (same normalized name): it will be skipped on confirm. */
  exists: boolean;
}

/** lower case, no accents, single spaces: "  Pizza  Hawaiana " === "pizza hawaiana". */
export function normalizeName(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9ñ]+/g, ' ')
    .trim();
}

// ------------------------------------------------------------------ rows

/** "12.500", "$ 12,500", "12k", 12500 -> whole pesos; null when it can't be read. */
export function parsePrice(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
  if (typeof v !== 'string') return null;
  const k = /k\s*$/i.test(v.trim());
  const cleaned = v.replace(/[^\d.,]/g, '').replace(/[.,]\d{1,2}$/, '').replace(/[.,]/g, '');
  const n = Number(cleaned);
  if (!cleaned || !Number.isFinite(n)) return null;
  return k ? n * 1000 : n;
}

const clip = (v: unknown, max: number): string | null => (v === undefined || v === null ? null : String(v).trim().slice(0, max) || null);

/** Cleans raw rows from any source into valid ImportRows (drops the ones without name or price). */
export function cleanRows(raw: Record<string, unknown>[]): { rows: ImportRow[]; dropped: number; truncated: boolean } {
  const rows: ImportRow[] = [];
  let dropped = 0;
  for (const r of raw) {
    const name = clip(r.name, 120);
    const price = parsePrice(r.price);
    if (!name || price === null) {
      dropped++;
      continue;
    }
    rows.push({ name, price, category: clip(r.category, 60), description: clip(r.description, 500), flavor_notes: clip(r.flavor_notes, 200) });
  }
  return { rows: rows.slice(0, MAX_IMPORT_ROWS), dropped, truncated: rows.length > MAX_IMPORT_ROWS };
}

// ------------------------------------------------------------------ CSV / XLSX

/** Minimal CSV reader: quotes, "" escapes, , ; or tab separators, CRLF. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const first = src.split(/\r?\n/, 1)[0] ?? '';
  const sep = [';', '\t', ','].map((c) => [c, first.split(c).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const out: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) (row.push(cell), (cell = ''));
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some((x) => x.trim())) out.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) out.push(row);
  return out;
}

const decodeXml = (s: string) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&');

/** Entries of a .zip (xlsx) by name, reading the central directory; deflate or stored only. */
function unzip(buf: Buffer, wanted: (name: string) => boolean): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new StoreError('El archivo de Excel está dañado.');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count && p + 46 <= buf.length && buf.readUInt32LE(p) === 0x02014b50; n++) {
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    if (!wanted(name)) continue;
    const data = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(data, data + csize);
    try {
      out.set(name, method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: 20 * 1024 * 1024 }));
    } catch {
      throw new StoreError('El archivo de Excel está dañado o es demasiado grande.');
    }
  }
  return out;
}

/** First sheet of an .xlsx as a grid of strings. */
export function parseXlsx(buf: Buffer): string[][] {
  const files = unzip(buf, (n) => n === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
  const sheetName = [...files.keys()].filter((k) => k.startsWith('xl/worksheets/')).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))[0];
  if (!sheetName) throw new StoreError('No encontré ninguna hoja en el Excel.');
  const shared = [...(files.get('xl/sharedStrings.xml')?.toString('utf8') ?? '').matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) =>
    decodeXml([...m[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')),
  );
  const grid: string[][] = [];
  for (const rowM of files.get(sheetName)!.toString('utf8').matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row: string[] = [];
    for (const c of rowM[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = /r="([A-Z]+)\d+"/.exec(c[1])?.[1] ?? '';
      let col = 0;
      for (const ch of ref) col = col * 26 + (ch.charCodeAt(0) - 64);
      const body = c[2] ?? '';
      const type = /t="([^"]+)"/.exec(c[1])?.[1];
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      const value = type === 's' ? shared[Number(v)] ?? '' : type === 'inlineStr' ? decodeXml([...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')) : decodeXml(v ?? '');
      if (col > 0) row[col - 1] = value;
    }
    if (row.some((x) => x && x.trim())) grid.push(Array.from(row, (x) => x ?? ''));
  }
  return grid;
}

const HEADERS: Record<keyof ImportRow, string[]> = {
  name: ['nombre', 'producto', 'name', 'item', 'plato'],
  category: ['categoria', 'category', 'seccion', 'tipo'],
  price: ['precio', 'price', 'valor', 'costo'],
  description: ['descripcion', 'description', 'detalle', 'detalles'],
  flavor_notes: ['sabor', 'sabores', 'flavor', 'notas de sabor'],
};

/** Grid with a header row -> raw rows. Needs at least the name and price columns. */
export function gridToRows(grid: string[][]): Record<string, unknown>[] {
  const head = (grid[0] ?? []).map((c) => normalizeName(String(c ?? '')));
  const idx = (key: keyof ImportRow) => head.findIndex((h) => HEADERS[key].includes(h));
  const cols = { name: idx('name'), category: idx('category'), price: idx('price'), description: idx('description'), flavor_notes: idx('flavor_notes') };
  if (cols.name < 0 || cols.price < 0) throw new StoreError('La primera fila debe tener al menos las columnas "nombre" y "precio" (opcionales: categoría, descripción, sabor).');
  return grid.slice(1).map((r) => ({
    name: r[cols.name],
    price: r[cols.price],
    category: cols.category >= 0 ? r[cols.category] : null,
    description: cols.description >= 0 ? r[cols.description] : null,
    flavor_notes: cols.flavor_notes >= 0 ? r[cols.flavor_notes] : null,
  }));
}

// ------------------------------------------------------------------ vision (menu photo / PDF)

const VISION_PROMPT = `Esta es la carta o lista de precios de un negocio (restaurante, tienda, etc.). Extrae TODOS los productos que se lean.

Responde SOLO un objeto JSON, sin texto alrededor:
{"categorias":[{"nombre":"nombre de la sección tal como aparece","productos":[{"nombre":"...","precio":número entero sin puntos ni símbolos o null,"descripcion":"ingredientes o descripción si aparece, si no null"}]}]}

No inventes productos ni precios: lo que no se lea con claridad va en null. Si no hay secciones, usa una sola categoría con el nombre "General". Máximo ${MAX_IMPORT_ROWS} productos.`;

export function catalogReadingAvailable(): boolean {
  return !!env.fal.apiKey;
}

function parseJson(text: string): Record<string, unknown> | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function readMenuWithVision(file: Buffer, mime: string): Promise<Record<string, unknown>[]> {
  if (!catalogReadingAvailable()) throw new StoreError('Leer cartas desde una foto o PDF no está disponible ahora. Sube un archivo CSV o Excel, o agrega los productos a mano.');
  const { endpoint, model, timeoutMs } = env.fashion.llmVision;
  let body: { output?: string };
  try {
    const res = await fetch(`https://fal.run/${endpoint}`, {
      method: 'POST',
      headers: { Authorization: `Key ${env.fal.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: VISION_PROMPT, image_url: `data:${mime};base64,${file.toString('base64')}`, model }),
      signal: AbortSignal.timeout(Math.max(timeoutMs, 90_000)),
    });
    if (!res.ok) {
      console.error('[STORE] Menu reading failed: HTTP %d %s', res.status, (await res.text()).slice(0, 200));
      throw new StoreError('No pude leer la carta en este momento. Inténtalo de nuevo o sube un CSV/Excel.');
    }
    body = (await res.json()) as { output?: string };
  } catch (err) {
    if (err instanceof StoreError) throw err;
    console.error('[STORE] Menu reading failed:', (err as Error).message);
    throw new StoreError('No pude leer la carta en este momento. Inténtalo de nuevo o sube un CSV/Excel.');
  }
  const json = parseJson(body.output ?? '');
  const cats = json && Array.isArray(json.categorias) ? (json.categorias as Record<string, unknown>[]) : null;
  if (!cats) throw new StoreError('No logré entender la carta de esa imagen. Prueba con una foto más nítida y de frente.');
  const out: Record<string, unknown>[] = [];
  for (const c of cats) {
    for (const p of Array.isArray(c.productos) ? (c.productos as Record<string, unknown>[]) : []) {
      out.push({ name: p.nombre, price: p.precio, category: c.nombre, description: p.descripcion });
    }
  }
  return out;
}

// ------------------------------------------------------------------ entry points

type Kind = { type: 'image'; mime: string } | { type: 'pdf' } | { type: 'xlsx' } | { type: 'csv' };

function detect(b: Buffer): Kind {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { type: 'image', mime: 'image/jpeg' };
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { type: 'image', mime: 'image/png' };
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return { type: 'image', mime: 'image/webp' };
  if (b.toString('ascii', 0, 5) === '%PDF-') return { type: 'pdf' };
  if (b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04) return { type: 'xlsx' };
  if (b.subarray(0, 4096).includes(0)) throw new StoreError('Ese tipo de archivo no sirve. Sube una foto (JPG, PNG, WEBP), un PDF, un CSV o un Excel (.xlsx).');
  return { type: 'csv' };
}

/** File -> editable preview rows. Saves nothing. */
export async function readCatalogFile(store: Store, file: Buffer): Promise<{ rows: ImportPreviewRow[]; dropped: number; truncated: boolean; source: string }> {
  if (file.length > MAX_IMPORT_BYTES) throw new StoreError('El archivo pesa más de 10 MB.');
  const kind = detect(file);
  let raw: Record<string, unknown>[];
  if (kind.type === 'image') raw = await readMenuWithVision(file, kind.mime);
  else if (kind.type === 'pdf') {
    const pages = (file.toString('latin1').match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length;
    if (pages > MAX_PDF_PAGES) throw new StoreError(`El PDF tiene ${pages} páginas y el máximo es ${MAX_PDF_PAGES}. Divídelo o sube fotos por partes.`);
    raw = await readMenuWithVision(file, 'application/pdf');
  } else raw = gridToRows(kind.type === 'xlsx' ? parseXlsx(file) : parseCsv(file.toString('utf8')));
  const { rows, dropped, truncated } = cleanRows(raw);
  if (!rows.length) throw new StoreError('No encontré productos con nombre y precio en ese archivo.');
  const have = new Set(storeCatalogModel.products(store.id).map((p) => normalizeName(p.name)));
  return { rows: rows.map((r) => ({ ...r, exists: have.has(normalizeName(r.name)) })), dropped, truncated, source: kind.type };
}

/** Creates the categories and products of the (edited) preview. Products already there are skipped. */
export function confirmCatalogImport(store: Store, input: unknown, partnerId: number | null = null): { created: number; skipped: number; categoriesCreated: number } {
  if (!Array.isArray(input) || !input.length) throw new StoreError('No hay productos para importar.');
  if (input.length > MAX_IMPORT_ROWS) throw new StoreError(`Máximo ${MAX_IMPORT_ROWS} productos por importación.`);
  const { rows } = cleanRows(input as Record<string, unknown>[]);
  // Plan caps: imports per month and total products (nothing is imported when the batch doesn't fit).
  assertStoreWithinLimit(store.id, 'imports');
  const productResource = storeResourceFor(store.id, 'products');
  const batchBlock = productResource ? storeBatchBlock(store.id, productResource, rows.length) : null;
  if (batchBlock) throw new PlanLimitError(batchBlock);
  const categories = new Map(storeCatalogModel.categories(store.id).map((c) => [normalizeName(c.name), c.id]));
  // Delivery companies: the same dish name may exist at two partners, so duplicates are per partner.
  const seenKey = (partner: number | null, name: string) => `${partner ?? 0}|${normalizeName(name)}`;
  const seen = new Set(storeCatalogModel.products(store.id).map((p) => seenKey(p.partner_id, p.name)));
  let created = 0;
  let skipped = 0;
  let categoriesCreated = 0;
  db.transaction(() => {
    for (const r of rows) {
      const key = seenKey(partnerId, r.name);
      if (!normalizeName(r.name) || seen.has(key)) {
        skipped++;
        continue;
      }
      seen.add(key);
      let categoryId: number | null = null;
      const catKey = r.category ? normalizeName(r.category) : '';
      if (catKey) {
        categoryId = categories.get(catKey) ?? null;
        if (categoryId === null) {
          categoryId = storeCatalogModel.createCategory(store.id, r.category!);
          categories.set(catKey, categoryId);
          categoriesCreated++;
        }
      }
      storeCatalogModel.createProduct(store.id, { name: r.name, price: r.price, category_id: categoryId, partner_id: partnerId, description: r.description, flavor_notes: r.flavor_notes });
      created++;
    }
  })();
  if (created > 0) recordStoreUse(store.id, 'imports');
  return { created, skipped, categoriesCreated };
}

// ------------------------------------------------------------------ AI photos

const monthOf = () => nowLocal().slice(0, 7);

export function aiPhotosUsedThisMonth(storeId: number): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM store_ai_usage WHERE store_id = ? AND month = ? AND kind = \'image\'').get(storeId, monthOf()) as { n: number }).n;
}

const isAdmin = (user: Pick<User, 'id' | 'role'>) => user.role === 'admin';

export function aiPhotoStatus(store: Store, user: Pick<User, 'id' | 'role'>) {
  const used = aiPhotosUsedThisMonth(store.id);
  const cap = env.storeImageAi.monthlyCap;
  return {
    available: imageGenerationAvailable(),
    allowed: isAdmin(user) || can(user, 'store.image_ai'),
    monthlyCap: isAdmin(user) ? null : cap,
    used,
    remaining: isAdmin(user) ? null : Math.max(0, cap - used),
    costCentsPerImage: imageCostCents(),
    missing: storeCatalogModel.products(store.id).filter((p) => !p.image).map((p) => p.id),
  };
}

export function productImagePrompt(p: Pick<StoreProduct, 'name' | 'description' | 'ingredients'>): string {
  const parts = [`Realistic professional photo of "${p.name.slice(0, 80)}", a dish or product sold by a small business.`];
  if (p.description) parts.push(`Description: ${p.description.slice(0, 200)}.`);
  if (p.ingredients) parts.push(`Ingredients: ${p.ingredients.slice(0, 200)}.`);
  parts.push('Close-up, appetizing, soft natural light, plain neutral background, single serving centered.');
  parts.push('No text, no letters, no numbers, no watermark, no logo, no people.');
  return parts.join(' ');
}

/** Makes and stores the photo of one product. Throws StoreError with a clear message when it can't. */
export async function generateProductPhoto(store: Store, productId: number, user: Pick<User, 'id' | 'role'>): Promise<string> {
  if (!isAdmin(user) && !can(user, 'store.image_ai')) throw new StoreError('Generar fotos con IA no está habilitado para tu cuenta. Pídeselo al administrador.');
  const product = storeCatalogModel.product(store.id, productId);
  if (!product) throw new StoreError('Ese producto no existe.');
  if (product.image) throw new StoreError('Ese producto ya tiene foto. Bórrala primero si quieres generar otra.');
  if (!imageGenerationAvailable()) throw new StoreError('La generación de fotos con IA no está configurada en el servidor.');
  if (!isAdmin(user) && aiPhotosUsedThisMonth(store.id) >= env.storeImageAi.monthlyCap) {
    throw new StoreError(`Llegaste al tope de ${env.storeImageAi.monthlyCap} fotos con IA de este mes para este negocio. Sube las fotos tú mismo o espera al próximo mes.`);
  }
  // Reserve the slot before the (slow) call so parallel clicks cannot go over the cap.
  const usageId = Number(db.prepare('INSERT INTO store_ai_usage (store_id, product_id, month, created_at) VALUES (?, ?, ?, ?)').run(store.id, product.id, monthOf(), nowLocal()).lastInsertRowid);
  let file: string | null = null;
  try {
    const out = await generateImageBytes(productImagePrompt(product), 'square', `Producto: ${product.name}`);
    const fresh = storeCatalogModel.product(store.id, product.id);
    if (!fresh) throw new StoreError('Ese producto ya no existe.');
    if (fresh.image) throw new StoreError('Ese producto ya tiene foto.');
    file = await saveStoreImage(store.id, out.data, 'public');
    storeCatalogModel.updateProduct(store.id, product.id, { image: file, image_ai: 1 });
    return file;
  } catch (err) {
    db.prepare('DELETE FROM store_ai_usage WHERE id = ?').run(usageId);
    await deleteStoreImage(store.id, file);
    throw err;
  }
}
