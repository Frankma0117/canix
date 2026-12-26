import { db } from '../../database/connection.js';
import { nowLocal } from '../../shared/utils/datetime.js';
import type { StoreCustomerAddress } from '../../entities/index.js';

/** Saved delivery addresses of a store's customers. A customer can keep several (Casa, Oficina...). */

export interface AddressInput {
  label?: string | null;
  address?: string;
  reference?: string | null;
  lat?: number | null;
  lng?: number | null;
  isDefault?: boolean;
}

export const normText = (s: string): string =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9#\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export function validCoords(lat: unknown, lng: unknown): boolean {
  return typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);
}

const clean = (v: string | null | undefined, max: number): string | null => (v === undefined || v === null ? null : v.trim().slice(0, max) || null);

export const storeAddressesModel = {
  get(storeId: number, id: number): StoreCustomerAddress | undefined {
    return db.prepare('SELECT * FROM store_customer_addresses WHERE store_id = ? AND id = ?').get(storeId, id) as StoreCustomerAddress | undefined;
  },

  /** Most used first: the default one, then the latest used. */
  ofCustomer(customerId: number): StoreCustomerAddress[] {
    return db
      .prepare('SELECT * FROM store_customer_addresses WHERE customer_id = ? ORDER BY is_default DESC, COALESCE(last_used_at, created_at) DESC, id DESC')
      .all(customerId) as StoreCustomerAddress[];
  },

  ofStore(storeId: number): StoreCustomerAddress[] {
    return db.prepare('SELECT * FROM store_customer_addresses WHERE store_id = ? ORDER BY customer_id, id').all(storeId) as StoreCustomerAddress[];
  },

  withCoords(storeId: number): (StoreCustomerAddress & { customer_name: string | null })[] {
    return db
      .prepare(
        `SELECT a.*, c.name AS customer_name FROM store_customer_addresses a JOIN store_customers c ON c.id = a.customer_id
         WHERE a.store_id = ? AND a.lat IS NOT NULL AND a.lng IS NOT NULL`,
      )
      .all(storeId) as (StoreCustomerAddress & { customer_name: string | null })[];
  },

  remove(storeId: number, id: number): boolean {
    return db.prepare('DELETE FROM store_customer_addresses WHERE store_id = ? AND id = ?').run(storeId, id).changes > 0;
  },
};

function setDefault(customerId: number, id: number): void {
  db.prepare('UPDATE store_customer_addresses SET is_default = CASE WHEN id = ? THEN 1 ELSE 0 END WHERE customer_id = ?').run(id, customerId);
}

/** Creates an address of the customer (rejects bad pins). */
export function createAddress(storeId: number, customerId: number, input: AddressInput & { address: string }): StoreCustomerAddress {
  const address = clean(input.address, 200);
  if (!address) throw new Error('La dirección es obligatoria.');
  const hasPin = validCoords(input.lat, input.lng);
  const now = nowLocal();
  const first = !storeAddressesModel.ofCustomer(customerId).length;
  const id = Number(
    db
      .prepare('INSERT INTO store_customer_addresses (store_id, customer_id, label, address, reference, lat, lng, is_default, last_used_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)')
      .run(storeId, customerId, clean(input.label, 40), address, clean(input.reference, 200), hasPin ? input.lat : null, hasPin ? input.lng : null, now, now).lastInsertRowid,
  );
  if (input.isDefault || first) setDefault(customerId, id);
  return storeAddressesModel.get(storeId, id)!;
}

export function updateAddress(storeId: number, id: number, patch: AddressInput): StoreCustomerAddress | undefined {
  const current = storeAddressesModel.get(storeId, id);
  if (!current) return undefined;
  const address = patch.address === undefined ? current.address : clean(patch.address, 200);
  if (!address) throw new Error('La dirección es obligatoria.');
  let lat = current.lat;
  let lng = current.lng;
  if (patch.lat !== undefined || patch.lng !== undefined) {
    const nlat = patch.lat === undefined ? current.lat : patch.lat;
    const nlng = patch.lng === undefined ? current.lng : patch.lng;
    if (nlat === null && nlng === null) {
      lat = null;
      lng = null;
    } else if (validCoords(nlat, nlng)) {
      lat = nlat;
      lng = nlng;
    } else throw new Error('La ubicación no es válida.');
  }
  db.prepare('UPDATE store_customer_addresses SET label = ?, address = ?, reference = ?, lat = ?, lng = ? WHERE id = ?').run(
    patch.label === undefined ? current.label : clean(patch.label, 40),
    address,
    patch.reference === undefined ? current.reference : clean(patch.reference, 200),
    lat,
    lng,
    id,
  );
  if (patch.isDefault) setDefault(current.customer_id, id);
  return storeAddressesModel.get(storeId, id);
}

/**
 * The saved address that matches this text (same normalized address) or a new one. A pin sent now
 * is kept on it; an existing pin is never lost to a missing one.
 */
export function useAddress(storeId: number, customerId: number, input: { address: string; reference?: string | null; label?: string | null; lat?: number | null; lng?: number | null }): StoreCustomerAddress {
  const key = normText(input.address);
  const existing = storeAddressesModel.ofCustomer(customerId).find((a) => normText(a.address) === key);
  if (!existing) return createAddress(storeId, customerId, input);
  const now = nowLocal();
  const pin = validCoords(input.lat, input.lng);
  db.prepare('UPDATE store_customer_addresses SET last_used_at = ?, reference = COALESCE(?, reference), label = COALESCE(?, label), lat = ?, lng = ? WHERE id = ?').run(
    now,
    clean(input.reference, 200),
    clean(input.label, 40),
    pin ? input.lat : existing.lat,
    pin ? input.lng : existing.lng,
    existing.id,
  );
  return storeAddressesModel.get(storeId, existing.id)!;
}

/** Attaches a WhatsApp pin to a saved address. */
export function pinAddress(storeId: number, id: number, lat: number, lng: number): void {
  if (!validCoords(lat, lng)) throw new Error('La ubicación no es válida.');
  db.prepare('UPDATE store_customer_addresses SET lat = ?, lng = ? WHERE store_id = ? AND id = ?').run(lat, lng, storeId, id);
}

export function touchAddress(id: number | null): void {
  if (id) db.prepare('UPDATE store_customer_addresses SET last_used_at = ? WHERE id = ?').run(nowLocal(), id);
}

/** One line per saved address for the assistant ("¿la misma de siempre?"). */
export function savedAddressesText(customerId: number): string {
  return storeAddressesModel
    .ofCustomer(customerId)
    .slice(0, 4)
    .map((a) => `[id ${a.id}] ${a.label ? `${a.label}: ` : ''}${a.address}${a.reference ? ` (${a.reference})` : ''}${a.lat != null ? ' 📍' : ''}`)
    .join('\n');
}
