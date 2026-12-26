import { useEffect, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { useApi } from '../../../services/api.ts';
import type { MyPlan, PlanUsageRow } from '../../../types/index.ts';
import { Card } from '../../atoms/Card.tsx';
import { Badge } from '../../atoms/Badge.tsx';

/** "Mi plan": the person's plan with a usage bar per capped resource and an upgrade nudge. */
export function MyPlanCard() {
  const api = useApi();
  const [plan, setPlan] = useState<MyPlan | null>(null);
  useEffect(() => {
    api.get<MyPlan>('/api/me/plan').then(setPlan).catch(() => setPlan(null));
  }, [api]);
  if (!plan || !plan.plan) return null;

  return (
    <Card className="mb-5 p-5">
      <div className="flex items-center justify-between gap-3">
        <p className="font-display text-lg font-semibold text-ink dark:text-white">Mi plan</p>
        <Badge tone={plan.plan === 'premium' ? 'success' : 'info'}>{plan.label}</Badge>
      </div>
      {plan.description && <p className="mt-1 text-sm text-gray-dark">{plan.description}</p>}
      {plan.limits.length > 0 || !plan.businesses?.length ? <UsageBars rows={plan.limits} emptyText="Sin topes de uso: puedes crear todo lo que necesites." /> : null}
      {plan.businesses?.map((b) => (
        <div key={b.storeId} className="mt-5 border-t border-gray-medium/60 pt-4 dark:border-white/10">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-semibold text-ink dark:text-white">Negocio: {b.name}</p>
            {b.plan && <Badge tone={b.plan === 'premium' ? 'success' : 'info'}>{b.plan === 'premium' ? 'Premium' : b.plan === 'basic' ? 'Basic' : 'Free'}</Badge>}
          </div>
          <UsageBars rows={b.limits} emptyText="Sin topes de uso para este negocio." />
        </div>
      ))}
      {plan.nextPlan && (
        <div className="mt-4">
          {plan.upgradeUrl ? (
            <a
              href={plan.upgradeUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-primary px-5 text-sm font-bold text-white transition-transform active:scale-[0.97]"
            >
              Mejorar plan <ArrowUpRight size={16} />
            </a>
          ) : (
            <p className="text-sm text-gray-dark">Pídele al administrador pasar al plan {plan.nextLabel}.</p>
          )}
        </div>
      )}
    </Card>
  );
}

/** One bar per capped resource (a cap of 0 or none is not shown). */
export function UsageBars({ rows, emptyText }: { rows: PlanUsageRow[]; emptyText: string }) {
  const capped = rows.filter((l) => l.cap !== null && l.cap > 0);
  if (!capped.length) return <p className="mt-3 text-sm text-gray-dark">{emptyText}</p>;
  return (
    <ul className="mt-4 space-y-3">
      {capped.map((l) => {
        const pct = Math.min(100, Math.round((l.used / (l.cap as number)) * 100));
        const full = l.used >= (l.cap as number);
        return (
          <li key={l.resource}>
            <div className="flex items-baseline justify-between text-sm">
              <span className="text-ink dark:text-white/90">{l.title}</span>
              <span className={`tabular-nums ${full ? 'font-semibold text-red-600 dark:text-red-400' : 'text-gray-dark'}`}>
                {l.used}/{l.cap}
              </span>
            </div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-gray-medium/50 dark:bg-white/10" role="progressbar" aria-valuenow={l.used} aria-valuemin={0} aria-valuemax={l.cap as number} aria-label={l.title}>
              <div className={`h-full rounded-full transition-[width] duration-300 ease-out ${full ? 'bg-red-500' : 'bg-primary'}`} style={{ width: `${pct}%` }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
