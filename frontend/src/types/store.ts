/** Order-taking assistant ("Pedidos") - shapes returned by /api/stores (see backend store.routes.ts). */

export interface StoreConnection {
  connection: string;
  connected: boolean;
  hasQr: boolean;
  banSuspected: boolean;
  linked: boolean;
  phone: string | null;
}

/** 'sales' = productos y pedidos; 'services' = servicios y citas; 'delivery' = empresa de domicilios (aliados + repartidores). Son negocios distintos. */
export type StoreKind = 'sales' | 'services' | 'delivery';

export interface Store {
  id: number;
  name: string;
  kind: StoreKind;
  appointmentsToday: number;
  servicesCount: number;
  staffCount: number;
  partners: number;
  business_type: string | null;
  description: string | null;
  instructions: string | null;
  assistant_name: string | null;
  welcome_message: string | null;
  hours_text: string | null;
  address: string | null;
  payment_info: string | null;
  /** JSON: [{bank, holder, number}]. */
  payment_accounts?: string | null;
  approve_emoji?: string;
  reject_emoji?: string;
  courier_accept_emoji?: string;
  courier_reject_emoji?: string;
  pendingReceipts?: number;
  accepts_transfer: number;
  accepts_cash: number;
  allows_pickup: number;
  delivery_fee: number;
  /** Extra por km (empresas de domicilios): del aliado más lejano al cliente. */
  delivery_per_km?: number;
  free_delivery_from: number | null;
  min_order: number;
  delivery_zones: string | null;
  bot_enabled: number;
  active: number;
  is_demo: number;
  demo_world_id?: number | null;
  connection: StoreConnection;
  pendingOrders: number;
  humanChats: number;
  products: number;
  /** Public link of the menu (carta); null for services businesses. */
  menu_url: string | null;
}

export const FLAVOR_KEYS = ['sweet', 'sour', 'salty', 'spicy', 'bitter', 'umami'] as const;
export type FlavorKey = (typeof FLAVOR_KEYS)[number];

export interface StoresResponse {
  stores: Store[];
  canCreate: boolean;
  /** False when the server has no vision provider: receipts are attached but not read. */
  proofReading: boolean;
}

export interface StoreCategory {
  id: number;
  name: string;
  position: number;
}

export interface StoreProduct {
  id: number;
  category_id: number | null;
  partner_id?: number | null;
  name: string;
  description: string | null;
  details: string | null;
  price: number;
  current_price: number;
  promo_title: string | null;
  image_url: string | null;
  available: number;
  featured: number;
  /** JSON {sweet,sour,salty,spicy,bitter,umami}, each 0-5. */
  flavor_profile: string | null;
  flavor_notes: string | null;
  ingredients: string | null;
  allergens: string | null;
  shelf_life_min: number | null;
  needs_cold: number;
  image_ai: number;
}

export interface StorePromotion {
  id: number;
  title: string;
  description: string | null;
  product_id: number | null;
  product_name: string | null;
  product_price: number | null;
  promo_price: number | null;
  weekdays: number[] | null;
  start_date: string | null;
  end_date: string | null;
  active: number;
  applies_today: boolean;
  /** The promotion's own banner, or the linked product's photo when it has none. */
  image_url: string | null;
  own_image: boolean;
}

export interface CatalogResponse {
  categories: StoreCategory[];
  products: StoreProduct[];
  promotions: StorePromotion[];
}

export type OrderStatus = 'pending' | 'confirmed' | 'shipped' | 'delivered' | 'rejected' | 'cancelled';
export type PaymentStatus = 'pending' | 'proof_received' | 'verified' | 'rejected' | 'on_delivery';

export interface OrderItem {
  id: number;
  name: string;
  unit_price: number;
  list_price: number;
  quantity: number;
  notes: string | null;
}

export interface ProofReading {
  isProof: boolean;
  amount: number | null;
  bank: string | null;
  reference: string | null;
  date: string | null;
  payer: string | null;
  recipient: string | null;
  seen: string | null;
  amountMatches: boolean | null;
}

export interface Partner {
  id: number;
  name: string;
  phone: string | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
  prep_time_min: number;
  active: number;
  commission_pct: number | null;
}

export interface Pickup {
  id: number;
  order_id: number;
  partner_id: number;
  status: 'pending' | 'ready' | 'picked_up';
  ready_at: string | null;
  picked_up_at: string | null;
  partner_name: string;
  partner_address: string | null;
}

export interface Order {
  id: number;
  label: string;
  status: OrderStatus;
  subtotal: number;
  delivery_fee: number;
  total: number;
  /** Recogidas por aliado (solo empresas de domicilios). */
  pickups?: Pickup[];
  delivery_type: 'delivery' | 'pickup' | null;
  recipient_name: string | null;
  phone: string | null;
  address: string | null;
  address_reference: string | null;
  notes: string | null;
  payment_method: 'transfer' | 'cash' | null;
  payment_status: PaymentStatus;
  status_reason: string | null;
  placed_at: string | null;
  confirmed_at: string | null;
  shipped_at: string | null;
  delivered_at: string | null;
  customer_id: number;
  customer_name: string | null;
  customer_phone: string | null;
  is_simulator: number;
  item_count: number;
  items: OrderItem[];
}

export interface OrderDetail extends Order {
  proof: ProofReading | null;
  proof_url: string | null;
  events: { id: number; event: string; note: string | null; actor_name: string | null; created_at: string }[];
}

export interface OrdersResponse {
  orders: Order[];
  counts: Partial<Record<OrderStatus, number>>;
}

export interface StoreSummary {
  counts: Partial<Record<OrderStatus, number>>;
  today: { orders: number; total: number };
  week: { orders: number; total: number };
  humanChats: number;
  unreadChats: number;
}

export interface Conversation {
  id: number;
  name: string | null;
  phone: string | null;
  jid: string;
  mode: 'bot' | 'human';
  handoff_reason: string | null;
  unread: number;
  last_message_at: string | null;
  last_message_preview: string | null;
  address: string | null;
  open_orders: number;
}

export interface ChatMessage {
  id: number;
  role: 'customer' | 'bot' | 'agent' | 'system';
  kind: 'text' | 'image';
  body: string;
  media_url: string | null;
  internal: number;
  created_at: string;
}

export interface ThreadResponse {
  customer: Conversation | null;
  /** The assistant is working on an answer in this chat. */
  typing: boolean;
  messages: ChatMessage[];
  orders: { id: number; label: string; status: OrderStatus; total: number; placed_at: string | null }[];
}

export interface StoreMember {
  id: number;
  name: string | null;
  phone: string;
  role: 'admin' | 'user';
  notify: boolean;
  hasPassword: boolean;
}


// ---- Citas (negocios de servicios)
export interface BookingService {
  id: number;
  name: string;
  description: string | null;
  price: number;
  duration_min: number;
}
export interface StaffHour {
  weekday: number;
  start_time: string;
  end_time: string;
}
export interface StaffMember {
  id: number;
  name: string;
  specialty: string | null;
  active: number;
  hours: StaffHour[];
  service_ids: number[];
}
export interface BookingAppointment {
  id: number;
  start_at: string;
  end_at: string;
  status: 'confirmed' | 'cancelled' | 'completed' | 'no_show';
  notes: string | null;
  service_name: string;
  staff_name: string;
  customer_name: string | null;
  customer_phone: string | null;
}
export interface KnowledgeEntry {
  id: number;
  title: string;
  content: string;
}

export interface ReceiptFlag {
  code: string;
  severity: 'info' | 'warn' | 'block';
  text: string;
}

export interface Receipt {
  id: number;
  order_id: number;
  order_label: string;
  customer_name: string | null;
  expected_total: number | null;
  image_url: string | null;
  bank: string | null;
  bank_label: string | null;
  amount: number | null;
  reference: string | null;
  payer_name: string | null;
  payer_hint: string | null;
  receiver_name: string | null;
  receiver_hint: string | null;
  paid_at: string | null;
  confidence: number | null;
  flags: ReceiptFlag[];
  verdict: 'ok' | 'revisar' | 'sospechoso';
  status: 'pending' | 'approved' | 'rejected';
  decided_by: string | null;
  decided_at: string | null;
  created_at: string;
}

export interface ReceiptsResponse {
  receipts: Receipt[];
  pending: number;
  monthlyCap: number;
  remaining: number;
}

export interface NotificationSetting {
  event: string;
  label: string;
  when: string;
  enabled: boolean;
  body: string;
  defaultBody: string;
  custom: boolean;
  delayMin: number | null;
}

export interface NotificationsResponse {
  events: NotificationSetting[];
  variables: { key: string; label: string; example: string }[];
}
