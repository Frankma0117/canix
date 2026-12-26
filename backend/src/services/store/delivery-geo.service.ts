import { storeAddressesModel, normText } from './store-addresses.service.js';
import type { Store } from '../../entities/index.js';

/**
 * Proximity helpers for deliveries. No external geocoding: distances come from pins customers
 * share on WhatsApp (lat/lng); without a pin, addresses are grouped by neighborhood/zone text.
 */

export const DEFAULT_RADIUS_KM = 1.5;

export interface GeoPoint {
  lat: number | null;
  lng: number | null;
  /** Normalized neighborhood/zone, see zoneKeyOf. */
  zone: string | null;
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** The store's delivery zones as normalized names (separated by commas, semicolons or lines). */
export function zonesOf(store: Pick<Store, 'delivery_zones'>): string[] {
  return (store.delivery_zones ?? '')
    .split(/[,;\n]+/)
    .map((z) => normText(z))
    .filter((z) => z.length >= 3);
}

const BARRIO = /\b(?:barrio|br|urbanizacion|urb|sector|conjunto|vereda)\.?\s+([a-z0-9][a-z0-9 ]{2,40}?)(?=\s*(?:[,.;#]|\bcalle\b|\bcarrera\b|\bcra\b|\bcl\b|\bavenida\b|\bav\b|\bapto\b|\btorre\b|\bcasa\b|$))/;

/**
 * Neighborhood of an address: a delivery zone named in it, else "barrio X" / "urbanización X" /
 * "sector X" / "conjunto X" written in the address or its reference. null when nothing is found.
 */
export function zoneKeyOf(store: Pick<Store, 'delivery_zones'>, ...texts: (string | null | undefined)[]): string | null {
  const text = normText(texts.filter(Boolean).join(' , '));
  if (!text) return null;
  for (const zone of zonesOf(store)) if (` ${text} `.includes(` ${zone} `)) return zone;
  const m = BARRIO.exec(text);
  return m ? m[1].trim() : null;
}

/** Distance in km between two points, or null when they can't be measured with pins. */
export function distanceKm(a: GeoPoint, b: GeoPoint): number | null {
  if (a.lat != null && a.lng != null && b.lat != null && b.lng != null) return haversineKm(a.lat, a.lng, b.lat, b.lng);
  return null;
}

/** Near = within the radius when both have pins; else the same neighborhood/zone. */
export function isNear(a: GeoPoint, b: GeoPoint, radiusKm = DEFAULT_RADIUS_KM): boolean {
  const d = distanceKm(a, b);
  if (d !== null) return d <= radiusKm;
  return !!a.zone && a.zone === b.zone;
}

/**
 * Groups points by proximity: a point joins the first group whose seed (first member) is near,
 * else it starts one. Simple and stable; fine for the handful of open orders of a business.
 */
export function groupByProximity<T extends GeoPoint>(items: T[], radiusKm = DEFAULT_RADIUS_KM): T[][] {
  const groups: T[][] = [];
  for (const item of items) {
    const group = groups.find((g) => isNear(g[0], item, radiusKm));
    if (group) group.push(item);
    else groups.push([item]);
  }
  return groups;
}

export interface NearbyAddress {
  id: number;
  customer_id: number;
  customer_name: string | null;
  label: string | null;
  address: string;
  reference: string | null;
  lat: number;
  lng: number;
  distance_km: number;
}

/** The `n` saved addresses with a pin that are closest to a point, nearest first. */
export function nearestAddresses(storeId: number, lat: number, lng: number, n = 5): NearbyAddress[] {
  return storeAddressesModel
    .withCoords(storeId)
    .map((a) => ({
      id: a.id,
      customer_id: a.customer_id,
      customer_name: a.customer_name,
      label: a.label,
      address: a.address,
      reference: a.reference,
      lat: a.lat as number,
      lng: a.lng as number,
      distance_km: Math.round(haversineKm(lat, lng, a.lat as number, a.lng as number) * 100) / 100,
    }))
    .sort((x, y) => x.distance_km - y.distance_km)
    .slice(0, Math.max(1, Math.min(50, n)));
}
