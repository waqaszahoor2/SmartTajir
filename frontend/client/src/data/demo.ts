// ============================================================================
// DEMO DATA ONLY — NOT LIVE BACKEND DATA
// ============================================================================
// This file is a verbatim port of the HTML's `seed()` function
// (index.html, `tajir-data` block). Every record below is fictitious sample
// data for the City Mart demo store (owner Ahmed Khan, Gulberg Lahore).
// The real app must replace this with the API layer in src/services/api.ts
// (see API_INVENTORY.md). Never present these figures as real business data.
//
// The HTML stored this whole blob in localStorage key 'smartTajir.standalone.v1'
// and re-seeded silently on corrupt/empty storage. In React, this module is
// the initial state for useShop() demo mode; edits live in memory/session
// only and are NOT the source of truth.
// ============================================================================

import type {
  Contact,
  Product,
  PurchaseOrder,
  Sale,
  ShopState,
} from '../types';

export const BASE_CATEGORIES = [
  'Groceries',
  'Beverages',
  'Dairy',
  'Household',
  'Personal care',
] as const;

export const CAT_COLORS = ['cyan', 'violet', 'mint', 'gold', 'pink'] as const;

export const HUES: Record<string, string> = {
  cyan: '#24dcfc',
  violet: '#9771ff',
  mint: '#28e4aa',
  gold: '#ffb54c',
  pink: '#f473ba',
  red: '#ff7086',
  blue: '#5595ff',
};

// Seed rows are [name, categoryIndex, price, trade, cost, qty, back, min]
// mapped to {id, sku, name, category, price, trade, cost, qty, back, min}
// where id = i+1 and sku = 'ST-' + (1001+i). price = retail, trade = wholesale.
const PRODUCT_ROWS: [string, number, number, number, number, number, number, number][] = [
  ['Basmati Rice 5 kg', 0, 1650, 1490, 1320, 48, 52, 15],
  ['Tapal Danedar 190 g', 1, 590, 545, 465, 6, 12, 10],
  ['Milkpak Full Cream 1 L', 2, 320, 302, 260, 36, 48, 12],
  ['Surf Excel 1 kg', 3, 625, 580, 490, 22, 30, 8],
  ['Dalda Banaspati 1 kg', 0, 560, 520, 470, 19, 42, 8],
  ['Coca-Cola 1.5 L', 1, 210, 195, 160, 40, 50, 15],
  ['White Sugar 1 kg', 0, 170, 158, 145, 0, 25, 10],
  ['Lifebuoy Soap 115 g', 4, 135, 120, 98, 50, 36, 10],
  ['Prince Biscuits', 0, 60, 53, 42, 68, 45, 20],
  ['Nestlé Pure Life 500 ml', 1, 55, 50, 40, 85, 90, 20],
  ['Olpers Cream 200 ml', 2, 275, 260, 220, 4, 15, 8],
  ['Dettol Handwash 250 ml', 4, 385, 355, 305, 0, 10, 5],
  ['Sunlight Dishwash 500 ml', 3, 290, 260, 225, 28, 32, 8],
  ['National Salt 800 g', 0, 95, 88, 70, 24, 45, 6],
  ['Sufi Cooking Oil 1 L', 0, 620, 590, 520, 36, 12, 8],
  ['Everyday Milk Powder 400 g', 2, 1090, 1020, 900, 15, 20, 5],
  ['Dawn Bread Large', 0, 235, 210, 180, 22, 0, 6],
  ['Lipton Yellow Label 95 g', 1, 325, 310, 270, 8, 24, 6],
  ['Colgate Total 100 g', 4, 320, 295, 265, 16, 32, 6],
  ['Tissue Box 150 sheets', 3, 225, 210, 170, 11, 20, 4],
];

export const DEMO_PRODUCTS: Product[] = PRODUCT_ROWS.map(
  ([name, c, price, trade, cost, qty, back, min], i) => ({
    id: i + 1,
    sku: 'ST-' + (1001 + i),
    name,
    category: BASE_CATEGORIES[c],
    price,
    trade,
    cost,
    qty,
    back,
    min,
  }),
);

const CUSTOMER_NAMES = [
  'Ayesha Malik',
  'Usman Ali',
  'Fatima Ahmed',
  'Bilal Hassan',
  'Sara Khan',
  'Hassan Raza',
  'Zoya Siddiqui',
  'Omar Farooq',
  'Nida Nasir',
];
const VENDOR_NAMES = [
  'Metro Distributors',
  'Punjab Foods',
  'Fresh Valley Dairy',
  'United Traders',
  'Al Noor Supplies',
];
const CONTACT_POINTS = [1240, 920, 810, 705, 450, 390, 345, 320, 248];
const CONTACT_BALANCES = [0, 0, 3200, 0, 1450, 0, 0, 0, 590, 32500, 0, 18200, 0, 0];
const CONTACT_SPENT = [
  98400, 78500, 62600, 56000, 43500, 39450, 31600, 29600, 21400,
  345000, 291500, 267000, 196500, 167500,
];

export const DEMO_CONTACTS: Contact[] = [...CUSTOMER_NAMES, ...VENDOR_NAMES].map(
  (name, i) => ({
    id: i + 1,
    name,
    kind: i < CUSTOMER_NAMES.length ? 'Customer' : 'Vendor',
    phone: '+92 3' + (10 + i) + ' 555 ' + (1000 + 37 * i),
    email: name.toLowerCase().replaceAll(' ', '.') + '@example.com',
    points: i < 9 ? CONTACT_POINTS[i] : 0,
    balance: CONTACT_BALANCES[i],
    spent: CONTACT_SPENT[i],
  }),
);

// Seed rows are [customer, payment, day, time, [[productId, qty], ...]]
// mapped to {id: 10482-i, ..., items (snapshotted), total, tax: 0, discount: 0,
// status: payment === 'Credit' ? 'Pending' : 'Paid'}. day = days before today.
const SALE_ROWS: [number, string, number, string, [number, number][]][] = [
  [1, 'Card', 0, '4:28 PM', [[1, 2], [2, 1], [3, 2], [8, 2]]],
  [0, 'Cash', 0, '4:16 PM', [[4, 2], [7, 1]]],
  [2, 'Wallet', 0, '3:54 PM', [[5, 1], [3, 1], [6, 1]]],
  [3, 'Credit', 0, '3:20 PM', [[1, 1], [4, 2], [9, 5]]],
  [4, 'Cash', 0, '2:58 PM', [[3, 4], [10, 2]]],
  [5, 'Card', 0, '1:16 PM', [[2, 2], [8, 2]]],
  [6, 'Cash', 1, '5:15 PM', [[15, 2], [14, 1]]],
  [7, 'Card', 1, '4:12 PM', [[1, 1], [2, 2]]],
  [8, 'Wallet', 1, '3:30 PM', [[10, 20], [2, 1]]],
  [9, 'Credit', 2, '1:18 PM', [[2, 1]]],
  [1, 'Cash', 3, '8:32 PM', [[5, 2], [14, 2]]],
  [3, 'Card', 5, '6:22 PM', [[1, 1], [2, 1]]],
  [0, 'Cash', 6, '5:12 PM', [[3, 5], [4, 1]]],
  [2, 'Card', 10, '1:45 PM', [[6, 4], [11, 3]]],
  [3, 'Wallet', 15, '5:18 PM', [[8, 4], [4, 2]]],
  [5, 'Cash', 24, '4:38 PM', [[10, 6], [7, 2]]],
];

export const DEMO_SALES: Sale[] = SALE_ROWS.map(
  ([customer, payment, day, time, rows], i) => {
    const items = rows.map(([id, qty]) => {
      const p = DEMO_PRODUCTS[id - 1];
      return { id, qty, name: p.name, price: p.price, cost: p.cost, category: p.category };
    });
    return {
      id: 10482 - i,
      customer,
      payment: payment as Sale['payment'],
      day,
      time,
      items,
      total: items.reduce((a, p) => a + p.price * p.qty, 0),
      tax: 0,
      discount: 0,
      status: payment === 'Credit' ? 'Pending' : 'Paid',
    };
  },
);

// Seed rows are [vendor, productId, qty, due, status] mapped to
// {id: 2086-i, unit: product.cost, name: product.name}.
// due = signed days relative to today (+ future, - past/delivered).
const ORDER_ROWS: [number, number, number, number, string][] = [
  [10, 7, 200, 1, 'In transit'],
  [12, 3, 70, 2, 'Confirmed'],
  [11, 1, 25, 3, 'Pending'],
  [13, 4, 40, 5, 'Confirmed'],
  [14, 2, 100, -1, 'Received'],
  [12, 11, 60, -2, 'Received'],
  [10, 6, 125, -4, 'Received'],
];

export const DEMO_ORDERS: PurchaseOrder[] = ORDER_ROWS.map(
  ([vendor, pid, qty, due, status], i) => ({
    id: 2086 - i,
    vendor,
    pid,
    qty,
    due,
    status: status as PurchaseOrder['status'],
    unit: DEMO_PRODUCTS[pid - 1].cost,
    name: DEMO_PRODUCTS[pid - 1].name,
  }),
);

/** Full demo shop state — exact port of the HTML's `seed()` return value. */
export function seedDemoShop(): ShopState {
  return {
    products: DEMO_PRODUCTS.map((p) => ({ ...p })),
    contacts: DEMO_CONTACTS.map((c) => ({ ...c })),
    sales: DEMO_SALES.map((s) => ({ ...s, items: s.items.map((it) => ({ ...it })) })),
    orders: DEMO_ORDERS.map((o) => ({ ...o })),
    categories: [...BASE_CATEGORIES],
    store: {
      name: 'City Mart',
      branch: 'Main Branch',
      address: 'Gulberg, Lahore',
      currency: 'PKR',
      tax: 0,
      owner: 'Ahmed Khan',
      email: 'ahmed@citymart.example',
      phone: '+92 300 555 0162',
    },
    staff: [
      { name: 'Ahmed Khan', email: 'ahmed@citymart.example', role: 'Owner' },
      { name: 'Sana Iqbal', email: 'sana@citymart.example', role: 'Manager' },
      { name: 'Ali Haider', email: 'ali@citymart.example', role: 'Cashier' },
    ],
    events: [],
    read: false,
    history: [],
    held: [],
    cart: [],
    customer: 0,
    discount: 0,
    discountMode: '%',
    priceTier: 'price',
    // Display/edit-only permission matrix (NOT enforced anywhere in the HTML,
    // and NOT the backend RBAC matrix — see API_INVENTORY.md §2.5).
    // Order: [Process sales, Adjust inventory, Manage purchases, View reports, Manage staff]
    roles: {
      Manager: [true, true, true, true, false],
      Cashier: [true, false, false, false, false],
      Stockist: [false, true, true, false, false],
    },
  };
}

// ============================================================================
// DEMO / FICTIONAL REPORTING CONSTANTS — DO NOT PRESENT AS REAL DATA
// ============================================================================
// The HTML's `dataSets` (tajir-reports): hard-coded period totals that do NOT
// reconcile with the 16 seed sales (7-day revenue claims Rs 516,250 across
// 1,248 orders; the seed ledger totals ~Rs 30k). The conversion must replace
// these with GET /api/v1/reports/sales* (see services/api.ts reportsApi).
// Kept here ONLY so the dashboard/analytics pages can render the same demo
// figures the HTML showed, clearly labelled as demo.
// ============================================================================

export interface DemoDataSet {
  labels: string[];
  revenue: number[];
  profit: number[];
  orders: number;
  customers: number;
  change: [number, number, number, number]; // [revenue, profit, orders, customers] growth %
}

export const DEMO_DATA_SETS: Record<7 | 30 | 90, DemoDataSet> = {
  7: {
    labels: ['Dec 3', 'Dec 4', 'Dec 5', 'Dec 6', 'Dec 7', 'Dec 8', 'Dec 9'],
    revenue: [42800, 74600, 54400, 91600, 65250, 83500, 104100],
    profit: [15300, 32500, 23700, 43800, 28600, 42200, 51600],
    orders: 1248,
    customers: 864,
    change: [18.6, 12.4, 8.2, 5.3],
  },
  30: {
    labels: ['Nov 10', 'Nov 15', 'Nov 20', 'Nov 25', 'Nov 30', 'Dec 5', 'Dec 9'],
    revenue: [236500, 312500, 264000, 356000, 288500, 327200, 378600],
    profit: [85400, 123700, 102600, 152000, 89600, 128500, 145500],
    orders: 4915,
    customers: 1824,
    change: [14.2, 9.8, 11.3, 6.2],
  },
  90: {
    labels: ['Sep 11', 'Sep 26', 'Oct 11', 'Oct 26', 'Nov 10', 'Nov 25', 'Dec 9'],
    revenue: [650500, 835500, 718500, 873600, 908500, 1068000, 1112900],
    profit: [220600, 348000, 269000, 332500, 386400, 354600, 458500],
    orders: 14200,
    customers: 3231,
    change: [24.5, 16.4, 12.5, 10.3],
  },
};

export type DemoRange = 7 | 30 | 90;

export interface DemoSummary {
  set: DemoDataSet;
  /** Sum of this range's own revenue series. */
  rev: number;
  /** Sum of this range's own profit series. */
  net: number;
  /** This range's own order total. */
  orders: number;
  /** This range's own customer total. */
  customers: number;
}

/**
 * Single source of truth for a demo range's KPIs (v2.4). Revenue and net
 * profit are the SUMS of that range's own revenue/profit series, and
 * orders/customers are that range's own totals — so the four KPIs, the
 * chart series, and the totals always come from the same range and can
 * never be read from different ranges. The Dashboard and the Assistant
 * both derive their 7/30/90-day figures from this helper.
 *
 * Verified totals: 7 days Rs 516,250 / Rs 237,700 / 1,248 / 864;
 * 30 days Rs 2,163,300 / Rs 827,300 / 4,915 / 1,824;
 * 90 days Rs 6,167,500 / Rs 2,369,600 / 14,200 / 3,231.
 */
export function demoSummaryForRange(range: DemoRange): DemoSummary {
  const set = DEMO_DATA_SETS[range];
  return {
    set,
    rev: set.revenue.reduce((a, b) => a + b, 0),
    net: set.profit.reduce((a, b) => a + b, 0),
    orders: set.orders,
    customers: set.customers,
  };
}

/** DEMO/FICTIONAL: hard-coded category % splits used by catRing()/categoryDetails(). */
export const DEMO_CATEGORY_SPLITS: Record<7 | 30 | 90, number[]> = {
  7: [38, 24, 18, 12, 8],
  30: [34, 27, 16, 14, 9],
  90: [36, 22, 20, 13, 9],
};

/** DEMO/FICTIONAL: Analytics losses are synthetic ratios per label index. */
export const DEMO_LOSS_RATIOS = [0.041, 0.05, 0.036, 0.028, 0.046, 0.034, 0.026];

/** DEMO/FICTIONAL: KPI sparkline series (index 0-3), ported from spark(). */
export const DEMO_SPARK_SERIES: number[][] = [
  [36, 30, 32, 21, 23, 12, 16, 7, 10, 4],
  [37, 27, 30, 21, 15, 21, 12, 15, 5, 6],
  [17, 11, 22, 16, 27, 21, 32, 23, 35, 27, 39],
  [35, 31, 22, 25, 17, 20, 11, 16, 6, 3],
];

/** DEMO/FICTIONAL: the 4 default activity-feed entries (activities()). */
export const DEMO_DEFAULT_ACTIVITIES = [
  { icon: 'ReceiptText', color: 'cyan', title: 'Sale #INV-10482 completed', info: 'Rs 4,800 · 2 min ago', go: 'sales' },
  { icon: 'TriangleAlert', color: 'gold', title: 'Tapal Danedar 190 g is low on stock', info: '6 left · Reorder level 10', go: 'inventory' },
  { icon: 'PackageCheck', color: 'mint', title: 'Order #PO-2082 received', info: 'Tapal Danedar 190 g · 100 units', go: 'purchases' },
  { icon: 'UserPlus', color: 'violet', title: 'New customer Nida Nasir', info: 'Joined the loyalty program', go: 'contacts' },
];

/** DEMO/FICTIONAL: assistant starter prompts (not persisted). */
export const DEMO_ASSISTANT_STARTERS = [
  'What is my profit this week?',
  'Which items need restocking?',
  'Show pending deliveries',
];

/** DEMO/FICTIONAL: assistant intro suggestion chips. */
export const DEMO_ASSISTANT_SUGGESTIONS = [
  'Weekly sales',
  'Low stock',
  'Unpaid invoices',
  'Revenue vs profit',
  // Roman Urdu + Urdu-script examples, so users can discover that the
  // assistant understands all three languages (voice.ts reply()).
  'Aaj ki sale batao',
  'Kam stock dikhao',
  'آج کی سیل بتاؤ',
  'کم اسٹاک دکھاؤ',
];
