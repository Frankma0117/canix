export type PerishClass = 'cold' | 'short' | 'normal';

export interface DeliveryAlert {
  orderId: number;
  level: 'red' | 'amber';
  message: string;
}

export interface BatchStop {
  id: number;
  stop: number;
  number: number | null;
  customerName: string | null;
  address: string | null;
  reference: string | null;
  total: number;
  items: string;
  cold: boolean;
  shelfMin: number | null;
  remainingMin: number | null;
  fromPrevKm: number | null;
  perishClass: PerishClass;
}

export interface DeliveryBatch {
  key: string;
  stops: BatchStop[];
  perishClass: PerishClass;
  routeMin: number;
  maxHoldMin: number | null;
  expiresAt: string | null;
  dispatchInMin: number;
  dispatchNow: boolean;
  why: string;
  excluded: { orderId: number; number: number | null; reason: string }[];
  alerts: DeliveryAlert[];
  /** Aliados a visitar antes de entregar (empresas de domicilios). */
  pickupStops?: { partnerId: number; partnerName: string; address: string | null; orderIds: number[]; allReady: boolean; readyAt: string | null }[];
}

export interface BatchPlan {
  now: string;
  batches: DeliveryBatch[];
  blocked: { orderId: number; number: number | null; reason: string }[];
  alerts: DeliveryAlert[];
}

export interface DeliverySettingsForm {
  batch_max_orders: number;
  batch_max_wait_min: number;
  avg_stop_min: number;
  batch_radius_km: number;
  delivery_zones: string | null;
  delivery_per_km?: number;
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

export type CourierStatus = 'offline' | 'available' | 'busy';

export interface Courier {
  id: number;
  name: string;
  phone: string;
  active: number;
  status: CourierStatus;
  vehicle: string | null;
  load: number;
  places: number;
}

export interface CourierPlace {
  id: number;
  courier_id: number;
  courier_name?: string;
  label: string;
  lat: number;
  lng: number;
  address: string | null;
  note: string | null;
  link: string;
}

export type AssignmentStatus = 'queued' | 'assigned' | 'accepted' | 'picked_up' | 'delivering' | 'done' | 'cancelled';

export interface AssignmentStop {
  orderId: number;
  label: string;
  customerName: string | null;
  address: string | null;
  status: string;
  cashDue: number;
  pickups?: { partner: string; address: string | null; status: string; ready_at: string | null }[];
}

export interface Assignment {
  id: number;
  status: AssignmentStatus;
  courier: { id: number; name: string; phone: string; status: CourierStatus } | null;
  assigned_at: string;
  accepted_at: string | null;
  picked_up_at: string | null;
  declined_by: string[];
  unreached: boolean;
  stops: AssignmentStop[];
}
