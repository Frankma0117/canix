import type { Express, Request } from 'express';
import { h, int, str } from '../http-helpers.js';
import * as worlds from '../../services/demo-worlds/demo-worlds.service.js';
import type { WorldKind } from '../../services/demo-worlds/demo-templates.js';

/** Demo worlds - customizable example data (/api/admin/demo-worlds/*, admin only). */
export function registerDemoWorldsRoutes(app: Express): void {
  const base = '/api/admin/demo-worlds';
  const id = (req: Request) => int(req.params.id) ?? 0;

  app.get(base, h((_req, res) => res.json({ items: worlds.listWorlds() })));
  app.get(`${base}/templates`, h((_req, res) => res.json({ items: worlds.DEMO_TEMPLATES })));
  app.post(
    base,
    h(async (req, res) => {
      const world = await worlds.generateWorld({ kind: str(req.body?.kind, 20) as WorldKind, overrides: req.body?.overrides, seed: req.body?.seed });
      res.json({ item: world });
    }),
  );
  app.put(`${base}/:id`, h((req, res) => res.json({ item: worlds.updateWorld(id(req), { name: str(req.body?.name, 80) ?? undefined, brand: req.body?.brand }) })));
  app.post(`${base}/:id/regenerate`, h(async (req, res) => res.json({ item: await worlds.regenerateWorld(id(req), { overrides: req.body?.overrides, seed: req.body?.seed }) })));
  app.delete(
    `${base}/:id`,
    h(async (req, res) => {
      await worlds.deleteWorld(id(req));
      res.json({ ok: true });
    }),
  );
  app.get(`${base}/:id/screens`, h((req, res) => res.json(worlds.screensOf(id(req)))));
  app.get(`${base}/:id/outbox`, h((req, res) => res.json({ items: worlds.simulatedOutbox(id(req)) })));
  app.post(`${base}/:id/access`, h(async (req, res) => res.json(await worlds.accessFor(id(req)))));
}
