import { useRef, useState } from 'react';
import { ImagePlus, Trash2 } from 'lucide-react';
import { FLAVOR_KEYS, type FlavorKey, type Partner, type StoreCategory, type StoreProduct, type StorePromotion } from '../../../types/store.ts';
import { WEEKDAY_SHORT } from '../../../utils/dates.ts';
import { money } from '../../../utils/store.ts';
import { Modal } from '../Modal.tsx';
import { Button } from '../../atoms/Button.tsx';
import { Hint, Input, Label, Select, Textarea } from '../../atoms/Input.tsx';

export interface ProductDraft {
  id?: number;
  name: string;
  price: string;
  category_id: string;
  partner_id: string;
  description: string;
  details: string;
  available: boolean;
  featured: boolean;
  /** Intensity 0-5 per flavor (sweet, sour, ...). */
  flavor: Record<FlavorKey, number>;
  flavor_notes: string;
  ingredients: string;
  allergens: string;
  shelf_life_min: string;
  needs_cold: boolean;
  image_url: string | null;
  /** A new photo picked in this form, uploaded after the product is saved. */
  file: File | null;
  removeImage: boolean;
}

export function productDraftOf(p: StoreProduct | null, categoryId?: number | null): ProductDraft {
  return {
    id: p?.id,
    name: p?.name ?? '',
    price: p ? String(p.price) : '',
    category_id: String(p?.category_id ?? categoryId ?? ''),
    partner_id: String(p?.partner_id ?? ''),
    description: p?.description ?? '',
    details: p?.details ?? '',
    available: p ? !!p.available : true,
    featured: !!p?.featured,
    flavor: flavorOf(p?.flavor_profile ?? null),
    flavor_notes: p?.flavor_notes ?? '',
    ingredients: p?.ingredients ?? '',
    allergens: p?.allergens ?? '',
    shelf_life_min: p?.shelf_life_min ? String(p.shelf_life_min) : '',
    needs_cold: !!p?.needs_cold,
    image_url: p?.image_url ?? null,
    file: null,
    removeImage: false,
  };
}

const digits = (v: string) => v.replace(/\D/g, '').slice(0, 9);

const FLAVOR_LABEL: Record<FlavorKey, string> = { sweet: 'Dulce', sour: 'Ácido', salty: 'Salado', spicy: 'Picante', bitter: 'Amargo', umami: 'Umami' };

function flavorOf(raw: string | null): Record<FlavorKey, number> {
  const out = { sweet: 0, sour: 0, salty: 0, spicy: 0, bitter: 0, umami: 0 } as Record<FlavorKey, number>;
  try {
    const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    for (const k of FLAVOR_KEYS) out[k] = Math.min(5, Math.max(0, Math.trunc(Number(parsed[k]) || 0)));
  } catch {
    /* malformed profile: start from zero */
  }
  return out;
}

/** Payload fields of the "Sabor y conservación" section (sent with every product save). */
export function tasteBodyOf(d: ProductDraft) {
  const any = FLAVOR_KEYS.some((k) => d.flavor[k] > 0);
  return {
    flavor_profile: any ? d.flavor : null,
    flavor_notes: d.flavor_notes,
    ingredients: d.ingredients,
    allergens: d.allergens,
    shelf_life_min: d.shelf_life_min ? Number(d.shelf_life_min) : null,
    needs_cold: d.needs_cold,
  };
}

function Check({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 text-sm">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-4 w-4 rounded accent-[var(--color-primary)]" />
      <span>
        <span className="font-semibold text-ink dark:text-white">{label}</span>
        {hint && <span className="block text-xs text-gray-dark">{hint}</span>}
      </span>
    </label>
  );
}

export function ProductForm({ initial, categories, partners = [], onCancel, onSave }: { initial: ProductDraft; categories: StoreCategory[]; partners?: Partner[]; onCancel: () => void; onSave: (draft: ProductDraft) => Promise<void> }) {
  const [draft, setDraft] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const set = <K extends keyof ProductDraft>(key: K, value: ProductDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const shown = preview ?? (draft.removeImage ? null : draft.image_url);
  const valid = draft.name.trim() && draft.price !== '';

  function pick(file: File | undefined) {
    if (!file) return;
    if (preview) URL.revokeObjectURL(preview);
    setPreview(URL.createObjectURL(file));
    setDraft((d) => ({ ...d, file, removeImage: false }));
  }

  return (
    <Modal title={draft.id ? 'Editar producto' : 'Nuevo producto'} description="El asistente ofrece el producto con este nombre, precio y descripción." onClose={onCancel} size="md">
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!valid) return;
          setSaving(true);
          await onSave(draft).finally(() => setSaving(false));
        }}
      >
        <div className="flex gap-4">
          <div className="shrink-0">
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              className="flex h-28 w-28 items-center justify-center overflow-hidden rounded-2xl border border-dashed border-gray-medium bg-gray-light text-gray-dark transition-colors hover:border-primary/50 hover:text-primary focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/25 dark:border-white/15 dark:bg-white/5"
              aria-label={shown ? 'Cambiar la foto' : 'Agregar una foto'}
            >
              {shown ? <img src={shown} alt="" className="h-full w-full object-cover" /> : <ImagePlus size={26} />}
            </button>
            <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
            {shown && (
              <button
                type="button"
                className="mt-1.5 flex w-28 items-center justify-center gap-1 text-xs font-semibold text-gray-dark hover:text-error"
                onClick={() => {
                  if (preview) URL.revokeObjectURL(preview);
                  setPreview(null);
                  setDraft((d) => ({ ...d, file: null, removeImage: true }));
                }}
              >
                <Trash2 size={12} /> Quitar foto
              </button>
            )}
          </div>
          <div className="min-w-0 flex-1 space-y-3">
            <div>
              <Label htmlFor="p-name">Nombre</Label>
              <Input id="p-name" value={draft.name} onChange={(e) => set('name', e.target.value)} maxLength={120} placeholder="Hamburguesa doble carne" autoFocus required />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="p-price">Precio</Label>
                <Input id="p-price" inputMode="numeric" value={draft.price} onChange={(e) => set('price', digits(e.target.value))} placeholder="25000" required />
                {draft.price && <Hint>{money(Number(draft.price))}</Hint>}
              </div>
              <div>
                <Label htmlFor="p-cat">Categoría</Label>
                <Select id="p-cat" value={draft.category_id} onChange={(e) => set('category_id', e.target.value)}>
                  <option value="">Sin categoría</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            {partners.length > 0 && (
              <div>
                <Label htmlFor="p-partner">Aliado</Label>
                <Select id="p-partner" value={draft.partner_id} onChange={(e) => set('partner_id', e.target.value)}>
                  <option value="">Según la categoría</option>
                  {partners.map((k) => (
                    <option key={k.id} value={k.id}>{k.name}</option>
                  ))}
                </Select>
              </div>
            )}
          </div>
        </div>
        <div>
          <Label htmlFor="p-desc">Descripción</Label>
          <Textarea id="p-desc" rows={2} value={draft.description} onChange={(e) => set('description', e.target.value)} maxLength={500} placeholder="Lo que el cliente lee junto a la foto: qué trae, tamaño, sabor." />
        </div>
        <div>
          <Label htmlFor="p-details">Detalles para el asistente</Label>
          <Textarea id="p-details" rows={2} value={draft.details} onChange={(e) => set('details', e.target.value)} maxLength={1500} placeholder="Ingredientes, opciones, alérgenos, qué se puede quitar o cambiar." />
          <Hint>El asistente lo usa para responder preguntas; no se envía tal cual.</Hint>
        </div>
        <fieldset className="space-y-3 rounded-2xl border border-gray-medium p-3 dark:border-white/15">
          <legend className="px-1 text-sm font-semibold text-ink dark:text-white">Sabor y conservación</legend>
          <Hint>Opcional. Con esto el asistente recomienda según el gusto del cliente y la carta muestra el sabor. 0 = no aplica.</Hint>
          <div className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
            {FLAVOR_KEYS.map((k) => (
              <div key={k}>
                <Label htmlFor={`p-fl-${k}`}>
                  {FLAVOR_LABEL[k]} <span className="font-normal text-gray-dark">{draft.flavor[k]}/5</span>
                </Label>
                <input
                  id={`p-fl-${k}`}
                  type="range"
                  min={0}
                  max={5}
                  step={1}
                  value={draft.flavor[k]}
                  onChange={(e) => set('flavor', { ...draft.flavor, [k]: Number(e.target.value) })}
                  className="h-6 w-full accent-[var(--color-primary)]"
                />
              </div>
            ))}
          </div>
          <div>
            <Label htmlFor="p-fnotes">Notas de sabor</Label>
            <Input id="p-fnotes" value={draft.flavor_notes} onChange={(e) => set('flavor_notes', e.target.value)} maxLength={200} placeholder="cítrico, cremoso, fresco" />
          </div>
          <div>
            <Label htmlFor="p-ingr">Ingredientes</Label>
            <Textarea id="p-ingr" rows={2} value={draft.ingredients} onChange={(e) => set('ingredients', e.target.value)} maxLength={600} placeholder="Pan brioche, carne de res, queso cheddar..." />
          </div>
          <div>
            <Label htmlFor="p-allerg">Alérgenos</Label>
            <Input id="p-allerg" value={draft.allergens} onChange={(e) => set('allergens', e.target.value)} maxLength={200} placeholder="gluten, lácteos, maní" />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="p-shelf">Aguanta en domicilio (min)</Label>
              <Input id="p-shelf" inputMode="numeric" value={draft.shelf_life_min} onChange={(e) => set('shelf_life_min', e.target.value.replace(/\D/g, '').slice(0, 5))} placeholder="45" />
              <Hint>Vacío = no se daña en ruta.</Hint>
            </div>
            <div className="flex items-end pb-1">
              <Check checked={draft.needs_cold} onChange={(v) => set('needs_cold', v)} label="Requiere frío" />
            </div>
          </div>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <Check checked={draft.available} onChange={(v) => set('available', v)} label="Disponible" hint="Desmárcalo cuando se agote: no se podrá pedir." />
          <Check checked={draft.featured} onChange={(v) => set('featured', v)} label="Destacado" hint="El asistente lo sugiere primero." />
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancelar
          </Button>
          <Button type="submit" loading={saving} disabled={!valid}>
            Guardar producto
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export interface PromotionDraft {
  id?: number;
  title: string;
  description: string;
  product_id: string;
  promo_price: string;
  weekdays: number[];
  start_date: string;
  end_date: string;
  active: boolean;
  image_url: string | null;
  own_image: boolean;
  /** A banner picked in this form, uploaded after the promotion is saved. */
  file: File | null;
  removeImage: boolean;
}

export function promotionDraftOf(p: StorePromotion | null): PromotionDraft {
  return {
    id: p?.id,
    title: p?.title ?? '',
    description: p?.description ?? '',
    product_id: String(p?.product_id ?? ''),
    promo_price: p?.promo_price != null ? String(p.promo_price) : '',
    weekdays: p?.weekdays ?? [],
    start_date: p?.start_date ?? '',
    end_date: p?.end_date ?? '',
    active: p ? !!p.active : true,
    image_url: p?.image_url ?? null,
    own_image: !!p?.own_image,
    file: null,
    removeImage: false,
  };
}

/** Monday first, the way a week is read here. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

export function PromotionForm({ initial, products, onCancel, onSave }: { initial: PromotionDraft; products: StoreProduct[]; onCancel: () => void; onSave: (draft: PromotionDraft) => Promise<void> }) {
  const [draft, setDraft] = useState(initial);
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof PromotionDraft>(key: K, value: PromotionDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const product = products.find((p) => String(p.id) === draft.product_id);
  const priceTooHigh = !!product && draft.promo_price !== '' && Number(draft.promo_price) >= product.price;
  const valid = draft.title.trim() && !priceTooHigh && (!draft.product_id || draft.promo_price !== '');
  const [preview, setPreview] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // Own banner > the linked product's photo (what the assistant sends when there is no banner).
  const own = preview ?? (draft.removeImage || !draft.own_image ? null : draft.image_url);
  const shown = own ?? product?.image_url ?? null;

  function pick(file: File | undefined) {
    if (!file) return;
    if (preview) URL.revokeObjectURL(preview);
    setPreview(URL.createObjectURL(file));
    setDraft((d) => ({ ...d, file, removeImage: false }));
  }

  return (
    <Modal title={draft.id ? 'Editar promoción' : 'Nueva promoción'} description="El asistente la ofrece los días en que aplica y cobra el precio especial." onClose={onCancel} size="md">
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!valid) return;
          setSaving(true);
          await onSave(draft).finally(() => setSaving(false));
        }}
      >
        <div>
          <span className="mb-1.5 block text-sm font-semibold text-ink dark:text-white/85">Imagen de la promoción</span>
          <div className="flex items-stretch gap-3">
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              aria-label={own ? 'Cambiar la imagen' : 'Subir una imagen'}
              className="relative flex aspect-[16/9] w-48 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-dashed border-gray-medium bg-gray-light text-gray-dark transition-colors hover:border-primary/50 hover:text-primary focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/25 dark:border-white/15 dark:bg-white/5"
            >
              {shown ? <img src={shown} alt="" className={`h-full w-full object-cover ${own ? '' : 'opacity-70'}`} /> : <ImagePlus size={28} />}
            </button>
            <div className="flex min-w-0 flex-1 flex-col justify-center gap-1.5 text-sm">
              <p className="text-gray-dark">{own ? 'Esta imagen se envía con la promoción por WhatsApp.' : shown ? 'Sin imagen propia se usa la foto del producto.' : 'Una imagen hace que la promoción se vea y se venda mejor.'}</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="secondary" onClick={() => fileInput.current?.click()}>
                  <ImagePlus size={14} /> {own ? 'Cambiar' : 'Subir imagen'}
                </Button>
                {own && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      if (preview) URL.revokeObjectURL(preview);
                      setPreview(null);
                      setDraft((d) => ({ ...d, file: null, removeImage: true }));
                    }}
                  >
                    <Trash2 size={14} /> Quitar
                  </Button>
                )}
              </div>
            </div>
          </div>
          <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
        </div>
        <div>
          <Label htmlFor="pr-title">Título</Label>
          <Input id="pr-title" value={draft.title} onChange={(e) => set('title', e.target.value)} maxLength={120} placeholder="Martes de doble carne" autoFocus required />
        </div>
        <div>
          <Label htmlFor="pr-desc">Descripción</Label>
          <Textarea id="pr-desc" rows={2} value={draft.description} onChange={(e) => set('description', e.target.value)} maxLength={500} placeholder="Qué incluye y sus condiciones." />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="pr-product">Producto en promoción</Label>
            <Select id="pr-product" value={draft.product_id} onChange={(e) => set('product_id', e.target.value)}>
              <option value="">Ninguno (solo anuncio)</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {money(p.price)}
                </option>
              ))}
            </Select>
            {!draft.product_id && <Hint>Sin producto, el asistente la menciona pero no cambia ningún precio.</Hint>}
          </div>
          {draft.product_id && (
            <div>
              <Label htmlFor="pr-price">Precio en promoción</Label>
              <Input id="pr-price" inputMode="numeric" value={draft.promo_price} onChange={(e) => set('promo_price', digits(e.target.value))} placeholder="20000" required />
              {priceTooHigh ? (
                <p className="mt-1.5 text-xs font-semibold text-red-700 dark:text-red-300">Debe ser menor que el precio normal ({money(product.price)}).</p>
              ) : (
                draft.promo_price && product && <Hint>{money(Number(draft.promo_price))} · ahorra {money(product.price - Number(draft.promo_price))}</Hint>
              )}
            </div>
          )}
        </div>
        <fieldset>
          <legend className="mb-1.5 block text-sm font-semibold text-ink dark:text-white/85">Días en que aplica</legend>
          <div className="flex flex-wrap gap-1.5">
            {WEEK_ORDER.map((d) => {
              const on = draft.weekdays.includes(d);
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={on}
                  onClick={() => set('weekdays', on ? draft.weekdays.filter((x) => x !== d) : [...draft.weekdays, d])}
                  className={`rounded-xl px-3 py-1.5 text-sm font-semibold capitalize transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/25 ${
                    on ? 'bg-primary text-white' : 'bg-gray-medium/50 text-gray-dark hover:bg-gray-medium dark:bg-white/10 dark:hover:bg-white/15'
                  }`}
                >
                  {WEEKDAY_SHORT[d]}
                </button>
              );
            })}
          </div>
          <Hint>{draft.weekdays.length === 0 || draft.weekdays.length === 7 ? 'Sin marcar ninguno, aplica todos los días.' : 'Solo los días marcados.'}</Hint>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="pr-start">Desde (opcional)</Label>
            <Input id="pr-start" type="date" value={draft.start_date} onChange={(e) => set('start_date', e.target.value)} />
          </div>
          <div>
            <Label htmlFor="pr-end">Hasta (opcional)</Label>
            <Input id="pr-end" type="date" value={draft.end_date} min={draft.start_date || undefined} onChange={(e) => set('end_date', e.target.value)} />
          </div>
        </div>
        <Check checked={draft.active} onChange={(v) => set('active', v)} label="Promoción activa" hint="Desactívala para pausarla sin borrarla." />
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancelar
          </Button>
          <Button type="submit" loading={saving} disabled={!valid}>
            Guardar promoción
          </Button>
        </div>
      </form>
    </Modal>
  );
}
