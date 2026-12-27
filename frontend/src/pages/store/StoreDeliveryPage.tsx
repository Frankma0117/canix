import { useCallback, useEffect, useState } from 'react';
import { Bike, Clock, ExternalLink, MapPin, Snowflake, Trash2 } from 'lucide-react';
import { errMsg, useApi } from '../../services/api.ts';
import { usePolling } from '../../services/store.tsx';
import type { Store } from '../../types/store.ts';
import type { Assignment, BatchPlan, Courier, CourierPlace, CourierStatus, DeliveryAlert, DeliveryBatch, DeliverySettingsForm, NearbyAddress } from '../../types/delivery.ts';
import { money } from '../../utils/store.ts';
import { StoreFrame } from '../../components/organisms/store/StoreFrame.tsx';
import { Notice } from '../../components/molecules/Notice.tsx';
import { EmptyState } from '../../components/molecules/EmptyState.tsx';
import { Tabs } from '../../components/molecules/Tabs.tsx';
import { useToast } from '../../components/molecules/Toast.tsx';
import { Badge } from '../../components/atoms/Badge.tsx';
import { Button } from '../../components/atoms/Button.tsx';
import { Skeleton } from '../../components/atoms/Skeleton.tsx';
import { Hint, Input, Label, Select } from '../../components/atoms/Input.tsx';

const CARD = 'rounded-2xl border border-gray-medium/70 bg-white p-4 shadow-soft dark:border-white/10 dark:bg-[var(--surface)]';

type TabId = 'batches' | 'route' | 'couriers' | 'settings' | 'nearby';

export function StoreDeliveryPage() {
  return (
    <StoreFrame title="Domicilios" description="Agrupa pedidos cercanos sin que se venzan los productos perecederos.">
      {(store) => <Delivery store={store} />}
    </StoreFrame>
  );
}

function Delivery({ store }: { store: Store }) {
  const [tab, setTab] = useState<TabId>('batches');
  return (
    <>
      <Tabs
        tabs={[
          { id: 'batches' as const, label: 'Lotes' },
          { id: 'route' as const, label: 'En ruta' },
          { id: 'couriers' as const, label: 'Repartidores' },
          { id: 'settings' as const, label: 'Ajustes' },
          { id: 'nearby' as const, label: 'Cercanas' },
        ]}
        active={tab}
        onChange={setTab}
      />
      {tab === 'batches' && <Batches store={store} />}
      {tab === 'route' && <Route store={store} />}
      {tab === 'couriers' && <Couriers store={store} />}
      {tab === 'settings' && <Settings store={store} />}
      {tab === 'nearby' && <Nearby store={store} />}
    </>
  );
}

const STATUS_LABEL: Record<CourierStatus, string> = { offline: 'No disponible', available: 'Disponible', busy: 'En ruta' };
const STATUS_TONE: Record<CourierStatus, 'neutral' | 'success' | 'warning'> = { offline: 'neutral', available: 'success', busy: 'warning' };
const ASSIGN_LABEL: Record<string, string> = {
  queued: 'En cola',
  assigned: 'Esperando respuesta',
  accepted: 'Aceptado',
  picked_up: 'Recogido',
  delivering: 'Entregando',
};
const STOP_LABEL: Record<string, string> = { confirmed: 'Por recoger', shipped: 'En camino', delivered: 'Entregado', cancelled: 'Cancelado' };

function alertTone(a: DeliveryAlert) {
  return a.level === 'red' ? ('error' as const) : ('warning' as const);
}

function Batches({ store }: { store: Store }) {
  const api = useApi();
  const toast = useToast();
  const [plan, setPlan] = useState<BatchPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [couriers, setCouriers] = useState<Courier[]>([]);
  const [pick, setPick] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      const [res, cs] = await Promise.all([
        api.get<{ plan: BatchPlan }>(`/api/stores/${store.id}/delivery/batches`),
        api.get<{ couriers: Courier[] }>(`/api/stores/${store.id}/couriers`),
      ]);
      setPlan(res.plan);
      setCouriers(cs.couriers.filter((c) => c.active));
      setError(null);
    } catch (err) {
      setError(errMsg(err));
    }
  }, [api, store.id]);
  usePolling(load, 15_000, [load]);

  async function dispatch(b: DeliveryBatch) {
    setBusy(b.key);
    try {
      await api.post(`/api/stores/${store.id}/delivery/batches/dispatch`, { order_ids: b.stops.map((s) => s.id) });
      toast.success('Lote despachado. Avisamos a los clientes.');
      await load();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(null);
    }
  }

  async function assign(b: DeliveryBatch) {
    setBusy(`a${b.key}`);
    try {
      const chosen = pick[b.key];
      const r = await api.post<{ queued: boolean; notified: boolean; courier: { name: string } | null }>(`/api/stores/${store.id}/delivery/batches/assign`, {
        order_ids: b.stops.map((s) => s.id),
        courier_id: chosen ? Number(chosen) : undefined,
      });
      if (r.queued) toast.success('No hay repartidores disponibles: el lote quedó en cola y se asignará solo.');
      else if (!r.notified) toast.success(`Asignado a ${r.courier?.name}, pero no pudimos escribirle por WhatsApp. Avísale.`);
      else toast.success(`Lote enviado a ${r.courier?.name}. Espera su confirmación.`);
      await load();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(null);
    }
  }

  async function ready(orderId: number) {
    setBusy(`o${orderId}`);
    try {
      await api.post(`/api/stores/${store.id}/delivery/orders/${orderId}/ready`);
      toast.success('Pedido marcado como listo.');
      await load();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(null);
    }
  }

  if (!plan) return error ? <Notice tone="error">{error}</Notice> : <Skeleton className="h-40 w-full" />;

  return (
    <div className="space-y-4">
      {error && <Notice tone="error">{error}</Notice>}
      {plan.alerts.map((a, i) => (
        <Notice key={i} tone={a.level === 'red' ? 'error' : 'warning'}>{a.message}</Notice>
      ))}
      {plan.batches.length === 0 && plan.blocked.length === 0 && (
        <EmptyState icon={<Bike size={22} />} title="Sin domicilios por despachar" description="Los pedidos confirmados con envío a domicilio aparecen aquí agrupados por cercanía." />
      )}
      {plan.batches.map((b, idx) => (
        <section key={b.key} className={CARD}>
          <header className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-display text-base font-bold text-ink dark:text-white">Lote {idx + 1}</h3>
              <Badge tone="neutral">{b.stops.length} {b.stops.length === 1 ? 'parada' : 'paradas'}</Badge>
              <Badge tone="neutral">Ruta ~{b.routeMin} min</Badge>
              {b.perishClass === 'cold' && <Badge tone="info"><Snowflake size={12} /> Frío</Badge>}
              {b.perishClass === 'short' && <Badge tone="warning">Vida corta</Badge>}
            </div>
            <Badge tone={b.dispatchNow ? 'error' : 'success'}>
              <Clock size={12} /> {b.dispatchNow ? 'Despachar ya' : `Sale en ${b.dispatchInMin} min`}
            </Badge>
          </header>
          {b.maxHoldMin !== null && (
            <p className="mt-2 text-sm text-gray-dark">
              Margen antes de que algo se venza: <strong className={b.maxHoldMin <= 5 ? 'text-red-600' : 'text-ink dark:text-white'}>{Math.max(0, Math.round(b.maxHoldMin))} min</strong>
            </p>
          )}
          <p className="mt-1 text-xs text-gray-dark">{b.why}</p>
          {b.alerts.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {b.alerts.map((a, i) => (
                <Badge key={i} tone={alertTone(a)}>{a.message}</Badge>
              ))}
            </div>
          )}
          {b.pickupStops && b.pickupStops.length > 0 && (
            <div className="mt-3 rounded-xl bg-gray-light/60 p-3 dark:bg-white/5">
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-dark">Primero, recoger</p>
              <ul className="mt-1 space-y-1">
                {b.pickupStops.map((k) => (
                  <li key={k.partnerId} className="flex flex-wrap items-center gap-2 text-sm text-ink dark:text-white">
                    <MapPin size={13} className="shrink-0" />
                    <span className="font-semibold">{k.partnerName}</span>
                    {k.address && <span className="text-gray-dark">{k.address}</span>}
                    <Badge tone={k.allReady ? 'success' : 'warning'}>{k.allReady ? 'Listo' : 'Preparando'}</Badge>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <ol className="mt-3 divide-y divide-gray-medium/60 dark:divide-white/10">
            {b.stops.map((s) => (
              <li key={s.id} className="flex flex-wrap items-start justify-between gap-2 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-ink dark:text-white">
                    {s.stop}. Pedido #{s.number ?? s.id} · {s.customerName ?? 'Cliente'} · {money(s.total)}
                  </p>
                  <p className="flex items-center gap-1 text-sm text-gray-dark">
                    <MapPin size={13} className="shrink-0" /> {s.address ?? 'Sin dirección'}
                    {s.fromPrevKm !== null && s.stop > 1 && <span className="ml-1 text-xs">({s.fromPrevKm.toFixed(2)} km desde la anterior)</span>}
                  </p>
                  <p className="text-xs text-gray-dark">{s.items}</p>
                  {s.remainingMin !== null && (
                    <Badge tone={s.remainingMin < 10 ? 'error' : s.remainingMin < 20 ? 'warning' : 'success'} className="mt-1">
                      Vence en {Math.max(0, Math.round(s.remainingMin))} min
                    </Badge>
                  )}
                </div>
                <Button size="sm" variant="secondary" loading={busy === `o${s.id}`} onClick={() => void ready(s.id)}>
                  Listo en cocina
                </Button>
              </li>
            ))}
          </ol>
          {b.excluded.length > 0 && (
            <ul className="mt-2 space-y-0.5 text-xs text-gray-dark">
              {b.excluded.map((e) => (
                <li key={e.orderId}>Fuera del lote: #{e.number ?? e.orderId}. {e.reason}</li>
              ))}
            </ul>
          )}
          <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
            <Select aria-label="Repartidor" className="sm:max-w-[16rem]" value={pick[b.key] ?? ''} onChange={(e) => setPick({ ...pick, [b.key]: e.target.value })}>
              <option value="">Sugerido (el de menos carga)</option>
              {couriers.map((c) => (
                <option key={c.id} value={c.id} disabled={c.status === 'offline'}>
                  {c.name} · {STATUS_LABEL[c.status]}
                </option>
              ))}
            </Select>
            <Button loading={busy === `a${b.key}`} disabled={couriers.length === 0} onClick={() => void assign(b)}>Asignar a repartidor</Button>
            <Button variant="secondary" loading={busy === b.key} onClick={() => void dispatch(b)}>Despachar lote</Button>
          </div>
          {couriers.length === 0 && <Hint>Crea repartidores en la pestaña "Repartidores" para asignarles lotes por WhatsApp.</Hint>}
        </section>
      ))}
      {plan.blocked.length > 0 && (
        <section className={CARD}>
          <h3 className="font-display text-base font-bold text-ink dark:text-white">No se pueden despachar todavía</h3>
          <ul className="mt-2 space-y-1 text-sm text-gray-dark">
            {plan.blocked.map((o) => (
              <li key={o.orderId}>#{o.number ?? o.orderId}: {o.reason}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Settings({ store }: { store: Store }) {
  const api = useApi();
  const toast = useToast();
  const [form, setForm] = useState<DeliverySettingsForm | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api
      .get<{ settings: DeliverySettingsForm }>(`/api/stores/${store.id}/delivery/settings`)
      .then((r) => setForm(r.settings))
      .catch((err) => setError(errMsg(err)));
  }, [api, store.id]);

  async function save() {
    if (!form) return;
    setSaving(true);
    try {
      const r = await api.patch<{ settings: DeliverySettingsForm }>(`/api/stores/${store.id}/delivery/settings`, form);
      setForm(r.settings);
      setError(null);
      toast.success('Ajustes guardados.');
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setSaving(false);
    }
  }

  if (!form) return error ? <Notice tone="error">{error}</Notice> : <Skeleton className="h-40 w-full" />;
  const num = (k: 'batch_max_orders' | 'batch_max_wait_min' | 'avg_stop_min' | 'batch_radius_km') => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm({ ...form, [k]: Number(e.target.value) });

  return (
    <div className={`${CARD} space-y-4`}>
      {error && <Notice tone="error">{error}</Notice>}
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="dl-max">Pedidos por lote</Label>
          <Input id="dl-max" type="number" min={1} value={form.batch_max_orders} onChange={num('batch_max_orders')} />
        </div>
        <div>
          <Label htmlFor="dl-wait">Espera máxima (min)</Label>
          <Input id="dl-wait" type="number" min={0} value={form.batch_max_wait_min} onChange={num('batch_max_wait_min')} />
          <Hint>Tiempo máximo que un pedido espera para completar el lote.</Hint>
        </div>
        <div>
          <Label htmlFor="dl-stop">Minutos por parada</Label>
          <Input id="dl-stop" type="number" min={1} value={form.avg_stop_min} onChange={num('avg_stop_min')} />
        </div>
        <div>
          <Label htmlFor="dl-radius">Radio de cercanía (km)</Label>
          <Input id="dl-radius" type="number" min={0.1} step={0.1} value={form.batch_radius_km} onChange={num('batch_radius_km')} />
        </div>
      </div>
      <div>
        <Label htmlFor="dl-zones">Zonas o barrios (opcional)</Label>
        <Input id="dl-zones" value={form.delivery_zones ?? ''} onChange={(e) => setForm({ ...form, delivery_zones: e.target.value })} placeholder="Centro, Laureles, El Poblado" />
        <Hint>Sirven para agrupar cuando el cliente no manda ubicación.</Hint>
      </div>
      <Button loading={saving} onClick={() => void save()}>Guardar</Button>
    </div>
  );
}

function Nearby({ store }: { store: Store }) {
  const api = useApi();
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [rows, setRows] = useState<NearbyAddress[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function search() {
    setLoading(true);
    try {
      const r = await api.get<{ nearby: NearbyAddress[] }>(`/api/stores/${store.id}/delivery/nearby?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}&n=10`);
      setRows(r.nearby);
      setError(null);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className={`${CARD} space-y-3`}>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="nb-lat">Latitud</Label>
            <Input id="nb-lat" inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value)} placeholder="6.2442" />
          </div>
          <div>
            <Label htmlFor="nb-lng">Longitud</Label>
            <Input id="nb-lng" inputMode="decimal" value={lng} onChange={(e) => setLng(e.target.value)} placeholder="-75.5812" />
          </div>
        </div>
        <Button loading={loading} disabled={!lat || !lng} onClick={() => void search()}>Buscar direcciones cercanas</Button>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {rows && rows.length === 0 && <EmptyState icon={<MapPin size={22} />} title="Sin resultados" description="Aún no hay direcciones guardadas con ubicación." />}
      {rows && rows.length > 0 && (
        <ul className={`${CARD} divide-y divide-gray-medium/60 dark:divide-white/10`}>
          {rows.map((r) => (
            <li key={r.id} className="flex items-start justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-ink dark:text-white">{r.customer_name ?? 'Cliente'}{r.label ? ` · ${r.label}` : ''}</p>
                <p className="text-sm text-gray-dark">{r.address}</p>
              </div>
              <Badge tone="brand">{r.distance_km.toFixed(2)} km</Badge>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Route({ store }: { store: Store }) {
  const api = useApi();
  const toast = useToast();
  const [list, setList] = useState<Assignment[] | null>(null);
  const [couriers, setCouriers] = useState<Courier[]>([]);
  const [pick, setPick] = useState<Record<number, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [a, c] = await Promise.all([
        api.get<{ assignments: Assignment[] }>(`/api/stores/${store.id}/delivery/assignments`),
        api.get<{ couriers: Courier[] }>(`/api/stores/${store.id}/couriers`),
      ]);
      setList(a.assignments);
      setCouriers(c.couriers.filter((x) => x.active));
      setError(null);
    } catch (err) {
      setError(errMsg(err));
    }
  }, [api, store.id]);
  usePolling(load, 10_000, [load]);

  async function act(a: Assignment, action: 'reassign' | 'cancel') {
    setBusy(`${action}${a.id}`);
    try {
      const chosen = pick[a.id];
      await api.patch(`/api/stores/${store.id}/delivery/assignments/${a.id}`, { action, courier_id: chosen ? Number(chosen) : undefined });
      toast.success(action === 'cancel' ? 'Lote cancelado.' : 'Lote reasignado.');
      await load();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(null);
    }
  }

  if (!list) return error ? <Notice tone="error">{error}</Notice> : <Skeleton className="h-40 w-full" />;
  const queued = list.filter((a) => a.status === 'queued').length;
  return (
    <div className="space-y-4">
      {error && <Notice tone="error">{error}</Notice>}
      {queued > 0 && <Notice tone="warning">{queued === 1 ? 'Un lote espera' : `${queued} lotes esperan`} repartidor: no hay nadie disponible. Se asignará solo cuando uno se conecte.</Notice>}
      {list.length === 0 && <EmptyState icon={<Bike size={22} />} title="Nada en ruta" description="Los lotes que asignes a un repartidor aparecen aquí con el estado de cada entrega." />}
      {list.map((a) => {
        const canMove = a.status === 'queued' || a.status === 'assigned' || a.status === 'accepted';
        return (
          <section key={a.id} className={CARD}>
            <header className="flex flex-wrap items-center gap-2">
              <h3 className="font-display text-base font-bold text-ink dark:text-white">{a.courier ? a.courier.name : 'Sin repartidor'}</h3>
              <Badge tone={a.status === 'queued' ? 'warning' : a.status === 'assigned' ? 'info' : 'success'}>{ASSIGN_LABEL[a.status] ?? a.status}</Badge>
              {a.unreached && <Badge tone="error">No le llegó el WhatsApp</Badge>}
              {a.declined_by.length > 0 && <Badge tone="neutral">Rechazó: {a.declined_by.join(', ')}</Badge>}
            </header>
            <ol className="mt-3 divide-y divide-gray-medium/60 dark:divide-white/10">
              {a.stops.map((s, i) => (
                <li key={s.orderId} className="flex flex-wrap items-start justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-ink dark:text-white">{i + 1}. Pedido #{s.label} · {s.customerName ?? 'Cliente'}</p>
                    <p className="flex items-center gap-1 text-sm text-gray-dark"><MapPin size={13} className="shrink-0" /> {s.address ?? 'Sin dirección'}</p>
                    {s.pickups?.filter((k) => k.status !== 'picked_up').map((k, n) => (
                      <p key={n} className="text-xs text-gray-dark">Recoger en {k.partner}</p>
                    ))}
                    {s.cashDue > 0 && <p className="text-xs text-gray-dark">Cobra {money(s.cashDue)} en efectivo</p>}
                  </div>
                  <Badge tone={s.status === 'delivered' ? 'success' : s.status === 'shipped' ? 'info' : 'neutral'}>{STOP_LABEL[s.status] ?? s.status}</Badge>
                </li>
              ))}
            </ol>
            {canMove && (
              <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                <Select aria-label="Reasignar a" className="sm:max-w-[16rem]" value={pick[a.id] ?? ''} onChange={(e) => setPick({ ...pick, [a.id]: e.target.value })}>
                  <option value="">Otro (sugerido)</option>
                  {couriers.filter((c) => c.id !== a.courier?.id).map((c) => (
                    <option key={c.id} value={c.id} disabled={c.status === 'offline'}>
                      {c.name} · {STATUS_LABEL[c.status]}
                    </option>
                  ))}
                </Select>
                <Button variant="secondary" loading={busy === `reassign${a.id}`} onClick={() => void act(a, 'reassign')}>Reasignar</Button>
                <Button variant="secondary" loading={busy === `cancel${a.id}`} onClick={() => void act(a, 'cancel')}>Cancelar lote</Button>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

function Couriers({ store }: { store: Store }) {
  const api = useApi();
  const toast = useToast();
  const [list, setList] = useState<Courier[] | null>(null);
  const [places, setPlaces] = useState<CourierPlace[]>([]);
  const [form, setForm] = useState({ name: '', phone: '', vehicle: '' });
  const [error, setError] = useState<string | null>(null);
  const [warn, setWarn] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [c, p] = await Promise.all([
        api.get<{ couriers: Courier[] }>(`/api/stores/${store.id}/couriers`),
        api.get<{ places: CourierPlace[] }>(`/api/stores/${store.id}/delivery/places`),
      ]);
      setList(c.couriers);
      setPlaces(p.places);
    } catch (err) {
      setError(errMsg(err));
    }
  }, [api, store.id]);
  usePolling(load, 20_000, [load]);

  async function create() {
    setBusy('create');
    try {
      const r = await api.post<{ warnings: string[] }>(`/api/stores/${store.id}/couriers`, { name: form.name, phone: form.phone, vehicle: form.vehicle || undefined });
      setWarn(r.warnings);
      setForm({ name: '', phone: '', vehicle: '' });
      setError(null);
      toast.success('Repartidor creado. Dile que escriba "disponible" al número del negocio.');
      await load();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(null);
    }
  }

  async function patch(c: Courier, body: Record<string, unknown>) {
    setBusy(`p${c.id}`);
    try {
      await api.patch(`/api/stores/${store.id}/couriers/${c.id}`, body);
      setError(null);
      await load();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(null);
    }
  }

  async function remove(c: Courier) {
    setBusy(`d${c.id}`);
    try {
      await api.del(`/api/stores/${store.id}/couriers/${c.id}`);
      toast.success('Repartidor eliminado.');
      await load();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(null);
    }
  }

  async function removePlace(p: CourierPlace) {
    try {
      await api.del(`/api/stores/${store.id}/delivery/places/${p.id}`);
      await load();
    } catch (err) {
      setError(errMsg(err));
    }
  }

  return (
    <div className="space-y-4">
      {error && <Notice tone="error">{error}</Notice>}
      {warn.map((w, i) => (
        <Notice key={i} tone="warning">{w}</Notice>
      ))}
      <div className={`${CARD} space-y-3`}>
        <h3 className="font-display text-base font-bold text-ink dark:text-white">Nuevo repartidor</h3>
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <Label htmlFor="cr-name">Nombre</Label>
            <Input id="cr-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Carlos" />
          </div>
          <div>
            <Label htmlFor="cr-phone">WhatsApp</Label>
            <Input id="cr-phone" inputMode="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="573001234567" />
          </div>
          <div>
            <Label htmlFor="cr-vehicle">Vehículo (opcional)</Label>
            <Input id="cr-vehicle" value={form.vehicle} onChange={(e) => setForm({ ...form, vehicle: e.target.value })} placeholder="Moto" />
          </div>
        </div>
        <Hint>Con indicativo de país. Escribirá al número de este negocio y el asistente lo reconocerá como repartidor.</Hint>
        <Button loading={busy === 'create'} disabled={!form.name.trim() || !form.phone.trim()} onClick={() => void create()}>Agregar repartidor</Button>
      </div>
      {!list ? (
        <Skeleton className="h-32 w-full" />
      ) : list.length === 0 ? (
        <EmptyState icon={<Bike size={22} />} title="Sin repartidores" description="Agrega a quienes entregan para asignarles lotes por WhatsApp." />
      ) : (
        <ul className="space-y-3">
          {list.map((c) => {
            const mine = places.filter((p) => p.courier_id === c.id);
            return (
              <li key={c.id} className={CARD}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-ink dark:text-white">
                      {c.name} {c.vehicle ? <span className="font-normal text-gray-dark">· {c.vehicle}</span> : null}
                    </p>
                    <p className="text-xs text-gray-dark">+{c.phone} · {c.load} {c.load === 1 ? 'lote' : 'lotes'} activos</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={c.active ? STATUS_TONE[c.status] : 'neutral'}>{c.active ? STATUS_LABEL[c.status] : 'Inactivo'}</Badge>
                    {c.active === 1 && c.status !== 'busy' && (
                      <Button size="sm" variant="secondary" loading={busy === `p${c.id}`} onClick={() => void patch(c, { status: c.status === 'available' ? 'offline' : 'available' })}>
                        {c.status === 'available' ? 'Poner no disponible' : 'Poner disponible'}
                      </Button>
                    )}
                    <Button size="sm" variant="secondary" loading={busy === `p${c.id}`} onClick={() => void patch(c, { active: !c.active })}>
                      {c.active ? 'Desactivar' : 'Activar'}
                    </Button>
                    <Button size="sm" variant="secondary" aria-label={`Eliminar a ${c.name}`} loading={busy === `d${c.id}`} onClick={() => void remove(c)}>
                      <Trash2 size={14} />
                    </Button>
                  </div>
                </div>
                {mine.length > 0 && (
                  <ul className="mt-3 divide-y divide-gray-medium/60 border-t border-gray-medium/60 dark:divide-white/10 dark:border-white/10">
                    {mine.map((p) => (
                      <li key={p.id} className="flex items-center justify-between gap-2 py-2">
                        <div className="min-w-0">
                          <p className="text-sm text-ink dark:text-white">{p.label}</p>
                          {(p.address || p.note) && <p className="truncate text-xs text-gray-dark">{[p.address, p.note].filter(Boolean).join(' · ')}</p>}
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <a href={p.link} target="_blank" rel="noreferrer" aria-label={`Abrir ${p.label} en el mapa`} className="text-gray-dark hover:text-primary">
                            <ExternalLink size={15} />
                          </a>
                          <button type="button" aria-label={`Borrar ${p.label}`} className="text-gray-dark hover:text-red-600" onClick={() => void removePlace(p)}>
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
