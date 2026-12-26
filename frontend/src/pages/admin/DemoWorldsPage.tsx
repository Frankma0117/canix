import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Film, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { errMsg, useApi } from '../../services/api.ts';
import { rememberStore } from '../../services/store.tsx';
import { goTo } from '../../utils/navigation.ts';
import { Page } from '../../components/templates/Page.tsx';
import { ConfirmDialog } from '../../components/organisms/store/ConfirmDialog.tsx';
import { Notice } from '../../components/molecules/Notice.tsx';
import { EmptyState } from '../../components/molecules/EmptyState.tsx';
import { useToast } from '../../components/molecules/Toast.tsx';
import { Badge } from '../../components/atoms/Badge.tsx';
import { Button } from '../../components/atoms/Button.tsx';
import { Input, Label, Select } from '../../components/atoms/Input.tsx';
import { Skeleton } from '../../components/atoms/Skeleton.tsx';

export const DEMO_WORLD_KEY = 'canix.videoDemoWorld';

export interface DemoWorldInfo {
  id: number;
  key: string;
  kind: 'personal' | 'sales' | 'services' | 'delivery' | 'fashion';
  name: string;
  brand: { primary: string; accent: string; logo_path: string | null };
  params: { seed: number; overrides: Record<string, unknown> };
  store_id: number | null;
  counts: Record<string, number>;
}
interface Template {
  kind: DemoWorldInfo['kind'];
  name: string;
  defaults: { products: number; customers: number; orders: number };
  caps: { products: number; customers: number; orders: number };
  cities: string[];
}

const KIND_NAMES: Record<string, string> = { personal: 'Personal', sales: 'Ventas', services: 'Servicios', delivery: 'Domicilios', fashion: 'Moda' };
const BASE = '/api/admin/demo-worlds';

/** Portal section that best shows each kind of world. */
const OPEN_SECTION: Record<string, string> = { sales: 'store-orders', delivery: 'store-partners', services: 'store-agenda' };

export function DemoWorldsPage() {
  const api = useApi();
  const toast = useToast();
  const [worlds, setWorlds] = useState<DemoWorldInfo[] | null>(null);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<{ kind: string; name: string; city: string; primary: string; accent: string; products: string; customers: string; orders: string; seed: string; priceMultiplier: string }>({
    kind: 'sales', name: '', city: '', primary: '#0f766e', accent: '#f59e0b', products: '', customers: '', orders: '', seed: '', priceMultiplier: '1',
  });
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<{ world: DemoWorldInfo; action: 'delete' | 'regenerate' } | null>(null);
  const [access, setAccess] = useState<{ loginId: string; password: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const [w, t] = await Promise.all([api.get<{ items: DemoWorldInfo[] }>(BASE), api.get<{ items: Template[] }>(`${BASE}/templates`)]);
      setWorlds(w.items);
      setTemplates(t.items);
    } catch (err) {
      setError(errMsg(err));
    }
  }, [api]);
  useEffect(() => void load(), [load]);

  const tpl = templates.find((t) => t.kind === form.kind);
  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const num = (v: string) => (v.trim() === '' ? undefined : Number(v));

  async function create() {
    setBusy(true);
    try {
      await api.post(BASE, {
        kind: form.kind,
        seed: num(form.seed),
        overrides: {
          name: form.name.trim() || undefined,
          city: form.city || undefined,
          primary: form.primary,
          accent: form.accent,
          products: num(form.products),
          customers: num(form.customers),
          orders: num(form.orders),
          priceMultiplier: num(form.priceMultiplier),
        },
      });
      toast.success('Mundo de ejemplo creado.');
      await load();
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function open(w: DemoWorldInfo) {
    try {
      if (w.store_id) {
        rememberStore(w.store_id);
        goTo(OPEN_SECTION[w.kind] ?? 'store-orders');
      } else {
        setAccess(await api.post<{ loginId: string; password: string }>(`${BASE}/${w.id}/access`));
      }
    } catch (err) {
      toast.error(errMsg(err));
    }
  }

  function useInVideo(w: DemoWorldInfo) {
    localStorage.setItem(DEMO_WORLD_KEY, String(w.id));
    goTo('admin-promo');
  }

  if (error) return <Notice tone="error">{error}</Notice>;
  return (
    <Page title="Datos de ejemplo" description="Mundos de demostración para videos, capturas, la landing y pruebas. Son datos inventados (marcados como demo): no cuentan en estadísticas ni facturación y nunca escriben por WhatsApp de verdad." wide>
      <section className="mb-8 rounded-2xl border border-gray-light p-4" aria-label="Nuevo mundo">
        <h3 className="mb-3 font-display text-sm font-extrabold uppercase tracking-wide text-gray-dark">Nuevo mundo</h3>
        <div className="grid gap-3 md:grid-cols-3">
          <div>
            <Label>Tipo</Label>
            <Select value={form.kind} onChange={(e) => set('kind', e.target.value)}>
              {(templates.length ? templates.map((t) => t.kind) : Object.keys(KIND_NAMES)).map((k) => (
                <option key={k} value={k}>{KIND_NAMES[k] ?? k}</option>
              ))}
            </Select>
          </div>
          <div>
            <Label>Nombre</Label>
            <Input value={form.name} placeholder={tpl?.name ?? ''} onChange={(e) => set('name', e.target.value)} />
          </div>
          <div>
            <Label>Ciudad</Label>
            <Select value={form.city} onChange={(e) => set('city', e.target.value)}>
              <option value="">Automática</option>
              {(tpl?.cities ?? []).map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
          </div>
          <div>
            <Label>Color principal</Label>
            <input type="color" aria-label="Color principal" value={form.primary} onChange={(e) => set('primary', e.target.value)} className="h-10 w-full rounded-lg border border-gray-light" />
          </div>
          <div>
            <Label>Color de acento</Label>
            <input type="color" aria-label="Color de acento" value={form.accent} onChange={(e) => set('accent', e.target.value)} className="h-10 w-full rounded-lg border border-gray-light" />
          </div>
          <div>
            <Label>Multiplicador de precios</Label>
            <Input type="number" step="0.1" min="0.1" value={form.priceMultiplier} onChange={(e) => set('priceMultiplier', e.target.value)} />
          </div>
          {(form.kind === 'sales' || form.kind === 'delivery') && (
            <>
              <div>
                <Label>Productos (máx. {tpl?.caps.products ?? 60})</Label>
                <Input type="number" min="1" value={form.products} placeholder={String(tpl?.defaults.products ?? '')} onChange={(e) => set('products', e.target.value)} />
              </div>
              <div>
                <Label>Clientes (máx. {tpl?.caps.customers ?? 200})</Label>
                <Input type="number" min="1" value={form.customers} placeholder={String(tpl?.defaults.customers ?? '')} onChange={(e) => set('customers', e.target.value)} />
              </div>
              <div>
                <Label>Pedidos (máx. {tpl?.caps.orders ?? 500})</Label>
                <Input type="number" min="1" value={form.orders} placeholder={String(tpl?.defaults.orders ?? '')} onChange={(e) => set('orders', e.target.value)} />
              </div>
            </>
          )}
          <div>
            <Label>Semilla (mismos datos cada vez)</Label>
            <Input type="number" value={form.seed} placeholder="Aleatoria" onChange={(e) => set('seed', e.target.value)} />
          </div>
        </div>
        <div className="mt-4">
          <Button onClick={create} loading={busy}>
            <Plus size={15} /> Crear
          </Button>
        </div>
      </section>

      {!worlds ? (
        <Skeleton className="h-40" />
      ) : worlds.length === 0 ? (
        <EmptyState title="Sin mundos todavía" description="Crea uno arriba para tener datos de ejemplo listos." />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {worlds.map((w) => (
            <article key={w.id} className="rounded-2xl border border-gray-light p-4" style={{ borderTopColor: w.brand.primary, borderTopWidth: 4 }}>
              <div className="mb-2 flex items-center justify-between gap-2">
                <h4 className="font-display text-base font-extrabold">{w.name}</h4>
                <Badge>{KIND_NAMES[w.kind] ?? w.kind}</Badge>
              </div>
              <p className="mb-3 text-xs text-gray-dark">
                {Object.entries(w.counts).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`).join(' · ') || 'Sin datos'} · semilla {w.params.seed}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button variant="soft" onClick={() => void open(w)}>
                  <ExternalLink size={14} /> Abrir en el portal
                </Button>
                <Button variant="soft" onClick={() => useInVideo(w)}>
                  <Film size={14} /> Usar en un video
                </Button>
                <Button variant="ghost" onClick={() => setConfirm({ world: w, action: 'regenerate' })}>
                  <RefreshCw size={14} /> Regenerar
                </Button>
                <Button variant="ghost" onClick={() => setConfirm({ world: w, action: 'delete' })}>
                  <Trash2 size={14} /> Eliminar
                </Button>
              </div>
            </article>
          ))}
        </div>
      )}

      {access && (
        <ConfirmDialog title="Acceso al mundo" cta="Cerrar" onCancel={() => setAccess(null)} onConfirm={() => setAccess(null)}>
          Entra al portal con este usuario temporal: <strong>{access.loginId}</strong> · contraseña <strong>{access.password}</strong>
        </ConfirmDialog>
      )}
      {confirm && (
        <ConfirmDialog
          title={confirm.action === 'delete' ? 'Eliminar mundo' : 'Regenerar mundo'}
          cta={confirm.action === 'delete' ? 'Eliminar' : 'Regenerar'}
          onCancel={() => setConfirm(null)}
          onConfirm={async () => {
            try {
              if (confirm.action === 'delete') await api.del(`${BASE}/${confirm.world.id}`);
              else await api.post(`${BASE}/${confirm.world.id}/regenerate`, {});
              toast.success(confirm.action === 'delete' ? 'Mundo eliminado.' : 'Mundo regenerado.');
              setConfirm(null);
              await load();
            } catch (err) {
              toast.error(errMsg(err));
            }
          }}
        >
          {confirm.action === 'delete'
            ? `Se borran los datos de ejemplo de "${confirm.world.name}". Tus negocios reales no se tocan.`
            : `Se vuelven a generar los datos de "${confirm.world.name}"; lo que hayas editado en ese mundo se pierde.`}
        </ConfirmDialog>
      )}
    </Page>
  );
}
