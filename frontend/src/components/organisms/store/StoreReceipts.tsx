import { useCallback, useState } from 'react';
import { Ban, Check, TriangleAlert, X } from 'lucide-react';
import { errMsg, useApi } from '../../../services/api.ts';
import { usePolling } from '../../../services/store.tsx';
import type { Receipt, ReceiptsResponse, Store } from '../../../types/store.ts';
import { money, shortWhen } from '../../../utils/store.ts';
import { goTo } from '../../../utils/navigation.ts';
import { Notice } from '../../molecules/Notice.tsx';
import { EmptyState } from '../../molecules/EmptyState.tsx';
import { useToast } from '../../molecules/Toast.tsx';
import { Badge, type Tone } from '../../atoms/Badge.tsx';
import { Button } from '../../atoms/Button.tsx';
import { Skeleton } from '../../atoms/Skeleton.tsx';
import { AuthedImage } from './StoreFrame.tsx';

const VERDICT: Record<Receipt['verdict'], { label: string; tone: Tone }> = {
  ok: { label: 'Parece correcto', tone: 'success' },
  revisar: { label: 'Revisar', tone: 'warning' },
  sospechoso: { label: 'Sospechoso', tone: 'error' },
};
const STATUS: Record<Receipt['status'], { label: string; tone: Tone }> = {
  pending: { label: 'Por decidir', tone: 'warning' },
  approved: { label: 'Aprobado', tone: 'success' },
  rejected: { label: 'Rechazado', tone: 'error' },
};
const FLAG_TEXT = { info: 'text-gray-dark', warn: 'text-amber-700 dark:text-amber-300', block: 'text-red-700 dark:text-red-300' } as const;

/**
 * One payment receipt: the image, what the vision read and the checks. The decision (Aprobar /
 * Rechazar) is two plain buttons; the assistant never approves a payment by itself.
 */
export function ReceiptCard({ store, receipt, onDecided, showOrder = false }: { store: Pick<Store, 'id'>; receipt: Receipt; onDecided: () => void | Promise<void>; showOrder?: boolean }) {
  const api = useApi();
  const toast = useToast();
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const verdict = VERDICT[receipt.verdict];
  const status = STATUS[receipt.status];
  const rows: [string, string | null][] = [
    ['Por', receipt.bank_label],
    ['Referencia', receipt.reference],
    ['Fecha', receipt.paid_at],
    ['Envía', [receipt.payer_name, receipt.payer_hint && `····${receipt.payer_hint}`].filter(Boolean).join(' ') || null],
    ['Recibe', [receipt.receiver_name, receipt.receiver_hint && `····${receipt.receiver_hint}`].filter(Boolean).join(' ') || null],
  ];

  async function decide(approve: boolean) {
    setBusy(approve ? 'approve' : 'reject');
    setError(null);
    try {
      await api.post(`/api/stores/${store.id}/receipts/${receipt.id}/decide`, { approve });
      toast.success(approve ? 'Pago aprobado. Ya le avisamos al cliente.' : 'Comprobante rechazado. Le pedimos uno válido al cliente.');
      await onDecided();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="grid gap-4 rounded-2xl border border-gray-medium/70 bg-white p-4 sm:grid-cols-[160px_1fr] dark:border-white/10 dark:bg-[var(--surface)]">
      {receipt.image_url ? (
        <AuthedImage src={receipt.image_url} alt={`Comprobante del pedido ${receipt.order_label}`} className="h-52 w-full rounded-xl border border-gray-medium/70 object-cover object-top sm:w-40" />
      ) : (
        <div className="grid h-24 place-items-center rounded-xl border border-dashed border-gray-medium text-xs text-gray-dark">Sin imagen</div>
      )}
      <div className="min-w-0 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={verdict.tone}>{verdict.label}</Badge>
          <Badge tone={status.tone}>{status.label}</Badge>
          {showOrder && (
            <button className="font-semibold text-primary underline underline-offset-2" onClick={() => goTo('store-orders')}>
              Pedido {receipt.order_label}
              {receipt.customer_name ? ` · ${receipt.customer_name}` : ''}
            </button>
          )}
          <span className="text-xs text-gray-dark">{shortWhen(receipt.created_at)}</span>
        </div>

        {receipt.amount != null ? (
          <>
            <p className="mt-2 text-xl font-bold tabular-nums text-ink dark:text-white">{money(receipt.amount)}</p>
            {receipt.expected_total != null && (
              <p className={`text-sm font-semibold ${receipt.amount === receipt.expected_total ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}`}>
                {receipt.amount === receipt.expected_total ? 'Coincide con el total del pedido' : `No coincide con el total (${money(receipt.expected_total)})`}
              </p>
            )}
          </>
        ) : (
          <p className="mt-2 text-gray-dark">No se pudo leer el valor. Abre la imagen y revísala.</p>
        )}

        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
          {rows.filter(([, v]) => v).map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-gray-dark">{k}</dt>
              <dd className="min-w-0 break-words font-medium text-ink dark:text-white">{v}</dd>
            </div>
          ))}
        </dl>

        {receipt.flags.length > 0 && (
          <ul className="mt-3 space-y-1">
            {receipt.flags.map((f) => (
              <li key={f.code} className={`text-xs font-semibold ${FLAG_TEXT[f.severity]}`}>
                {f.severity === 'block' ? <Ban size={12} className="mr-1 inline-block align-[-0.1em]" /> : f.severity === 'warn' ? <TriangleAlert size={12} className="mr-1 inline-block align-[-0.1em]" /> : '· '}
                {f.text}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-xs text-gray-dark">La lectura es una ayuda: confirma en tu banco que el dinero llegó. Nada se aprueba solo.</p>

        {error && <p className="mt-2 text-sm font-semibold text-red-700 dark:text-red-300">{error}</p>}
        {receipt.status === 'pending' ? (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="soft" loading={busy === 'approve'} disabled={busy !== null} onClick={() => void decide(true)}>
              <Check size={14} /> Aprobar
            </Button>
            <Button size="sm" variant="secondary" loading={busy === 'reject'} disabled={busy !== null} onClick={() => void decide(false)}>
              <X size={14} /> Rechazar
            </Button>
          </div>
        ) : (
          receipt.decided_at && <p className="mt-3 text-xs text-gray-dark">Decidido {shortWhen(receipt.decided_at)}.</p>
        )}
      </div>
    </div>
  );
}

/** "Comprobantes": the pending ones first, so the person who validates sees what waits. */
export function StoreReceipts({ store }: { store: Store }) {
  const api = useApi();
  const [data, setData] = useState<ReceiptsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api.get<ReceiptsResponse>(`/api/stores/${store.id}/receipts`));
      setError(null);
    } catch (err) {
      setError(errMsg(err));
    }
  }, [api, store.id]);
  usePolling(load, 10_000, [load]);

  if (!data) return error ? <Notice tone="error">{error}</Notice> : <Skeleton className="h-48 w-full" />;
  const pending = data.receipts.filter((r) => r.status === 'pending');
  const done = data.receipts.filter((r) => r.status !== 'pending');

  return (
    <div className="max-w-3xl space-y-6">
      {error && <Notice tone="error">{error}</Notice>}
      <p className="text-sm text-gray-dark">
        Lecturas de IA este mes: <strong className="tabular-nums text-ink dark:text-white">{data.monthlyCap - data.remaining}</strong> de {data.monthlyCap}. Pasado el tope, los comprobantes siguen llegando sin lectura para que los revises tú.
      </p>
      <section>
        <h2 className="mb-3 flex items-center gap-2 text-base font-extrabold text-ink dark:text-white">
          Pendientes {pending.length > 0 && <span className="min-w-5 rounded-full bg-error px-1.5 py-0.5 text-center text-[11px] font-bold leading-none text-white tabular-nums">{pending.length}</span>}
        </h2>
        {pending.length === 0 ? (
          <EmptyState title="No hay comprobantes por decidir" description="Cuando un cliente envíe la foto de su pago, aparece aquí y le llega a quien valida los pagos." />
        ) : (
          <div className="space-y-3">
            {pending.map((r) => (
              <ReceiptCard key={r.id} store={store} receipt={r} showOrder onDecided={load} />
            ))}
          </div>
        )}
      </section>
      {done.length > 0 && (
        <section>
          <h2 className="mb-3 text-base font-extrabold text-ink dark:text-white">Decididos</h2>
          <div className="space-y-3">
            {done.slice(0, 20).map((r) => (
              <ReceiptCard key={r.id} store={store} receipt={r} showOrder onDecided={load} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
