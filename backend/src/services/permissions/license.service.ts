import { db } from '../../database/connection.js';
import { permissionsModel, AccessError } from '../../models/permissions.model.js';
import { storesModel } from '../../models/store.model.js';
import { usersModel } from '../../models/users.model.js';
import { inferLicense, isLicenseKey, licenseAllowsKind, licenseAllowsPermission, licenseDef, permissionLabel, type LicenseKey } from './licenses.js';
import { rawPermissions } from './permissions.service.js';

export interface LicenseChangeResult {
  license: LicenseKey;
  previous: string | null;
  /** What had to go because the new license can't hold it (nothing is deleted from the person's data). */
  removed: {
    permissions: { key: string; label: string }[];
    packages: { id: number; name: string }[];
    stores: { id: number; name: string; kind: string }[];
  };
}

/**
 * Changes someone's single license and takes away, in one transaction, whatever the new one can't
 * hold: direct permissions, packages with nothing that fits, and memberships of businesses of a
 * kind it doesn't allow. Returns what was removed so the administrator can see it.
 */
export function setUserLicense(actorId: number | null, userId: number, licenseKey: string): LicenseChangeResult {
  if (!isLicenseKey(licenseKey)) throw new AccessError('Esa licencia no existe.');
  const user = usersModel.getById(userId);
  if (!user) throw new AccessError('Ese usuario no existe.');
  const def = licenseDef(licenseKey);

  return db.transaction(() => {
    const removed: LicenseChangeResult['removed'] = { permissions: [], packages: [], stores: [] };

    for (const o of permissionsModel.userOverrides(userId)) {
      if (!licenseAllowsPermission(def.key, o.permission_key)) {
        permissionsModel.setOverride(actorId, userId, o.permission_key, null);
        if (o.effect === 'allow') removed.permissions.push({ key: o.permission_key, label: permissionLabel(o.permission_key) });
      }
    }
    for (const pkg of permissionsModel.userPackages(userId)) {
      const full = permissionsModel.getPackage(pkg.id);
      if (full?.permissions.length && !full.permissions.some((k) => licenseAllowsPermission(def.key, k))) {
        permissionsModel.removePackageFromUser(actorId, userId, pkg.id);
        removed.packages.push({ id: pkg.id, name: pkg.name });
      }
    }
    for (const store of storesModel.listForUser(userId)) {
      if (!licenseAllowsKind(def.key, store.kind)) {
        storesModel.removeMember(store.id, userId);
        removed.stores.push({ id: store.id, name: store.name, kind: store.kind });
      }
    }

    const previous = user.license;
    usersModel.setLicense(userId, def.key);
    permissionsModel.recordAudit(actorId, userId, 'license.set', { from: previous, to: def.key, removed });
    return { license: def.key, previous, removed };
  })();
}

/**
 * One-time (per user) migration: everybody without a license gets the one that covers most of what
 * they already have - permissions through packages/overrides plus the kinds of their businesses.
 * The administrator starts as `personal`. A combination that no license allows (e.g. personal +
 * fashion) is logged and resolved towards the license covering more; no data is deleted. Idempotent.
 */
export function migrateUserLicenses(): void {
  let migrated = 0;
  for (const user of usersModel.listAll()) {
    if (user.license) continue;
    if (user.role === 'admin') {
      usersModel.setLicense(user.id, 'personal');
      migrated++;
      continue;
    }
    const kinds = storesModel.listForUser(user.id).map((s) => s.kind);
    const perms = rawPermissions(user.id);
    if (kinds.length) perms.add('store.manage');
    const { license, conflict, lost } = inferLicense({ permissions: perms, kinds });
    usersModel.setLicense(user.id, license);
    permissionsModel.recordAudit(null, user.id, 'license.inferred', { license, lost });
    if (conflict) {
      console.warn('[LICENSE] %s (#%d) mixed modes: assigned "%s"; will not apply: %s', user.name ?? user.jid, user.id, license, lost.join(', '));
    }
    migrated++;
  }
  if (migrated) console.log('[LICENSE] %d user(s) got a license.', migrated);
}
