import { permissionsModel } from '../../models/permissions.model.js';
import { storesModel } from '../../models/store.model.js';
import { usersModel } from '../../models/users.model.js';
import { issueTemporaryPassword } from '../auth/web-auth.service.js';
import { phoneToJid } from '../../shared/utils/jid.js';
import { StoreError } from './store-orders.service.js';
import type { Store, User } from '../../entities/index.js';
import type { StoreKind } from '../../entities/store.entity.js';
import { assertStoreGenericWithinLimit } from '../permissions/store-plan.service.js';
import { defaultLicenseForKind, KIND_LABELS, licenseAllowsKind, licenseDef } from '../permissions/licenses.js';

/**
 * Who manages which business.
 *   - The administrator (the developer) sees and manages every store, creates and deletes them,
 *     and decides who its people are.
 *   - A business administrator is an ordinary portal user with the `store.manage` permission who
 *     is a member of one or more stores: they see ONLY the order-assistant sections, and only
 *     their own stores' data.
 */
export function storesVisibleTo(user: Pick<User, 'id' | 'role'>): Store[] {
  return user.role === 'admin' ? storesModel.list() : storesModel.listForUser(user.id);
}

export function canManageStore(user: Pick<User, 'id' | 'role'>, storeId: number): boolean {
  return user.role === 'admin' || storesModel.isMember(storeId, user.id);
}

/** A person can only run businesses of the kinds their license allows (a NULL license is not migrated yet: no check). */
function assertUserLicenseAllowsKind(user: Pick<User, 'name' | 'license'>, kind: StoreKind): void {
  if (!user.license) return;
  if (!licenseAllowsKind(user.license, kind)) {
    throw new StoreError(
      `${user.name ?? 'Esa persona'} tiene la licencia "${licenseDef(user.license).label}", que no permite negocios de ${KIND_LABELS[kind]}. Cámbiale la licencia primero.`,
    );
  }
}

/** Before changing a store's kind: every current member's license must allow the new kind. */
export function assertMembersAllowKind(storeId: number, kind: StoreKind): void {
  for (const m of storesModel.members(storeId)) {
    const user = usersModel.getById(m.id);
    if (user) assertUserLicenseAllowsKind(user, kind);
  }
}

export interface AddedMember {
  user: User;
  /** Set when the person had no portal password: shown once to the administrator. */
  temporaryPassword: string | null;
  created: boolean;
}

/**
 * Makes someone a business administrator of a store, by WhatsApp number. Creates their Canix
 * account if they had none, with just what this role needs: the order assistant and the portal.
 */
export async function addStoreMember(storeId: number, input: { phone: string; name?: string | null }, actorId: number): Promise<AddedMember> {
  const digits = input.phone.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) throw new StoreError('Escribe el número de WhatsApp con indicativo, por ejemplo 573001234567.');
  const jid = phoneToJid(digits);
  const store = storesModel.get(storeId);
  if (!store) throw new StoreError('Ese negocio no existe.');
  const existing = usersModel.getByJidOrLid(jid);
  if (existing) assertUserLicenseAllowsKind(existing, store.kind);
  // Plan cap on the team (the first member holds the plan, so an empty business is never blocked).
  if (!existing || !storesModel.isMember(storeId, existing.id)) assertStoreGenericWithinLimit(storeId, 'members');
  const user = existing ?? usersModel.create({ jid, name: input.name?.trim() || null, license: defaultLicenseForKind(store.kind) });
  if (!existing) usersModel.ensurePanelToken(user.id);

  if (user.role !== 'admin') {
    permissionsModel.setOverride(actorId, user.id, 'store.manage', 'allow');
    permissionsModel.setOverride(actorId, user.id, 'portal.access', 'allow');
  }
  storesModel.addMember(storeId, user.id);
  const temporaryPassword = user.password_hash ? null : await issueTemporaryPassword(user.id, actorId);
  return { user: usersModel.getById(user.id)!, temporaryPassword, created: !existing };
}

/** Takes a store away from someone; with no stores left, the `store.manage` permission goes too. */
export function removeStoreMember(storeId: number, userId: number, actorId: number): void {
  storesModel.removeMember(storeId, userId);
  const user = usersModel.getById(userId);
  if (user && user.role !== 'admin' && storesModel.membershipCount(userId) === 0) {
    permissionsModel.setOverride(actorId, userId, 'store.manage', null);
  }
}
