/**
 * Planes (Free / Basic / Premium): a layer ON TOP of the license. The license decides which family
 * of features someone can ever hold; the plan decides how much of that family they get (which
 * permissions of it and how many of each thing). Every client has one license and one plan.
 *
 * Pure data and helpers (no database) so the model, services and API import it freely. The values
 * here are the DEFAULTS; the administrator can override them (table plan_settings, see
 * plan.service.ts). Each family of licenses has its own limits (`PLAN_LIMITS[plan][family]`): today
 * `personal` plus the business modes (sales, services, delivery, fashion). A business's caps come
 * from the plan of its owner (see store-plan.service.ts); fashion's come from the user's own plan.
 *
 * The paid extras (billable permissions) NEVER come with a plan: they are granted one by one, in
 * Premium too. Plans only ever narrow the non-billable permissions of the family.
 */
import type { LicenseKey } from './licenses.js';
import { LICENSES } from './licenses.js';
import { isBillable } from './catalog.js';

export type PlanKey = 'free' | 'basic' | 'premium';
export const PLAN_KEYS: PlanKey[] = ['free', 'basic', 'premium'];
export const DEFAULT_NEW_PLAN: PlanKey = 'free';

export type PlanFamily = 'personal' | 'sales' | 'services' | 'delivery' | 'fashion';
export const PLAN_FAMILIES: PlanFamily[] = ['personal', 'sales', 'services', 'delivery', 'fashion'];
export const FAMILY_LABELS: Record<PlanFamily, string> = {
  personal: 'Asistente personal',
  sales: 'Negocio de ventas',
  services: 'Negocio de servicios',
  delivery: 'Empresa de domicilios',
  fashion: 'Fashion',
};

/** Something countable that a plan can cap. */
export type PlanResource =
  | 'reminders'
  | 'todos'
  | 'notes'
  | 'links'
  | 'routines'
  | 'medications'
  | 'exercises'
  | 'meals'
  | 'contacts'
  | 'messages'
  | 'lists'
  | 'media'
  | 'recipes'
  | 'products'
  | 'orders'
  | 'customers'
  | 'members'
  | 'receipts'
  | 'notices'
  | 'imports'
  | 'professionals'
  | 'services'
  | 'appointments'
  | 'svc_customers'
  | 'svc_members'
  | 'partners'
  | 'couriers'
  | 'pickups'
  | 'dlv_members'
  | 'garments'
  | 'outfits';

export interface ResourceDef {
  key: PlanResource;
  family: PlanFamily;
  /** Plural with its qualifier, for messages: "recordatorios activos". */
  label: string;
  /** Short title for bars and forms. */
  title: string;
  /** True when the count is per calendar month. */
  monthly?: boolean;
}

export const RESOURCES: ResourceDef[] = [
  { key: 'reminders', family: 'personal', label: 'recordatorios activos', title: 'Recordatorios activos' },
  { key: 'todos', family: 'personal', label: 'tareas abiertas', title: 'Tareas abiertas' },
  { key: 'notes', family: 'personal', label: 'notas', title: 'Notas' },
  { key: 'links', family: 'personal', label: 'enlaces', title: 'Enlaces' },
  { key: 'routines', family: 'personal', label: 'rutinas', title: 'Rutinas' },
  { key: 'medications', family: 'personal', label: 'medicamentos', title: 'Medicamentos' },
  { key: 'exercises', family: 'personal', label: 'ejercicios', title: 'Ejercicios' },
  { key: 'meals', family: 'personal', label: 'comidas planeadas', title: 'Comidas' },
  { key: 'contacts', family: 'personal', label: 'contactos', title: 'Contactos' },
  { key: 'messages', family: 'personal', label: 'mensajes enviados al mes', title: 'Mensajes al mes', monthly: true },
  { key: 'lists', family: 'personal', label: 'listas', title: 'Listas' },
  { key: 'media', family: 'personal', label: 'títulos guardados en la biblioteca', title: 'Biblioteca' },
  { key: 'recipes', family: 'personal', label: 'recetas', title: 'Recetas' },
  // Ventas (los topes de un negocio van por el plan de su dueño, ver store-plan.service.ts)
  { key: 'products', family: 'sales', label: 'productos', title: 'Productos' },
  { key: 'orders', family: 'sales', label: 'pedidos al mes', title: 'Pedidos al mes', monthly: true },
  { key: 'customers', family: 'sales', label: 'clientes', title: 'Clientes' },
  { key: 'members', family: 'sales', label: 'personas en el equipo', title: 'Equipo' },
  { key: 'receipts', family: 'sales', label: 'comprobantes leídos con IA al mes', title: 'Comprobantes con IA al mes', monthly: true },
  { key: 'notices', family: 'sales', label: 'avisos personalizados', title: 'Avisos personalizados' },
  { key: 'imports', family: 'sales', label: 'importaciones de catálogo al mes', title: 'Importar catálogo al mes', monthly: true },
  // Servicios
  { key: 'professionals', family: 'services', label: 'profesionales', title: 'Profesionales' },
  { key: 'services', family: 'services', label: 'servicios', title: 'Servicios' },
  { key: 'appointments', family: 'services', label: 'citas al mes', title: 'Citas al mes', monthly: true },
  { key: 'svc_customers', family: 'services', label: 'clientes', title: 'Clientes' },
  { key: 'svc_members', family: 'services', label: 'personas en el equipo', title: 'Equipo' },
  // Domicilios
  { key: 'partners', family: 'delivery', label: 'aliados', title: 'Aliados' },
  { key: 'couriers', family: 'delivery', label: 'repartidores', title: 'Repartidores' },
  { key: 'pickups', family: 'delivery', label: 'recogidas al mes', title: 'Recogidas al mes', monthly: true },
  { key: 'dlv_members', family: 'delivery', label: 'personas en el equipo', title: 'Equipo' },
  // Fashion
  { key: 'garments', family: 'fashion', label: 'prendas', title: 'Prendas' },
  { key: 'outfits', family: 'fashion', label: 'outfits guardados al mes', title: 'Outfits al mes', monthly: true },
];

export const RESOURCE_KEYS = RESOURCES.map((r) => r.key);

export function resourceDef(key: string): ResourceDef | undefined {
  return RESOURCES.find((r) => r.key === key);
}

export interface FamilyLimits {
  /** Non-billable permissions of the family this plan includes (subset of the license). */
  permissions: string[];
  /** Caps by resource; null = unlimited, 0 = not included. A missing resource is unlimited. */
  caps: Partial<Record<PlanResource, number | null>>;
}

export interface PlanDef {
  key: PlanKey;
  label: string;
  description: string;
}

export const PLANS: PlanDef[] = [
  { key: 'free', label: 'Free', description: 'Lo esencial para empezar: recordatorios, tareas, notas y enlaces, con portal web.' },
  { key: 'basic', label: 'Basic', description: 'Free más rutinas, medicamentos, ejercicios, biblioteca, comidas, contactos y envío de mensajes, con topes más amplios.' },
  { key: 'premium', label: 'Premium', description: 'Todo el asistente personal sin topes. Las llamadas y la voz natural se activan aparte.' },
];

const FREE_PERMISSIONS = ['reminders.manage', 'todos.manage', 'notes.manage', 'links.manage', 'portal.access'];
const BASIC_PERMISSIONS = [
  ...FREE_PERMISSIONS,
  'routines.manage',
  'medications.manage',
  'workouts.manage',
  'library.manage',
  'meals.manage',
  'recipes.manage',
  'summaries.view',
  'contacts.manage',
  'messages.send',
];

/** Permissions a plan can ever manage in a family: everything non-billable of the license of that name. */
export function familyPermissions(family: PlanFamily = 'personal'): string[] {
  const license = LICENSES.find((l) => l.key === family);
  return license ? license.permissions.filter((p) => !isBillable(p)) : [];
}

/** Business families: every plan includes all their (non-billable) permissions; the caps are what differ. */
const biz = (family: PlanFamily, caps: FamilyLimits['caps']): FamilyLimits => ({ permissions: familyPermissions(family), caps });

export const PLAN_LIMITS: Record<PlanKey, Partial<Record<PlanFamily, FamilyLimits>>> = {
  free: {
    personal: {
      permissions: FREE_PERMISSIONS,
      caps: { reminders: 10, todos: 5, notes: 30, links: 30, routines: 0, medications: 0, exercises: 0, meals: 0, contacts: 0, messages: 0, lists: 3, media: 0, recipes: 0 },
    },
    sales: biz('sales', { products: 30, orders: 30, customers: 50, members: 1, receipts: 0, notices: 0, imports: 0 }),
    services: biz('services', { professionals: 1, services: 5, appointments: 30, svc_customers: 50, svc_members: 1 }),
    delivery: biz('delivery', { partners: 3, couriers: 2, pickups: 50, dlv_members: 1 }),
    fashion: biz('fashion', { garments: 30, outfits: 10 }),
  },
  basic: {
    personal: {
      permissions: BASIC_PERMISSIONS,
      caps: { reminders: 50, todos: 30, notes: 200, links: 200, routines: 10, medications: 10, exercises: 150, meals: 60, contacts: 20, messages: 50, lists: 20, media: 100, recipes: 50 },
    },
    sales: biz('sales', { products: 200, orders: 300, customers: 500, members: 3, receipts: 100, notices: 6, imports: 5 }),
    services: biz('services', { professionals: 5, services: 30, appointments: 300, svc_customers: 500, svc_members: 3 }),
    delivery: biz('delivery', { partners: 15, couriers: 10, pickups: 500, dlv_members: 3 }),
    fashion: biz('fashion', { garments: 150, outfits: 60 }),
  },
  premium: {
    personal: {
      permissions: familyPermissions('personal'),
      caps: {
        reminders: null, todos: null, notes: null, links: null, routines: null, medications: null,
        exercises: null, meals: null, contacts: null, messages: null, lists: null, media: null, recipes: null,
      },
    },
    sales: biz('sales', { products: null, orders: null, customers: null, members: null, receipts: null, notices: null, imports: null }),
    services: biz('services', { professionals: null, services: null, appointments: null, svc_customers: null, svc_members: null }),
    delivery: biz('delivery', { partners: null, couriers: null, pickups: null, dlv_members: null }),
    fashion: biz('fashion', { garments: null, outfits: null }),
  },
};

/**
 * Agent tools that CREATE one more of a capped resource: the agent loop checks the cap before
 * running them (edits and deletes are never blocked). send_message counts itself (it only counts
 * once the message really went out), see agent/tools/messaging/send-message.tool.ts.
 */
export const PLAN_TOOL_RESOURCE: Record<string, PlanResource | undefined> = {
  schedule_reminder: 'reminders',
  schedule_important_date: 'reminders',
  schedule_flexible_reminder: 'reminders',
  schedule_interval_reminder: 'reminders',
  schedule_free_slot_reminder: 'reminders',
  add_todo: 'todos',
  create_routine: 'routines',
  add_exercise: 'exercises',
  add_medication: 'medications',
  add_note: 'notes',
  save_link: 'links',
  analyze_links: 'links',
  plan_meal: 'meals',
  add_contact: 'contacts',
  create_list: 'lists',
  save_media: 'media',
  save_recipe: 'recipes',
};

export function isPlanKey(key: unknown): key is PlanKey {
  return typeof key === 'string' && (PLAN_KEYS as string[]).includes(key);
}

export function planDef(key: string | null | undefined): PlanDef | undefined {
  return PLANS.find((p) => p.key === key);
}

/** The family of limits a license falls under (null = plans don't restrict it yet). */
export function planFamilyOf(license: LicenseKey | string | null | undefined): PlanFamily | null {
  if (license === 'personal' || license === 'personal_store' || license === 'personal_services') return 'personal';
  if (license === 'sales' || license === 'services' || license === 'delivery' || license === 'fashion') return license;
  return null; // store_services: no personal side; each business follows its own kind
}

/** The plan to move up to when one runs out (null on the last). */
export function nextPlan(plan: PlanKey): PlanKey | null {
  const i = PLAN_KEYS.indexOf(plan);
  return i >= 0 && i < PLAN_KEYS.length - 1 ? PLAN_KEYS[i + 1] : null;
}

export type LimitOverride = Partial<FamilyLimits> | undefined;

/** Defaults merged with what the administrator saved. */
export function mergeLimits(plan: PlanKey, family: PlanFamily, override?: LimitOverride): FamilyLimits | null {
  const base = PLAN_LIMITS[plan][family];
  if (!base) return null;
  return {
    permissions: override?.permissions ?? base.permissions,
    caps: { ...base.caps, ...(override?.caps ?? {}) },
  };
}

/** Validates and cleans an override coming from the API; throws Error with a Spanish message. */
export function sanitizeOverride(family: PlanFamily, input: unknown): Partial<FamilyLimits> {
  if (!input || typeof input !== 'object') throw new Error('Los límites no son válidos.');
  const src = input as { permissions?: unknown; caps?: unknown };
  const out: Partial<FamilyLimits> = {};
  if (src.permissions !== undefined) {
    if (!Array.isArray(src.permissions)) throw new Error('Los permisos del plan deben ser una lista.');
    const allowed = familyPermissions(family);
    const bad = src.permissions.find((p) => typeof p !== 'string' || !allowed.includes(p));
    if (bad !== undefined) throw new Error(`El permiso "${String(bad)}" no puede incluirse en un plan (los extras de pago se conceden aparte).`);
    out.permissions = [...new Set(src.permissions as string[])];
  }
  if (src.caps !== undefined) {
    if (!src.caps || typeof src.caps !== 'object') throw new Error('Los topes no son válidos.');
    const caps: Partial<Record<PlanResource, number | null>> = {};
    for (const [key, value] of Object.entries(src.caps as Record<string, unknown>)) {
      const def = resourceDef(key);
      if (!def || def.family !== family) throw new Error(`El tope "${key}" no existe.`);
      if (value === null) caps[def.key] = null;
      else if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 1_000_000) caps[def.key] = value;
      else throw new Error(`El tope de ${def.label} debe ser un número entero (0 o más) o vacío para ilimitado.`);
    }
    out.caps = caps;
  }
  return out;
}

/** Keeps only the permissions the plan allows; the paid extras and anything outside the family pass through. */
export function filterByPlanLimits(limits: FamilyLimits | null, family: PlanFamily | null, permissions: Iterable<string>): Set<string> {
  if (!limits || !family) return new Set(permissions);
  const managed = new Set(familyPermissions(family));
  const out = new Set<string>();
  for (const p of permissions) if (!managed.has(p) || limits.permissions.includes(p)) out.add(p);
  return out;
}

/** "Tu plan Free permite hasta 10 recordatorios activos. Pasa a Basic para tener más." */
export function limitMessage(plan: PlanKey, resource: PlanResource, cap: number): string {
  const def = resourceDef(resource)!;
  const label = planDef(plan)?.label ?? plan;
  const next = nextPlan(plan);
  const up = next ? ` Pasa a ${planDef(next)!.label} para ${cap === 0 ? 'usarlo' : 'tener más'}.` : ' Pídele al administrador que amplíe tu tope.';
  if (cap === 0) return `Tu plan ${label} no incluye ${def.label}.${up}`;
  return `Tu plan ${label} permite hasta ${cap} ${def.label}.${up}`;
}
