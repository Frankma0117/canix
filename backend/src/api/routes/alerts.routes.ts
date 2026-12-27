import { timingSafeEqual } from 'node:crypto';
import type { Express } from 'express';
import { db } from '../../database/connection.js';
import { env } from '../../config/env.js';
import { adminAlertsModel } from '../../models/admin-alerts.model.js';
import { notifyAdmin } from '../../services/alerts/alert.service.js';
import type { BotManager } from '../../channels/whatsapp/bot-manager.js';
import { rateLimit } from '../middleware/security.middleware.js';
import { h, str } from '../http-helpers.js';

function secretMatches(given: string | undefined, expected: string): boolean {
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Public side (before the portal's authentication): health check + the webhook other projects and the watchdog push alerts through. */
export function registerAlertsPublicRoutes(app: Express, bot: BotManager): void {
  app.get('/health', (_req, res) => {
    try {
      db.prepare('SELECT 1').get();
    } catch {
      res.status(503).json({ ok: false, db: false });
      return;
    }
    res.json({ ok: true, uptime: Math.round(process.uptime()), db: true, whatsapp: bot.session.isConnected() ? 'open' : 'closed' });
  });

  const limit = rateLimit({ capacity: 20, windowMs: 60_000, message: 'Demasiadas solicitudes. Espera un momento.' });
  app.post('/api/alerts/external', limit, h(async (req, res) => {
    const expected = env.alerts.webhookSecret;
    if (!expected) {
      res.status(404).json({ error: 'Ruta no encontrada.' });
      return;
    }
    if (!secretMatches(req.header('x-alert-secret'), expected)) {
      res.status(401).json({ error: 'No autorizado.' });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const title = str(body.title, 150);
    if (!title) {
      res.status(400).json({ error: 'Falta el título.' });
      return;
    }
    const source = str(body.source, 60) || 'externo';
    await notifyAdmin({
      key: `external:${source}:${title.slice(0, 60)}`,
      title,
      detail: str(body.detail, 500),
      severity: body.severity === 'critical' ? 'critical' : 'warning',
      source,
    });
    res.json({ ok: true });
  }));
}

/** Admin side (mounted under /api/admin, which already requires the administrator). */
export function registerAlertsAdminRoutes(app: Express): void {
  app.get('/api/admin/alerts', h((_req, res) => res.json(adminAlertsModel.listRecent(50))));
  app.post('/api/admin/alerts/test', h(async (_req, res) => {
    await notifyAdmin({ key: 'test', title: 'Alerta de prueba', detail: 'Si lees esto, las alertas funcionan.', severity: 'warning', source: 'panel', force: true });
    res.json({ ok: true });
  }));
}
