/**
 * "Licencia de modo": every client (the administrator included) has exactly ONE license, and it
 * decides which family of features they can ever hold - the personal assistant, a sales business, a
 * services business (appointments), a delivery company, or Fashion. Combinations that make no
 * product sense (personal + fashion, store + fashion, personal + delivery...) simply don't exist.
 *
 * Pure data and helpers on purpose (no database): the model, the services and the admin API all
 * import it. A permission outside the license of a user never takes effect (see
 * permissions.service.ts's effectivePermissions) and can't be granted (permissions.model.ts).
 */
import type { StoreKind } from '../../entities/store.entity.js';
import { PERMISSIONS } from './catalog.js';

export type LicenseKey = 'personal' | 'personal_store' | 'personal_services' | 'store_services' | 'sales' | 'services' | 'delivery' | 'fashion';

export interface LicenseDef {
  key: LicenseKey;
  label: string;
  description: string;
  /** Permission keys (catalog.ts) this license can ever hold. */
  permissions: string[];
  /** Kinds of business (stores.kind) the person may belong to. */
  kinds: StoreKind[];
}

/** Everything of the personal assistant, incl. the two paid extras (which are still granted one by one). */
const PERSONAL = [
  'reminders.manage',
  'routines.manage',
  'todos.manage',
  'medications.manage',
  'workouts.manage',
  'library.manage',
  'notes.manage',
  'links.manage',
  'contacts.manage',
  'messages.send',
  'meals.manage',
  'recipes.manage',
  'rewards.manage',
  'summaries.view',
  'portal.access',
  'reminders.calls',
  'voice.premium',
];
const SCHEDULING = ['scheduling.professional', 'scheduling.client'];

export const LICENSES: LicenseDef[] = [
  {
    key: 'personal',
    label: 'Asistente personal',
    description: 'Recordatorios, rutinas, tareas, notas, comidas y demás funciones personales, con portal web. Sin negocio, agenda de citas ni Fashion.',
    permissions: PERSONAL,
    kinds: [],
  },
  {
    key: 'personal_store',
    label: 'Personal + tienda',
    description: 'Todo lo personal más un negocio de ventas (catálogo y pedidos por WhatsApp).',
    permissions: [...PERSONAL, 'store.manage', 'store.image_ai'],
    kinds: ['sales'],
  },
  {
    key: 'personal_services',
    label: 'Personal + agenda de citas',
    description: 'Todo lo personal más agenda propia y negocio de servicios (citas con clientes).',
    permissions: [...PERSONAL, ...SCHEDULING, 'store.manage', 'store.image_ai'],
    kinds: ['services'],
  },
  {
    key: 'store_services',
    label: 'Tienda + servicios',
    description: 'Negocio de ventas y negocio de servicios con agenda, sin el asistente personal.',
    permissions: ['store.manage', 'store.image_ai', ...SCHEDULING, 'portal.access'],
    kinds: ['sales', 'services'],
  },
  {
    key: 'sales',
    label: 'Tienda (ventas)',
    description: 'Solo el asistente de pedidos de un negocio de ventas y su portal.',
    permissions: ['store.manage', 'store.image_ai', 'portal.access'],
    kinds: ['sales'],
  },
  {
    key: 'services',
    label: 'Servicios (citas)',
    description: 'Solo un negocio de servicios con agenda de citas y su portal.',
    permissions: ['store.manage', ...SCHEDULING, 'portal.access'],
    kinds: ['services'],
  },
  {
    key: 'delivery',
    label: 'Empresa de domicilios',
    description: 'Empresa de domicilios (mensajería): su portal y su operación, sin tienda ni asistente personal.',
    permissions: ['store.manage', 'store.image_ai', 'portal.access'],
    kinds: ['delivery'],
  },
  {
    key: 'fashion',
    label: 'Fashion',
    description: 'Solo el modo Fashion (armario y outfits) y el portal.',
    permissions: ['fashion.use', 'portal.access'],
    kinds: [],
  },
];

export const DEFAULT_LICENSE: LicenseKey = 'personal';

/**
 * A professional may share `scheduling.client` with their own clients (services/scheduling) whatever
 * the client's license: it is "being a client", not a mode of the product.
 */
const SHARED_PERMISSIONS = ['scheduling.client'];

export const LICENSE_KEYS = LICENSES.map((l) => l.key);

export function isLicenseKey(key: unknown): key is LicenseKey {
  return typeof key === 'string' && LICENSE_KEYS.includes(key as LicenseKey);
}

/** The definition of a license; an empty/unknown value counts as the default (personal). */
export function licenseDef(key: string | null | undefined): LicenseDef {
  return LICENSES.find((l) => l.key === key) ?? LICENSES.find((l) => l.key === DEFAULT_LICENSE)!;
}

export function licenseAllowsPermission(key: string | null | undefined, permission: string): boolean {
  return SHARED_PERMISSIONS.includes(permission) || licenseDef(key).permissions.includes(permission);
}

export function licenseAllowsKind(key: string | null | undefined, kind: string): boolean {
  return (licenseDef(key).kinds as string[]).includes(kind);
}

/** Keeps only what the license allows. */
export function filterByLicense(key: string | null | undefined, permissions: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const p of permissions) if (licenseAllowsPermission(key, p)) out.add(p);
  return out;
}

export const KIND_LABELS: Record<string, string> = { sales: 'ventas', services: 'servicios', delivery: 'domicilios' };

/** Licenses that can hold a business of this kind, e.g. to suggest which one to switch to. */
export function licensesForKind(kind: string): LicenseDef[] {
  return LICENSES.filter((l) => (l.kinds as string[]).includes(kind));
}

/** The license a brand-new owner of a business of this kind gets. */
export function defaultLicenseForKind(kind: string): LicenseKey {
  return kind === 'services' ? 'services' : kind === 'delivery' ? 'delivery' : 'sales';
}

/** Label of a permission key, for error messages. */
export function permissionLabel(key: string): string {
  return PERMISSIONS.find((p) => p.key === key)?.label ?? key;
}

/** On a tie the smaller license wins, then this order. */
const TIE_ORDER: LicenseKey[] = ['personal', 'personal_store', 'personal_services', 'services', 'sales', 'delivery', 'store_services', 'fashion'];

/**
 * Picks the license that covers the most of what someone already has (permissions + business
 * kinds). `conflict` is true when something they had does NOT fit the chosen license, so the
 * caller can log it. Nothing is ever deleted here - it's only the choice.
 */
export function inferLicense(input: { permissions: Iterable<string>; kinds: string[] }): { license: LicenseKey; conflict: boolean; lost: string[] } {
  const perms = [...new Set(input.permissions)];
  const kinds = [...new Set(input.kinds)];
  const meaningful = perms.filter((p) => p !== 'portal.access' && !SHARED_PERMISSIONS.includes(p));
  if (!meaningful.length && !kinds.length) return { license: DEFAULT_LICENSE, conflict: false, lost: [] };

  let best: { def: LicenseDef; score: number } | undefined;
  for (const def of LICENSES) {
    const covered = perms.filter((p) => licenseAllowsPermission(def.key, p)).length;
    const kindsOk = kinds.filter((k) => (def.kinds as string[]).includes(k)).length;
    const score = covered * 10 + kindsOk * 5 - (kinds.length - kindsOk) * 5;
    const better =
      !best ||
      score > best.score ||
      (score === best.score &&
        (def.permissions.length < best.def.permissions.length ||
          (def.permissions.length === best.def.permissions.length && TIE_ORDER.indexOf(def.key) < TIE_ORDER.indexOf(best.def.key))));
    if (better) best = { def, score };
  }
  const chosen = best!.def;
  const lost = [
    ...perms.filter((p) => !licenseAllowsPermission(chosen.key, p)),
    ...kinds.filter((k) => !(chosen.kinds as string[]).includes(k)).map((k) => `negocio:${k}`),
  ];
  return { license: chosen.key, conflict: lost.length > 0, lost };
}
