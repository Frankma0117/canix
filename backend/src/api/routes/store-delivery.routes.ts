import { type Express, type Request } from 'express';
import { h, int, str } from '../http-helpers.js';
import { storeCustomersModel, storesModel } from '../../models/store.model.js';
import { canManageStore } from '../../services/store/store-access.service.js';
import { StoreError, shipOrder } from '../../services/store/store-orders.service.js';
import { createAddress, storeAddressesModel, updateAddress, validCoords } from '../../services/store/store-addresses.service.js';
import { nearestAddresses } from '../../services/store/delivery-geo.service.js';
import { deliveryBatches, markOrderReady, settingsOf } from '../../services/store/delivery-batching.service.js';
import { assignmentsModel, idsOf } from '../../services/store/courier.service.js';
import { db } from '../../database/connection.js';
import type { Store } from '../../entities/index.js';

/**
 * Delivery management of a store: safe batching of orders, nearby addresses, saved addresses of
 * customers and the batching settings. Same access rules as the rest of /api/stores/:storeId
 * (permission store.manage is applied in store.routes.ts; a store that isn't yours doesn't exist).
 */

export function storeOf(req: Request): Store {
  const store = storesModel.get(Number(req.params.storeId));
  if (!store || !canManageStore(req.panelUser!, store.id)) throw new StoreError('Ese negocio no existe.');
  if (store.kind === 'services') throw new StoreError('Este negocio es de servicios: los domicilios son para negocios de ventas o de domicilios.');
  return store;
}

const num = (v: unknown): number | undefined => (v === undefined || v === null || v === '' ? undefined : Number.isFinite(Number(v)) ? Number(v) : undefined);

function pinOf(body: Record<string, unknown> | undefined): { lat?: number | null; lng?: number | null } {
  const lat = body?.lat === null ? null : num(body?.lat);
  const lng = body?.lng === null ? null : num(body?.lng);
  if (lat === undefined && lng === undefined) return {};
  if (lat === null && lng === null) return { lat, lng };
  if (typeof lat !== 'number' || typeof lng !== 'number' || !validCoords(lat, lng)) throw new StoreError('La ubicación no es válida: envía latitud y longitud.');
  return { lat, lng };
}

function settingsView(store: Store) {
  const s = settingsOf(store);
  return { batch_max_orders: s.maxOrders, batch_max_wait_min: s.maxWaitMin, avg_stop_min: s.avgStopMin, batch_radius_km: s.radiusKm, delivery_per_km: store.delivery_per_km ?? 0, delivery_zones: store.delivery_zones };
}

export function registerStoreDeliveryRoutes(app: Express): void {
  app.get(
    '/api/stores/:storeId/delivery/batches',
    h((req, res) => {
      const store = storeOf(req);
      const plan = deliveryBatches(store);
      // Orders already handed to a courier no longer wait on the board.
      const taken = new Set(assignmentsModel.active(store.id).flatMap(idsOf));
      const batches = plan.batches.map((b) => ({ ...b, stops: b.stops.filter((s) => !taken.has(s.id)) })).filter((b) => b.stops.length > 0);
      res.json({ plan: { ...plan, batches } });
    }),
  );

  // The order left the kitchen: its perishable clock starts now.
  app.post(
    '/api/stores/:storeId/delivery/orders/:orderId/ready',
    h((req, res) => {
      const store = storeOf(req);
      if (!markOrderReady(store.id, Number(req.params.orderId))) throw new StoreError('Ese pedido no está confirmado.');
      res.json({ ok: true });
    }),
  );

  // Dispatches a batch: for now it only marks its orders as shipped (the courier comes later).
  app.post(
    '/api/stores/:storeId/delivery/batches/dispatch',
    h(async (req, res) => {
      const store = storeOf(req);
      const ids = Array.isArray(req.body?.order_ids) ? [...new Set((req.body.order_ids as unknown[]).map((v) => Number(v)).filter((v) => Number.isInteger(v)))] : [];
      if (!ids.length || ids.length > 20) throw new StoreError('Elige los pedidos del lote.');
      const valid = new Set(
        (db.prepare(`SELECT id FROM store_orders WHERE store_id = ? AND status = 'confirmed' AND delivery_type = 'delivery' AND id IN (${ids.map(() => '?').join(',')})`).all(store.id, ...ids) as { id: number }[]).map((r) => r.id),
      );
      if (valid.size !== ids.length) throw new StoreError('Algún pedido del lote ya no está listo para despachar. Actualiza el tablero.');
      const withCourier = new Set(assignmentsModel.active(store.id).flatMap(idsOf));
      if (ids.some((id) => withCourier.has(id))) throw new StoreError('Algún pedido ya está asignado a un repartidor: reasígnalo o cancélalo desde "En ruta".');
      const done: number[] = [];
      for (const id of ids) {
        await shipOrder(store.id, id, req.panelUser?.id ?? null);
        done.push(id);
      }
      res.json({ ok: true, shipped: done });
    }),
  );

  app.get(
    '/api/stores/:storeId/delivery/nearby',
    h((req, res) => {
      const store = storeOf(req);
      const lat = num(req.query.lat);
      const lng = num(req.query.lng);
      if (lat === undefined || lng === undefined || !validCoords(lat, lng)) throw new StoreError('Envía lat y lng válidos.');
      res.json({ nearby: nearestAddresses(store.id, lat, lng, int(req.query.n) ?? 5) });
    }),
  );

  // ---------------------------------------------------------------- settings
  app.get(
    '/api/stores/:storeId/delivery/settings',
    h((req, res) => {
      res.json({ settings: settingsView(storeOf(req)) });
    }),
  );

  app.patch(
    '/api/stores/:storeId/delivery/settings',
    h((req, res) => {
      const store = storeOf(req);
      const b = req.body ?? {};
      const bounded = (v: unknown, min: number, max: number, name: string): number | undefined => {
        const n = num(v);
        if (v === undefined) return undefined;
        if (n === undefined || n < min || n > max) throw new StoreError(`${name} debe estar entre ${min} y ${max}.`);
        return n;
      };
      storesModel.update(store.id, {
        batch_max_orders: (() => { const n = bounded(b.batch_max_orders, 1, 20, 'El tope de pedidos por lote'); return n === undefined ? undefined : Math.trunc(n); })(),
        batch_max_wait_min: (() => { const n = bounded(b.batch_max_wait_min, 0, 240, 'La espera máxima'); return n === undefined ? undefined : Math.trunc(n); })(),
        avg_stop_min: (() => { const n = bounded(b.avg_stop_min, 1, 60, 'El tiempo por parada'); return n === undefined ? undefined : Math.trunc(n); })(),
        batch_radius_km: bounded(b.batch_radius_km, 0.1, 30, 'El radio'),
        delivery_per_km: (() => { const n = bounded(b.delivery_per_km, 0, 100000, 'El valor por km'); return n === undefined ? undefined : Math.round(n); })(),
        delivery_zones: b.delivery_zones === undefined ? undefined : str(b.delivery_zones, 1000) || null,
      });
      res.json({ settings: settingsView(storesModel.get(store.id)!) });
    }),
  );

  // ---------------------------------------------------------------- customer addresses
  app.get(
    '/api/stores/:storeId/customers/:customerId/addresses',
    h((req, res) => {
      const store = storeOf(req);
      if (!storeCustomersModel.get(store.id, Number(req.params.customerId))) throw new StoreError('Ese cliente no existe.');
      res.json({ addresses: storeAddressesModel.ofCustomer(Number(req.params.customerId)) });
    }),
  );

  app.post(
    '/api/stores/:storeId/customers/:customerId/addresses',
    h((req, res) => {
      const store = storeOf(req);
      const customer = storeCustomersModel.get(store.id, Number(req.params.customerId));
      if (!customer) throw new StoreError('Ese cliente no existe.');
      const address = str(req.body?.address, 200);
      if (!address) throw new StoreError('Escribe la dirección.');
      const pin = pinOf(req.body);
      const created = createAddress(store.id, customer.id, {
        address,
        label: str(req.body?.label, 40) || null,
        reference: str(req.body?.reference, 200) || null,
        lat: pin.lat,
        lng: pin.lng,
        isDefault: req.body?.is_default === true || req.body?.is_default === 1,
      });
      res.status(201).json({ address: created });
    }),
  );

  app.patch(
    '/api/stores/:storeId/addresses/:id',
    h((req, res) => {
      const store = storeOf(req);
      const pin = pinOf(req.body);
      if (req.body?.address !== undefined && !str(req.body.address, 200)) throw new StoreError('Escribe la dirección.');
      const updated = updateAddress(store.id, Number(req.params.id), {
        address: req.body?.address === undefined ? undefined : str(req.body.address, 200) || '',
        label: req.body?.label === undefined ? undefined : str(req.body.label, 40) || null,
        reference: req.body?.reference === undefined ? undefined : str(req.body.reference, 200) || null,
        lat: pin.lat,
        lng: pin.lng,
        isDefault: req.body?.is_default === true || req.body?.is_default === 1 ? true : undefined,
      });
      if (!updated) throw new StoreError('Esa dirección no existe.');
      res.json({ address: updated });
    }),
  );

  app.delete(
    '/api/stores/:storeId/addresses/:id',
    h((req, res) => {
      const store = storeOf(req);
      if (!storeAddressesModel.remove(store.id, Number(req.params.id))) throw new StoreError('Esa dirección no existe.');
      res.json({ ok: true });
    }),
  );
}
