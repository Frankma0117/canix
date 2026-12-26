import { db } from '../../database/connection.js';
import { AccessError, permissionsModel } from '../../models/permissions.model.js';
import { usersModel } from '../../models/users.model.js';
import { nowLocal, todayLocal } from '../../shared/utils/datetime.js';
import { MEDIA_KINDS } from '../../shared/utils/list-kinds.js';
import { licenseDef } from './licenses.js';
import {
  FAMILY_LABELS,
  PLANS,
  PLAN_FAMILIES,
  PLAN_KEYS,
  RESOURCES,
  filterByPlanLimits,
  isPlanKey,
  limitMessage,
  mergeLimits,
  planFamilyOf,
  planDef,
  sanitizeOverride,
  type FamilyLimits,
  type PlanFamily,
  type PlanKey,
  type PlanResource,
} from './plans.js';

/** Thrown when a creation goes over the plan's cap; a 400 in the API (AccessError), the text in the bot. */
export class PlanLimitError extends AccessError {}

interface SettingsRow {
  plan: PlanKey;
  family: PlanFamily;
  limits_json: string | null;
  price_cop: number | null;
}

type SettingsMap = Map<string, { limits: Partial<FamilyLimits> | undefined; price: number | null }>;
let settingsCache: SettingsMap | null = null;

function loadSettings(): SettingsMap {
  if (settingsCache) return settingsCache;
  const map: SettingsMap = new Map();
  for (const row of db.prepare('SELECT plan, family, limits_json, price_cop FROM plan_settings').all() as SettingsRow[]) {
    let limits: Partial<FamilyLimits> | undefined;
    try {
      limits = row.limits_json ? (JSON.parse(row.limits_json) as Partial<FamilyLimits>) : undefined;
    } catch {
      limits = undefined;
    }
    map.set(`${row.plan}:${row.family}`, { limits, price: row.price_cop });
  }
  settingsCache = map;
  return map;
}

/** Limits of a plan for a family: code defaults + what the administrator saved. */
export function planLimitsFor(plan: PlanKey, family: PlanFamily): FamilyLimits | null {
  return mergeLimits(plan, family, loadSettings().get(`${plan}:${family}`)?.limits);
}

/** The person's plan, or null when not migrated yet (which restricts nothing). */
export function userPlan(userId: number): PlanKey | null {
  const plan = usersModel.planOf(userId);
  return isPlanKey(plan) ? plan : null;
}

export function setUserPlan(actorId: number | null, userId: number, plan: string): PlanKey {
  if (!isPlanKey(plan)) throw new AccessError('Ese plan no existe.');
  const user = usersModel.getById(userId);
  if (!user) throw new AccessError('Ese usuario no existe.');
  const previous = user.plan;
  usersModel.setPlan(userId, plan);
  permissionsModel.recordAudit(actorId, userId, 'plan.set', { from: previous, to: plan });
  return plan;
}

/** The limits that apply to this person right now (null = the plan restricts nothing for them). */
export function userPlanLimits(userId: number): { plan: PlanKey; family: PlanFamily; limits: FamilyLimits } | null {
  if (usersModel.getById(userId)?.demo_world_id) return null; // demo worlds ignore plan caps
  const plan = userPlan(userId);
  if (!plan) return null;
  const family = planFamilyOf(usersModel.licenseOf(userId) ?? 'personal');
  if (!family) return null;
  const limits = planLimitsFor(plan, family);
  return limits ? { plan, family, limits } : null;
}

/** Permissions after the plan (billables and anything outside the family untouched). */
export function filterByPlan(userId: number, permissions: Iterable<string>): Set<string> {
  const applied = userPlanLimits(userId);
  return applied ? filterByPlanLimits(applied.limits, applied.family, permissions) : new Set(permissions);
}

/** Cap of a resource for this person: a number, or null for unlimited (also when nothing restricts them). */
export function planLimit(userId: number, resource: PlanResource): number | null {
  const applied = userPlanLimits(userId);
  if (!applied) return null;
  const cap = applied.limits.caps[resource];
  return cap === undefined ? null : cap;
}

const monthKey = () => nowLocal().slice(0, 7);
const MEDIA_IN = MEDIA_KINDS.map((k) => `'${k}'`).join(',');

/** Real current count of each resource, straight from the tables. */
export function usage(userId: number): Partial<Record<PlanResource, number>> {
  const n = (sql: string, ...params: unknown[]) => (db.prepare(sql).get(userId, ...params) as { n: number }).n;
  return {
    reminders: n("SELECT COUNT(*) AS n FROM reminders WHERE user_id = ? AND kind = 'reminder' AND status = 'pending'"),
    todos: n("SELECT COUNT(*) AS n FROM todos WHERE user_id = ? AND scope IN ('today', 'later') AND status = 'pending'"),
    notes: n('SELECT COUNT(*) AS n FROM notes WHERE user_id = ?'),
    links: n('SELECT COUNT(*) AS n FROM links WHERE user_id = ?'),
    routines: n("SELECT COUNT(*) AS n FROM todos WHERE user_id = ? AND scope = 'routine' AND workout_kind IS NULL"),
    medications: n('SELECT COUNT(*) AS n FROM medications WHERE user_id = ? AND active = 1'),
    exercises: n('SELECT COUNT(*) AS n FROM exercises WHERE user_id = ?'),
    meals: n('SELECT COUNT(*) AS n FROM meal_plans WHERE user_id = ? AND plan_date >= ?', todayLocal()),
    contacts: n('SELECT COUNT(*) AS n FROM contacts WHERE user_id = ?'),
    messages: n('SELECT COALESCE(SUM(count), 0) AS n FROM plan_message_usage WHERE user_id = ? AND month = ?', monthKey()),
    lists: n(`SELECT COUNT(*) AS n FROM checklists WHERE user_id = ? AND (kind IS NULL OR kind NOT IN (${MEDIA_IN}))`),
    media: n(`SELECT COUNT(*) AS n FROM checklist_items WHERE user_id = ? AND checklist_id IN (SELECT id FROM checklists WHERE kind IN (${MEDIA_IN}))`),
    recipes: n('SELECT COUNT(*) AS n FROM recipes WHERE user_id = ?'),
    garments: n('SELECT COUNT(*) AS n FROM garments WHERE user_id = ? AND is_active = 1'),
    outfits: n('SELECT COUNT(*) AS n FROM outfits WHERE user_id = ? AND substr(created_at, 1, 7) = ?', monthKey()),
  };
}

/** The friendly "you're at your cap" text when one more of this resource would go over, else null. */
export function limitBlock(userId: number, resource: PlanResource): string | null {
  const applied = userPlanLimits(userId);
  if (!applied) return null;
  const cap = applied.limits.caps[resource];
  if (cap === undefined || cap === null) return null;
  if ((usage(userId)[resource] ?? 0) < cap) return null;
  return limitMessage(applied.plan, resource, cap);
}

/** Throws a PlanLimitError (message in Spanish, ready to show) when creating one more would go over the cap. */
export function assertWithinLimit(userId: number, resource: PlanResource): void {
  const block = limitBlock(userId, resource);
  if (block) throw new PlanLimitError(block);
}

/** Counts a message sent by the person this month (the monthly cap of 'messages'). */
export function recordMessageSent(userId: number): void {
  db.prepare(
    `INSERT INTO plan_message_usage (user_id, month, count) VALUES (?, ?, 1)
     ON CONFLICT(user_id, month) DO UPDATE SET count = count + 1`,
  ).run(userId, monthKey());
}

/** Spanish note about a permission that the license allows but the plan doesn't (null if the plan allows it or nothing restricts). */
export function planBlocksPermission(userId: number, permission: string): { plan: PlanKey; next: PlanKey | null } | null {
  const applied = userPlanLimits(userId);
  if (!applied) return null;
  if (filterByPlanLimits(applied.limits, applied.family, [permission]).has(permission)) return null;
  const idx = PLAN_KEYS.indexOf(applied.plan);
  const next = PLAN_KEYS.slice(idx + 1).find((p) => planLimitsFor(p, applied.family)?.permissions.includes(permission)) ?? null;
  return { plan: applied.plan, next };
}

export function upgradeNote(plan: PlanKey, next: PlanKey | null, what: string): string {
  const label = planDef(plan)?.label ?? plan;
  return next
    ? `${what} no está incluido en tu plan ${label}. Pasa a ${planDef(next)!.label} para usarlo.`
    : `${what} no está incluido en tu plan ${label}.`;
}

// ---------------------------------------------------------------- portal / admin views

export interface PlanSnapshot {
  plan: PlanKey | null;
  label: string | null;
  description: string | null;
  nextPlan: PlanKey | null;
  nextLabel: string | null;
  permissions: string[] | null;
  limits: { resource: PlanResource; title: string; label: string; used: number; cap: number | null }[];
  /** Each business the person runs (their plan decides its caps); filled by store-plan.service.ts. */
  businesses?: BusinessPlanView[];
}

export interface BusinessPlanView {
  storeId: number;
  name: string;
  kind: string;
  family: PlanFamily;
  plan: PlanKey | null;
  limits: { resource: PlanResource; title: string; label: string; used: number; cap: number | null }[];
}

/** What "Mi plan" shows: the plan, its caps and the current use of each resource. */
export function planSnapshot(userId: number): PlanSnapshot {
  const applied = userPlanLimits(userId);
  const plan = userPlan(userId);
  const def = planDef(plan);
  const idx = plan ? PLAN_KEYS.indexOf(plan) : -1;
  const next = idx >= 0 && idx < PLAN_KEYS.length - 1 ? PLAN_KEYS[idx + 1] : null;
  const used = usage(userId);
  const licFamily = applied?.family ?? planFamilyOf(licenseDef(usersModel.licenseOf(userId)).key);
  // Business families show on their own card (fashion is the exception: its caps are the user's own).
  const family = licFamily === 'personal' || licFamily === 'fashion' ? licFamily : null;
  const limits = family
    ? RESOURCES.filter((r) => r.family === family).map((r) => {
        const cap = applied ? applied.limits.caps[r.key] : null;
        return { resource: r.key, title: r.title, label: r.label, used: used[r.key] ?? 0, cap: cap === undefined ? null : cap };
      })
    : [];
  return {
    plan,
    label: def?.label ?? null,
    description: def?.description ?? null,
    nextPlan: next,
    nextLabel: next ? planDef(next)!.label : null,
    permissions: applied?.limits.permissions ?? null,
    limits,
  };
}

/** Definitions + defaults + overrides + prices, for the admin screen. */
export function adminPlansView() {
  const settings = loadSettings();
  return {
    plans: PLANS.map((p) => ({
      ...p,
      families: PLAN_FAMILIES.map((family) => {
        const entry = settings.get(`${p.key}:${family}`);
        return {
          family,
          limits: planLimitsFor(p.key, family),
          overridden: !!entry?.limits,
          price_cop: entry?.price ?? null,
        };
      }),
    })),
    resources: RESOURCES,
    familyLabels: FAMILY_LABELS,
    permissionsByFamily: Object.fromEntries(
      PLAN_FAMILIES.map((f) => [f, planLimitsFor('premium', f)?.permissions ?? []]),
    ),
  };
}

/** Saves the administrator's limits and/or price for one plan and family. `limits: null` restores the defaults. */
export function savePlanSettings(
  actorId: number | null,
  plan: string,
  family: string,
  input: { limits?: unknown; price_cop?: unknown },
): void {
  if (!isPlanKey(plan)) throw new AccessError('Ese plan no existe.');
  if (!(PLAN_FAMILIES as string[]).includes(family)) throw new AccessError('Esa familia de licencias no tiene planes.');
  const fam = family as PlanFamily;
  const current = db.prepare('SELECT limits_json, price_cop FROM plan_settings WHERE plan = ? AND family = ?').get(plan, fam) as
    | { limits_json: string | null; price_cop: number | null }
    | undefined;

  let limitsJson = current?.limits_json ?? null;
  if (input.limits === null) limitsJson = null;
  else if (input.limits !== undefined) {
    try {
      const clean = sanitizeOverride(fam, input.limits);
      const prev = current?.limits_json ? (JSON.parse(current.limits_json) as Partial<FamilyLimits>) : {};
      limitsJson = JSON.stringify({ ...prev, ...clean, caps: { ...(prev.caps ?? {}), ...(clean.caps ?? {}) } });
    } catch (err) {
      throw new AccessError((err as Error).message);
    }
  }
  let price = current?.price_cop ?? null;
  if (input.price_cop !== undefined) {
    if (input.price_cop === null || input.price_cop === '') price = null;
    else if (typeof input.price_cop === 'number' && Number.isInteger(input.price_cop) && input.price_cop >= 0) price = input.price_cop;
    else throw new AccessError('El precio debe ser un número entero en pesos o vacío ("a cotizar").');
  }
  db.prepare(
    `INSERT INTO plan_settings (plan, family, limits_json, price_cop, updated_at) VALUES (?, ?, ?, ?, datetime('now'))
     ON CONFLICT(plan, family) DO UPDATE SET limits_json = excluded.limits_json, price_cop = excluded.price_cop, updated_at = excluded.updated_at`,
  ).run(plan, fam, limitsJson, price);
  settingsCache = null;
  permissionsModel.recordAudit(actorId, null, 'plan.settings', { plan, family: fam, limits: limitsJson, price });
}

/** Test hook: forget cached settings. */
export function resetPlanCache(): void {
  settingsCache = null;
}
