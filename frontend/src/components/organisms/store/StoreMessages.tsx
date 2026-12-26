import { useCallback, useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { errMsg, useApi } from '../../../services/api.ts';
import type { NotificationSetting, NotificationsResponse, Store } from '../../../types/store.ts';
import { Notice } from '../../molecules/Notice.tsx';
import { useToast } from '../../molecules/Toast.tsx';
import { Button } from '../../atoms/Button.tsx';
import { Hint, Input, Label, Textarea } from '../../atoms/Input.tsx';
import { Skeleton } from '../../atoms/Skeleton.tsx';

type Variable = NotificationsResponse['variables'][number];

/** One notice: switch, editable text with clickable variables, restore and a live preview. */
function EventCard({ item, variables, store, onChange }: { item: NotificationSetting; variables: Variable[]; store: Store; onChange: (next: NotificationSetting) => void }) {
  const api = useApi();
  const [preview, setPreview] = useState('');
  const [previewError, setPreviewError] = useState(false);

  useEffect(() => {
    if (!item.enabled) return;
    const t = setTimeout(() => {
      api
        .post<{ text: string }>(`/api/stores/${store.id}/notifications/preview`, { body: item.body })
        .then((r) => {
          setPreview(r.text);
          setPreviewError(false);
        })
        .catch(() => setPreviewError(true));
    }, 350);
    return () => clearTimeout(t);
  }, [api, store.id, item.body, item.enabled]);

  function insert(key: string) {
    const el = document.getElementById(`n-${item.event}`) as HTMLTextAreaElement | null;
    const tag = `{${key}}`;
    if (!el) return onChange({ ...item, body: `${item.body}${tag}` });
    const start = el.selectionStart ?? item.body.length;
    const end = el.selectionEnd ?? start;
    const body = item.body.slice(0, start) + tag + item.body.slice(end);
    onChange({ ...item, body });
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + tag.length, start + tag.length);
    });
  }

  return (
    <li className="rounded-2xl border border-gray-medium/70 bg-white p-4 dark:border-white/10 dark:bg-[var(--surface)]">
      <label className="flex cursor-pointer items-start gap-3">
        <input type="checkbox" checked={item.enabled} onChange={(e) => onChange({ ...item, enabled: e.target.checked })} className="mt-1 h-4 w-4 rounded accent-[var(--color-primary)]" />
        <span className="min-w-0">
          <span className="block text-sm font-extrabold text-ink dark:text-white">{item.label}</span>
          <span className="block text-xs text-gray-dark">{item.when}</span>
        </span>
      </label>

      {item.enabled && (
        <div className="mt-3 space-y-3">
          <div>
            <Label htmlFor={`n-${item.event}`}>Mensaje</Label>
            <Textarea id={`n-${item.event}`} rows={4} value={item.body} onChange={(e) => onChange({ ...item, body: e.target.value })} maxLength={1000} className="leading-relaxed" />
            <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Variables">
              {variables.map((v) => (
                <button
                  key={v.key}
                  type="button"
                  title={`${v.label} (ej. ${v.example})`}
                  onClick={() => insert(v.key)}
                  className="rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary-dark transition-transform active:scale-[0.96] dark:text-indigo-200"
                >
                  {`{${v.key}}`}
                </button>
              ))}
            </div>
          </div>

          {item.delayMin != null && (
            <div className="max-w-[10rem]">
              <Label htmlFor={`d-${item.event}`}>Minutos después</Label>
              <Input id={`d-${item.event}`} inputMode="numeric" value={String(item.delayMin)} onChange={(e) => onChange({ ...item, delayMin: Number(e.target.value.replace(/\D/g, '').slice(0, 4) || 0) })} />
              <Hint>Tras marcar el pedido como entregado.</Hint>
            </div>
          )}

          <div className="rounded-xl bg-[#e7f6e0] px-3 py-2 text-sm leading-relaxed text-ink dark:bg-emerald-900/30 dark:text-white">
            <p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-gray-dark">Así lo ve el cliente</p>
            <p className="whitespace-pre-wrap break-words">{previewError ? 'No se pudo generar la vista previa.' : preview}</p>
          </div>

          {item.body !== item.defaultBody && (
            <Button type="button" size="sm" variant="ghost" onClick={() => onChange({ ...item, body: item.defaultBody })}>
              <RotateCcw size={14} /> Restaurar texto
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

/** "Mensajes al cliente": what the customer is told after each step of the order. */
export function StoreMessages({ store }: { store: Store }) {
  const api = useApi();
  const toast = useToast();
  const base = `/api/stores/${store.id}/notifications`;
  const [data, setData] = useState<NotificationsResponse | null>(null);
  const [saved, setSaved] = useState('');
  const [items, setItems] = useState<NotificationSetting[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const apply = useCallback((r: NotificationsResponse) => {
    setData(r);
    setItems(r.events);
    setSaved(JSON.stringify(r.events));
  }, []);

  useEffect(() => {
    api.get<NotificationsResponse>(base).then(apply).catch((err) => setError(errMsg(err)));
  }, [api, base, apply]);

  const dirty = JSON.stringify(items) !== saved;

  async function save() {
    setSaving(true);
    setError(null);
    try {
      // A text equal to the default is sent empty so future improvements to the default still reach this business.
      const events = items.map((i) => ({ event: i.event, enabled: i.enabled, body: i.body === i.defaultBody ? '' : i.body, delayMin: i.delayMin }));
      apply(await api.put<NotificationsResponse>(base, { events }));
      toast.success('Guardado. Los clientes recibirán estos mensajes.');
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setSaving(false);
    }
  }

  if (!data) return error ? <Notice tone="error">{error}</Notice> : <Skeleton className="h-64 w-full" />;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      {error && <Notice tone="error">{error}</Notice>}
      <p className="mb-4 max-w-2xl text-sm leading-relaxed text-gray-dark">
        El cliente recibe un aviso por WhatsApp en cada paso de su pedido. Apaga los que no quieras y cambia el texto a tu estilo; toca una variable para insertarla donde tengas el cursor.
      </p>
      <ul className="max-w-2xl space-y-3">
        {items.map((it) => (
          <EventCard key={it.event} item={it} variables={data.variables} store={store} onChange={(next) => setItems((list) => list.map((x) => (x.event === next.event ? next : x)))} />
        ))}
      </ul>
      <div className="sticky bottom-0 -mx-1 mt-4 flex items-center gap-3 border-t border-gray-medium/60 bg-gray-light/95 px-1 py-3 dark:border-white/10 dark:bg-[#0b0e24]/95">
        <Button type="submit" loading={saving} disabled={!dirty}>
          Guardar cambios
        </Button>
        <span className="text-sm text-gray-dark">{dirty ? 'Tienes cambios sin guardar.' : 'Todo guardado.'}</span>
      </div>
    </form>
  );
}
