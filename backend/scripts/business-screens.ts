/**
 * Real screenshots of the business panel (sales + services demo worlds) for the landing:
 * frontend/landing/img/negocios/<mode>-<screen>-<d|m>-<claro|oscuro>.webp + chats.json.
 * Runs against a TEMPORARY database, never data/app.db. Usage (from backend/): npx tsx scripts/business-screens.ts
 * Needs the portal built (npm run build) and Playwright's browser (PROMO_BROWSER=chrome|msedge if needed).
 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'canix-biz-'));
process.env.DB_PATH = join(tmp, 'demo.db');
process.env.PORT = '0';
const OUT = process.env.SCREENS_OUT || resolve(import.meta.dirname, '..', '..', 'frontend', 'landing', 'img', 'negocios');
mkdirSync(OUT, { recursive: true });

const { initSchema } = await import('../src/database/migrate.js');
const { permissionsModel } = await import('../src/models/permissions.model.js');
const { setPassword } = await import('../src/services/auth/web-auth.service.js');
const { generateWorld, simulatedOutbox } = await import('../src/services/demo-worlds/demo-worlds.service.js');
const { db } = await import('../src/database/connection.js');
const { createServer } = await import('../src/api/server.js');
const { mediaPath } = await import('../src/services/store/store-media.service.js');
const money = (n: number): string => `$${n.toLocaleString('es-CO')}`;

initSchema();
permissionsModel.syncCatalog();

const PASSWORD = 'Demo-Canix-2026!';
const MODES = [
  {
    kind: 'sales' as const, mode: 'ventas', phone: '573001110001',
    screens: [['inicio', 'store-home'], ['productos', 'store-products'], ['pedidos', 'store-orders'], ['comprobantes', 'store-receipts'], ['plan', 'store-home#plan']],
  },
  {
    kind: 'services' as const, mode: 'servicios', phone: '573001110002',
    screens: [['inicio', 'store-home'], ['agenda', 'store-agenda'], ['servicios', 'store-services'], ['profesionales', 'store-staff'], ['plan', 'store-home#plan']],
  },
];

let sharp: typeof import('sharp') | null = null;
try { sharp = (await import('sharp')).default as never; } catch { /* falls back to playwright jpeg */ }

const sanitize = (s: string): string => s.replace(/\d{10,}/g, '•••').replace(/@(s\.whatsapp\.net|lid|simulator)/g, '');

const sessions: { mode: string; token: string; storeId: number; world: number }[] = [];
const chats: Record<string, unknown> = {};
const app = createServer({} as never);
const server = await new Promise<import('node:http').Server>((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

for (const m of MODES) {
  const world = await generateWorld({ kind: m.kind, seed: 7 });
  const owner = db.prepare('SELECT owner_user_id AS id FROM demo_worlds WHERE id = ?').get(world.id) as { id: number };
  db.prepare('UPDATE users SET jid = ? WHERE id = ?').run(`${m.phone}@s.whatsapp.net`, owner.id);
  await setPassword(owner.id, PASSWORD, { mustChange: false, actorId: null });
  const res = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: m.phone, password: PASSWORD }) });
  const login = (await res.json()) as { token?: string; error?: string };
  if (!login.token) throw new Error(`Login falló (${m.mode}): ${JSON.stringify(login)}`);
  sessions.push({ mode: m.mode, token: login.token, storeId: world.store_id as number, world: world.id });

  // The plan block of the portal only shows for real (non-demo) businesses: in this temporary DB only, make it one.
  db.prepare('UPDATE stores SET is_demo = 0 WHERE id = ?').run(world.store_id);
  db.prepare('UPDATE users SET demo_world_id = NULL, plan = ? WHERE id = ?').run('basic', owner.id);

  // Demo customers are flagged as test chats ("Prueba" badge): not for the landing.
  db.prepare('UPDATE store_customers SET is_simulator = 0 WHERE store_id = ?').run(world.store_id);
  // Clean, non-demo owner name; clean phone format (+57 3xx xxx xxxx) for customers and orders.
  db.prepare('UPDATE users SET name = ? WHERE id = ?').run(m.kind === 'sales' ? 'Camila Duarte' : 'Sebastián Mora', owner.id);
  const pretty = (p: string | null): string | null => {
    const d = (p ?? '').replace(/\D/g, '').replace(/^57(?=3\d{9}$)/, '');
    return /^3\d{9}$/.test(d) ? `+57 ${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}` : p;
  };
  for (const [table, col] of [['store_customers', 'phone'], ['store_orders', 'phone']] as const) {
    const rs = db.prepare(`SELECT id, ${col} AS p FROM ${table} WHERE store_id = ?`).all(world.store_id) as { id: number; p: string | null }[];
    for (const r of rs) if (r.p) db.prepare(`UPDATE ${table} SET ${col} = ? WHERE id = ?`).run(pretty(r.p), r.id);
  }
  if (m.kind === 'sales') {
    // Receipts: sharp, complete images (the demo ones are tiny bitmap-font PNGs) and a readable date.
    const COLORS: Record<string, [string, string]> = { nequi: ['#C50074', '#ffffff'], daviplata: ['#E1251B', '#ffffff'], bancolombia: ['#FDDA24', '#1b1b1b'] };
    const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
    const when = (s: string): string => {
      const d = new Date(s.replace(' ', 'T').slice(0, 19));
      const h = d.getHours();
      return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'a. m.' : 'p. m.'}`;
    };
    const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const recs = db.prepare('SELECT id, order_id, image_path, bank, amount, reference, payer_name, paid_at FROM store_receipts WHERE store_id = ?').all(world.store_id) as
      { id: number; order_id: number; image_path: string | null; bank: string | null; amount: number | null; reference: string | null; payer_name: string | null; paid_at: string | null }[];
    for (const r of recs) {
      const key = (r.bank ?? '').toLowerCase();
      const [bg, fg] = COLORS[key] ?? ['#1f6f5c', '#ffffff'];
      const label = key ? key[0].toUpperCase() + key.slice(1) : 'Banco';
      const date = r.paid_at ? when(r.paid_at) : '';
      db.prepare('UPDATE store_receipts SET paid_at = ? WHERE id = ?').run(date, r.id);
      const path = r.image_path ? mediaPath(world.store_id as number, r.image_path) : null;
      if (!path || !sharp) continue;
      const row = (y: number, k: string, v: string, big = false): string =>
        `<text x="56" y="${y}" font-family="Arial, Helvetica, sans-serif" font-size="26" fill="#7a7a7a">${k}</text><text x="56" y="${y + (big ? 62 : 42)}" font-family="Arial, Helvetica, sans-serif" font-size="${big ? 64 : 34}" font-weight="700" fill="#1a1a1a">${esc(v)}</text>`;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1040" viewBox="0 0 720 1040">
        <rect width="720" height="1040" fill="#fafafa"/><rect width="720" height="150" fill="${bg}"/>
        <text x="56" y="96" font-family="Arial, Helvetica, sans-serif" font-size="56" font-weight="700" fill="${fg}">${esc(label)}</text>
        <text x="56" y="232" font-family="Arial, Helvetica, sans-serif" font-size="44" font-weight="700" fill="#282828">Comprobante de pago</text>
        <text x="56" y="282" font-family="Arial, Helvetica, sans-serif" font-size="30" font-weight="700" fill="#1e823c">Pago exitoso</text>
        ${row(360, 'Valor', money(r.amount ?? 0), true)}${row(500, 'Referencia', r.reference ?? '')}${row(620, 'Enviado por', r.payer_name ?? '')}${row(740, 'Fecha', date)}
        <rect x="0" y="960" width="720" height="80" fill="#ffe096"/>
        <text x="360" y="1010" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="24" fill="#783c00">Imagen de ejemplo, no es un pago real</text></svg>`;
      await (sharp as unknown as typeof import('sharp').default)(Buffer.from(svg)).png().toFile(path);
    }
  }
  if (m.kind === 'services') {
    // The demo spreads appointments from 2 days ago; shift them so the next-7-days agenda is full.
    const pad = (n: number): string => String(n).padStart(2, '0');
    const fmt = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const rows = db.prepare('SELECT id, start_at, end_at, status FROM store_appointments WHERE store_id = ?').all(world.store_id) as { id: number; start_at: string; end_at: string; status: string }[];
    const shift = (s: string): string => { const d = new Date(s.replace(' ', 'T') + ':00'); d.setDate(d.getDate() + 2); return fmt(d); };
    const now = fmt(new Date());
    db.prepare("UPDATE store_appointments SET status = 'cancelled' WHERE store_id = ?").run(world.store_id); // avoids transient unique-index clashes
    rows.sort((a, b) => a.start_at.localeCompare(b.start_at));
    let pastN = 0;
    for (const [i, r] of rows.entries()) {
      const start = shift(r.start_at.slice(0, 16));
      // Varied states: attended / no-show for past slots, confirmed / cancelled for upcoming ones.
      let status = 'confirmed';
      if (start < now) status = ++pastN % 5 === 3 ? 'no_show' : pastN % 6 === 2 ? 'cancelled' : 'completed';
      else if (i % 5 === 2) status = 'cancelled';
      db.prepare('UPDATE store_appointments SET start_at = ?, end_at = ?, status = ? WHERE id = ?').run(start, shift(r.end_at.slice(0, 16)), status, r.id);
    }
  }

  // chats: real rows of the demo world (orders/appointments/customers) written as conversations.
  const sid = world.store_id as number;
  const conv: { customer: string; messages: { from: 'cliente' | 'negocio'; text: string }[] }[] = [];
  if (m.kind === 'sales') {
    const orders = db.prepare(`SELECT o.id, o.number, o.status, o.total, o.payment_status, c.name AS cname FROM store_orders o JOIN store_customers c ON c.id = o.customer_id
      WHERE o.store_id = ? AND o.number IS NOT NULL ORDER BY o.id DESC LIMIT 40`).all(sid) as { id: number; number: number; status: string; total: number; payment_status: string; cname: string | null }[];
    const pick = (st: string): typeof orders[number] | undefined => orders.find((o) => o.status === st);
    for (const o of [pick('pending'), pick('confirmed'), pick('shipped'), pick('delivered')].filter(Boolean) as typeof orders) {
      const items = db.prepare('SELECT name, quantity FROM store_order_items WHERE order_id = ?').all(o.id) as { name: string; quantity: number }[];
      const list = items.map((i) => `${i.quantity} ${i.name}`).join(', ');
      const first = (o.cname ?? 'Cliente').split(' ')[0];
      const msgs: { from: 'cliente' | 'negocio'; text: string }[] = [
        { from: 'cliente', text: `Hola, quiero pedir ${list}.` },
        { from: 'negocio', text: `¡Hola, ${first}! Listo, tu pedido #${o.number} queda en ${money(o.total)}. ¿Pagas por transferencia o en efectivo?` },
        { from: 'cliente', text: 'Por transferencia, ya te envío el comprobante.' },
      ];
      if (o.payment_status === 'verified' || ['confirmed', 'shipped', 'delivered'].includes(o.status)) msgs.push({ from: 'negocio', text: `Recibimos tu comprobante y el pago quedó verificado. Tu pedido #${o.number} fue confirmado.` });
      if (o.status === 'shipped') msgs.push({ from: 'negocio', text: `Tu pedido #${o.number} va en camino.` });
      if (o.status === 'delivered') msgs.push({ from: 'negocio', text: `Tu pedido #${o.number} fue entregado. ¡Gracias por tu compra!` });
      conv.push({ customer: first, messages: msgs });
    }
  } else {
    const appts = db.prepare(`SELECT a.start_at, a.status, c.name AS cname, p.name AS service, s.name AS staff FROM store_appointments a
      JOIN store_customers c ON c.id = a.customer_id JOIN store_products p ON p.id = a.product_id JOIN store_staff s ON s.id = a.staff_id
      WHERE a.store_id = ? ORDER BY a.start_at DESC LIMIT 60`).all(sid) as { start_at: string; status: string; cname: string | null; service: string; staff: string }[];
    for (const st of ['confirmed', 'completed', 'cancelled']) {
      const a = appts.find((x) => x.status === st);
      if (!a) continue;
      const first = (a.cname ?? 'Cliente').split(' ')[0];
      const when = a.start_at.replace(' ', ' a las ');
      const msgs: { from: 'cliente' | 'negocio'; text: string }[] = [
        { from: 'cliente', text: `Hola, quiero agendar ${a.service}.` },
        { from: 'negocio', text: `¡Hola, ${first}! Con ${a.staff} tengo disponible el ${when}. ¿Te sirve?` },
        { from: 'cliente', text: 'Sí, perfecto.' },
      ];
      if (st === 'cancelled') msgs.push({ from: 'cliente', text: 'Mejor cancelemos la cita, no podré asistir.' }, { from: 'negocio', text: 'Listo, tu cita quedó cancelada. Cuando quieras agendamos otra.' });
      else msgs.push({ from: 'negocio', text: `Tu cita de ${a.service} con ${a.staff} quedó confirmada para el ${when}. Te recordaremos antes.` });
      conv.push({ customer: first, messages: msgs });
    }
  }
  const extra = simulatedOutbox(world.id, 100).length;
  chats[m.mode] = { business: world.name, conversations: conv };
  console.log(m.mode, 'world', world.id, 'chats', conv.length, 'outbox', extra);
}
writeFileSync(join(OUT, 'chats.json'), JSON.stringify(chats, null, 2));

const { chromium } = await import('playwright');
const browser = await chromium.launch({ channel: process.env.PROMO_BROWSER || undefined });
const failed: string[] = [];
try {
  for (const s of sessions) {
    const m = MODES.find((x) => x.mode === s.mode)!;
    for (const [dev, vp, scale, maxW] of [['d', { width: 1440, height: 900 }, 1, 1440], ['m', { width: 390, height: 844 }, 2, 780]] as const) {
      for (const scheme of ['light', 'dark'] as const) {
        const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: scale, locale: 'es-CO', timezoneId: 'America/Bogota', colorScheme: scheme });
        await ctx.addInitScript((t) => sessionStorage.setItem('canix_session', t), s.token);
        // Simulate a linked, connected WhatsApp number (no real session in the temp server).
        const patch = (o: unknown): void => {
          if (!o || typeof o !== 'object') return;
          const rec = o as Record<string, unknown>;
          const c = rec.connection as Record<string, unknown> | undefined;
          if (c && typeof c === 'object' && 'connected' in c) Object.assign(c, { connection: 'open', connected: true, linked: true, hasQr: false, banSuspected: false, phone: '573009998877' });
          for (const v of Object.values(rec)) patch(v);
        };
        await ctx.route(/\/api\/stores(\/|\?|$)/, async (route) => {
          const res = await route.fetch();
          if (!(res.headers()['content-type'] ?? '').includes('json')) return route.fulfill({ response: res });
          const body = await res.json();
          patch(body);
          await route.fulfill({ response: res, json: body });
        });
        const page = await ctx.newPage();
        const ownerPhone = `+${m.phone}`;
        const clean = (): Promise<void> => page.evaluate(([own]) => {
          // Sidebar: no "Domicilios" entry for the sales mode; owner phone replaced by a role; phones in +57 3xx xxx xxxx.
          for (const el of Array.from(document.querySelectorAll('a, button'))) {
            if ((el.textContent ?? '').replace(/\s*\d*\s*$/, '').trim() === 'Domicilios') (el.closest('li') ?? el).remove();
          }
          const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            const t = n.nodeValue ?? '';
            if (t.includes('++')) n.nodeValue = t.replace(/\+\++/g, '+');
            if (t.trim() === own) n.nodeValue = 'Propietario';
            else if (/\+?(?:57)?3\d{9}/.test(t)) n.nodeValue = t.replace(/\+?(?:57)?(3\d{2})(\d{3})(\d{4})\b/g, '+57 $1 $2 $3');
          }
        }, [ownerPhone]);
        for (const [name, route] of m.screens) {
          const file = `${s.mode}-${name}-${dev}-${scheme === 'light' ? 'claro' : 'oscuro'}`;
          try {
            const [section, anchor] = route.split('#');
            await page.goto(`${base}/#/${section}`, { waitUntil: 'networkidle' });
            await page.waitForTimeout(1200);
            // Mobile: show the whole receipt image (the portal crops it to a fixed height there).
            await page.addStyleTag({ content: 'img[alt^="Comprobante"]{height:auto!important;max-height:none!important;object-fit:contain!important}' });
            await clean();
            if (anchor === 'plan') {
              const el = page.locator('section[aria-label="Plan del negocio"]').first();
              if (!(await el.count())) throw new Error('sin bloque de plan');
              await el.scrollIntoViewIfNeeded();
              await page.waitForTimeout(300);
            }
            const buf = await page.screenshot({ type: 'png' });
            const out = join(OUT, `${file}.webp`);
            if (sharp) {
              const sh = (sharp as unknown as typeof import('sharp').default);
              await sh(buf).resize({ width: maxW, withoutEnlargement: true }).webp({ quality: 80 }).toFile(out);
            } else {
              throw new Error('sharp no disponible');
            }
            console.log('captura', file, Math.round(statSync(out).size / 1024) + ' KB');
          } catch (err) {
            failed.push(`${file}: ${(err as Error).message}`);
          }
        }
        await ctx.close();
      }
    }
  }
} finally {
  await browser.close();
  server.close();
  try { rmSync(tmp, { recursive: true, force: true }); } catch { /* Windows keeps the temp DB open */ }
}
if (failed.length) console.log('FALLARON:\n' + failed.join('\n'));
process.exit(0);
