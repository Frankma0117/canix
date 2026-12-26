import type { Tool } from '../../tool-registry.js';
import { PLAN_KEYS, isPlanKey, planDef } from '../../../services/permissions/plans.js';
import { setUserPlan } from '../../../services/permissions/plan.service.js';
import { permissionsModel, AccessError } from '../../../models/permissions.model.js';
import { effectivePermissions, describePermissions } from '../../../services/permissions/permissions.service.js';
import { usersModel } from '../../../models/users.model.js';
import { LICENSE_KEYS, licenseDef } from '../../../services/permissions/licenses.js';
import { setUserLicense } from '../../../services/permissions/license.service.js';
import { resolveUserByQuery } from '../shared/resolve-user.js';

const strArray = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean) : []);

export const setUserPermissionsTool: Tool = {
  name: 'set_user_permissions',
  description:
    'Cambia lo que una persona puede usar (solo administrador). Modo "update" (default): suma/quita paquetes y ' +
    'permite/deniega/limpia permisos sueltos sin tocar lo demás. Modo "replace": deja EXACTAMENTE lo que pases ' +
    '(paquetes + allow + deny) y borra todo lo anterior. Lo denegado siempre gana sobre cualquier paquete. Usa ' +
    'list_permissions para las claves exactas.',
  parameters: {
    type: 'object',
    properties: {
      name_or_phone: { type: 'string', description: 'Nombre o número de la persona.' },
      mode: { type: 'string', enum: ['update', 'replace'], description: 'update (default) o replace.' },
      add_packages: { type: 'array', items: { type: 'string' }, description: 'Paquetes a asignar (clave, nombre o #id).' },
      remove_packages: { type: 'array', items: { type: 'string' }, description: 'Paquetes a quitar (solo modo update).' },
      allow: { type: 'array', items: { type: 'string' }, description: 'Claves de permiso a permitir.' },
      deny: { type: 'array', items: { type: 'string' }, description: 'Claves de permiso a denegar.' },
      license: {
        type: 'string',
        enum: LICENSE_KEYS,
        description: 'Cambia la licencia de modo de la persona (quita lo que la nueva no permite) antes de aplicar lo demás: ' + LICENSE_KEYS.map((k) => `${k} = ${licenseDef(k).label}`).join('; ') + '.',
      },
      plan: {
        type: 'string',
        enum: PLAN_KEYS,
        description: 'Plan (free, basic o premium): cuánto puede usar dentro de su licencia. Si no lo dices, la persona nueva queda en free. Los extras de pago (llamadas, voz, imágenes con IA) nunca vienen con un plan.',
      },
      clear: { type: 'array', items: { type: 'string' }, description: 'Claves de permiso cuyo permitido/denegado suelto se elimina (solo modo update).' },
    },
    required: ['name_or_phone'],
    additionalProperties: false,
  },

  async execute(args, ctx) {
    if (!ctx.isAdmin) return 'Solo el administrador puede cambiar permisos.';
    const r = resolveUserByQuery(String(args.name_or_phone ?? ''));
    if ('error' in r) return r.error;
    const target = r.user;

    const resolvePkg = (ref: string) => {
      const pkg = permissionsModel.getPackage(/^#?\d+$/.test(ref) ? Number(ref.replace('#', '')) : ref);
      if (!pkg) throw new AccessError(`No existe el paquete "${ref}" (mira list_permissions).`);
      return pkg.id;
    };

    let licenseNote = '';
    try {
      if (args.license) {
        const { removed, license } = setUserLicense(ctx.userId, target.id, String(args.license));
        const parts = [
          ...removed.permissions.map((p) => p.label),
          ...removed.packages.map((p) => `paquete ${p.name}`),
          ...removed.stores.map((s) => `negocio ${s.name}`),
        ];
        licenseNote = ` Licencia: ${licenseDef(license).label}${parts.length ? `; quité ${parts.join(', ')}` : ''}.`;
      }
      if (args.plan) {
        const plan = String(args.plan).trim().toLowerCase();
        if (!isPlanKey(plan)) return `No existe el plan "${plan}". Opciones: ${PLAN_KEYS.join(', ')}.`;
        setUserPlan(ctx.userId, target.id, plan);
        licenseNote += ` Plan: ${planDef(plan)!.label}.`;
      }
      const allow = strArray(args.allow);
      const deny = strArray(args.deny);
      if (args.mode === 'replace') {
        permissionsModel.setUserAccess(ctx.userId, target.id, { packageIds: strArray(args.add_packages).map(resolvePkg), allow, deny });
      } else {
        // Build the complete new state, then write it in ONE transaction (all or nothing).
        const pkgIds = new Set(permissionsModel.userPackages(target.id).map((p) => p.id));
        strArray(args.add_packages).map(resolvePkg).forEach((id) => pkgIds.add(id));
        strArray(args.remove_packages).map(resolvePkg).forEach((id) => pkgIds.delete(id));
        const overrides = new Map(permissionsModel.userOverrides(target.id).map((o) => [o.permission_key, o.effect]));
        strArray(args.clear).forEach((k) => overrides.delete(k));
        allow.forEach((k) => overrides.set(k, 'allow'));
        deny.forEach((k) => overrides.set(k, 'deny'));
        permissionsModel.setUserAccess(ctx.userId, target.id, {
          packageIds: [...pkgIds],
          allow: [...overrides].filter(([, e]) => e === 'allow').map(([k]) => k),
          deny: [...overrides].filter(([, e]) => e === 'deny').map(([k]) => k),
        });
      }
    } catch (err) {
      if (err instanceof AccessError) return err.message;
      throw err;
    }

    const fresh = usersModel.getById(target.id) ?? target;
    return `Listo.${licenseNote} "${target.name}" ahora puede usar: ${describePermissions(effectivePermissions(fresh))}.`;
  },
};
