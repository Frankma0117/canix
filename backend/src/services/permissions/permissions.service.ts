import { permissionsModel } from '../../models/permissions.model.js';
import { usersModel } from '../../models/users.model.js';
import { PERMISSION_KEYS, PERMISSIONS, ADMIN_ONLY_TOOLS, toolsForPermissions, permissionForTool } from './catalog.js';
import { filterByLicense } from './licenses.js';
import { filterByPlan } from './plan.service.js';
import { isAdminModeActive } from './admin-mode.js';
import type { User } from '../../entities/index.js';

/** The administrator's "modo prueba": the reduced set of permissions they're trying the bot with. */
export interface TestMode {
  label: string;
  permissions: string[];
  since: string;
}

/** The active test mode of this user, or null. Only an administrator can have one. */
export function testModeOf(user: Pick<User, 'role' | 'test_mode'> | undefined): TestMode | null {
  if (!user || user.role !== 'admin' || !user.test_mode) return null;
  try {
    const parsed = JSON.parse(user.test_mode) as Partial<TestMode>;
    if (!Array.isArray(parsed.permissions)) return null;
    return {
      label: String(parsed.label ?? 'Personalizado'),
      permissions: parsed.permissions.filter((k): k is string => typeof k === 'string' && PERMISSION_KEYS.includes(k)),
      since: String(parsed.since ?? ''),
    };
  } catch {
    return null;
  }
}

/**
 * How the WhatsApp bot should treat this person. Identical to the stored user, except for an
 * administrator in test mode: the bot then sees an ordinary user, whose permissions resolve to
 * the test set (see effectivePermissions). The web portal never uses this - there the
 * administrator keeps full access, which is where they turn the mode on and off.
 */
export function asBotUser<T extends Pick<User, 'id' | 'role' | 'test_mode'>>(user: T): T {
  // The administrator is an ordinary client in the chat unless they opened "modo administrador".
  if (user.role === 'admin' && !isAdminModeActive(user.id)) return { ...user, role: 'user' };
  return testModeOf(user) ? { ...user, role: 'user' } : user;
}

/**
 * Effective permissions of a user = (union of their packages' permissions + direct 'allow')
 * minus direct 'deny'. The administrator always has everything - unless asked about as a plain
 * user while in test mode (see asBotUser), which yields the permissions being tried.
 */
export function effectivePermissions(user: Pick<User, 'id' | 'role'>): Set<string> {
  const license = usersModel.licenseOf(user.id);
  if (user.role === 'admin') {
    // The administrator holds what their own license holds (panel powers come from the role, not
    // from permissions). A license not set yet (before the boot migration) keeps the old "everything".
    return license ? filterByPlan(user.id, filterByLicense(license, PERMISSION_KEYS)) : new Set(PERMISSION_KEYS);
  }
  const testMode = testModeOf(usersModel.getById(user.id));
  if (testMode) return new Set(testMode.permissions);
  let set = rawPermissions(user.id);
  // An administrator outside "modo administrador" with nothing assigned would be left with no tools at all
  // (not even links): they hold what their license holds, like in admin mode.
  if (set.size === 0 && usersModel.getById(user.id)?.role === 'admin') set = new Set(PERMISSION_KEYS);
  // License first (which family), then the plan (how much of it); paid extras pass through both.
  return license ? filterByPlan(user.id, filterByLicense(license, set)) : set;
}

/** Packages + direct allow - direct deny, BEFORE the license filter (used to infer a license). */
export function rawPermissions(userId: number): Set<string> {
  const set = new Set(permissionsModel.packagePermissionsFor(userId));
  const overrides = permissionsModel.userOverrides(userId);
  for (const o of overrides) if (o.effect === 'allow') set.add(o.permission_key);
  for (const o of overrides) if (o.effect === 'deny') set.delete(o.permission_key);
  return set;
}

export function can(user: Pick<User, 'id' | 'role'> | undefined, permission: string): boolean {
  if (!user) return false;
  return effectivePermissions(user).has(permission);
}

/**
 * Tool names the agent may offer/execute for this user. The administrator gets the tools of their
 * license plus every admin-only tool (those never depend on permissions).
 */
export function allowedToolsFor(user: Pick<User, 'id' | 'role'>): string[] {
  const tools = toolsForPermissions(effectivePermissions(user));
  if (user.role === 'admin') return [...new Set([...tools, ...ADMIN_ONLY_TOOLS])];
  return tools.filter((t) => !ADMIN_ONLY_TOOLS.includes(t));
}

/**
 * True when this person can ONLY book appointments (a professional's client) - they get a short,
 * neutral booking-assistant persona instead of the owner's personal "parcero" prompt (see
 * agent.ts), since they're a stranger to the bot's owner, not a friend.
 */
export function isSchedulingClientOnly(user: Pick<User, 'id' | 'role'>): boolean {
  if (user.role === 'admin') return false;
  const perms = effectivePermissions(user);
  return perms.has('scheduling.client') && [...perms].every((p) => p === 'scheduling.client' || p === 'portal.access');
}

/**
 * True when this person is ONLY a business administrator of the order-taking assistant: they use
 * the portal for their store and nothing of the personal assistant (no weekly report, no agenda).
 */
export function isStoreManagerOnly(user: Pick<User, 'id' | 'role'>): boolean {
  if (user.role === 'admin') return false;
  const perms = effectivePermissions(user);
  return perms.has('store.manage') && [...perms].every((p) => p === 'store.manage' || p === 'portal.access');
}

const MIGRATION_FLAG = 'access_migrated_v1';

/**
 * One-time upgrade from the old per-tool `users.allowed_tools` column to packages/permissions -
 * nobody gains or loses access:
 *   - NULL (unrestricted) -> the "Asistente completo" package (all personal features + portal,
 *     which is what an unrestricted user effectively had before);
 *   - a tool list -> a direct 'allow' for every permission that owns at least one of those tools.
 * Users who already have any assignment are left alone. Runs inside one transaction per user.
 */
export function migrateLegacyAccess(): void {
  if (permissionsModel.getMeta(MIGRATION_FLAG)) return;
  const full = permissionsModel.getPackage('completo');
  let migrated = 0;
  for (const user of usersModel.listAll()) {
    if (user.role === 'admin' || permissionsModel.hasAnyAssignment(user.id)) continue;
    const legacy = usersModel.getAllowedTools(user);
    if (!legacy) {
      if (full) permissionsModel.setUserAccess(null, user.id, { packageIds: [full.id], allow: [], deny: [] });
    } else {
      const perms = [...new Set(legacy.map(permissionForTool).filter((p): p is string => !!p))];
      permissionsModel.setUserAccess(null, user.id, { packageIds: [], allow: perms, deny: [] });
    }
    migrated++;
  }
  permissionsModel.setMeta(MIGRATION_FLAG, new Date().toISOString());
  if (migrated) console.log('[ACCESS] %d user(s) migrated from the previous permission system.', migrated);
}

/**
 * The media library grew out of the special lists (music, movies...), which came with
 * 'todos.manage': whoever had lists keeps their library. Runs once.
 */
export function grantLibraryToListUsers(): void {
  const flag = 'library_permission_v1';
  if (permissionsModel.getMeta(flag)) return;
  permissionsModel.extendGrants('todos.manage', 'library.manage');
  permissionsModel.setMeta(flag, new Date().toISOString());
}

/**
 * Medicamentos y belleza used to be plain reminders (with reminders.manage): whoever had
 * reminders keeps the new module. Runs once.
 */
export function grantMedicationsToReminderUsers(): void {
  const flag = 'medications_permission_v1';
  if (permissionsModel.getMeta(flag)) return;
  permissionsModel.extendGrants('reminders.manage', 'medications.manage');
  permissionsModel.setMeta(flag, new Date().toISOString());
}

/**
 * Ejercicios grew out of Rutinas (boxeo, zumba... were routines): whoever had routines keeps the
 * new module. Runs once.
 */
export function grantWorkoutsToRoutineUsers(): void {
  const flag = 'workouts_permission_v1';
  if (permissionsModel.getMeta(flag)) return;
  permissionsModel.extendGrants('routines.manage', 'workouts.manage');
  permissionsModel.setMeta(flag, new Date().toISOString());
}

/** Human summary used by chat tools and the menu: "Recordatorios, Rutinas y hábitos, ...". */
export function describePermissions(keys: Iterable<string>): string {
  const labels = [...keys].map((k) => PERMISSIONS.find((p) => p.key === k)?.label ?? k);
  return labels.length ? labels.join(', ') : '(ninguna)';
}
