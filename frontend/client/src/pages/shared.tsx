// Shared page helpers for the SMART TAJIR React v2 pages.
//
// Everything here is a verbatim port of the HTML's builders where noted:
//  - Halo: halo() / voiceBars() (tajir-assistant) — the 76-path wobbly SVG.
//  - SaleRow / demoSaleRow / liveSaleRow: the HTML's saleTable() row shape,
//    normalised so demo rows and live API rows render through one table.
//  - SaleTable: saleTable() (short = dashboard, full = sales history).
//  - InvoiceModal: invoiceModal() (.receipt-modal).
//  - downloadCsv: csv() (UTF-8 BOM, CRLF, CSV-injection guard).
//  - settleDemoSaleInShop: the HTML's `settle` action (mark Paid, payment
//    forced to Cash, deduct from the customer balance, log the event).

import { useMemo } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type {
  ApiSale,
  AppEvent,
  Contact,
  Sale,
  ShopState,
  Store,
} from '../types';
import { toNum } from '../services/api';
import { dateAgo, dateKey, money, round } from '../utils/format';
import { DataTable, Pill } from '../components/DataTable';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';

// ---------------------------------------------------------------- brand mark
// Inline base64 SVG logo from the HTML's `brandMark` (tajir-assets). Two
// interlocking shapes, gradients #1184ff->#14e0fa->#6affed and
// #13b6ff->#5275ff->#a377ff. Same constant as MainLayout's BRAND_MARK.
export const BRAND_MARK =
  'data:image/svg+xml;base64,PHN2ZyB2aWV3Qm94PSIwIDAgNDIgNDIiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxkZWZzPgo8bGluZWFyR3JhZGllbnQgaWQ9ImEiIHgxPSI1IiB5MT0iMjkiIHgyPSIzMSIgeTI9IjMiIGdyYWRpZW50VW5pdHM9InVzZXJTcGFjZU9uVXNlIj48c3RvcCBzdG9wLWNvbG9yPSIjMTE4NGZmIi8+PHN0b3Agb2Zmc2V0PSIuNTYiIHN0b3AtY29sb3I9IiMxNGUwZmEiLz48c3RvcCBvZmZzZXQ9IjEiIHN0b3AtY29sb3I9IiM2YWZmZWQiLz48L2xpbmVhckdyYWRpZW50Pgo8bGluZWFyR3JhZGllbnQgaWQ9ImIiIHgxPSIzNSIgeTE9IjE0IiB4Mj0iMTEiIHkyPSI0MCIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiPjxzdG9wIHN0b3AtY29sb3I9IiMxM2I2ZmYiLz48c3RvcCBvZmZzZXQ9Ii41NSIgc3RvcC1jb2xvcj0iIzUyNzVmZiIvPjxzdG9wIG9mZnNldD0iMSIgc3RvcC1jb2xvcj0iI2EzNzdmZiIvPjwvbGluZWFyR3JhZGllbnQ+CjwvZGVmcz4KPHBhdGggZD0iTTM2LjggMi40SDE3LjNhNyA3IDAgMCAwLTUuNiAyLjhMMi44IDE3LjRjLTIuNiAzLjUtLjIgOC41IDQuMyA4LjVoOS42bDYuMy04LjVIMTIuOWw0LjgtNi41aDEyLjh6IiBmaWxsPSJ1cmwoI2EpIi8+CjxwYXRoIGQ9Ik01LjIgMzkuNmgxOS41YTcgNyAwIDAgMCA1LjYtMi44bDguOS0xMi4yYzIuNi0zLjUuMi04LjUtNC4zLTguNWgtOS42TDE5IDI0LjZoMTAuMWwtNC44IDYuNUgxMS41eiIgZmlsbD0idXJsKCNiKSIvPgo8L3N2Zz4K';

// ---------------------------------------------------------------------- halo
interface HaloPath {
  d: string;
  width: number;
  opacity: number;
}

/** The HTML's halo() filament math, verbatim: 76 concentric wobbly paths,
 *  240 segments each, in a 520x520 viewBox. */
function buildHaloPaths(): HaloPath[] {
  const paths: HaloPath[] = [];
  for (let i = 0; i < 76; i++) {
    const phase = (i / 76) * Math.PI * 2;
    let d = '';
    for (let n = 0; n <= 240; n++) {
      const a = (n * Math.PI) / 120;
      const b = phase + 3 * a;
      const r =
        168 + 32 * Math.sin(3 * a - 0.4) + 11 * Math.sin(a + 0.6) + 33 * Math.cos(b) + 9 * Math.cos(2 * b + 0.4);
      const x = r * Math.cos(a) + 18 * Math.sin(b);
      const y = r * Math.sin(a) + 14 * Math.cos(a + phase) + 9 * Math.sin(4 * a + phase);
      d += (n === 0 ? 'M' : 'L') + (260 + x).toFixed(1) + ' ' + (260 + y).toFixed(1);
    }
    paths.push({ d, width: i % 13 === 0 ? 1.25 : 0.64, opacity: 0.5 + 0.28 * Math.cos(phase) });
  }
  return paths;
}

const WAVE_BARS = [10, 22, 38, 56, 30, 65, 42, 24, 12];

/** halo() + voiceBars() from the HTML, cached (computed once per mount). */
export function Halo() {
  const paths = useMemo(buildHaloPaths, []);
  return (
    <div className="halo" aria-hidden="true">
      <svg viewBox="0 0 520 520">
        <defs>
          <linearGradient id="halo-color" x1=".1" x2=".86" y1=".14" y2=".91">
            <stop stopColor="#28fff4" />
            <stop offset=".29" stopColor="#16d9ff" />
            <stop offset=".55" stopColor="#4167ff" />
            <stop offset=".8" stopColor="#9955ff" />
            <stop offset="1" stopColor="#fb63f5" />
          </linearGradient>
          <filter id="halo-light" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="6" />
          </filter>
        </defs>
        <g id="filaments" fill="none">
          {paths.map((p, i) => (
            <path key={i} d={`${p.d} Z`} stroke="url(#halo-color)" strokeWidth={p.width} opacity={p.opacity} />
          ))}
        </g>
        <use href="#filaments" filter="url(#halo-light)" opacity=".85" />
      </svg>
      <span className="wave-bars">
        {WAVE_BARS.map((v, i) => (
          <i key={i} style={{ '--h': `${v}px`, '--delay': `${-(i * 0.3)}s` } as CSSProperties} />
        ))}
      </span>
    </div>
  );
}

// ------------------------------------------------------------------ bill row
/** costRow() from the HTML: one bill row (label + bold value). */
export function BillRow({
  k,
  v,
  className = '',
}: {
  k: ReactNode;
  v: ReactNode;
  className?: string;
}) {
  return (
    <div className={`bill-row ${className}`.trim()}>
      <span>{k}</span>
      <b>{v}</b>
    </div>
  );
}

/** panelHead() from the HTML (h2 scale heading inside a panel). */
export function PanelHead({ title, actions }: { title: ReactNode; actions?: ReactNode }) {
  return (
    <div className="panel-head">
      <div>
        <h2>{title}</h2>
      </div>
      <div className="actions">{actions}</div>
    </div>
  );
}

// ------------------------------------------------------------------ csv
/** csv() from the HTML: downloads Smart-Tajir-<name>.csv (UTF-8 BOM, CRLF,
 *  CSV-injection guard on values starting with = + @ -). */
export function downloadCsv(
  name: string,
  rows: (string | number | null | undefined)[][],
  notify: (msg: string) => void,
): void {
  const quote = (v: string | number | null | undefined): string =>
    '"' + String(v ?? '').replace(/^[=+@-]/, "'$&").replaceAll('"', '""') + '"';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(
    new Blob(['\uFEFF' + rows.map((r) => r.map(quote).join(',')).join('\r\n')], {
      type: 'text/csv;charset=utf-8',
    }),
  );
  a.download = `Smart-Tajir-${name}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  notify(`Exported ${name}.csv`);
}

// ------------------------------------------------------------- sale rows
export interface SaleLine {
  name: string;
  qty: number;
  price: number;
}

export interface SaleRow {
  key: string;
  invoiceLabel: string; // '#INV-10482' (demo) or 'R-AB12CD34' (live receipt)
  dateLabel: string; // '9 Dec'
  timeLabel: string; // '4:28 PM'
  dateTimeLabel: string; // '9 Dec 2026 · 4:28 PM'
  customer: string;
  payment: string;
  status: string; // 'Paid' | 'Pending' | 'Voided'
  total: number;
  tax: number;
  discount: number;
  items: SaleLine[];
  live: boolean;
  apiId?: string; // backend sale UUID (live rows)
  receiptNumber?: string;
  balanceDue?: number;
  demoId?: number; // demo sale id (demo rows)
  dayAgo: number; // days before today
  dateKeyStr: string; // 'YYYY-MM-DD' of the sale
}

/** paymentIcon() from the HTML. */
export function paymentIconName(m: string): string {
  return (
    ({ Card: 'CreditCard', Cash: 'Banknote', Wallet: 'Wallet', Credit: 'NotebookTabs' }) as Record<
      string,
      string
    >
  )[m] ?? 'ReceiptText';
}

/** Demo sale -> SaleRow (saleTable() row shape). */
export function demoSaleRow(s: Sale, customerName: (id: number) => string): SaleRow {
  return {
    key: `demo-${s.id}`,
    invoiceLabel: `#INV-${s.id}`,
    dateLabel: dateAgo(s.day),
    timeLabel: s.time,
    dateTimeLabel: `${dateAgo(s.day, { day: 'numeric', month: 'short', year: 'numeric' })} · ${s.time}`,
    customer: customerName(s.customer),
    payment: s.payment,
    status: s.status,
    total: s.total,
    tax: s.tax,
    discount: s.discount,
    items: s.items.map((it) => ({ name: it.name, qty: it.qty, price: it.price })),
    live: false,
    demoId: s.id,
    dayAgo: s.day,
    dateKeyStr: dateKey(s.day),
  };
}

/**
 * Live API sale -> SaleRow. The backend returns totals only: NO line items,
 * NO customer, NO payment method (API_INVENTORY.md §7) — those render as
 * '—' / an explanatory note in the invoice modal.
 */
export function liveSaleRow(s: ApiSale): SaleRow {
  const created = s.created_at ? new Date(s.created_at) : new Date();
  const dayAgo = Math.max(0, Math.floor((Date.now() - created.getTime()) / 86400000));
  const balanceDue = toNum(s.balance_due);
  const status =
    s.status === 'voided'
      ? 'Voided'
      : s.status === 'completed'
        ? balanceDue > 0
          ? 'Pending'
          : 'Paid'
        : 'Pending';
  return {
    key: `live-${s.id}`,
    invoiceLabel: s.receipt_number ?? `#${s.id.slice(0, 8).toUpperCase()}`,
    dateLabel: created.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }),
    timeLabel: created.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }),
    dateTimeLabel: `${created.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    })} · ${created.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`,
    customer: '—',
    payment: '—',
    status,
    total: toNum(s.total_amount),
    tax: toNum(s.tax_total),
    discount: toNum(s.discount_total),
    items: [],
    live: true,
    apiId: s.id,
    receiptNumber: s.receipt_number ?? undefined,
    balanceDue,
    dayAgo,
    dateKeyStr: created.toISOString().slice(0, 10),
  };
}

// ------------------------------------------------------------- sale table
/** saleTable() from the HTML (short = dashboard 5 cols, full = 7 cols). */
export function SaleTable({
  rows,
  short = false,
  onRowClick,
  currency,
}: {
  rows: SaleRow[];
  short?: boolean;
  onRowClick?: (row: SaleRow) => void;
  currency: string;
}) {
  const heads = short
    ? ['Invoice', 'Customer', 'Payment', 'Status', 'Amount']
    : ['Invoice', 'Date & time', 'Customer', 'Payment', 'Status', 'Amount', ''];
  return (
    <DataTable
      heads={heads}
      className={short ? 'recent-table' : 'sales-table'}
      noData="No sales in this period"
      rows={rows.map((r) => (
        <tr
          key={r.key}
          className="clickable"
          tabIndex={0}
          onClick={() => onRowClick?.(r)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onRowClick?.(r);
          }}
        >
          <td className="invoice">{r.invoiceLabel}</td>
          {short ? null : (
            <td>
              {r.dateLabel} <span className="muted">· {r.timeLabel}</span>
            </td>
          )}
          <td>{r.customer}</td>
          <td>
            {r.payment === '—' ? (
              <span className="inline muted">—</span>
            ) : (
              <span className="inline muted">
                <Icon name={paymentIconName(r.payment)} size={16} />
                {r.payment}
              </span>
            )}
          </td>
          <td>
            <Pill status={r.status} />
          </td>
          <td className="sum">{money(r.total, currency)}</td>
          {short ? null : (
            <td>
              <button
                type="button"
                className="icon-btn"
                title="Preview invoice"
                aria-label="Preview invoice"
                onClick={(e) => {
                  e.stopPropagation();
                  onRowClick?.(r);
                }}
              >
                <Icon name="Eye" size={18} />
              </button>
            </td>
          )}
        </tr>
      ))}
    />
  );
}

// ------------------------------------------------------------ invoice modal
/** invoiceModal() from the HTML (.receipt-modal). */
export function InvoiceModal({
  open,
  row,
  success = false,
  currency,
  storeName,
  storeAddress,
  banner,
  onClose,
  onSettle,
  settleBusy = false,
  settleError = null,
}: {
  open: boolean;
  row: SaleRow | null;
  success?: boolean;
  currency: string;
  storeName: string;
  storeAddress: string;
  /** Extra note line under the store header (e.g. live-sale / demo-receipt). */
  banner?: string;
  onClose: () => void;
  onSettle?: (row: SaleRow) => void;
  settleBusy?: boolean;
  settleError?: string | null;
}) {
  if (!open || !row) return null;
  const paid = row.status === 'Paid';
  const subtotal = round(row.total - row.tax + row.discount);
  return (
    <Modal
      open={open}
      title={success ? 'Sale completed' : `Invoice ${row.invoiceLabel}`}
      icon={success ? 'CircleCheck' : 'ReceiptText'}
      className="receipt-modal"
      onClose={onClose}
    >
      <div className="invoice-top">
        <div>
          <b>{storeName}</b>
          <p>{storeAddress}</p>
        </div>
        <Pill status={row.status} />
      </div>
      {banner ? <p className="note">{banner}</p> : null}
      <BillRow k="Invoice" v={row.invoiceLabel} />
      <BillRow k="Date" v={row.dateTimeLabel} />
      <BillRow k="Customer" v={row.customer} />
      <BillRow k="Payment" v={row.payment} />
      <div className="receipt-lines">
        {row.items.length ? (
          row.items.map((it, i) => (
            <BillRow key={i} k={`${it.name} × ${it.qty}`} v={money(it.qty * it.price, currency)} />
          ))
        ) : (
          <p className="note">Line items are not returned by the live API.</p>
        )}
      </div>
      <BillRow k="Subtotal" v={money(subtotal, currency)} />
      <BillRow k="Discount" v={`− ${money(row.discount, currency)}`} />
      <BillRow k="Tax" v={money(row.tax, currency)} />
      <BillRow k="Total" v={money(row.total, currency)} className="total" />
      {settleError ? (
        <div className="form-error" role="alert">
          {settleError}
        </div>
      ) : (
        <div className="form-error" />
      )}
      <div className="form-actions">
        <button type="button" className="btn" onClick={() => window.print()}>
          <Icon name="Printer" size={17} />
          Print invoice
        </button>
        {paid || !onSettle ? (
          <button type="button" className="btn primary" onClick={onClose}>
            <Icon name="Check" size={17} />
            {success ? 'Next sale' : 'Done'}
          </button>
        ) : (
          <button type="button" className="btn primary" disabled={settleBusy} onClick={() => onSettle(row)}>
            <Icon name="CircleCheck" size={17} />
            {settleBusy ? 'Recording…' : 'Mark as paid'}
          </button>
        )}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------- demo settle
export interface SettleShop {
  sales: Sale[];
  contacts: Contact[];
  events: AppEvent[];
  store: Store;
  setShop: (patch: Partial<ShopState>) => void;
}

/**
 * The HTML's `settle` action on a DEMO sale: mark Paid, force payment to
 * Cash, deduct the total from the customer balance (floored at 0), log the
 * event. Returns false when the sale is already Paid / not found.
 */
export function settleDemoSaleInShop(shop: SettleShop, saleId: number): boolean {
  const sale = shop.sales.find((s) => s.id === saleId);
  if (!sale || sale.status === 'Paid') return false;
  const sales = shop.sales.map((s) =>
    s.id === saleId ? { ...s, status: 'Paid' as const, payment: 'Cash' as const } : s,
  );
  const contacts = shop.contacts.map((c) =>
    c.id === sale.customer ? { ...c, balance: Math.max(0, round(c.balance - sale.total)) } : c,
  );
  const events: AppEvent[] = [
    {
      icon: 'CircleCheck',
      color: 'mint',
      title: 'Invoice paid',
      info: `#INV-${sale.id} · ${money(sale.total, shop.store.currency)}`,
      go: 'sales',
    },
    ...shop.events,
  ];
  shop.setShop({ sales, contacts, events, read: false });
  return true;
}
