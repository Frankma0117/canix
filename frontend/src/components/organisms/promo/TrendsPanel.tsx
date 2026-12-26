import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { errMsg, type Api } from '../../../services/api.ts';
import type { StudioVideo, Trend, TrendKind, TrendPlatform } from '../../../types/video-studio.ts';
import { useToast } from '../../molecules/Toast.tsx';
import { Card } from '../../atoms/Card.tsx';
import { Button } from '../../atoms/Button.tsx';
import { Input, Label, Select, Textarea } from '../../atoms/Input.tsx';

const BASE = '/api/admin/video-studio';
export const SONG_NOTICE = 'Este video no lleva audio con derechos: añade la canción directamente en TikTok/Instagram al publicar.';
const KINDS: { id: TrendKind; label: string }[] = [
  { id: 'song', label: 'Canción' },
  { id: 'meme', label: 'Meme' },
  { id: 'topic', label: 'Tema' },
  { id: 'challenge', label: 'Reto' },
];
const PLATFORMS: { id: TrendPlatform; label: string }[] = [
  { id: 'both', label: 'TikTok e Instagram' },
  { id: 'tiktok', label: 'TikTok' },
  { id: 'instagram', label: 'Instagram Reels' },
];
const kindLabel = (k: TrendKind) => KINDS.find((x) => x.id === k)?.label ?? k;
const platformLabel = (p: TrendPlatform) => PLATFORMS.find((x) => x.id === p)?.label ?? p;
const EMPTY = { kind: 'song' as TrendKind, title: '', artist_or_source: '', hook: '', notes: '', platform: 'both' as TrendPlatform, active: true };

function TrendForm({ api, trend, onSaved, onClose }: { api: Api; trend: Trend | null; onSaved: (t: Trend[]) => void; onClose: () => void }) {
  const toast = useToast();
  const [f, setF] = useState(() => (trend ? { kind: trend.kind, title: trend.title, artist_or_source: trend.artist_or_source, hook: trend.hook, notes: trend.notes, platform: trend.platform, active: trend.active } : EMPTY));
  const [saving, setSaving] = useState(false);
  async function save() {
    setSaving(true);
    try {
      const res = trend ? await api.put<{ items: Trend[] }>(`${BASE}/trends/${trend.id}`, f) : await api.post<{ items: Trend[] }>(`${BASE}/trends`, f);
      onSaved(res.items);
      onClose();
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setSaving(false);
    }
  }
  return (
    <Card className="mb-5 p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor="tr-kind">Tipo</Label>
          <Select id="tr-kind" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as TrendKind })}>
            {KINDS.map((k) => (
              <option key={k.id} value={k.id}>
                {k.label}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="tr-platform">Plataforma</Label>
          <Select id="tr-platform" value={f.platform} onChange={(e) => setF({ ...f, platform: e.target.value as TrendPlatform })}>
            {PLATFORMS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="tr-title">Nombre de la tendencia</Label>
          <Input id="tr-title" value={f.title} maxLength={80} onChange={(e) => setF({ ...f, title: e.target.value })} />
        </div>
        <div>
          <Label htmlFor="tr-src">{f.kind === 'song' ? 'Artista' : 'Fuente'}</Label>
          <Input id="tr-src" value={f.artist_or_source} maxLength={80} onChange={(e) => setF({ ...f, artist_or_source: e.target.value })} />
        </div>
        <div className="sm:col-span-2">
          <Label htmlFor="tr-hook">Gancho (se ve en el primer segundo y medio)</Label>
          <Input id="tr-hook" value={f.hook} maxLength={50} placeholder="Ej.: ¿Se te olvidó otra vez?" onChange={(e) => setF({ ...f, hook: e.target.value })} />
        </div>
        <div className="sm:col-span-2">
          <Label htmlFor="tr-notes">Notas</Label>
          <Textarea id="tr-notes" rows={2} maxLength={500} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </div>
        <label className="flex items-center gap-2 text-sm text-ink dark:text-white sm:col-span-2">
          <input type="checkbox" className="h-4 w-4 accent-primary" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />
          Activa (disponible para crear videos)
        </label>
      </div>
      {f.kind === 'song' && <p className="mt-3 text-xs text-gray-dark">{SONG_NOTICE}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button onClick={save} loading={saving} disabled={!f.title.trim()}>
          Guardar
        </Button>
        <Button variant="ghost" onClick={onClose}>
          Cancelar
        </Button>
      </div>
    </Card>
  );
}

/** Trends loaded by hand; "Crear video" opens a vertical 9:16 draft (8-20 s) in the studio's usual flow. */
export function TrendsPanel({ api, trends, setTrends, onCreated }: { api: Api; trends: Trend[]; setTrends: (t: Trend[]) => void; onCreated: (items: StudioVideo[]) => void }) {
  const toast = useToast();
  const [editing, setEditing] = useState<Trend | 'new' | null>(null);
  const [feature, setFeature] = useState({ title: '', benefit: '' });
  const [busy, setBusy] = useState<number | null>(null);

  async function run(id: number, fn: () => Promise<void>) {
    setBusy(id);
    try {
      await fn();
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(null);
    }
  }
  const toggle = (t: Trend) => run(t.id, async () => setTrends((await api.put<{ items: Trend[] }>(`${BASE}/trends/${t.id}`, { ...t, active: !t.active })).items));
  const del = (t: Trend) => run(t.id, async () => setTrends((await api.del<{ items: Trend[] }>(`${BASE}/trends/${t.id}`)).items));
  const make = (t: Trend) =>
    run(t.id, async () => {
      const res = await api.post<{ items: StudioVideo[] }>(`${BASE}/trends/${t.id}/video`, { feature: feature.title.trim() ? feature : undefined });
      onCreated(res.items);
      toast.success('Borrador creado en la pestaña Videos: vertical 9:16, entre 8 y 20 s.');
    });

  return (
    <>
      <p className="mb-4 text-sm text-gray-dark">Piezas cortas (8 a 20 s), solo verticales 9:16 para TikTok e Instagram Reels. Tú cargas las tendencias a mano; nada se publica solo.</p>
      {editing ? (
        <TrendForm key={editing === 'new' ? 'new' : editing.id} api={api} trend={editing === 'new' ? null : editing} onSaved={setTrends} onClose={() => setEditing(null)} />
      ) : (
        <div className="mb-5 grid items-end gap-3 sm:grid-cols-[auto_1fr_1fr]">
          <Button onClick={() => setEditing('new')}>
            <Plus size={15} /> Nueva tendencia
          </Button>
          <div>
            <Label htmlFor="tr-ft">Función de Canix (opcional)</Label>
            <Input id="tr-ft" value={feature.title} maxLength={60} placeholder="Ej.: Recordatorios por voz" onChange={(e) => setFeature({ ...feature, title: e.target.value })} />
          </div>
          <div>
            <Label htmlFor="tr-fb">Beneficio en una frase</Label>
            <Input id="tr-fb" value={feature.benefit} maxLength={90} onChange={(e) => setFeature({ ...feature, benefit: e.target.value })} />
          </div>
        </div>
      )}
      {trends.length === 0 && <p className="text-sm text-gray-dark">Todavía no hay tendencias. Añade la primera.</p>}
      <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
        {trends.map((t) => (
          <Card key={t.id} className={`p-4 ${t.active ? '' : 'opacity-60'}`}>
            <div className="mb-2 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="break-words font-display text-base font-extrabold text-ink dark:text-white">{t.title}</h3>
                <p className="text-xs text-gray-dark">
                  {kindLabel(t.kind)}
                  {t.artist_or_source ? ` · ${t.artist_or_source}` : ''} · {platformLabel(t.platform)}
                </p>
              </div>
              <span className="shrink-0 rounded-full bg-secondary px-2.5 py-1 text-xs font-semibold text-primary-dark dark:bg-primary/15 dark:text-white">{t.active ? 'Activa' : 'Pausada'}</span>
            </div>
            {t.hook && <p className="mb-1 text-sm text-ink dark:text-white">«{t.hook}»</p>}
            {t.notes && <p className="mb-2 text-xs text-gray-dark">{t.notes}</p>}
            {t.kind === 'song' && <p className="mb-2 text-xs text-gray-dark">{SONG_NOTICE}</p>}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" loading={busy === t.id} disabled={!t.active} onClick={() => make(t)}>
                Crear video con esta tendencia
              </Button>
              <Button size="sm" variant="soft" disabled={busy === t.id} onClick={() => setEditing(t)}>
                Editar
              </Button>
              <Button size="sm" variant="secondary" disabled={busy === t.id} onClick={() => toggle(t)}>
                {t.active ? 'Pausar' : 'Activar'}
              </Button>
              <Button size="sm" variant="ghost" disabled={busy === t.id} aria-label="Eliminar la tendencia" onClick={() => del(t)}>
                <Trash2 size={14} />
              </Button>
            </div>
          </Card>
        ))}
      </div>
    </>
  );
}
