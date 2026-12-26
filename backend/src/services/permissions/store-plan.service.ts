/**
 * Plan caps of a BUSINESS (sales, services, delivery). A business has no explicit owner: whoever
 * joined it first (store_members, oldest) holds the plan, and the family of limits is the kind of
 * the business. Demo businesses, owners inside a demo world and owners without a plan restrict
 * nothing (NULL never restricts). Counting is done straight in SQL so this file imports nothing
 * from the store services (no import cycles).
 */
import { db } from '../../database/connection.js';
import { env } from '../../config/env.js';
import { usersModel } from '../../models/users.model.js';
import { nowLocal } from '../../shared/utils/datetime.js';
import { PlanLimitError, planLimitsFor, userPlan, type BusinessPlanView } from './plan.service.js';
import { RESOURCES, limitMessage, planDef, type FamilyLimits, type PlanFamily, type PlanKey, type PlanResource } from './plans.js';

export type StoreFamily = 'sales' | 'services' | 'delivery';
const monthKey = () => nowLocal().slice(0, 7);

/** What kind of thing the caller wants to cap, independent of the family it is stored under. */
export type GenericResource = 'products' | 'customers' | 'members';

const GENERIC: Record<GenericResource, Partial<Record<StoreFamily, PlanResource>>> = {
  products: { sales: 'products', services: 'services' },
  customers: { sales: 'customers', services: 'svc_customers' },
  members: { sales: 'members', services: 'svc_members', delivery: 'dlv_members' },
};

export function storeOwnerId(storeId: number): number | null {
  const row = db.prepare('SELECT user_id FROM store_members WHERE store_id = ? ORDER BY created_at, user_id LIMIT 1').get(storeId) as
    | { user_id: number }
    | undefined;
  return row?.user_id ?? null;
}

interface StorePlan {
  plan: PlanKey;
  family: StoreFamily;
  limits: FamilyLimits;
  ownerId: number;
}

/** The limits that apply to this business right now (null = nothing restricts it). */
export function storePlanLimits(storeId: number): StorePlan | null {
  const store = db.prepare('SELECT kind, is_demo FROM stores WHERE id = ?').get(storeId) as { kind: StoreFamily; is_demo: number } | undefined;
  if (!store || store.is_demo) return null;
  if (store.kind !== 'sales' && store.kind !== 'services' && store.kind !== 'delivery') return null;
  const ownerId = storeOwnerId(storeId);
  if (!ownerId) return null;
  if (usersModel.getById(ownerId)?.demo_world_id) return null;
  const plan = userPlan(ownerId);
  if (!plan) return null;
  const limits = planLimitsFor(plan, store.kind);
  return limits ? { plan, family: store.kind, limits, ownerId } : null;
}

/** Resource key a generic thing maps to in this business' family (null when that family doesn't cap it). */
export function storeResourceFor(storeId: number, generic: GenericResource): PlanResource | null {
  const kind = (db.prepare('SELECT kind FROM stores WHERE id = ?').get(storeId) as { kind: StoreFamily } | undefined)?.kind;
  return (kind && GENERIC[generic][kind]) || null;
}

/** Cap of one resource for this business (null = unlimited / nothing restricts). */
export function storeCap(storeId: number, resource: PlanResource): number | null {
  const applied = storePlanLimits(storeId);
  if (!applied) return null;
  const cap = applied.limits.caps[resource];
  return cap === undefined ? null : cap;
}

export function recordStoreUse(storeId: number, resource: PlanResource): void {
  db.prepare(
    `INSERT INTO store_plan_usage (store_id, resource, month, count) VALUES (?, ?, ?, 1)
     ON CONFLICT(store_id, resource, month) DO UPDATE SET count = count + 1`,
  ).run(storeId, resource, monthKey());
}

/** Real current count of a resource of this business. */
export function storeUsageOf(storeId: number, resource: PlanResource): number {
  const n = (sql: string, ...p: unknown[]) => (db.prepare(sql).get(storeId, ...p) as { n: number }).n;
  const month = monthKey();
  switch (resource) {
    case 'products':
    case 'services':
      return n('SELECT COUNT(*) AS n FROM store_products WHERE store_id = ?');
    case 'orders':
      return n("SELECT COUNT(*) AS n FROM store_orders WHERE store_id = ? AND status != 'draft' AND substr(placed_at, 1, 7) = ?", month);
    case 'customers':
    case 'svc_customers':
      return n('SELECT COUNT(*) AS n FROM store_customers WHERE store_id = ? AND is_simulator = 0');
    case 'members':
    case 'svc_members':
    case 'dlv_members':
      return n('SELECT COUNT(*) AS n FROM store_members WHERE store_id = ?');
    case 'receipts':
      return n("SELECT COUNT(*) AS n FROM store_ai_usage WHERE store_id = ? AND month = ? AND kind = 'receipt'", month);
    case 'notices':
      return n("SELECT COUNT(*) AS n FROM store_notification_templates WHERE store_id = ? AND body != ''");
    case 'imports':
      return n('SELECT COALESCE(SUM(count), 0) AS n FROM store_plan_usage WHERE store_id = ? AND resource = ? AND month = ?', 'imports', month);
    case 'professionals':
      return n('SELECT COUNT(*) AS n FROM store_staff WHERE store_id = ? AND active = 1');
    case 'appointments':
      return n('SELECT COUNT(*) AS n FROM store_appointments WHERE store_id = ? AND substr(created_at, 1, 7) = ?', month);
    case 'partners':
      return n('SELECT COUNT(*) AS n FROM delivery_partners WHERE store_id = ? AND active = 1');
    case 'couriers':
      return n('SELECT COUNT(*) AS n FROM store_couriers WHERE store_id = ? AND active = 1');
    case 'pickups':
      return n(
        'SELECT COUNT(*) AS n FROM store_order_pickups p JOIN delivery_partners d ON d.id = p.partner_id WHERE d.store_id = ? AND substr(p.created_at, 1, 7) = ?',
        month,
      );
    default:
      return 0;
  }
}

export function upgradeLine(): string {
  const wa = env.growth.contactWhatsapp;
  return wa ? ` Escríbenos para ampliarlo: https://wa.me/${wa}` : '';
}

/** The friendly "your business is at its cap" text when one more would go over, else null. */
export function storeLimitBlock(storeId: number, resource: PlanResource): string | null {
  const applied = storePlanLimits(storeId);
  if (!applied) return null;
  const cap = applied.limits.caps[resource];
  if (cap === undefined || cap === null) return null;
  if (storeUsageOf(storeId, resource) < cap) return null;
  return limitMessage(applied.plan, resource, cap) + upgradeLine();
}

export function assertStoreWithinLimit(storeId: number, resource: PlanResource | null): void {
  if (!resource) return;
  const block = storeLimitBlock(storeId, resource);
  if (block) throw new PlanLimitError(block);
}

export function assertStoreGenericWithinLimit(storeId: number, generic: GenericResource): void {
  assertStoreWithinLimit(storeId, storeResourceFor(storeId, generic));
}

/** Rows of "usage / cap" for the portal card of one business. */
export function storePlanSnapshot(storeId: number): BusinessPlanView | null {
  const store = db.prepare('SELECT id, name, kind FROM stores WHERE id = ?').get(storeId) as { id: number; name: string; kind: StoreFamily } | undefined;
  if (!store) return null;
  const family = store.kind as PlanFamily;
  const ownerId = storeOwnerId(storeId);
  const applied = storePlanLimits(storeId);
  const limits = RESOURCES.filter((r) => r.family === family).map((r) => {
    const cap = applied ? applied.limits.caps[r.key] : null;
    return { resource: r.key, title: r.title, label: r.label, used: storeUsageOf(storeId, r.key), cap: cap === undefined ? null : cap };
  });
  return { storeId, name: store.name, kind: store.kind, family, plan: ownerId ? userPlan(ownerId) : null, limits };
}

/** Real businesses (not demos) whose plan is this person's. */
export function businessesOf(userId: number): BusinessPlanView[] {
  const rows = db
    .prepare(
      `SELECT DISTINCT s.id FROM stores s JOIN store_members m ON m.store_id = s.id
       WHERE m.user_id = ? AND s.is_demo = 0 ORDER BY s.id`,
    )
    .all(userId) as { id: number }[];
  return rows.filter((r) => storeOwnerId(r.id) === userId).map((r) => storePlanSnapshot(r.id)).filter((x): x is BusinessPlanView => !!x);
}

export function planLabel(plan: PlanKey | null): string | null {
  return plan ? (planDef(plan)?.label ?? plan) : null;
}

/** Like storeLimitBlock but for adding `adding` at once (catalog import); null when it all fits. */
export function storeBatchBlock(storeId: number, resource: PlanResource, adding: number): string | null {
  const applied = storePlanLimits(storeId);
  if (!applied) return null;
  const cap = applied.limits.caps[resource];
  if (cap === undefined || cap === null) return null;
  const used = storeUsageOf(storeId, resource);
  if (used + adding <= cap) return null;
  const def = RESOURCES.find((r) => r.key === resource)!;
  const label = planDef(applied.plan)?.label ?? applied.plan;
  return `Tu plan ${label} permite hasta ${cap} ${def.label} y ya tienes ${used}; esta importación trae ${adding}. Pasa a un plan superior o importa menos.${upgradeLine()}`;
}
