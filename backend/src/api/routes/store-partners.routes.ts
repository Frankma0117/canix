import type { Express } from 'express';
import { assertStoreWithinLimit } from '../../services/permissions/store-plan.service.js';
import { h, int, str } from '../http-helpers.js';
import { StoreError } from '../../services/store/store-orders.service.js';
import { partnersModel, pickupsModel, markPickupReady } from '../../services/store/store-partners.service.js';
import { storeOf } from './store-delivery.routes.js';

/** Partner businesses ("aliados") of a delivery company and their pickups. */

const numOrNull = (v: unknown): number | null | undefined =>
  v === undefined ? undefined : v === null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : undefined;

function deliveryStoreOf(req: Parameters<typeof storeOf>[0]) {
  const store = storeOf(req);
  if (store.kind !== 'delivery') throw new StoreError('Los aliados son solo para empresas de domicilios.');
  return store;
}

export function registerStorePartnersRoutes(app: Express): void {
  const inputOf = (b: Record<string, unknown>) => ({
    name: b.name === undefined ? undefined : str(b.name, 80),
    phone: b.phone === undefined ? undefined : (str(b.phone, 30) || null),
    address: b.address === undefined ? undefined : (str(b.address, 200) || null),
    lat: numOrNull(b.lat),
    lng: numOrNull(b.lng),
    prep_time_min: b.prep_time_min === undefined ? undefined : int(b.prep_time_min),
    active: b.active === undefined ? undefined : !!b.active,
    commission_pct: numOrNull(b.commission_pct),
  });

  app.get('/api/stores/:storeId/partners', h((req, res) => {
    res.json({ partners: partnersModel.list(deliveryStoreOf(req).id) });
  }));

  app.post('/api/stores/:storeId/partners', h((req, res) => {
    const store = deliveryStoreOf(req);
    assertStoreWithinLimit(store.id, 'partners');
    res.status(201).json({ partner: partnersModel.create(store.id, inputOf(req.body ?? {}) as never) });
  }));

  app.patch('/api/stores/:storeId/partners/:id', h((req, res) => {
    const store = deliveryStoreOf(req);
    res.json({ partner: partnersModel.update(store.id, Number(req.params.id), inputOf(req.body ?? {})) });
  }));

  app.delete('/api/stores/:storeId/partners/:id', h((req, res) => {
    partnersModel.remove(deliveryStoreOf(req).id, Number(req.params.id));
    res.json({ ok: true });
  }));

  app.get('/api/stores/:storeId/orders/:orderId/pickups', h((req, res) => {
    deliveryStoreOf(req);
    res.json({ pickups: pickupsModel.ofOrder(Number(req.params.orderId)) });
  }));

  app.post('/api/stores/:storeId/pickups/:id/ready', h(async (req, res) => {
    const store = deliveryStoreOf(req);
    res.json({ pickup: await markPickupReady(store.id, Number(req.params.id), req.panelUser?.id ?? null) });
  }));
}
