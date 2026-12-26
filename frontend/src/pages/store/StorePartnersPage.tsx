import { useCallback, useEffect, useState } from 'react';
import { Handshake, MapPin, Pencil, Phone, Plus, Trash2, Upload } from 'lucide-react';
import { errMsg, useApi } from '../../services/api.ts';
import type { Partner, Store } from '../../types/store.ts';
import { StoreFrame } from '../../components/organisms/store/StoreFrame.tsx';
import { ConfirmDialog } from '../../components/organisms/store/ConfirmDialog.tsx';
import { ImportMenuDialog } from '../../components/organisms/store/CatalogTools.tsx';
import { Modal } from '../../components/organisms/Modal.tsx';
import { Notice } from '../../components/molecules/Notice.tsx';
import { EmptyState } from '../../components/molecules/EmptyState.tsx';
import { useToast } from '../../components/molecules/Toast.tsx';
import { Badge } from '../../components/atoms/Badge.tsx';
import { Button, IconButton } from '../../components/atoms/Button.tsx';
import { Hint, Input, Label } from '../../components/atoms/Input.tsx';
import { Skeleton } from '../../components/atoms/Skeleton.tsx';

const CARD = 'rounded-2xl border border-gray-medium/70 bg-white p-4 shadow-soft dark:border-white/10 dark:bg-[var(--surface)]';

interface Draft {
  id?: number;
  name: string;
  phone: string;
  address: string;
  lat: string;
  lng: string;
  prep_time_min: string;
  commission_pct: string;
  active: boolean;
}

const draftOf = (p: Partner | null): Draft => ({
  id: p?.id,
  name: p?.name ?? '',
  phone: p?.phone ?? '',
  address: p?.address ?? '',
  lat: p?.lat != null ? String(p.lat) : '',
  lng: p?.lng != null ? String(p.lng) : '',
  prep_time_min: String(p?.prep_time_min ?? 15),
  commission_pct: p?.commission_pct != null ? String(p.commission_pct) : '',
  active: p ? !!p.active : true,
});

export function StorePartnersPage() {
  return (
    <StoreFrame title="Aliados" description="Los negocios a los que les recoges los pedidos. Cada uno tiene su carta, su WhatsApp y su tiempo de preparación.">
      {(store) => <Partners store={store} />}
    </StoreFrame>
  );
}

function Partners({ store }: { store: Store }) {
  const api = useApi();
  const toast = useToast();
  const base = `/api/stores/${store.id}/partners`;
  const [partners, setPartners] = useState<Partner[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [doomed, setDoomed] = useState<Partner | null>(null);
  const [importing, setImporting] = useState<Partner | null>(null);

  const load = useCallback(async () => {
    try {
      setPartners((await api.get<{ partners: Partner[] }>(base)).partners);
    } catch (err) {
      setError(errMsg(err));
    }
  }, [api, base]);
  useEffect(() => void load(), [load]);

  async function save() {
    if (!draft) return;
    setSaving(true);
    setError(null);
    const num = (v: string) => (v.trim() === '' ? null : Number(v));
    const body = {
      name: draft.name,
      phone: draft.phone.trim() || null,
      address: draft.address.trim() || null,
      lat: num(draft.lat),
      lng: num(draft.lng),
      prep_time_min: Number(draft.prep_time_min || 15),
      commission_pct: num(draft.commission_pct),
      active: draft.active,
    };
    try {
      if (draft.id) await api.patch(`${base}/${draft.id}`, body);
      else await api.post(base, body);
      toast.success('Aliado guardado.');
      setDraft(null);
      await load();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setSaving(false);
    }
  }

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => (d ? { ...d, [k]: v } : d));

  return (
    <div className="space-y-4">
      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex justify-end">
        <Button onClick={() => setDraft(draftOf(null))}>
          <Plus size={16} /> Nuevo aliado
        </Button>
      </div>
      {!partners ? (
        <Skeleton className="h-24 w-full" />
      ) : partners.length === 0 ? (
        <EmptyState
          icon={<Handshake size={36} className="text-primary" />}
          title="Aún no tienes aliados"
          description="Agrega el primer negocio. Cuando un pedido tenga productos suyos, se le avisa por WhatsApp y te dice cuándo está listo."
          action={<Button onClick={() => setDraft(draftOf(null))}>Agregar el primero</Button>}
        />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {partners.map((p) => (
            <li key={p.id} className={CARD}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-display text-base font-bold text-ink dark:text-white">{p.name}</p>
                  {p.phone && <p className="flex items-center gap-1 text-sm text-gray-dark"><Phone size={13} /> {p.phone}</p>}
                  {p.address && <p className="flex items-center gap-1 text-sm text-gray-dark"><MapPin size={13} className="shrink-0" /> {p.address}</p>}
                </div>
                <Badge tone={p.active ? 'success' : 'neutral'}>{p.active ? 'Activo' : 'Pausado'}</Badge>
              </div>
              <p className="mt-2 text-xs text-gray-dark">
                Prepara en {p.prep_time_min} min{p.commission_pct != null ? ` · Comisión ${p.commission_pct}%` : ''}
                {!p.phone && ' · Sin WhatsApp: tendrás que marcarlo listo desde el panel'}
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button size="sm" variant="secondary" onClick={() => setImporting(p)}>
                  <Upload size={14} /> Subir su carta
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setDraft(draftOf(p))}>
                  <Pencil size={14} /> Editar
                </Button>
                <IconButton label={`Borrar ${p.name}`} onClick={() => setDoomed(p)} className="hover:!text-error">
                  <Trash2 size={16} />
                </IconButton>
              </div>
            </li>
          ))}
        </ul>
      )}

      {draft && (
        <Modal
          title={draft.id ? 'Editar aliado' : 'Nuevo aliado'}
          onClose={() => setDraft(null)}
          size="md"
        >
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (draft.name.trim()) void save();
            }}
          >
            <div>
              <Label htmlFor="pa-name">Nombre</Label>
              <Input id="pa-name" value={draft.name} onChange={(e) => set('name', e.target.value)} autoFocus />
            </div>
            <div>
              <Label htmlFor="pa-phone">WhatsApp</Label>
              <Input id="pa-phone" inputMode="tel" value={draft.phone} onChange={(e) => set('phone', e.target.value)} placeholder="573001234567" />
              <Hint>Con indicativo de país. Ahí se le avisa de cada pedido y responde &quot;listo&quot; o con un 👍.</Hint>
            </div>
            <div>
              <Label htmlFor="pa-addr">Dirección</Label>
              <Input id="pa-addr" value={draft.address} onChange={(e) => set('address', e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="pa-lat">Latitud</Label>
                <Input id="pa-lat" inputMode="decimal" value={draft.lat} onChange={(e) => set('lat', e.target.value)} />
              </div>
              <div>
                <Label htmlFor="pa-lng">Longitud</Label>
                <Input id="pa-lng" inputMode="decimal" value={draft.lng} onChange={(e) => set('lng', e.target.value)} />
              </div>
            </div>
            <Hint>Con la ubicación se calcula el costo por distancia y la ruta del repartidor.</Hint>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="pa-prep">Minutos de preparación</Label>
                <Input id="pa-prep" inputMode="numeric" value={draft.prep_time_min} onChange={(e) => set('prep_time_min', e.target.value.replace(/\D/g, ''))} />
              </div>
              <div>
                <Label htmlFor="pa-com">Comisión (%)</Label>
                <Input id="pa-com" inputMode="decimal" value={draft.commission_pct} onChange={(e) => set('commission_pct', e.target.value)} />
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm text-ink dark:text-white">
              <input type="checkbox" checked={draft.active} onChange={(e) => set('active', e.target.checked)} /> Activo (aparece en la carta)
            </label>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setDraft(null)}>Cancelar</Button>
              <Button type="submit" loading={saving} disabled={!draft.name.trim()}>Guardar</Button>
            </div>
          </form>
        </Modal>
      )}

      {importing && (
        <ImportMenuDialog
          base={`/api/stores/${store.id}`}
          partnerId={importing.id}
          onClose={() => setImporting(null)}
          onDone={(m) => {
            toast.success(`${importing.name}: ${m}`);
            setImporting(null);
          }}
        />
      )}

      {doomed && (
        <ConfirmDialog
          title="Borrar aliado"
          cta="Borrar"
          onCancel={() => setDoomed(null)}
          onConfirm={async () => {
            try {
              await api.del(`${base}/${doomed.id}`);
              toast.success('Aliado borrado.');
              await load();
            } catch (err) {
              setError(errMsg(err));
            }
            setDoomed(null);
          }}
        >
          Vas a borrar <strong className="text-ink dark:text-white">{doomed.name}</strong>. Sus productos quedan sin aliado. No se puede si tiene recogidas pendientes.
        </ConfirmDialog>
      )}
    </div>
  );
}
