// PurchasesPage — /purchases. Ported from the HTML's purchaseView(),
// orderModal(), updateOrderTotal(), orderDetail() and expenseSplit().
//
// *** DEMO-ONLY / UI-ONLY ***
// There is NO backend endpoint for suppliers or purchase orders — the
// supplier / purchase-order tables were retired from the backend
// (API_INVENTORY.md §3.6, §7). This page therefore implements the full UI
// against the demo orders and vendor contacts from useShop(), clearly
// labelled DEMO, and does NOT call (or invent) any endpoint. Suppliers are
// contacts with kind Vendor; the contact itself is covered by customersApi,
// but purchase orders are not. Until a backend endpoint exists, orders
// created here live in this browser session only.
// v2.6: when a real session is active, this page is empty with a note —
// a signed-in user never sees demo orders or vendors, and cannot create
// a local demo order.

import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useShop } from '../hooks/useShop';
import { useToast } from '../hooks/useToast';
import type { OrderStatus, PurchaseOrder } from '../types';
import { dateAgo, dateKey, money, num } from '../utils/format';
import { Avatar, DataTable, Pager, Pill } from '../components/DataTable';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import { ExpenseSplit } from '../components/Charts';

type OrderFilter = 'All' | OrderStatus;

const TIMELINE_COLORS = ['cyan', 'violet', 'gold', 'mint'];

export function PurchasesPage() {
  const shop = useShop();
  const { notify } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<OrderFilter>('All');
  const [offset, setOffset] = useState(0);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [newOrderOpen, setNewOrderOpen] = useState(false);
  const [orderVendor, setOrderVendor] = useState('');
  const [orderProduct, setOrderProduct] = useState('');
  const [orderQty, setOrderQty] = useState('');
  const [orderDue, setOrderDue] = useState(dateKey(-3));
  const [orderError, setOrderError] = useState('');

  const vendors = useMemo(() => shop.contacts.filter((c) => c.kind === 'Vendor'), [shop.contacts]);
  const orders = shop.orders;
  const currency = shop.store.currency;
  // v2.6: a signed-in user never sees demo orders/vendors and cannot
  // create a local demo order (no purchase-orders endpoint exists).
  const signedIn = shop.signedIn;

  const openOrders = useMemo(
    () => orders.filter((o) => o.status !== 'Received').sort((a, b) => a.due - b.due),
    [orders],
  );

  // Deep-link from the Assistant: /purchases?order=<product id> opens the
  // new-order modal pre-filled for that product.
  useEffect(() => {
    const pid = searchParams.get('order');
    if (pid) {
      const p = shop.products.find((x) => String(x.id) === pid);
      if (p) {
        setOrderVendor(String(vendors[0]?.id ?? ''));
        setOrderProduct(String(p.id));
        setOrderQty(String(Math.max(1, p.min * 3 - p.qty)));
        setOrderDue(dateKey(-3));
        setOrderError('');
        setNewOrderOpen(true);
      }
      setSearchParams({}, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filteredOrders = useMemo(() => {
    const q = query.trim().toLowerCase();
    return orders.filter((o) => {
      if (filter !== 'All' && o.status !== filter) return false;
      if (!q) return true;
      const vendor = shop.contactById(o.vendor)?.name ?? '';
      return `#po-${o.id} ${vendor} ${o.name}`.toLowerCase().includes(q);
    });
  }, [orders, query, filter, shop]);

  const pageOrders = filteredOrders.slice(offset, offset + 3);
  const detail = detailId !== null ? orders.find((o) => o.id === detailId) ?? null : null;

  const selectedProduct = shop.products.find((p) => String(p.id) === orderProduct);
  const orderUnit = selectedProduct ? selectedProduct.cost : 0;
  const orderQtyNum = Number(orderQty);
  const orderTotal = Number.isFinite(orderQtyNum) ? orderQtyNum * orderUnit : 0;

  const openNewOrder = () => {
    const first = shop.products[0];
    setOrderVendor(String(vendors[0]?.id ?? ''));
    setOrderProduct(String(first?.id ?? ''));
    setOrderQty(first ? String(Math.max(1, first.min * 3 - first.qty)) : '1');
    setOrderDue(dateKey(-3));
    setOrderError('');
    setNewOrderOpen(true);
  };

  const submitOrder = (e: FormEvent) => {
    e.preventDefault();
    // v2.6: signed in, purchase orders have no backend endpoint — never
    // create a local demo order and pretend it is the user's order.
    if (signedIn) {
      setOrderError('Purchase orders are not available for a signed-in account — the backend has no purchase-orders endpoint.');
      return;
    }
    if (!orderVendor) {
      setOrderError('Choose a supplier.');
      return;
    }
    if (!selectedProduct) {
      setOrderError('Choose a product.');
      return;
    }
    if (!Number.isFinite(orderQtyNum) || orderQtyNum < 1) {
      setOrderError('Quantity must be at least 1.');
      return;
    }
    if (!orderDue) {
      setOrderError('Choose an expected delivery date.');
      return;
    }
    const dueDays = Math.round((new Date(orderDue).getTime() - new Date(dateKey(0)).getTime()) / 86400000);
    const nextId = Math.max(0, ...orders.map((o) => o.id)) + 1;
    const order: PurchaseOrder = {
      id: nextId,
      vendor: Number(orderVendor),
      pid: selectedProduct.id,
      qty: orderQtyNum,
      due: dueDays,
      status: 'Pending',
      unit: selectedProduct.cost,
      name: selectedProduct.name,
    };
    shop.setShop({ orders: [order, ...orders] });
    setNewOrderOpen(false);
    notify(`Purchase order #PO-${nextId} created (demo)`);
  };

  const receiveOrder = (o: PurchaseOrder) => {
    const vendor = shop.contactById(o.vendor);
    shop.setShop({
      orders: orders.map((x) => (x.id === o.id ? { ...x, status: 'Received' as OrderStatus, due: 0 } : x)),
      products: shop.products.map((p) => (p.id === o.pid ? { ...p, qty: p.qty + o.qty } : p)),
      contacts: vendor
        ? shop.contacts.map((c) => (c.id === vendor.id ? { ...c, spent: c.spent + o.qty * o.unit } : c))
        : shop.contacts,
    });
    setDetailId(null);
    notify('Stock added to main branch (demo)');
  };

  const vendorOpenOrders = (vendorId: number) => orders.filter((o) => o.vendor === vendorId && o.status !== 'Received').length;

  return (
    <div>
      <div className="heading">
        <div>
          <h1>Purchases</h1>
          <p>
            Supplier orders and deliveries. {signedIn ? null : <span className="pill gold">DEMO</span>}
          </p>
        </div>
        <div className="actions">
          <button type="button" className="btn" onClick={() => navigate('/contacts?tab=Vendor')}>
            <Icon name="UsersRound" size={17} /> Suppliers
          </button>
          <button type="button" className="btn primary" onClick={openNewOrder} disabled={signedIn} title={signedIn ? 'Purchase orders are not available for a signed-in account yet' : undefined}>
            <Icon name="Plus" size={17} /> New order
          </button>
        </div>
      </div>

      <p className="note">
        {signedIn
          ? 'Purchase orders and suppliers are not available for a signed-in account — the backend has no purchase-orders endpoint. This page will show your orders once that endpoint exists.'
          : 'Purchase orders and suppliers have no backend endpoint — this page is UI-only demo data until a purchase-orders endpoint exists. Orders created here are kept in this browser session.'}
      </p>

      <div className="grid3 supplier-cards">
        {vendors.slice(0, 3).map((v, i) => (
          <button
            key={v.id}
            type="button"
            className="panel contact-card"
            onClick={() => navigate(`/contacts?view=${v.id}`)}
          >
            <span className="rowflex">
              <Avatar name={v.name} color={['cyan', 'violet', 'mint'][i % 3]} />
              <span>
                <h3>{v.name}</h3>
                <small>{v.phone}</small>
              </span>
              <Icon name="ChevronRight" size={18} />
            </span>
            <span className="rowflex" style={{ marginTop: 14 }}>
              <span>
                <small>Open orders</small>
                <br />
                <b>{vendorOpenOrders(v.id)}</b>
              </span>
              <span style={{ marginLeft: 'auto', textAlign: 'right' }}>
                <small>Balance</small>
                <br />
                <b className={v.balance > 0 ? 'warn' : ''}>{money(v.balance, currency)}</b>
              </span>
            </span>
          </button>
        ))}
      </div>

      <div className="grid2 purchase-summary">
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>Pending deliveries</h2>
            </div>
            <span className="pill violet">{openOrders.length} orders</span>
          </div>
          {openOrders.length > 0 ? (
            <div className="timeline">
              {openOrders.map((o, i) => {
                const vendor = shop.contactById(o.vendor);
                return (
                  <button key={o.id} type="button" onClick={() => setDetailId(o.id)}>
                    <time>{dateAgo(-o.due)}</time>
                    <span className={`dot ${TIMELINE_COLORS[i % TIMELINE_COLORS.length]}`} />
                    <span>
                      <b>{vendor?.name ?? 'Unknown supplier'}</b>
                      <small>
                        #PO-{o.id} · {num(o.qty)} units
                      </small>
                    </span>
                    <Pill status={o.status} />
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="empty">
              <Icon name="PackageCheck" size={30} />
              <b>All caught up</b>
              <span>No outstanding orders.</span>
            </div>
          )}
        </section>
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>Spending by category</h2>
            </div>
          </div>
          <ExpenseSplit
            orders={orders.map((o) => ({
              ...o,
              category: shop.products.find((p) => p.id === o.pid)?.category,
            }))}
            currency={currency}
          />
        </section>
      </div>

      <section className="panel data-panel">
        <div className="toolbar">
          <h2>Purchase orders</h2>
          <div className="grow" />
          <label className="searchbox">
            <Icon name="Search" size={17} />
            <input
              placeholder="Order or supplier"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setOffset(0);
              }}
              aria-label="Search order or supplier"
            />
            {query ? (
              <button
                type="button"
                className="icon-btn"
                aria-label="Clear search"
                onClick={() => {
                  setQuery('');
                  setOffset(0);
                }}
              >
                <Icon name="X" size={16} />
              </button>
            ) : null}
          </label>
          <label className="select">
            <select
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value as OrderFilter);
                setOffset(0);
              }}
              aria-label="Order status filter"
            >
              <option value="All">All</option>
              <option value="Pending">Pending</option>
              <option value="Confirmed">Confirmed</option>
              <option value="In transit">In transit</option>
              <option value="Received">Received</option>
            </select>
            <Icon name="ChevronDown" size={15} />
          </label>
        </div>
        <DataTable
          heads={['Order', 'Supplier', 'Product', 'Delivery', 'Total', 'Status', '']}
          rows={pageOrders.map((o) => {
            const vendor = shop.contactById(o.vendor);
            return (
              <tr key={o.id} className="clickable" onClick={() => setDetailId(o.id)}>
                <td className="invoice">#PO-{o.id}</td>
                <td>{vendor?.name ?? 'Unknown supplier'}</td>
                <td>{o.name}</td>
                <td>{dateAgo(-o.due)}</td>
                <td className="sum">{money(o.qty * o.unit, currency)}</td>
                <td>
                  <Pill status={o.status} />
                </td>
                <td>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`View order #PO-${o.id}`}
                    title="View order"
                    onClick={(e) => {
                      e.stopPropagation();
                      setDetailId(o.id);
                    }}
                  >
                    <Icon name="Eye" size={17} />
                  </button>
                </td>
              </tr>
            );
          })}
        />
        <Pager
          count={filteredOrders.length}
          size={3}
          offset={offset}
          onPrev={() => setOffset(Math.max(0, offset - 3))}
          onNext={() => setOffset(offset + 3)}
        />
      </section>

      <Modal
        open={newOrderOpen}
        title="New purchase order"
        sub="Delivery to Main Branch"
        icon="ShoppingBag"
        onClose={() => setNewOrderOpen(false)}
      >
        <form onSubmit={submitOrder}>
          <div className="form-grid">
            <label className="field">
              <span>Supplier</span>
              <span className="select">
                <select value={orderVendor} onChange={(e) => setOrderVendor(e.target.value)}>
                  {vendors.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </select>
                <Icon name="ChevronDown" size={15} />
              </span>
            </label>
            <label className="field">
              <span>Product</span>
              <span className="select">
                <select
                  value={orderProduct}
                  onChange={(e) => {
                    setOrderProduct(e.target.value);
                    const p = shop.products.find((x) => String(x.id) === e.target.value);
                    if (p) setOrderQty(String(Math.max(1, p.min * 3 - p.qty)));
                  }}
                >
                  {shop.products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <Icon name="ChevronDown" size={15} />
              </span>
            </label>
            <label className="field">
              <span>Quantity</span>
              <input
                type="number"
                min={1}
                step={1}
                value={orderQty}
                onChange={(e) => setOrderQty(e.target.value)}
                placeholder="1"
                autoFocus
              />
            </label>
            <label className="field">
              <span>Expected delivery date</span>
              <input
                type="date"
                min={dateKey(0)}
                value={orderDue}
                onChange={(e) => setOrderDue(e.target.value)}
              />
            </label>
          </div>
          <div id="order-preview" className="preview-total" style={{ marginTop: 18 }}>
            <div>
              <span>Unit cost</span>
              <b>{money(orderUnit, currency)}</b>
            </div>
            <div>
              <span>Order total</span>
              <b>{money(orderTotal, currency)}</b>
            </div>
          </div>
          <p className="note">
            {signedIn
              ? 'Purchase orders are not available for a signed-in account — the backend has no purchase-orders endpoint.'
              : 'Demo order — no backend endpoint exists for purchase orders, so this is saved in this browser only.'}
          </p>
          {orderError ? (
            <p className="form-error" role="alert">
              {orderError}
            </p>
          ) : null}
          <div className="form-actions">
            <button type="button" className="btn close" onClick={() => setNewOrderOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn primary">
              Create order
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={detail !== null}
        title={detail ? `Purchase order #PO-${detail.id}` : 'Purchase order'}
        sub={detail ? (shop.contactById(detail.vendor)?.name ?? 'Unknown supplier') : undefined}
        icon="ShoppingBag"
        className="receipt-modal"
        onClose={() => setDetailId(null)}
      >
        {detail ? (
          <>
            <div className="person-info">
              <Avatar name={shop.contactById(detail.vendor)?.name ?? 'Unknown supplier'} color="violet" />
              <div>
                <b>{shop.contactById(detail.vendor)?.name ?? 'Unknown supplier'}</b>
                <small>{shop.contactById(detail.vendor)?.phone ?? ''}</small>
              </div>
              <Pill status={detail.status} />
            </div>
            <div className="receipt-lines">
              <div className="bill-row">
                <span>Product</span>
                <b>{detail.name}</b>
              </div>
              <div className="bill-row">
                <span>Quantity</span>
                <b>{num(detail.qty)} units</b>
              </div>
              <div className="bill-row">
                <span>Unit cost</span>
                <b>{money(detail.unit, currency)}</b>
              </div>
              <div className="bill-row">
                <span>{detail.status === 'Received' ? 'Delivered' : 'Expected delivery'}</span>
                <b>{dateAgo(-detail.due)}</b>
              </div>
              <div className="bill-row total">
                <span>Total</span>
                <b>{money(detail.qty * detail.unit, currency)}</b>
              </div>
            </div>
            <div className="form-actions">
              <button type="button" className="btn" onClick={() => window.print()}>
                <Icon name="Printer" size={17} /> Print
              </button>
              {detail.status !== 'Received' ? (
                <button type="button" className="btn primary" onClick={() => receiveOrder(detail)}>
                  Receive stock
                </button>
              ) : (
                <button type="button" className="btn primary" onClick={() => setDetailId(null)}>
                  Done
                </button>
              )}
            </div>
          </>
        ) : null}
      </Modal>
    </div>
  );
}

export default PurchasesPage;
