import { useMemo, useRef, useState } from 'react';
import { Trash2, Upload } from 'lucide-react';
import { errMsg, useApi } from '../../../services/api.ts';
import type { StoreProduct } from '../../../types/store.ts';
import { Modal } from '../Modal.tsx';
import { Notice } from '../../molecules/Notice.tsx';
import { Badge } from '../../atoms/Badge.tsx';
import { Button, IconButton } from '../../atoms/Button.tsx';
import { Select } from '../../atoms/Input.tsx';

/** Import the menu, bulk photos and AI photos of the catalog (see backend store-catalog-import.ts). */

export interface AiStatus {
  available: boolean;
  allowed: boolean;
  monthlyCap: number | null;
  used: number;
  remaining: number | null;
  costCentsPerImage: number;
  missing: number[];
  importReading: boolean;
}

interface PreviewRow {
  name: string;
  category: string | null;
  price: number;
  description: string | null;
  flavor_notes: string | null;
  exists: boolean;
}
interface Preview {
  rows: PreviewRow[];
  dropped: number;
  truncated: boolean;
  source: string;
}

/** Same normalization as the backend (lower case, no accents, single spaces). */
export const normalizeName = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9ñ]+/g, ' ')
    .trim();

const cell = 'w-full rounded-lg border border-gray-medium bg-white px-2 py-1.5 text-sm text-ink outline-none focus:border-primary dark:border-white/10 dark:bg-white/5 dark:text-white';

export function ImportMenuDialog({ base, partnerId, onClose, onDone }: { base: string; partnerId?: number; onClose: () => void; onDone: (message: string) => void }) {
  const api = useApi();
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [rows, setRows] = useState<PreviewRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pick(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const p = await api.upload<Preview>(`${base}/catalog/import`, [file]);
      setPreview(p);
      setRows(p.rows);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      const keep = rows.filter((r) => !r.exists && r.name.trim());
      const res = await api.post<{ created: number; skipped: number; categoriesCreated: number }>(`${base}/catalog/import/confirm`, { rows: keep, ...(partnerId ? { partner_id: partnerId } : {}) });
      onDone(`Se agregaron ${res.created} productos${res.categoriesCreated ? ` y ${res.categoriesCreated} categorías` : ''}${res.skipped ? ` (${res.skipped} ya estaban)` : ''}.`);
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
    }
  }

  const patch = (i: number, p: Partial<PreviewRow>) => setRows((all) => all.map((r, k) => (k === i ? { ...r, ...p } : r)));
  const toImport = rows.filter((r) => !r.exists).length;

  return (
    <Modal
      title="Subir mi carta"
      size="lg"
      onClose={onClose}
      description={preview ? 'Revisa y corrige antes de guardar. Quita las filas que no quieras.' : 'Sube una foto de tu carta, un PDF (hasta 10 páginas), un CSV o un Excel con las columnas nombre, categoría, precio, descripción y sabor.'}
    >
      {error && <Notice tone="error">{error}</Notice>}
      {!preview ? (
        <div className="py-4 text-center">
          <input ref={input} type="file" className="hidden" accept="image/jpeg,image/png,image/webp,application/pdf,.csv,.xlsx,text/csv" onChange={(e) => void pick(e.target.files?.[0])} />
          <Button onClick={() => input.current?.click()} loading={busy}>
            <Upload size={16} /> {busy ? 'Leyendo tu carta…' : 'Elegir archivo'}
          </Button>
          <p className="mt-3 text-xs text-gray-dark">Máximo 10 MB y 150 productos. Nada se guarda hasta que confirmes.</p>
        </div>
      ) : (
        <>
          {(preview.truncated || preview.dropped > 0) && (
            <Notice tone="warning">
              {preview.truncated ? 'Solo se muestran los primeros 150 productos; importa y sube el resto en otra tanda. ' : ''}
              {preview.dropped > 0 ? `${preview.dropped} filas sin nombre o precio se ignoraron.` : ''}
            </Notice>
          )}
          <div className="max-h-[50vh] overflow-auto rounded-xl border border-gray-medium/70 dark:border-white/10">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="sticky top-0 bg-gray-light text-xs font-bold text-gray-dark dark:bg-[#232955]">
                <tr>
                  <th className="px-2 py-2">Producto</th>
                  <th className="px-2 py-2">Categoría</th>
                  <th className="w-28 px-2 py-2">Precio</th>
                  <th className="px-2 py-2">Descripción</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} className={`border-t border-gray-medium/50 dark:border-white/10 ${r.exists ? 'opacity-50' : ''}`}>
                    <td className="px-2 py-1.5">
                      <input className={cell} value={r.name} maxLength={120} aria-label="Nombre" onChange={(e) => patch(i, { name: e.target.value })} />
                      {r.exists && <Badge tone="neutral">Ya existe, se omite</Badge>}
                    </td>
                    <td className="px-2 py-1.5">
                      <input className={cell} value={r.category ?? ''} maxLength={60} aria-label="Categoría" onChange={(e) => patch(i, { category: e.target.value || null })} />
                    </td>
                    <td className="px-2 py-1.5">
                      <input className={`${cell} tabular-nums`} type="number" min={0} value={r.price} aria-label="Precio" onChange={(e) => patch(i, { price: Math.max(0, Number(e.target.value) || 0) })} />
                    </td>
                    <td className="px-2 py-1.5">
                      <input className={cell} value={r.description ?? ''} maxLength={500} aria-label="Descripción" onChange={(e) => patch(i, { description: e.target.value || null })} />
                    </td>
                    <td className="px-1">
                      <IconButton label={`Quitar ${r.name}`} onClick={() => setRows((all) => all.filter((_, k) => k !== i))} className="hover:!text-error">
                        <Trash2 size={15} />
                      </IconButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-gray-dark">{toImport} por agregar</p>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={onClose}>
                Cancelar
              </Button>
              <Button onClick={() => void confirm()} loading={busy} disabled={toImport === 0}>
                Agregar {toImport} productos
              </Button>
            </div>
          </div>
        </>
      )}
    </Modal>
  );
}

/** Drop many photos: they go to the product whose name matches the file name; the rest are assigned by hand. */
export function BulkPhotosDialog({ base, products, onClose, onDone }: { base: string; products: StoreProduct[]; onClose: () => void; onDone: (message: string) => void }) {
  const api = useApi();
  const input = useRef<HTMLInputElement>(null);
  const [matched, setMatched] = useState<{ file: File; product: StoreProduct }[]>([]);
  const [loose, setLoose] = useState<{ file: File; productId: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);

  const byName = useMemo(() => new Map(products.map((p) => [normalizeName(p.name), p])), [products]);

  function add(list: FileList | File[]) {
    const m: typeof matched = [];
    const l: typeof loose = [];
    const used = new Set<number>(matched.map((x) => x.product.id));
    for (const file of Array.from(list)) {
      if (!/^image\/(jpeg|png|webp)$/.test(file.type)) continue;
      const product = byName.get(normalizeName(file.name.replace(/\.[a-z0-9]+$/i, '')));
      if (product && !used.has(product.id)) {
        used.add(product.id);
        m.push({ file, product });
      } else l.push({ file, productId: '' });
    }
    setMatched((a) => [...a, ...m]);
    setLoose((a) => [...a, ...l]);
  }

  const manual = loose.filter((x) => x.productId);
  const total = matched.length + manual.length;

  async function send() {
    setBusy(true);
    setError(null);
    const jobs = [...matched.map((x) => ({ file: x.file, id: x.product.id })), ...manual.map((x) => ({ file: x.file, id: Number(x.productId) }))];
    let ok = 0;
    const failed: string[] = [];
    for (const j of jobs) {
      try {
        await api.upload(`${base}/products/${j.id}/image`, [j.file]);
        ok++;
      } catch (err) {
        failed.push(`${j.file.name}: ${errMsg(err)}`);
      }
    }
    setBusy(false);
    if (failed.length) setError(`${ok} fotos subidas. No se pudieron estas: ${failed.slice(0, 3).join(' · ')}`);
    else onDone(`${ok} fotos asignadas.`);
  }

  return (
    <Modal title="Subir fotos de varios productos" size="lg" onClose={onClose} description="Nombra cada foto como el producto (ej. “Pizza hawaiana.jpg”) y se asigna sola. Las que no coincidan las eliges tú.">
      {error && <Notice tone="error">{error}</Notice>}
      <div
        onDragOver={(e) => (e.preventDefault(), setDrag(true))}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => (e.preventDefault(), setDrag(false), add(e.dataTransfer.files))}
        className={`rounded-2xl border-2 border-dashed px-4 py-8 text-center ${drag ? 'border-primary bg-primary/5' : 'border-gray-medium dark:border-white/15'}`}
      >
        <input ref={input} type="file" multiple className="hidden" accept="image/jpeg,image/png,image/webp" onChange={(e) => e.target.files && (add(e.target.files), (e.target.value = ''))} />
        <p className="text-sm text-gray-dark">Suelta aquí las fotos (JPG, PNG o WEBP, hasta 6 MB cada una)</p>
        <Button variant="ghost" className="mt-2" onClick={() => input.current?.click()}>
          <Upload size={16} /> Elegir fotos
        </Button>
      </div>
      {matched.length > 0 && (
        <div className="mt-4">
          <p className="mb-1 text-sm font-bold text-ink dark:text-white">Asignadas por nombre ({matched.length})</p>
          <ul className="text-sm text-gray-dark">
            {matched.map((x) => (
              <li key={x.product.id} className="flex items-center justify-between gap-2 py-0.5">
                <span className="truncate">
                  {x.file.name} → <strong className="text-ink dark:text-white">{x.product.name}</strong>
                  {x.product.image_url && <span className="ml-1 text-xs">(reemplaza su foto)</span>}
                </span>
                <IconButton label={`Quitar ${x.file.name}`} onClick={() => setMatched((a) => a.filter((m) => m !== x))}>
                  <Trash2 size={14} />
                </IconButton>
              </li>
            ))}
          </ul>
        </div>
      )}
      {loose.length > 0 && (
        <div className="mt-4">
          <p className="mb-1 text-sm font-bold text-ink dark:text-white">Sin asignar ({loose.length})</p>
          <ul className="space-y-2">
            {loose.map((x, i) => (
              <li key={i} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="min-w-0 flex-1 basis-40 truncate text-gray-dark">{x.file.name}</span>
                <div className="w-56">
                  <Select aria-label={`Producto de ${x.file.name}`} value={x.productId} onChange={(e) => setLoose((a) => a.map((y, k) => (k === i ? { ...y, productId: e.target.value } : y)))}>
                    <option value="">Elegir producto…</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <IconButton label={`Quitar ${x.file.name}`} onClick={() => setLoose((a) => a.filter((_, k) => k !== i))}>
                  <Trash2 size={14} />
                </IconButton>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          Cancelar
        </Button>
        <Button onClick={() => void send()} loading={busy} disabled={total === 0}>
          Subir {total} fotos
        </Button>
      </div>
    </Modal>
  );
}

/** Confirms generating the photos that are missing, showing what it costs and what the cap allows. */
export function AiPhotosDialog({ base, products, status, onClose, onDone }: { base: string; products: StoreProduct[]; status: AiStatus; onClose: () => void; onDone: (message: string) => void }) {
  const api = useApi();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const missing = products.filter((p) => !p.image_url);
  const count = status.remaining === null ? missing.length : Math.min(missing.length, status.remaining);
  const usd = (count * status.costCentsPerImage) / 100;

  async function run() {
    setBusy(true);
    setError(null);
    let ok = 0;
    for (const p of missing.slice(0, count)) {
      try {
        await api.post(`${base}/products/${p.id}/image/generate`);
        ok++;
        setProgress(ok);
      } catch (err) {
        setError(`${ok} fotos listas. Se detuvo en “${p.name}”: ${errMsg(err)}`);
        setBusy(false);
        return;
      }
    }
    onDone(`${ok} fotos generadas con IA.`);
  }

  return (
    <Modal title="Generar las fotos que faltan con IA" onClose={onClose}>
      {error && <Notice tone="error">{error}</Notice>}
      <div className="space-y-2 text-sm leading-relaxed text-gray-dark">
        <p>
          Se generarán <strong className="text-ink dark:text-white">{count}</strong> de {missing.length} fotos que faltan. Costo estimado: <strong className="text-ink dark:text-white">~USD {usd.toFixed(2)}</strong>.
        </p>
        {status.remaining !== null && (
          <p>
            Este mes llevas {status.used} de {status.monthlyCap} fotos con IA.
          </p>
        )}
        <p>Nunca reemplazan una foto que ya tengas. Si prefieres las tuyas, cancela y sube las fotos de tu carta.</p>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose} disabled={busy}>
          Cancelar
        </Button>
        <Button onClick={() => void run()} loading={busy} disabled={count === 0}>
          {busy ? `Generando… ${progress}/${count}` : `Generar ${count} fotos`}
        </Button>
      </div>
    </Modal>
  );
}
