import { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { errMsg, useApi } from '../../../services/api.ts';
import type { Store } from '../../../types/store.ts';
import { Notice } from '../../molecules/Notice.tsx';
import { useToast } from '../../molecules/Toast.tsx';
import { Button, IconButton } from '../../atoms/Button.tsx';
import { Hint, Input, Label } from '../../atoms/Input.tsx';

export interface PaymentAccount {
  bank: string;
  holder: string;
  number: string;
}

export function parseAccounts(raw: string | null | undefined): PaymentAccount[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw) as Partial<PaymentAccount>[];
    return Array.isArray(list) ? list.map((a) => ({ bank: a.bank ?? '', holder: a.holder ?? '', number: a.number ?? '' })) : [];
  } catch {
    return [];
  }
}

const COMMON_EMOJIS = ['👍', '👎', '✅', '❌', '👌', '⛔', '❤️', '🔥'];

/** Letters and digits are not emojis: a quick client check; the server does the real validation. */
const looksLikeEmoji = (v: string) => v.length > 0 && v.length <= 8 && !/[\p{L}\p{N}\s]/u.test(v);
const base = (v: string) => v.replace(/[\u{1F3FB}-\u{1F3FF}️]/gu, '');

/** Picks one reaction: common ones as chips, or any single emoji typed by hand, with a preview. */
function EmojiPicker({ id, label, value, onChange, other }: { id: string; label: string; value: string; onChange: (v: string) => void; other: string }) {
  const invalid = value !== '' && !looksLikeEmoji(value);
  const same = value !== '' && base(value) === base(other);
  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <div className="flex flex-wrap items-center gap-1.5">
        {COMMON_EMOJIS.map((e) => (
          <button
            key={e}
            type="button"
            aria-label={e}
            aria-pressed={base(value) === base(e)}
            onClick={() => onChange(e)}
            className={`grid h-10 w-10 place-items-center rounded-xl text-xl ring-1 ring-inset transition-transform active:scale-[0.94] ${base(value) === base(e) ? 'bg-primary/10 ring-primary' : 'bg-white ring-gray-medium dark:bg-[var(--surface)] dark:ring-white/10'}`}
          >
            {e}
          </button>
        ))}
        <Input id={id} value={value} onChange={(e) => onChange(e.target.value.trim())} maxLength={8} placeholder="Otro" className="!w-20 text-center text-lg" />
        <span className="grid h-10 w-10 place-items-center rounded-xl bg-gray-medium/40 text-2xl dark:bg-white/10" aria-label="Vista previa">
          {value || '·'}
        </span>
      </div>
      {invalid && <p className="mt-1 text-xs font-semibold text-red-700 dark:text-red-300">Debe ser un solo emoji.</p>}
      {same && <p className="mt-1 text-xs font-semibold text-red-700 dark:text-red-300">Aprobar y rechazar no pueden usar el mismo emoji.</p>}
    </div>
  );
}

/** The two reactions that decide something (approve / reject), validated together. */
export function EmojiPair({ title, hint, a, b, labels, onA, onB }: { title: string; hint: string; a: string; b: string; labels: [string, string]; onA: (v: string) => void; onB: (v: string) => void }) {
  return (
    <div className="space-y-3">
      <div>
        <p className="text-sm font-semibold text-ink dark:text-white">{title}</p>
        <p className="text-xs text-gray-dark">{hint}</p>
      </div>
      <EmojiPicker id={`emoji-${labels[0]}`} label={labels[0]} value={a} onChange={onA} other={b} />
      <EmojiPicker id={`emoji-${labels[1]}`} label={labels[1]} value={b} onChange={onB} other={a} />
    </div>
  );
}

export const emojiPairValid = (a: string, b: string) => looksLikeEmoji(a) && looksLikeEmoji(b) && base(a) !== base(b);

/** Where customers send the money: only bank, holder and number (never more). */
export function AccountsEditor({ accounts, onChange }: { accounts: PaymentAccount[]; onChange: (next: PaymentAccount[]) => void }) {
  const set = (i: number, key: keyof PaymentAccount, v: string) => onChange(accounts.map((a, j) => (j === i ? { ...a, [key]: v } : a)));
  return (
    <div className="space-y-2">
      <Label>Cuentas para recibir pagos</Label>
      {accounts.map((a, i) => (
        <div key={i} className="grid grid-cols-[1fr_auto] items-center gap-2 rounded-xl border border-gray-medium/70 p-2 sm:grid-cols-[1fr_1fr_1fr_auto] dark:border-white/10">
          <Input aria-label="Banco o billetera" value={a.bank} onChange={(e) => set(i, 'bank', e.target.value)} maxLength={40} placeholder="Nequi, Bancolombia…" />
          <Input aria-label="Titular" value={a.holder} onChange={(e) => set(i, 'holder', e.target.value)} maxLength={80} placeholder="A nombre de" />
          <Input aria-label="Número" value={a.number} onChange={(e) => set(i, 'number', e.target.value)} maxLength={40} placeholder="Número" inputMode="numeric" />
          <IconButton label="Quitar cuenta" onClick={() => onChange(accounts.filter((_, j) => j !== i))}>
            <Trash2 size={16} />
          </IconButton>
        </div>
      ))}
      {accounts.length < 8 && (
        <Button type="button" size="sm" variant="ghost" onClick={() => onChange([...accounts, { bank: '', holder: '', number: '' }])}>
          <Plus size={14} /> Agregar cuenta
        </Button>
      )}
      <Hint>Con estas cuentas se comprueba que el comprobante pagó al negocio y no a otra persona.</Hint>
    </div>
  );
}

interface Validator {
  phone: string;
  name: string | null;
}
interface ValidatorsResponse {
  validators: Validator[];
  effective: Validator[];
  usingDefault: boolean;
}

/** Who decides receipts by reacting in WhatsApp. Empty list = the members who get notices. */
export function ValidatorsEditor({ store }: { store: Store }) {
  const api = useApi();
  const toast = useToast();
  const url = `/api/stores/${store.id}/receipt-validators`;
  const [data, setData] = useState<ValidatorsResponse | null>(null);
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api.get<ValidatorsResponse>(url).then(setData).catch((err) => setError(errMsg(err)));
  }, [api, url]);
  useEffect(load, [load]);

  async function save(list: Validator[]) {
    setBusy(true);
    setError(null);
    try {
      setData(await api.put<ValidatorsResponse>(url, { validators: list }));
      setPhone('');
      setName('');
      toast.success('Guardado.');
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  if (!data) return error ? <Notice tone="error">{error}</Notice> : null;
  return (
    <div className="space-y-2">
      <Label>Quién valida los pagos</Label>
      {error && <Notice tone="error">{error}</Notice>}
      <p className="text-xs text-gray-dark">{data.usingDefault ? 'Sin lista propia: deciden las personas del equipo que reciben avisos.' : 'Solo estas personas deciden con la reacción en WhatsApp.'}</p>
      <ul className="space-y-1.5">
        {data.effective.map((v) => (
          <li key={v.phone} className="flex items-center justify-between gap-2 rounded-xl border border-gray-medium/70 px-3 py-2 text-sm dark:border-white/10">
            <span className="min-w-0 truncate">
              {v.name ? <strong>{v.name} · </strong> : null}+{v.phone}
            </span>
            {!data.usingDefault && (
              <IconButton label="Quitar" disabled={busy} onClick={() => void save(data.validators.filter((x) => x.phone !== v.phone))}>
                <Trash2 size={16} />
              </IconButton>
            )}
          </li>
        ))}
      </ul>
      <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
        <Input aria-label="Nombre" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Nombre" />
        <Input aria-label="WhatsApp" value={phone} onChange={(e) => setPhone(e.target.value.replace(/[^\d+]/g, ''))} inputMode="tel" placeholder="573001234567" />
        <Button type="button" variant="secondary" loading={busy} disabled={phone.length < 8} onClick={() => void save([...(data.usingDefault ? [] : data.validators), { phone, name: name.trim() || null }])}>
          Agregar
        </Button>
      </div>
    </div>
  );
}
