import { useCallback, useEffect, useState } from 'react';
import { BellRing, CircleAlert, TriangleAlert, Send, CheckCheck, Clock } from 'lucide-react';
import { useApi, errMsg } from '../../services/api.ts';
import { Page } from '../../components/templates/Page.tsx';
import { Notice } from '../../components/molecules/Notice.tsx';
import { Card } from '../../components/atoms/Card.tsx';
import { Button } from '../../components/atoms/Button.tsx';

interface AdminAlert {
  id: number;
  alert_key: string;
  severity: 'warning' | 'critical';
  title: string;
  detail: string | null;
  source: string;
  created_at: string;
  delivered_at: string | null;
  delivered_via: 'whatsapp' | 'email' | 'call' | null;
  attempts: number;
  occurrences: number;
}

const VIA: Record<string, string> = { whatsapp: 'WhatsApp', email: 'Correo', call: 'Llamada' };

export function AlertsPage() {
  const api = useApi();
  const [rows, setRows] = useState<AdminAlert[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  const load = useCallback(() => {
    api.get<AdminAlert[]>('/api/admin/alerts').then((r) => { setRows(r); setError(null); }).catch((e) => setError(errMsg(e)));
  }, [api]);

  useEffect(load, [load]);

  async function sendTest() {
    setSending(true);
    setSent(false);
    setError(null);
    try {
      await api.post('/api/admin/alerts/test');
      setSent(true);
      setTimeout(load, 1500);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setSending(false);
    }
  }

  return (
    <Page title="Alertas" wide description="Avisos automáticos cuando algo falla. Te llegan por WhatsApp; si no hay conexión, por correo, y las críticas también por llamada.">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Button type="button" variant="secondary" loading={sending} onClick={sendTest}>
          {!sending && <Send size={16} />} Probar alerta
        </Button>
        {sent && <span className="text-sm text-gray-dark">Alerta de prueba enviada. Revisa tu WhatsApp o correo.</span>}
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {rows === null && !error && (
        <Card className="space-y-3 p-4" aria-busy="true">
          {[0, 1, 2].map((i) => <div key={i} className="h-12 animate-pulse rounded-xl bg-gray-medium/50 dark:bg-white/10" />)}
        </Card>
      )}
      {rows?.length === 0 && (
        <Card className="flex flex-col items-center gap-2 p-8 text-center">
          <BellRing size={28} className="text-gray-dark" aria-hidden />
          <p className="font-medium">Sin alertas por ahora</p>
          <p className="text-sm text-gray-dark">Cuando algo falle, aparecerá aquí y te avisaremos.</p>
        </Card>
      )}
      {rows && rows.length > 0 && (
        <Card className="divide-y divide-gray-medium/60 dark:divide-white/10">
          {rows.map((a) => {
            const critical = a.severity === 'critical';
            const Icon = critical ? CircleAlert : TriangleAlert;
            return (
              <div key={a.id} className="flex gap-3 p-4">
                <Icon size={20} className={`mt-0.5 shrink-0 ${critical ? 'text-error' : 'text-amber-500'}`} aria-label={critical ? 'Crítica' : 'Aviso'} />
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {a.title}
                    {a.occurrences > 1 && <span className="ml-2 text-xs font-normal text-gray-dark">×{a.occurrences}</span>}
                  </p>
                  {a.detail && <p className="mt-0.5 line-clamp-3 break-words text-sm text-gray-dark">{a.detail}</p>}
                  <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-dark">
                    <span>{a.source}</span>
                    <span>{a.created_at}</span>
                    {a.delivered_via ? (
                      <span className="inline-flex items-center gap-1"><CheckCheck size={14} aria-hidden /> {VIA[a.delivered_via]}</span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400"><Clock size={14} aria-hidden /> Pendiente de entrega</span>
                    )}
                  </p>
                </div>
              </div>
            );
          })}
        </Card>
      )}
    </Page>
  );
}
