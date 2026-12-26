import type { Express } from 'express';
import { assertStoreWithinLimit } from '../../services/permissions/store-plan.service.js';
import { h, int, str } from '../http-helpers.js';
import { rateLimit } from '../middleware/security.middleware.js';
import { storeOf } from './store-delivery.routes.js';
import { StoreError } from '../../services/store/store-orders.service.js';
import {
  assignBatch,
  assignmentView,
  assignmentsModel,
  cancelAssignment,
  courierPlacesModel,
  couriersModel,
  couriersView,
  createCourier,
  deleteCourier,
  dispatchQueued,
  mapsLink,
  reassignAssignment,
  updateCourier,
  type CourierStatus,
} from '../../services/store/courier.service.js';

/**
 * Couriers of a store and the assignment of delivery batches to them. Same access as the rest of
 * /api/stores/:storeId (store.manage + membership, rejected for service businesses).
 */
export function registerStoreCourierRoutes(app: Express): void {
  const writeLimit = rateLimit({ capacity: 40, windowMs: 60_000, message: 'Demasiadas acciones seguidas. Espera un momento.' });

  app.get(
    '/api/stores/:storeId/couriers',
    h((req, res) => {
      res.json({ couriers: couriersView(storeOf(req).id) });
    }),
  );

  app.post(
    '/api/stores/:storeId/couriers',
    writeLimit,
    h((req, res) => {
      const store = storeOf(req);
      assertStoreWithinLimit(store.id, 'couriers');
      const { courier, warnings } = createCourier(store, { name: str(req.body?.name) ?? '', phone: str(req.body?.phone) ?? '', vehicle: str(req.body?.vehicle) });
      res.status(201).json({ courier, warnings });
    }),
  );

  app.patch(
    '/api/stores/:storeId/couriers/:id',
    writeLimit,
    h(async (req, res) => {
      const store = storeOf(req);
      const b = req.body ?? {};
      const { courier, warnings } = await updateCourier(store, int(req.params.id) ?? 0, {
        name: b.name === undefined ? undefined : (str(b.name) ?? ''),
        phone: b.phone === undefined ? undefined : (str(b.phone) ?? ''),
        vehicle: b.vehicle === undefined ? undefined : str(b.vehicle),
        active: typeof b.active === 'boolean' ? b.active : undefined,
        status: typeof b.status === 'string' ? (b.status as CourierStatus) : undefined,
      });
      res.json({ courier, warnings });
    }),
  );

  app.delete(
    '/api/stores/:storeId/couriers/:id',
    writeLimit,
    h((req, res) => {
      deleteCourier(storeOf(req), int(req.params.id) ?? 0);
      res.json({ ok: true });
    }),
  );

  const withLink = <T extends { lat: number; lng: number }>(p: T) => ({ ...p, link: mapsLink(p.lat, p.lng) });

  app.get(
    '/api/stores/:storeId/couriers/:id/places',
    h((req, res) => {
      const store = storeOf(req);
      const courier = couriersModel.get(store.id, int(req.params.id) ?? 0);
      if (!courier) throw new StoreError('Ese repartidor no existe.');
      res.json({ places: courierPlacesModel.ofCourier(courier.id).map(withLink) });
    }),
  );

  app.get(
    '/api/stores/:storeId/delivery/places',
    h((req, res) => {
      res.json({ places: courierPlacesModel.ofStore(storeOf(req).id).map(withLink) });
    }),
  );

  app.delete(
    '/api/stores/:storeId/delivery/places/:id',
    writeLimit,
    h((req, res) => {
      if (!courierPlacesModel.remove(storeOf(req).id, int(req.params.id) ?? 0)) throw new StoreError('Ese lugar no existe.');
      res.json({ ok: true });
    }),
  );

  // Assigns a batch to a courier (or to the best available one; queued when there is none).
  app.post(
    '/api/stores/:storeId/delivery/batches/assign',
    writeLimit,
    h(async (req, res) => {
      const store = storeOf(req);
      const ids = Array.isArray(req.body?.order_ids) ? (req.body.order_ids as unknown[]).map((v) => Number(v)) : [];
      const result = await assignBatch(store, ids, { courierId: int(req.body?.courier_id) ?? null });
      res.status(201).json({ assignment: assignmentView(result.assignment), queued: result.queued, notified: result.notified, courier: result.courier ? { id: result.courier.id, name: result.courier.name } : null });
    }),
  );

  app.get(
    '/api/stores/:storeId/delivery/assignments',
    h((req, res) => {
      const store = storeOf(req);
      const list = assignmentsModel.active(store.id).map(assignmentView);
      res.json({ assignments: list, queued: list.filter((a) => a.status === 'queued').length });
    }),
  );

  app.patch(
    '/api/stores/:storeId/delivery/assignments/:id',
    writeLimit,
    h(async (req, res) => {
      const store = storeOf(req);
      const id = int(req.params.id) ?? 0;
      const action = str(req.body?.action);
      if (action === 'cancel') {
        await cancelAssignment(store, id);
        return void res.json({ ok: true });
      }
      if (action === 'reassign') {
        const result = await reassignAssignment(store, id, int(req.body?.courier_id) ?? null);
        return void res.json({ assignment: assignmentView(result.assignment), queued: result.queued, notified: result.notified });
      }
      throw new StoreError('Acción no válida.');
    }),
  );

  // Manual nudge, e.g. after a courier connects from the panel.
  app.post(
    '/api/stores/:storeId/delivery/assignments/dispatch-queued',
    writeLimit,
    h(async (req, res) => {
      res.json({ offered: await dispatchQueued(storeOf(req).id) });
    }),
  );
}
