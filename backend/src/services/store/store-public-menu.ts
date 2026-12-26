import { env } from '../../config/env.js';
import { storeCatalogModel, storesModel } from '../../models/store.model.js';
import { publicMediaUrl } from './store-media.service.js';
import { money, pricedProducts, type PricedProduct } from './store-pricing.js';
import type { Store } from '../../entities/index.js';

/**
 * Public menu ("carta") of a sales business: server-rendered HTML, no login, no scripts.
 * Public data only - names, prices, photos, descriptions, flavor and allergens. Never costs,
 * customers, orders or payment data. Everything that comes from the database goes through esc().
 *
 * Stores have no slug column, so the URL carries the store id with a cosmetic name slug:
 * /carta/12-la-brasa (the slug part is ignored; "/carta/12" works too).
 */

const FLAVOR_LABELS: Record<string, string> = { sweet: 'Dulce', sour: 'Ácido', salty: 'Salado', spicy: 'Picante', bitter: 'Amargo', umami: 'Umami' };

export function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

/** Path of a store's public menu, e.g. "/carta/12-la-brasa". */
export function publicMenuPath(store: Pick<Store, 'id' | 'name'>): string {
  const slug = slugify(store.name);
  return `/carta/${store.id}${slug ? `-${slug}` : ''}`;
}

/** Absolute public URL of the menu (production base from LANDING_URL, else PANEL_URL's origin), or just the path. */
export function publicMenuUrl(store: Pick<Store, 'id' | 'name'>): string {
  let base = env.growth.landingUrl;
  if (!base && env.panelUrl) {
    try {
      base = new URL(env.panelUrl).origin;
    } catch {
      base = env.panelUrl.replace(/\/$/, '');
    }
  }
  return `${base}${publicMenuPath(store)}`;
}

/** The sales store behind a "/carta/:param" (leading digits = id), when it exists and is active. */
export function storeOfPublicMenu(param: string): Store | undefined {
  const m = /^(\d{1,9})(?:-[a-z0-9-]*)?$/i.exec(param);
  if (!m) return undefined;
  const store = storesModel.get(Number(m[1]));
  return store && store.kind !== 'services' && store.active ? store : undefined;
}

function chips(p: PricedProduct): string {
  const out: string[] = [];
  try {
    const profile = p.flavor_profile ? (JSON.parse(p.flavor_profile) as Record<string, unknown>) : {};
    for (const [k, label] of Object.entries(FLAVOR_LABELS)) if (Number(profile[k]) >= 3) out.push(`<span class="chip">${esc(label)}</span>`);
  } catch {
    /* malformed profile: show no flavor chips */
  }
  for (const note of (p.flavor_notes ?? '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 4)) out.push(`<span class="chip">${esc(note)}</span>`);
  const allergens = (p.allergens ?? '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 6);
  for (const a of allergens) out.push(`<span class="chip warn">${esc(a)}</span>`);
  return out.length ? `<div class="chips">${out.join('')}</div>` : '';
}

function card(storeId: number, p: PricedProduct): string {
  const img = publicMediaUrl(storeId, p.image);
  const photo = img
    ? `<img src="${esc(img)}" alt="${esc(p.name)}" loading="lazy" width="96" height="96">`
    : `<div class="ph" aria-hidden="true">${esc(Array.from(p.name.trim())[0]?.toUpperCase() ?? '·')}</div>`;
  const promo = p.current_price < p.price;
  const price = promo ? `<s>${esc(money(p.price))}</s> <b>${esc(money(p.current_price))}</b>` : `<b>${esc(money(p.price))}</b>`;
  return `<article class="card${p.available ? '' : ' off'}">${photo}<div class="body"><h3>${esc(p.name)}${p.available ? '' : ' <small>Agotado</small>'}</h3>${p.description ? `<p>${esc(p.description)}</p>` : ''}${chips(p)}<div class="price">${price}${p.promo_title ? ` <span class="chip promo">${esc(p.promo_title)}</span>` : ''}</div></div></article>`;
}

const CSS = `:root{color-scheme:light dark;--bg:#faf8f4;--fg:#1d1b17;--mut:#6b665d;--card:#fff;--line:#e6e1d6;--acc:#c2410c;--warn:#9a3412;--warnbg:#ffedd5}
@media(prefers-color-scheme:dark){:root{--bg:#14120f;--fg:#f1ede4;--mut:#a39d90;--card:#1e1b17;--line:#33302a;--acc:#fb923c;--warn:#fdba74;--warnbg:#3a2412}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
header{padding:20px 16px 8px;max-width:720px;margin:0 auto}h1{margin:0 0 4px;font-size:1.6rem}header p{margin:2px 0;color:var(--mut);font-size:.92rem}
nav{position:sticky;top:0;background:var(--bg);border-bottom:1px solid var(--line);z-index:2}nav div{max-width:720px;margin:0 auto;display:flex;gap:8px;overflow-x:auto;padding:10px 16px}
nav a{white-space:nowrap;text-decoration:none;color:var(--fg);border:1px solid var(--line);border-radius:999px;padding:6px 14px;font-size:.9rem}
main{max-width:720px;margin:0 auto;padding:8px 16px 48px}section{scroll-margin-top:64px}h2{font-size:1.2rem;margin:24px 0 10px}
.card{display:flex;gap:12px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:10px;margin-bottom:10px}
.card img,.ph{width:96px;height:96px;border-radius:10px;object-fit:cover;flex:none}.ph{display:grid;place-items:center;background:var(--line);color:var(--mut);font-size:2rem;font-weight:700}
.body{min-width:0;flex:1}h3{margin:0;font-size:1rem}h3 small{color:var(--warn);font-weight:600;font-size:.75rem;margin-left:6px}.body p{margin:4px 0;color:var(--mut);font-size:.9rem}
.price{margin-top:6px;font-size:1.05rem}.price s{color:var(--mut);font-size:.85rem}.chips{display:flex;flex-wrap:wrap;gap:4px;margin:4px 0}
.chip{font-size:.72rem;border:1px solid var(--line);border-radius:999px;padding:1px 8px;color:var(--mut)}.chip.warn{background:var(--warnbg);color:var(--warn);border-color:transparent}.chip.promo{color:var(--acc);border-color:var(--acc)}
.off{opacity:.55}.empty{color:var(--mut);padding:32px 0;text-align:center}footer{text-align:center;color:var(--mut);font-size:.75rem;padding:16px}`;

/** Full HTML page of a store's public menu. */
export function renderPublicMenu(store: Store): string {
  const products = pricedProducts(store.id);
  const categories = storeCatalogModel.categories(store.id);
  const groups: { id: string; name: string; rows: PricedProduct[] }[] = [];
  for (const c of categories) {
    const rows = products.filter((p) => p.category_id === c.id);
    if (rows.length) groups.push({ id: `c${c.id}`, name: c.name, rows });
  }
  const rest = products.filter((p) => p.category_id === null || !categories.some((c) => c.id === p.category_id));
  if (rest.length) groups.push({ id: 'otros', name: groups.length ? 'Otros' : 'Carta', rows: rest });

  const nav = groups.length > 1 ? `<nav><div>${groups.map((g) => `<a href="#${esc(g.id)}">${esc(g.name)}</a>`).join('')}</div></nav>` : '';
  const sections = groups.length
    ? groups.map((g) => `<section id="${esc(g.id)}"><h2>${esc(g.name)}</h2>${g.rows.map((p) => card(store.id, p)).join('')}</section>`).join('')
    : '<p class="empty">Pronto publicaremos nuestra carta.</p>';
  const title = `${store.name} - Carta`;
  const desc = (store.description ?? `Carta de ${store.name}`).replace(/\s+/g, ' ').slice(0, 160);
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><meta name="description" content="${esc(desc)}"><meta name="color-scheme" content="light dark"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><style>${CSS}</style></head><body><header><h1>${esc(store.name)}</h1>${store.description ? `<p>${esc(store.description)}</p>` : ''}${store.hours_text ? `<p>Horario: ${esc(store.hours_text)}</p>` : ''}${store.address ? `<p>${esc(store.address)}</p>` : ''}</header>${nav}<main>${sections}</main><footer>Precios en pesos colombianos (COP). Los alérgenos aparecen resaltados.</footer></body></html>`;
}
