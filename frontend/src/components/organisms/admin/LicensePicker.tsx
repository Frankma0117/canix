import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { useApi } from '../../../services/api.ts';
import type { LicenseInfo, PlanAdminView } from '../../../types/index.ts';

/** Loads the license catalog once (GET /api/admin/licenses). */
export function useLicenses(): LicenseInfo[] {
  const api = useApi();
  const [licenses, setLicenses] = useState<LicenseInfo[]>([]);
  useEffect(() => {
    api.get<LicenseInfo[]>('/api/admin/licenses').then(setLicenses).catch(() => setLicenses([]));
  }, [api]);
  return licenses;
}

/** One license per person: choose exactly one card. */
export function LicensePicker({ licenses, value, onChange, disabled }: { licenses: LicenseInfo[]; value: string | null; onChange: (key: string) => void; disabled?: boolean }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Licencia">
      {licenses.map((l) => {
        const on = l.key === value;
        return (
          <button
            type="button"
            role="radio"
            aria-checked={on}
            key={l.key}
            disabled={disabled}
            onClick={() => onChange(l.key)}
            className={`rounded-2xl border p-3 text-left transition-all disabled:opacity-60 ${on ? 'border-primary/60 bg-primary/5 dark:bg-primary/15' : 'border-gray-medium/70 hover:border-primary/30 dark:border-white/10'}`}
          >
            <span className="flex items-center justify-between text-sm font-bold text-ink dark:text-white">
              {l.label}
              {on && <Check size={15} className="text-primary" />}
            </span>
            <span className="mt-0.5 block text-xs text-gray-dark">{l.description}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Loads the plan catalog once (GET /api/admin/plans). */
export function usePlans(): PlanAdminView['plans'] {
  const api = useApi();
  const [plans, setPlans] = useState<PlanAdminView['plans']>([]);
  useEffect(() => {
    api.get<PlanAdminView>('/api/admin/plans').then((v) => setPlans(v.plans)).catch(() => setPlans([]));
  }, [api]);
  return plans;
}

/** One plan per person (free / basic / premium): a compact segmented choice. */
export function PlanPicker({ plans, value, onChange, disabled }: { plans: PlanAdminView['plans']; value: string | null; onChange: (key: string) => void; disabled?: boolean }) {
  return (
    <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Plan">
      {plans.map((p) => {
        const on = p.key === value;
        return (
          <button
            type="button"
            role="radio"
            aria-checked={on}
            key={p.key}
            disabled={disabled}
            onClick={() => onChange(p.key)}
            className={`min-h-11 rounded-2xl border px-3 py-2 text-center text-sm font-bold transition-all disabled:opacity-60 ${on ? 'border-primary/60 bg-primary/5 text-primary dark:bg-primary/15' : 'border-gray-medium/70 text-ink hover:border-primary/30 dark:border-white/10 dark:text-white'}`}
          >
            {p.label}
          </button>
        );
      })}
    </div>
  );
}
