// PosPage — posView() / getCart() / cartPanel() / payModal() /
// finishSale() / invoiceModal() from the HTML, verbatim in structure and
// copy, plus the "Scanner Offline" pill + Scan button from the brief.
//
// CHECKOUT — two paths, never confused:
//  - LIVE: when the backend is reachable (health probe on mount) and every
//    cart product has a live catalogue record (matched by SKU, which is
//    unique), the sale is POSTed to /api/v1/pos/sales with a fresh
//    idempotency_key and the payment in the same call (Credit = no payment,
//    balance due). The invoice then shows the live receipt number.
//  - DEMO: backend unreachable, a product missing from the live catalogue,
//    or the live POST failing (401/403/409/422/network) — the sale is
//    completed locally exactly like the HTML's finishSale() (stock
//    decremented, customer spent/points/balance updated, sale unshifted
//    with newSale: true) and the invoice is clearly labelled a DEMO receipt.
//    A failed live attempt NEVER claims a live sale succeeded.
//    v2.6: when a real session is active, the DEMO path is DISABLED — a
//    failed live sale is not completed locally at all, and the pay dialog
//    stays open with the error. Demo receipts are demo-mode only.
// The local demo ledger is updated in both paths (it is the UI's ledger);
// the live backend is the system of record only when its POST succeeds.

import { useEffect, useMemo, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useShop } from '../hooks/useShop';
import type { CartTotals } from '../hooks/useShop';
import { useToast } from '../hooks/useToast';
import type { Contact, PaymentMethod, PriceTier, Product, Sale } from '../types';
import {
  ApiError,
  catalogApi,
  customersApi,
  healthApi,
  newIdempotencyKey,
  posApi,
  toNum,
} from '../services/api';
import type { ApiSale } from '../types';
import { formatTime, money, num, round } from '../utils/format';
import { Icon } from '../components/Icon';
import { categoryColor, Dot, EmptyState } from '../components/DataTable';
import { Modal } from '../components/Modal';
import {
  BillRow,
  InvoiceModal,
  PanelHead,
  demoSaleRow,
  paymentIconName,
  settleDemoSaleInShop,
  type SaleRow,
} from './shared';

const PAY_METHODS: PaymentMethod[] = ['Cash', 'Card', 'Wallet', 'Credit'];

interface InvoiceState {
  row: SaleRow;
  success: boolean;
  live: boolean;
  apiId?: string;
  balanceDue?: number;
  note?: string;
}

export function PosPage() {
  const shop = useShop();
  const { notify } = useToast();
  const currency = shop.store.currency;
  // v2.6: a signed-in user never gets a demo receipt — a failed live sale
  // is not completed locally, and a failed live customer create is not
  // saved locally either.
  const signedIn = shop.signedIn;

  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('All');
  const [heldOpen, setHeldOpen] = useState(false);
  const [newCustomerOpen, setNewCustomerOpen] = useState(false);
  const [payMethod, setPayMethod] = useState<PaymentMethod | null>(null);
  const [received, setReceived] = useState('');
  const [payError, setPayError] = useState<string | null>(null);
  const [payBusy, setPayBusy] = useState(false);
  const [invoice, setInvoice] = useState<InvoiceState | null>(null);
  const [settleBusy, setSettleBusy] = useState(false);
  const [settleError, setSettleError] = useState<string | null>(null);
  const [reachable, setReachable] = useState<boolean | null>(null);
  const [skuMap, setSkuMap] = useState<Map<string, string>>(new Map());

  // New-customer form state.
  const [ncName, setNcName] = useState('');
  const [ncPhone, setNcPhone] = useState('');
  const [ncEmail, setNcEmail] = useState('');
  const [ncBalance, setNcBalance] = useState('');
  const [ncError, setNcError] = useState<string | null>(null);
  const [ncBusy, setNcBusy] = useState(false);

  useEffect(() => {
    document.title = 'Point of Sale · SMART TAJIR';
  }, []);

  // Backend reachability probe (no-auth health check) + SKU -> live
  // product-UUID map for the sale POST. The demo shop keeps numeric ids;
  // the API needs UUIDs, and SKU is the stable unique key.
  useEffect(() => {
    let cancelled = false;
    healthApi
      .check()
      .then(() => {
        if (cancelled) return;
        setReachable(true);
        catalogApi
          .listProducts({ page_size: 100 })
          .then((page) => {
            if (!cancelled) setSkuMap(new Map(page.items.map((p) => [p.sku, p.id])));
          })
          .catch(() => undefined);
      })
      .catch(() => {
        if (!cancelled) setReachable(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // The HTML's editCart() clears the discount when the cart empties.
  useEffect(() => {
    if (shop.cartLines.length === 0 && shop.discount !== 0) {
      shop.setCartDiscount(0, shop.discountMode);
    }
  }, [shop.cartLines.length, shop.discount, shop.discountMode]);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    return shop.products.filter(
      (p) =>
        (category === 'All' || p.category === category) &&
        (!q || `${p.name} ${p.sku}`.toLowerCase().includes(q)),
    );
  }, [shop.products, query, category]);

  const totalItems = shop.cartLines.reduce((n, l) => n + l.qty, 0);
  const any = shop.cartLines.length > 0;
  const nextInvoiceId = (shop.sales[0]?.id ?? 10000) + 1;

  // --- cart actions (HTML editCart / clearCart) ---------------------------
  function addProduct(p: Product) {
    const inCart = shop.cart.find((l) => l.id === p.id)?.qty ?? 0;
    if (inCart >= p.qty) {
      notify('No more stock available');
      return;
    }
    shop.addToCart(p.id);
  }

  function changeQty(productId: number, delta: number) {
    if (delta > 0) {
      const line = shop.cartLines.find((l) => l.product.id === productId);
      if (line && line.qty >= line.product.qty) {
        notify('No more stock available');
        return;
      }
    }
    shop.changeCartQty(productId, delta);
  }

  // HTML updateDiscount(): clamp <=100 for %, <=subtotal for flat.
  function onDiscountInput(e: ChangeEvent<HTMLInputElement>) {
    const raw = Number(e.target.value);
    const v =
      shop.discountMode === '%'
        ? Math.min(100, Math.max(0, Number.isFinite(raw) ? raw : 0))
        : Math.min(shop.cartTotals.subtotal, Math.max(0, Number.isFinite(raw) ? raw : 0));
    if (raw !== v) e.target.value = String(v);
    shop.setCartDiscount(round(v), shop.discountMode);
  }

  function openPay(method: PaymentMethod) {
    if (!shop.cartLines.length) return;
    if (shop.cartLines.some((l) => l.qty > l.product.qty)) {
      notify('Check stock before completing this sale.');
      return;
    }
    if (method === 'Credit' && !shop.customer) {
      notify('Select a customer before selling on credit.');
      return;
    }
    setReceived(String(shop.cartTotals.total));
    setPayError(null);
    setPayMethod(method);
  }

  // --- local finishSale() (HTML, verbatim logic) --------------------------
  function applyLocalSale(
    method: PaymentMethod,
    totals: CartTotals,
    lines: typeof shop.cartLines,
  ): Sale {
    const id = (shop.sales[0]?.id ?? 10000) + 1;
    const sale: Sale = {
      id,
      customer: shop.customer,
      payment: method,
      day: 0,
      time: formatTime(new Date()),
      items: lines.map((l) => ({
        id: l.product.id,
        qty: l.qty,
        name: l.product.name,
        price: l.price,
        cost: l.product.cost,
        category: l.product.category,
      })),
      total: totals.total,
      tax: totals.tax,
      discount: totals.discount,
      status: method === 'Credit' ? 'Pending' : 'Paid',
      newSale: true,
    };
    const products = shop.products.map((p) => {
      const line = lines.find((l) => l.product.id === p.id);
      return line ? { ...p, qty: p.qty - line.qty } : p;
    });
    const contacts =
      shop.customer === 0
        ? shop.contacts
        : shop.contacts.map((c) => {
            if (c.id !== shop.customer) return c;
            const next = {
              ...c,
              spent: round(c.spent + totals.total),
              points: c.points + Math.floor(totals.total / 100),
            };
            if (sale.status === 'Pending') next.balance = round(c.balance + totals.total);
            return next;
          });
    const events = [
      {
        icon: 'ShoppingCart',
        color: 'mint',
        title: 'Sale completed',
        info: `#INV-${id} · ${money(totals.total, currency)}`,
        go: 'sales',
      },
      ...shop.events,
    ];
    shop.setShop({
      products,
      contacts,
      sales: [sale, ...shop.sales],
      events,
      read: false,
      cart: [],
      discount: 0,
      discountMode: '%',
      customer: 0,
    });
    return sale;
  }

  async function submitPay(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!payMethod) return;
    const totals = shop.cartTotals;
    const lines = shop.cartLines;
    if (!lines.length) {
      setPayError('The cart is empty.');
      return;
    }
    if (lines.some((l) => l.qty > l.product.qty)) {
      setPayError('Review the available stock first.');
      return;
    }
    if (payMethod === 'Cash') {
      const recv = Number(received);
      if (!Number.isFinite(recv) || recv < totals.total) {
        setPayError('Cash received must be at least the amount due.');
        return;
      }
    }
    if (payMethod === 'Credit' && !shop.customer) {
      setPayError('Select a customer before selling on credit.');
      return;
    }
    setPayBusy(true);
    setPayError(null);
    try {
      let liveSale: ApiSale | null = null;
      let liveError: string | null = null;
      if (reachable) {
        const apiItems: { product_id: string; quantity: number; discount_amount: number }[] = [];
        let missing = false;
        for (const l of lines) {
          const pid = skuMap.get(l.product.sku);
          if (!pid) {
            missing = true;
            break;
          }
          apiItems.push({ product_id: pid, quantity: l.qty, discount_amount: 0 });
        }
        if (missing) {
          liveError = signedIn
            ? 'Some products have no live catalogue record — the sale was not recorded.'
            : 'Some products have no live catalogue record — saved locally as a demo receipt.';
        } else {
          try {
            let customer_id: string | undefined;
            if (shop.customer) {
              const c = shop.contactById(shop.customer);
              if (c) {
                const found = await customersApi.list({ q: c.name, page_size: 5 });
                customer_id = found.items.find((x) => x.name === c.name)?.id;
              }
            }
            // Backend payment methods: cash | card | bank | e-wallet |
            // mobile. Wallet maps to e-wallet; Credit takes no payment.
            const methodMap: Record<Exclude<PaymentMethod, 'Credit'>, 'cash' | 'card' | 'e-wallet'> = {
              Cash: 'cash',
              Card: 'card',
              Wallet: 'e-wallet',
            };
            const payments =
              payMethod === 'Credit'
                ? []
                : [
                    {
                      method: methodMap[payMethod],
                      amount: totals.total,
                      idempotency_key: newIdempotencyKey(),
                    },
                  ];
            liveSale = await posApi.createSale({
              customer_id,
              items: apiItems,
              discount_amount: totals.discount,
              idempotency_key: newIdempotencyKey(),
              payments,
            });
          } catch (err) {
            liveError = err instanceof ApiError ? err.message : 'Live sale failed.';
          }
        }
      }
      // v2.6: signed in, a failed live sale is NOT completed locally — a
      // demo receipt is not the user's sale. Keep the pay dialog open
      // with the error so the user can retry or cancel.
      if (signedIn && !liveSale) {
        setPayError(
          liveError ?? 'Could not record the sale — the backend is unreachable. Your sale was not saved.',
        );
        return;
      }
      const sale = applyLocalSale(payMethod, totals, lines);
      const row = demoSaleRow(sale, (id) => shop.contactById(id)?.name ?? 'Walk-in customer');
      if (liveSale) {
        const balanceDue = toNum(liveSale.balance_due);
        row.invoiceLabel = liveSale.receipt_number ?? row.invoiceLabel;
        row.live = true;
        row.apiId = liveSale.id;
        row.receiptNumber = liveSale.receipt_number ?? undefined;
        row.balanceDue = balanceDue;
        row.status =
          liveSale.status === 'completed' ? (balanceDue > 0 ? 'Pending' : 'Paid') : 'Pending';
      }
      setPayMethod(null);
      setInvoice({
        row,
        success: true,
        live: liveSale !== null,
        apiId: liveSale?.id,
        balanceDue: liveSale ? toNum(liveSale.balance_due) : undefined,
        note: liveSale
          ? `Live sale recorded on the backend · Receipt ${liveSale.receipt_number ?? liveSale.id.slice(0, 8).toUpperCase()}`
          : (liveError ?? 'Demo receipt — no live sale was recorded.'),
      });
    } finally {
      setPayBusy(false);
    }
  }

  // --- invoice settle (HTML `settle` + live payment) -----------------------
  async function settleInvoice(row: SaleRow) {
    if (!invoice) return;
    setSettleError(null);
    if (invoice.live && invoice.apiId) {
      setSettleBusy(true);
      try {
        const due = invoice.balanceDue ?? toNum((await posApi.getSale(invoice.apiId)).balance_due);
        if (due > 0) {
          await posApi.salePayment(invoice.apiId, {
            method: 'cash',
            amount: due,
            idempotency_key: newIdempotencyKey(),
          });
        }
        if (row.demoId !== undefined) settleDemoSaleInShop(shop, row.demoId);
        setInvoice({ ...invoice, row: { ...row, status: 'Paid', payment: 'Cash' } });
        notify('Cash payment recorded');
      } catch (err) {
        setSettleError(err instanceof ApiError ? err.message : 'Payment failed. Try again.');
      } finally {
        setSettleBusy(false);
      }
      return;
    }
    if (row.demoId !== undefined && settleDemoSaleInShop(shop, row.demoId)) {
      setInvoice({ ...invoice, row: { ...row, status: 'Paid', payment: 'Cash' } });
      notify('Cash payment recorded');
    }
  }

  // --- new customer (HTML contactEditor, new Customer) ----------------------
  async function submitNewCustomer(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const name = ncName.trim();
    if (!name) {
      setNcError('Please enter the customer name.');
      return;
    }
    if (!ncPhone.trim()) {
      setNcError('Please enter the phone number.');
      return;
    }
    if (!ncEmail.trim()) {
      setNcError('Please enter the email address.');
      return;
    }
    setNcBusy(true);
    setNcError(null);
    try {
      let createdLive = false;
      if (reachable) {
        try {
          await customersApi.create({ name, phone: ncPhone.trim(), email: ncEmail.trim() });
          createdLive = true;
        } catch (err) {
          // v2.6: signed in, a failed live create is NOT saved locally —
          // a demo contact is not the user's customer.
          if (signedIn) {
            setNcError(
              err instanceof ApiError ? err.message : 'Could not add the customer — the backend is unreachable.',
            );
            return;
          }
          // Fall through to local-only; the sale-time lookup just won't
          // find a live record for this customer.
        }
      } else if (signedIn) {
        // v2.6: signed in with no live backend — never create locally.
        setNcError('Could not add the customer — the backend is unreachable. Your customer was not saved.');
        return;
      }
      const id = Math.max(...shop.contacts.map((c) => c.id), 0) + 1;
      const contact: Contact = {
        id,
        name,
        kind: 'Customer',
        phone: ncPhone.trim(),
        email: ncEmail.trim(),
        points: 0,
        balance: Number(ncBalance) || 0,
        spent: 0,
      };
      const events = [
        { icon: 'UserRound', color: 'cyan', title: 'Customer added', info: name, go: 'contacts' },
        ...shop.events,
      ];
      shop.setShop({ contacts: [contact, ...shop.contacts], customer: id, events, read: false });
      setNewCustomerOpen(false);
      setNcName('');
      setNcPhone('');
      setNcEmail('');
      setNcBalance('');
      notify(createdLive ? 'Customer added' : 'Customer added locally (demo)');
    } finally {
      setNcBusy(false);
    }
  }

  return (
    <div>
      <div className="heading">
        <div>
          <h1>Point of Sale</h1>
        </div>
        <div className="actions">
          <button type="button" className="btn" onClick={() => setHeldOpen(true)}>
            <Icon name="PauseCircle" size={17} />
            Held carts{shop.held.length ? ` (${shop.held.length})` : ''}
          </button>
          <label className="select">
            <Icon name="ChevronDown" size={15} />
            <select
              value={shop.priceTier}
              onChange={(e) => shop.setPriceTier(e.target.value as PriceTier)}
              aria-label="Pricing tier"
            >
              <option value="price">Retail pricing</option>
              <option value="trade">Wholesale pricing</option>
            </select>
          </label>
        </div>
      </div>
      {reachable === false ? (
        <p className="note">
          {signedIn
            ? 'Backend unreachable — sales cannot be recorded right now. Nothing is saved locally as a demo receipt.'
            : 'Backend unreachable — sales are saved locally as demo receipts.'}
        </p>
      ) : reachable ? (
        <p className="note">
          <span className="pill mint">Live backend</span> Sales are recorded on the live backend when
          possible.
        </p>
      ) : null}

      <div className="pos-layout">
        <section className="panel pos-browser">
          <div className="toolbar">
            <label className="searchbox">
              <Icon name="Search" size={17} />
              <input
                aria-label="Search by name or SKU"
                placeholder="Search by name or SKU"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query ? (
                <button
                  type="button"
                  className="icon-btn"
                  title="Clear search"
                  aria-label="Clear search"
                  onClick={() => setQuery('')}
                >
                  <Icon name="X" size={18} />
                </button>
              ) : null}
            </label>
            <span className="pill gold">Scanner Offline</span>
            <button
              type="button"
              className="btn small"
              onClick={() => notify('Barcode scanner is offline. Search by name or SKU instead.')}
            >
              <Icon name="Search" size={16} />
              Scan
            </button>
          </div>
          <div className="categories-strip">
            <div className="segment tabs">
              {['All', ...shop.categories].map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-pressed={category === c}
                  className={category === c ? 'selected' : ''}
                  onClick={() => setCategory(c)}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>
          <div className="product-list">
            {items.length ? (
              items.map((p) => {
                const inCart = shop.cart.find((l) => l.id === p.id)?.qty ?? 0;
                const color = categoryColor(p.category, shop.categories);
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`product-tile ${color}`}
                    disabled={p.qty <= inCart}
                    onClick={() => addProduct(p)}
                  >
                    <b>{p.name}</b>
                    <span className="product-cap">
                      <Dot color={color} />
                      <small className={p.qty <= p.min ? 'warn' : ''}>
                        {p.qty ? `${p.qty - inCart} left` : 'Out of stock'}
                      </small>
                    </span>
                    <span className="tile-bottom">
                      <strong>{money(shop.priceTier === 'trade' ? p.trade : p.price, currency)}</strong>
                      <span>
                        <Icon name="Plus" size={16} />
                      </span>
                    </span>
                  </button>
                );
              })
            ) : (
              <EmptyState title="No products found" detail="Search for another product or category." />
            )}
          </div>
        </section>

        <section className="panel cart">
          <PanelHead
            title={
              <>
                Current sale <small className="muted">({totalItems})</small>
              </>
            }
            actions={
              any ? (
                <>
                  <button
                    type="button"
                    className="icon-btn"
                    title="Hold this cart"
                    aria-label="Hold this cart"
                    onClick={() => {
                      shop.holdCart();
                      notify('Cart held');
                    }}
                  >
                    <Icon name="Pause" size={18} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    title="Clear this cart"
                    aria-label="Clear this cart"
                    onClick={() => shop.clearCart()}
                  >
                    <Icon name="Trash2" size={18} />
                  </button>
                </>
              ) : undefined
            }
          />
          <div className="cart-person">
            <Icon name="UserRound" size={17} />
            <label className="select">
              <Icon name="ChevronDown" size={15} />
              <select
                value={shop.customer}
                onChange={(e) => shop.setCartCustomer(Number(e.target.value))}
                aria-label="Select customer"
              >
                <option value={0}>Walk-in customer</option>
                {shop.contacts
                  .filter((c) => c.kind === 'Customer')
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </label>
            <button
              type="button"
              className="icon-btn"
              title="New customer"
              aria-label="New customer"
              onClick={() => setNewCustomerOpen(true)}
            >
              <Icon name="UserPlus" size={18} />
            </button>
          </div>
          <div className="cart-lines">
            {any ? (
              shop.cartLines.map((l) => (
                <div key={l.product.id} className="cart-line">
                  <div>
                    <b>{l.product.name}</b>
                    <small>{money(l.price, currency)} each</small>
                  </div>
                  <span className="qty">
                    <button
                      type="button"
                      className="icon-btn"
                      title={`Decrease ${l.product.name}`}
                      aria-label={`Decrease ${l.product.name}`}
                      onClick={() => changeQty(l.product.id, -1)}
                    >
                      <Icon name="Minus" size={18} />
                    </button>
                    {l.qty}
                    <button
                      type="button"
                      className="icon-btn"
                      title={`Increase ${l.product.name}`}
                      aria-label={`Increase ${l.product.name}`}
                      onClick={() => changeQty(l.product.id, 1)}
                    >
                      <Icon name="Plus" size={18} />
                    </button>
                  </span>
                  <strong>{money(l.lineTotal, currency)}</strong>
                  <button
                    type="button"
                    className="icon-btn"
                    title={`Remove ${l.product.name}`}
                    aria-label={`Remove ${l.product.name}`}
                    onClick={() => shop.removeFromCart(l.product.id)}
                  >
                    <Icon name="X" size={18} />
                  </button>
                </div>
              ))
            ) : (
              <EmptyState title="Select a product to start" detail="" icon="ShoppingCart" />
            )}
          </div>
          <div className="cart-bottom">
            <div className="discount-field">
              <label htmlFor="discountInput">Discount</label>
              <input
                type="number"
                id="discountInput"
                key={`${shop.discountMode}-${shop.cartLines.length === 0}`}
                defaultValue={shop.discount}
                min="0"
                step="0.01"
                onChange={onDiscountInput}
              />
              <div className="segment">
                <button
                  type="button"
                  aria-pressed={shop.discountMode === '%'}
                  className={shop.discountMode === '%' ? 'selected' : ''}
                  onClick={() => shop.setCartDiscount(0, '%')}
                >
                  %
                </button>
                <button
                  type="button"
                  aria-pressed={shop.discountMode === 'flat'}
                  className={shop.discountMode === 'flat' ? 'selected' : ''}
                  onClick={() => shop.setCartDiscount(0, 'flat')}
                >
                  {currency}
                </button>
              </div>
            </div>
            <div id="cartCosts">
              <BillRow k="Subtotal" v={money(shop.cartTotals.subtotal, currency)} />
              {shop.cartTotals.discount ? (
                <BillRow
                  k="Discount"
                  v={`− ${money(shop.cartTotals.discount, currency)}`}
                  className="discount"
                />
              ) : null}
              {shop.store.tax ? (
                <BillRow
                  k={`Tax (${num(shop.store.tax, 2)}%)`}
                  v={money(shop.cartTotals.tax, currency)}
                />
              ) : null}
              <BillRow k="Total" v={money(shop.cartTotals.total, currency)} className="total" />
            </div>
            <div className="pay-grid">
              {PAY_METHODS.map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`btn ${m === 'Cash' ? 'primary' : ''}`}
                  disabled={!any}
                  onClick={() => openPay(m)}
                >
                  <Icon name={paymentIconName(m)} size={17} />
                  {m}
                </button>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* Held carts — the HTML's `holds` modal. */}
      <Modal
        open={heldOpen}
        title="Held carts"
        sub={any ? 'Resuming a cart will put the current sale on hold.' : ''}
        icon="PauseCircle"
        className="small-modal"
        onClose={() => setHeldOpen(false)}
      >
        {shop.held.length ? (
          shop.held.map((h, i) => (
            <button
              key={i}
              type="button"
              className="menu-item"
              onClick={() => {
                shop.resumeHeldCart(i);
                setHeldOpen(false);
                notify('Cart resumed');
              }}
            >
              <Icon name="ShoppingCart" size={17} />
              {shop.contactById(h.customer)?.name ?? 'Walk-in customer'}
              <small>{h.cart.reduce((n, r) => n + r.qty, 0)} items · Resume</small>
            </button>
          ))
        ) : (
          <EmptyState
            title="No held carts"
            detail="Use the pause button on a sale to hold it."
            icon="ShoppingCart"
          />
        )}
      </Modal>

      {/* New customer — the HTML's contactEditor('Customer') for new contacts. */}
      <Modal
        open={newCustomerOpen}
        title="Add customer"
        icon="UserPlus"
        onClose={() => setNewCustomerOpen(false)}
      >
        <form onSubmit={submitNewCustomer}>
          <label className="field">
            <span>Name</span>
            <input
              name="name"
              type="text"
              value={ncName}
              onChange={(e) => setNcName(e.target.value)}
              required
              maxLength={55}
              autoFocus
            />
          </label>
          <label className="field">
            <span>Phone</span>
            <input
              name="phone"
              type="tel"
              value={ncPhone}
              onChange={(e) => setNcPhone(e.target.value)}
              required
              maxLength={25}
            />
          </label>
          <label className="field">
            <span>Email</span>
            <input
              name="email"
              type="email"
              value={ncEmail}
              onChange={(e) => setNcEmail(e.target.value)}
              required
              maxLength={80}
            />
          </label>
          <label className="field">
            <span>Opening balance</span>
            <input
              name="balance"
              type="number"
              value={ncBalance}
              onChange={(e) => setNcBalance(e.target.value)}
              min="0"
              step="0.01"
            />
          </label>
          {ncError ? (
            <div className="form-error" role="alert">
              {ncError}
            </div>
          ) : (
            <div className="form-error" />
          )}
          <div className="form-actions">
            <button type="button" className="btn" onClick={() => setNewCustomerOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn primary" disabled={ncBusy}>
              {ncBusy ? 'Adding…' : 'Add customer'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Payment confirmation — the HTML's payModal(). */}
      <Modal
        open={payMethod !== null}
        title={
          payMethod === 'Credit'
            ? 'Record credit sale'
            : payMethod
              ? `Confirm ${payMethod.toLowerCase()} payment`
              : 'Confirm payment'
        }
        sub={`Invoice #INV-${nextInvoiceId}`}
        icon={paymentIconName(payMethod ?? 'Cash')}
        className="small-modal"
        onClose={() => setPayMethod(null)}
      >
        {payMethod ? (
          <form onSubmit={submitPay}>
            <div className="checkout-total">
              <small>Amount due</small>
              <b>{money(shop.cartTotals.total, currency)}</b>
            </div>
            <BillRow
              k="Customer"
              v={shop.contactById(shop.customer)?.name ?? 'Walk-in customer'}
            />
            <BillRow k="Payment method" v={payMethod} />
            {payMethod === 'Cash' ? (
              <>
                <label className="field">
                  <span>Cash received</span>
                  <input
                    name="received"
                    type="number"
                    value={received}
                    onChange={(e) => setReceived(e.target.value)}
                    min={shop.cartTotals.total}
                    step="0.01"
                    required
                    autoFocus
                  />
                </label>
                <div id="change">
                  <BillRow
                    k="Change due"
                    v={money(Math.max(0, Number(received || 0) - shop.cartTotals.total), currency)}
                  />
                </div>
              </>
            ) : null}
            <p className="note">
              {reachable
                ? 'This will record a live sale on the backend.'
                : 'Demo payment only. No charge will be made.'}
            </p>
            {payError ? (
              <div className="form-error" role="alert">
                {payError}
              </div>
            ) : (
              <div className="form-error" />
            )}
            <div className="form-actions">
              <button type="button" className="btn" onClick={() => setPayMethod(null)}>
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={payBusy}>
                {payBusy ? 'Recording…' : 'Complete sale'}
              </button>
            </div>
          </form>
        ) : null}
      </Modal>

      <InvoiceModal
        open={invoice !== null}
        row={invoice?.row ?? null}
        success={invoice?.success ?? false}
        currency={currency}
        storeName={shop.store.name}
        storeAddress={shop.store.address}
        banner={invoice?.note}
        onClose={() => {
          setInvoice(null);
          setSettleError(null);
        }}
        onSettle={settleInvoice}
        settleBusy={settleBusy}
        settleError={settleError}
      />
    </div>
  );
}

export default PosPage;
