import { useState, type FormEvent } from 'react';
import { Phone, Mail, Hash, Copy, Check, ArrowRight } from 'lucide-react';
import { Button } from '../components/atoms/Button.tsx';
import { Input, Label, Hint } from '../components/atoms/Input.tsx';
import { adminRecoveryApi } from '../services/admin-recovery.ts';

type Step = 'start' | 'verify' | 'done';

/** Two-step administrator password recovery shown inside the login card on /manager. */
export function AdminRecoveryCard({ onBack, onGoLogin }: { onBack: () => void; onGoLogin: (phone: string) => void }) {
  const [step, setStep] = useState<Step>('start');
  const [message, setMessage] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [phone, setPhone] = useState('');
  const [tempPassword, setTempPassword] = useState('');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function sendCode() {
    setError(null);
    setLoading(true);
    const { data, error: err } = await adminRecoveryApi.request();
    setLoading(false);
    if (err) return setError(err);
    setMessage(data?.maskedEmail ? `Si todo está en orden, enviamos un código a ${data.maskedEmail}.` : (data?.message ?? null));
    setStep('verify');
  }

  async function verify(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const { data, error: err } = await adminRecoveryApi.verify(code.trim(), phone.trim());
    setLoading(false);
    if (err || !data) return setError(err ?? 'Código o número incorrectos.');
    setTempPassword(data.temporaryPassword);
    setStep('done');
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(tempPassword);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* the password stays visible to copy by hand */
    }
  }

  return (
    <div className="space-y-4">
      {step === 'start' && (
        <>
          <p className="text-sm text-ink/80 dark:text-white/70">
            Te enviaremos un código de 6 dígitos al correo del administrador. Luego lo confirmas con el número de WhatsApp del administrador.
          </p>
          <Button type="button" size="lg" className="w-full" loading={loading} onClick={sendCode}>
            {!loading && <Mail size={18} />} Enviar código al correo del administrador
          </Button>
        </>
      )}

      {step === 'verify' && (
        <form onSubmit={verify} className="space-y-4">
          {message && <p className="rounded-xl bg-secondary/70 px-3 py-2 text-sm text-ink/80 dark:bg-white/5 dark:text-white/70">{message}</p>}
          <div>
            <Label htmlFor="rec-code">Código de 6 dígitos</Label>
            <Input id="rec-code" icon={<Hash size={16} />} inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus placeholder="000000" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} required />
            <Hint>Vence en 10 minutos.</Hint>
          </div>
          <div>
            <Label htmlFor="rec-phone">Número de WhatsApp del administrador</Label>
            <Input id="rec-phone" icon={<Phone size={16} />} inputMode="tel" placeholder="Ej. 3001234567" value={phone} onChange={(e) => setPhone(e.target.value)} required />
          </div>
          {error && <p className="rounded-xl bg-error/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">{error}</p>}
          <Button type="submit" size="lg" className="w-full" loading={loading}>
            {loading ? 'Verificando…' : 'Verificar'} {!loading && <ArrowRight size={18} />}
          </Button>
        </form>
      )}

      {step === 'done' && (
        <div className="space-y-4">
          <p className="text-sm text-ink/80 dark:text-white/70">Esta es tu contraseña temporal. Guárdala ahora: no se vuelve a mostrar. Al entrar te pedirá cambiarla.</p>
          <div className="flex items-center gap-2 rounded-xl border border-gray-medium bg-secondary/60 px-3 py-2 dark:border-white/10 dark:bg-white/5">
            <code className="min-w-0 flex-1 break-all text-base font-semibold text-ink dark:text-white">{tempPassword}</code>
            <Button type="button" variant="soft" size="sm" onClick={copy} aria-label="Copiar contraseña">
              {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copiada' : 'Copiar'}
            </Button>
          </div>
          <Button type="button" size="lg" className="w-full" onClick={() => onGoLogin(phone.trim())}>
            Ir a iniciar sesión <ArrowRight size={18} />
          </Button>
        </div>
      )}

      {step === 'start' && error && <p className="rounded-xl bg-error/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">{error}</p>}
      {step !== 'done' && (
        <button type="button" onClick={onBack} className="w-full text-center text-xs font-medium text-gray-dark underline-offset-2 hover:text-primary hover:underline">
          Volver
        </button>
      )}
    </div>
  );
}
