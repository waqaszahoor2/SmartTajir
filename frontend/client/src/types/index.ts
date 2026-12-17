// Shared TypeScript types for SMART TAJIR (React v2).
//
// Two layers live side by side:
//  - Demo types (Product, Contact, Sale, PurchaseOrder, ...) mirror the HTML's
//    `seed()` demo model exactly — used by the demo fallback in src/data/demo.ts
//    and src/hooks/useShop.tsx.
//  - API types (ApiProduct, ApiSale, ApiCustomer, ...) mirror the real FastAPI
//    responses in API_INVENTORY.md (Decimal money arrives as number OR string).

// ---------------------------------------------------------------- demo model
export type PriceTier = 'price' | 'trade'; // 'price' = retail, 'trade' = wholesale
export type Warehouse = 'qty' | 'back' | 'all'; // main branch / reserve / all
export type DiscountMode = '%' | 'flat';
export type PaymentMethod = 'Cash' | 'Card' | 'Wallet' | 'Credit';
export type SaleStatus = 'Paid' | 'Pending';
export type StockStatus = 'In stock' | 'Low stock' | 'Out of stock';
export type OrderStatus = 'Pending' | 'Confirmed' | 'In transit' | 'Received';
export type ContactKind = 'Customer' | 'Vendor';
export type RoleName = 'Owner' | 'Manager' | 'Accountant' | 'Employee';
// NOTE: the HTML seed uses role names Owner/Manager/Cashier in staff[] and
// Manager/Cashier/Stockist in db.roles. The BACKEND has only
// Owner/Manager/Accountant/Employee — there is NO Cashier role (see api.ts).
export type StaffRole = 'Owner' | 'Manager' | 'Cashier' | 'Stockist';

export interface Store {
  name: string;
  branch: string;
  address: string;
  currency: 'PKR' | 'USD' | 'GBP' | 'AED';
  tax: number; // sales tax %, applied after discounts (seed: 0)
  owner: string;
  email: string;
  phone: string;
}

export interface Product {
  id: number;
  sku: string;
  name: string;
  category: string;
  price: number; // retail
  trade: number; // wholesale
  cost: number; // unit cost
  qty: number; // main-branch stock
  back: number; // reserve-warehouse stock
  min: number; // reorder level
}

export interface Contact {
  id: number;
  name: string;
  kind: ContactKind;
  phone: string;
  email: string;
  points: number;
  balance: number;
  spent: number; // lifetime sales (customers) / purchases (vendors)
}

export interface SaleItem {
  id: number; // product id (demo snapshot)
  qty: number;
  name: string;
  price: number;
  cost: number;
  category: string;
}

export interface Sale {
  id: number; // invoice number, e.g. 10482 -> #INV-10482
  customer: number; // contact id, 0 = Walk-in
  payment: PaymentMethod;
  day: number; // days before "today" (0 = today)
  time: string; // display string, e.g. '4:28 PM'
  items: SaleItem[];
  total: number;
  tax: number;
  discount: number;
  status: SaleStatus;
  newSale?: boolean; // set by finishSale(); summary() adds these to dataSets
}

export interface PurchaseOrder {
  id: number; // e.g. 2086 -> #PO-2086
  vendor: number; // vendor contact id
  pid: number; // product id
  qty: number;
  due: number; // signed days relative to today (+ future, - past)
  status: OrderStatus;
  unit: number; // unit cost at order time
  name: string; // product name snapshot
}

export interface Staff {
  name: string;
  email: string;
  role: StaffRole;
}

export interface AppEvent {
  icon: string;
  color: string;
  title: string;
  info: string;
  go?: string;
}

export interface ChatMessage {
  q: string;
  a: string;
  action: string;
  label: string;
  val: string | number;
  method: 'text' | 'voice';
  /** Local/cloud command model understanding, when available. */
  intent?: string;
  confidence?: number;
  source?: 'local-model' | 'cloud' | 'rules';
  slots?: Record<string, string | number | undefined>;
  needsConfirmation?: boolean;
}

export interface HeldCart {
  cart: { id: number; qty: number }[];
  discount: number;
  discountMode: DiscountMode;
  customer: number;
  priceTier: PriceTier;
}

export interface ShopState {
  products: Product[];
  contacts: Contact[];
  sales: Sale[];
  orders: PurchaseOrder[];
  categories: string[];
  store: Store;
  staff: Staff[];
  events: AppEvent[];
  read: boolean;
  history: ChatMessage[];
  held: HeldCart[];
  cart: { id: number; qty: number }[];
  customer: number;
  discount: number;
  discountMode: DiscountMode;
  priceTier: PriceTier;
  roles: Record<'Manager' | 'Cashier' | 'Stockist', boolean[]>; // [sales, inventory, purchases, reports, staff]
}

export interface Settings {
  name: string;
  branch: string;
  address: string;
  currency: Store['currency'];
  tax: number;
  owner: string;
  email: string;
  phone: string;
}

// ------------------------------------------------------- real backend types
// Money: the backend returns Decimal as a JSON number on Pydantic-model
// endpoints and as a STRING on hand-built dict endpoints. Always normalise
// with `toNum()` in services/api.ts.
export type DecimalLike = number | string;

export interface ApiUser {
  id: string;
  username: string;
  status: 'active' | 'disabled';
  roles: string[];
}

export interface ApiCategory {
  id: string;
  name: string;
  parent_id: string | null;
  is_active: boolean;
}

export interface ApiProduct {
  id: string;
  category_id: string | null;
  sku: string;
  barcode: string | null;
  name: string;
  unit: string;
  selling_price: DecimalLike;
  cost_price: DecimalLike;
  tax_rate: DecimalLike;
  minimum_stock: DecimalLike;
  is_active: boolean;
}

export interface ApiInventoryBalance {
  product_id: string;
  name: string;
  sku: string;
  quantity: DecimalLike;
  minimum_stock: DecimalLike;
  low_stock: boolean;
}

export interface ApiStockMovement {
  id: string;
  product_id: string;
  quantity_delta: DecimalLike;
  movement_type: string;
  reason: string;
  reference_type: string | null;
  reference_id: string | null;
  actor_user_id: string;
  idempotency_key: string;
}

export interface ApiSale {
  id: string;
  status: 'draft' | 'completed' | 'voided';
  subtotal: DecimalLike;
  discount_total: DecimalLike;
  tax_total: DecimalLike;
  total_amount: DecimalLike;
  paid_amount: DecimalLike;
  balance_due: DecimalLike;
  receipt_number: string | null;
  created_at?: string;
}

export interface ApiPayment {
  id: string;
  method: string;
  status: 'pending' | 'completed' | 'failed' | 'refunded';
  amount: DecimalLike;
}

export interface ApiCustomer {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  is_active: boolean;
  created_at: string;
}

export interface ApiExpense {
  id: string;
  category: string;
  amount: DecimalLike;
  description: string | null;
  incurred_at: string;
  created_at: string;
}

export interface ApiSalesReport {
  revenue: DecimalLike;
  cost: DecimalLike;
  gross_profit: DecimalLike;
  expenses: DecimalLike;
  estimated_net_profit: DecimalLike;
  sale_count: number;
  profit_methodology?: string;
}

export interface ApiTopProduct {
  product_id: string;
  name: string;
  sku: string;
  quantity: DecimalLike;
  sales_value: DecimalLike;
}

export interface ApiStoreSettings {
  name: string;
  city: string;
  address: string;
  tax_rate: string; // e.g. "5%" — display-only; POS tax comes from product tax_rate
}

export interface ApiBackup {
  id: string;
  file_name: string;
  checksum_sha256: string;
  size_bytes: number;
  algorithm: string;
  drive_file_id: string | null;
  drive_uploaded_at: string | null;
  created_at: string;
}

export interface NlpEnvelope<T> {
  ok: boolean;
  data: T | null;
  error: { code: string; message: string } | null;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
}
