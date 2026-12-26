import { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { useApi, errMsg } from '../../services/api.ts';
import type { PlanAdminView } from '../../types/index.ts';
import { Page } from '../../components/templates/Page.tsx';
import { Notice } from '../../components/molecules/Notice.tsx';
import { useToast } from '../../components/molecules/Toast.tsx';
import { Card } from '../../components/atoms/Card.tsx';
import { Badge } from '../../components/atoms/Badge.tsx';
import { Button } from '../../components/atoms/Button.tsx';
import { Input, Label, Hint } from '../../components/atoms/Input.tsx';

const FALLBACK_LABELS: Record<string, string> = {
  personal: 'Asistente personal',
  sales: 'Negocio de ventas',
  services: 'Negocio de servicios',
  delivery: 'Empresa de domicilios',
  fashion: 'Fashion',
};

type Draft = { caps: Record<string, string>; price: string };

function toDraft(view: PlanAdminView, planKey: string, FAMILY: string): Draft {
  const fam = view.plans.find((p) => p.key === planKey)?.families.find((f) => f.family === FAMILY);
  const caps: Record<string, string> = {};
  for (const r of view.resources.filter((x) => x.family === FAMILY)) {
    const c = fam?.limits?.caps[r.key];
    caps[r.key] = c === null || c === undefined ? '' : String(c);
  }
  return { caps, price: fam?.price_cop == null ? '' : String(fam.price_cop) };
}

/** Admin: edit each plan's caps and price (empty cap = sin tope, empty price = "a cotizar"). */
export function PlansPage() {
  const api = useApi();
  const toast = useToast();
  const [family, setFamily] = useState('personal');
  const [view, setView] = useState<PlanAdminView | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function apply(v: PlanAdminView, fam: string = family) {
    setView(v);
    setDrafts(Object.fromEntries(v.plans.map((p) => [p.key, toDraft(v, p.key, fam)])));
  }
  function pickFamily(fam: string) {
    setFamily(fam);
    if (view) apply(view, fam);
  }
  useEffect(() => {
    api.get<PlanAdminView>('/api/admin/plans').then(apply).catch((e) => setError(errMsg(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function save(planKey: string) {
    const d = drafts[planKey];
    if (!d) return;
    setSaving(planKey);
    setError(null);
    try {
      const caps: Record<string, number | null> = {};
      for (const [k, v] of Object.entries(d.caps)) caps[k] = v.trim() === '' ? null : Number(v);
      const next = await api.patch<PlanAdminView>(`/api/admin/plans/${planKey}`, {
        family,
        limits: { caps },
        price_cop: d.price.trim() === '' ? null : Number(d.price),
      });
      apply(next);
      toast.success('Plan guardado.');
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setSaving(null);
    }
  }

  const resources = view?.resources.filter((r) => r.family === family) ?? [];
  const families = [...new Set(view?.plans[0]?.families.map((f) => f.family) ?? ['personal'])];
  const labels = { ...FALLBACK_LABELS, ...(view?.familyLabels ?? {}) };
  return (
    <Page title="Planes" wide description="Free, Basic y Premium fijan los topes de uso dentro de cada familia de licencias (asistente personal, ventas, servicios, domicilios y fashion; las licencias combinadas heredan por familia, y el plan del dueño del negocio decide el tope del negocio). Los extras de pago nunca vienen con un plan. Un tope en 0 quita el acceso; vacío lo quita (sin tope) y el precio vacío para mostrar «a cotizar». Editar o borrar nunca se bloquea; solo crear de más.">
      {error && <Notice tone="error">{error}</Notice>}
      <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="Familia de licencias">
        {families.map((f) => (
          <Button key={f} size="sm" variant={f === family ? 'primary' : 'secondary'} role="tab" aria-selected={f === family} onClick={() => pickFamily(f)}>
            {labels[f] ?? f}
          </Button>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        {view?.plans.map((p) => {
          const d = drafts[p.key];
          const fam = p.families.find((f) => f.family === family);
          if (!d) return null;
          return (
            <Card key={p.key} className="p-5">
              <div className="flex items-start justify-between gap-2">
                <p className="font-display text-lg font-extrabold text-ink dark:text-white">{p.label}</p>
                {fam?.overridden && <Badge tone="info">editado</Badge>}
              </div>
              <p className="mb-4 text-sm text-gray-dark">{p.description}</p>
              <div className="space-y-3">
                {resources.map((r) => (
                  <div key={r.key}>
                    <Label htmlFor={`${p.key}-${r.key}`}>{r.title}</Label>
                    <Input
                      id={`${p.key}-${r.key}`}
                      inputMode="numeric"
                      placeholder="Sin tope"
                      value={d.caps[r.key] ?? ''}
                      onChange={(e) => setDrafts((s) => ({ ...s, [p.key]: { ...d, caps: { ...d.caps, [r.key]: e.target.value.replace(/\D/g, '') } } }))}
                    />
                  </div>
                ))}
                <div>
                  <Label htmlFor={`${p.key}-price`}>Precio mensual (COP)</Label>
                  <Input
                    id={`${p.key}-price`}
                    inputMode="numeric"
                    placeholder="A cotizar"
                    value={d.price}
                    onChange={(e) => setDrafts((s) => ({ ...s, [p.key]: { ...d, price: e.target.value.replace(/\D/g, '') } }))}
                  />
                  <Hint>Vacío = a cotizar.</Hint>
                </div>
              </div>
              <Button className="mt-4 w-full" loading={saving === p.key} onClick={() => save(p.key)}>
                <Save size={16} /> Guardar
              </Button>
            </Card>
          );
        })}
      </div>
    </Page>
  );
}
