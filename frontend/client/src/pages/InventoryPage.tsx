// InventoryPage — /inventory. Ported from the HTML's inventoryView(),
// adjustModal(), updateStockPreview() and productRows(inventory=true).
//
// Data: GET /api/v1/inventory/balances when the backend is reachable
// (live rows); otherwise the demo products from useShop(), clearly labelled
// DEMO — but ONLY in the explicit demo preview. v2.6: when a real session
// is active, a failed live call shows an error and an empty list, never
// the demo stock. The backend has no warehouses — live rows map the single balance
// quantity to Main Branch and Reserve is not offered in live mode.
// Stock adjustments call POST /api/v1/inventory/adjustments/{id} (add/remove)
// or POST /api/v1/inventory/reconcile/{id} (set) when live, else update the
// demo store. Movement history is GET /inventory/movements/{id} when live;
// in demo mode it lists adjustments made in this session (demo data has no
// movement ledger).

import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useShop } from '../hooks/useShop';
import { useToast } from '../hooks/useToast';
import { ApiError, inventoryApi, newIdempotencyKey } from '../services/api';
import type { ApiInventoryBalance, ApiStockMovement } from '../types';
import type { StockStatus, Warehouse } from '../types';
import { dateAgo, num } from '../utils/format';
import { DataTable, EmptyState, Pager, Pill } from '../components/DataTable';
import { Chip } from '../components/DataTable';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';

type FilterValue = 'All' | 'Alerts' | 'In stock' | 'Low stock' | 'Out of stock';
type AdjustOp = 'add' | 'remove' | 'set';

interface InvRow {
  key: string;
  apiId: string | null;
  demoId: number | null;
  name: string;
  sku: string;
  qty: number;
  back: number;
  min: number;
}

interface DemoMovement {
  id: number;
  productId: number;
  delta: number;
  type: string;
  reason: string;
}

const REASONS = ['Stock count', 'New delivery', 'Damage', 'Customer return', 'Transfer'];

function downloadCsv(name: string, rows: (string | number)[][]) {
  const esc = (v: string | number) => {
    const s = String(v);
    const guarded = /^[=+\-@]/.test(s) ? `'${s}` : s;
    return `"${guarded.replaceAll('"', '""')}"`;
  };
  const body = rows.map((r) => r.map(esc).join(',')).join('\r\n');
  const blob = new Blob([`﻿${body}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Smart-Tajir-${name}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

/** Stock-level bar (HTML progress()): coloured bar + bold qty. */
function StockBar({ qty, min }: { qty: number; min: number }) {
  const color: string = qty === 0 ? '#ff7086' : qty <= min ? '#ffb54c' : '#28e4aa';
  const width = Math.min(100, Math.max(qty === 0 ? 3 : 7, (qty / (min * 4 || 50)) * 100));
  return (
    <span className="stock">
      <span>
        <i style={{ width: `${width}%`, background: color }} />
      </span>
      <b style={{ color }}>{num(qty)}</b>
    </span>
  );
}

function stockStatusOf(qty: number, min: number): StockStatus {
  return qty === 0 ? 'Out of stock' : qty <= min ? 'Low stock' : 'In stock';
}

export function InventoryPage() {
  const shop = useShop();
  const { notify } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [source, setSource] = useState<'loading' | 'live' | 'demo'>('loading');
  const [liveRows, setLiveRows] = useState<InvRow[]>([]);
  const [query, setQuery] = useState('');
  const [wh, setWh] = useState<Warehouse>('qty');
  const [filter, setFilter] = useState<FilterValue>('All');
  const [offset, setOffset] = useState(0);
  const [historyKey, setHistoryKey] = useState<string | null>(null);
  const [movements, setMovements] = useState<ApiStockMovement[] | null>(null);
  const [movLoading, setMovLoading] = useState(false);
  const [demoMovements, setDemoMovements] = useState<DemoMovement[]>([]);
  const loadedRef = useRef(false);

  // --- adjust modal state ---
  const [adjustKey, setAdjustKey] = useState<string | null>(null);
  const [adjustWh, setAdjustWh] = useState<'qty' | 'back'>('qty');
  const [adjustOp, setAdjustOp] = useState<AdjustOp>('add');
  const [adjustUnits, setAdjustUnits] = useState('');
  const [adjustReason, setAdjustReason] = useState(REASONS[0]);
  const [adjustError, setAdjustError] = useState('');
  const [adjustSaving, setAdjustSaving] = useState(false);

  const loadBalances = async () => {
    const res = await inventoryApi.balances();
    setLiveRows(
      res.items.map((b: ApiInventoryBalance) => ({
        key: `api-${b.product_id}`,
        apiId: b.product_id,
        demoId: null,
        name: b.name,
        sku: b.sku,
        qty: Number(b.quantity) || 0,
        back: 0,
        min: Number(b.minimum_stock) || 0,
      })),
    );
  };

  useEffect(() => {
    if (loadedRef.current) return;
    loadedRef.current = true;
    (async () => {
      try {
        await loadBalances();
        setSource('live');
      } catch {
        setSource('demo');
      }
    })();
  }, []);

  const demoRows = useMemo<InvRow[]>(
    () =>
      shop.products.map((p) => ({
        key: `demo-${p.id}`,
        apiId: null,
        demoId: p.id,
        name: p.name,
        sku: p.sku,
        qty: p.qty,
        back: p.back,
        min: p.min,
      })),
    [shop.products],
  );
  const rows = source === 'live' ? liveRows : demoRows;
  const live = source === 'live';
  // v2.6: a signed-in user never sees demo stock — a failed live call
  // shows an error and an empty list instead.
  const signedIn = shop.signedIn;

  // Deep-link from the Assistant: /inventory?adjust=<demo id | api id>
  // and suggested action: /inventory?filter=Alerts.
  useEffect(() => {
    const adjust = searchParams.get('adjust');
    if (adjust) {
      const row =
        rows.find((r) => r.apiId === adjust) ??
        rows.find((r) => r.demoId !== null && String(r.demoId) === adjust);
      if (row) {
        setAdjustKey(row.key);
        setAdjustWh('qty');
        setAdjustOp('add');
        setAdjustUnits('');
        setAdjustReason(REASONS[0]);
        setAdjustError('');
      }
      setSearchParams({}, { replace: true });
    }
    const f = searchParams.get('filter');
    if (f === 'Alerts' || f === 'Low stock' || f === 'Out of stock' || f === 'In stock') {
      setFilter(f);
      setSearchParams({}, { replace: true });
    }
    // Only run when rows first become available / params change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows.length, source]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      const qty = wh === 'all' ? r.qty + r.back : wh === 'back' ? r.back : r.qty;
      const status = stockStatusOf(qty, r.min);
      if (filter === 'Alerts' && status === 'In stock') return false;
      if (filter !== 'All' && filter !== 'Alerts' && status !== filter) return false;
      if (q && !`${r.name} ${r.sku} ${r.name}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [rows, query, wh, filter]);

  const pageRows = filtered.slice(offset, offset + 8);
  const totalUnits = rows.reduce((a, r) => a + (wh === 'all' ? r.qty + r.back : wh === 'back' ? r.back : r.qty), 0);
  const inStock = rows.filter((r) => stockStatusOf(wh === 'all' ? r.qty + r.back : wh === 'back' ? r.back : r.qty, r.min) === 'In stock').length;
  const lowCount = rows.filter((r) => stockStatusOf(wh === 'all' ? r.qty + r.back : wh === 'back' ? r.back : r.qty, r.min) === 'Low stock').length;
  const outCount = rows.filter((r) => stockStatusOf(wh === 'all' ? r.qty + r.back : wh === 'back' ? r.back : r.qty, r.min) === 'Out of stock').length;

  const historyRow = historyKey ? rows.find((r) => r.key === historyKey) ?? null : rows[0] ?? null;

  useEffect(() => {
    if (!historyRow) {
      setMovements(null);
      return;
    }
    if (source !== 'live' || !historyRow.apiId) {
      setMovements(null);
      return;
    }
    let cancelled = false;
    setMovLoading(true);
    inventoryApi
      .movements(historyRow.apiId)
      .then((m) => {
        if (!cancelled) setMovements(m);
      })
      .catch(() => {
        if (!cancelled) setMovements([]);
      })
      .finally(() => {
        if (!cancelled) setMovLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [historyRow, source]);

  const adjustRow = adjustKey ? rows.find((r) => r.key === adjustKey) ?? null : null;
  const adjustCurrent = adjustRow ? (adjustWh === 'back' ? adjustRow.back : adjustRow.qty) : 0;
  const unitsNum = Number(adjustUnits);
  const adjustNew =
    adjustOp === 'add'
      ? adjustCurrent + (Number.isFinite(unitsNum) ? unitsNum : 0)
      : adjustOp === 'remove'
        ? adjustCurrent - (Number.isFinite(unitsNum) ? unitsNum : 0)
        : Number.isFinite(unitsNum)
          ? unitsNum
          : adjustCurrent;

  const openAdjust = (key: string) => {
    setAdjustKey(key);
    setAdjustWh('qty');
    setAdjustOp('add');
    setAdjustUnits('');
    setAdjustReason(REASONS[0]);
    setAdjustError('');
  };

  const submitAdjust = async (e: FormEvent) => {
    e.preventDefault();
    if (!adjustRow) return;
    if (!adjustUnits || !Number.isFinite(unitsNum) || unitsNum < 0) {
      setAdjustError('Enter a quantity of 0 or more.');
      return;
    }
    if (adjustOp === 'remove' && unitsNum > adjustCurrent) {
      setAdjustError(`You can remove up to ${num(adjustCurrent)} units.`);
      return;
    }
    if (adjustOp !== 'set' && unitsNum === 0) {
      setAdjustError('Enter a quantity greater than 0 to add or remove stock.');
      return;
    }
    setAdjustError('');
    setAdjustSaving(true);
    try {
      if (live && adjustRow.apiId) {
        if (adjustOp === 'set') {
          await inventoryApi.reconcile(adjustRow.apiId, {
            expected_quantity: unitsNum,
            reason: adjustReason,
            idempotency_key: newIdempotencyKey(),
          });
        } else {
          await inventoryApi.adjust(adjustRow.apiId, {
            quantity_delta: adjustOp === 'add' ? unitsNum : -unitsNum,
            reason: adjustReason,
            idempotency_key: newIdempotencyKey(),
            movement_type: 'ADJUSTMENT',
          });
        }
        await loadBalances();
        notify('Stock updated');
      } else if (adjustRow.demoId !== null) {
        // v2.6: signed in with no live backend — never adjust locally and
        // pretend it is the user's stock. The error stays on the form.
        if (signedIn) {
          setAdjustError('Could not update stock — the backend is unreachable. Your adjustment was not saved.');
          return;
        }
        const delta = adjustOp === 'add' ? unitsNum : adjustOp === 'remove' ? -unitsNum : unitsNum - adjustCurrent;
        const next = adjustOp === 'set' ? unitsNum : adjustCurrent + delta;
        shop.setShop({
          products: shop.products.map((p) =>
            p.id === adjustRow.demoId
              ? { ...p, [adjustWh]: next }
              : p,
          ),
        });
        setDemoMovements((prev) => [
          {
            id: Date.now(),
            productId: adjustRow.demoId as number,
            delta,
            type: adjustOp === 'set' ? 'RECONCILIATION' : 'ADJUSTMENT',
            reason: adjustReason,
          },
          ...prev,
        ]);
        notify('Stock updated (demo)');
      }
      setAdjustKey(null);
    } catch (err) {
      setAdjustError(err instanceof ApiError ? err.message : 'Could not update stock. Try again.');
    } finally {
      setAdjustSaving(false);
    }
  };

  const exportStock = () => {
    downloadCsv('stock', [
      ['Product', 'SKU', 'Stock', 'Reorder at', 'Status'],
      ...filtered.map((r) => {
        const qty = wh === 'all' ? r.qty + r.back : wh === 'back' ? r.back : r.qty;
        return [r.name, r.sku, qty, r.min, stockStatusOf(qty, r.min)];
      }),
    ]);
    notify('Exported stock.csv');
  };

  const minis: { label: string; value: string; icon: string; color: string }[] = [
    { label: 'Total units', value: num(totalUnits), icon: 'Boxes', color: 'cyan' },
    { label: 'In stock', value: num(inStock), icon: 'PackageCheck', color: 'mint' },
    { label: 'Low stock', value: num(lowCount), icon: 'TriangleAlert', color: 'gold' },
    { label: 'Out of stock', value: num(outCount), icon: 'PackageX', color: 'red' },
  ];

  return (
    <div>
      <div className="heading">
        <div>
          <h1>Inventory</h1>
          <p>
            Stock levels across the store.{' '}
            {!live && !signedIn ? <span className="pill gold">DEMO</span> : null}
            {live ? <span className="pill mint">Live</span> : null}
          </p>
        </div>
        <div className="actions">
          <button type="button" className="btn" onClick={exportStock}>
            <Icon name="Download" size={17} /> Export
          </button>
          <button type="button" className="btn primary" onClick={() => rows[0] && openAdjust(rows[0].key)}>
            <Icon name="SlidersHorizontal" size={17} /> Adjust stock
          </button>
        </div>
      </div>

      {live ? null : signedIn ? (
        <p className="note">
          Could not load your stock — the backend is unreachable. Your inventory is empty, not
          demo data.
        </p>
      ) : (
        <p className="note">
          Showing demo stock — the backend is unreachable, so adjustments are saved in this browser only.
        </p>
      )}

      <div className="mini-grid grid4">
        {minis.map((m) => (
          <div key={m.label} className={`mini ${m.color}`} style={{ '--c': `var(--${m.color})` } as CSSProperties}>
            <Chip icon={m.icon} color={m.color} size={20} />
            <div>
              <span>{m.label}</span>
              <b>{m.value}</b>
            </div>
          </div>
        ))}
      </div>

      <section className="panel data-panel">
        <div className="toolbar">
          <label className="searchbox">
            <Icon name="Search" size={17} />
            <input
              placeholder="Search product or SKU"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setOffset(0);
              }}
              aria-label="Search product or SKU"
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
          <div className="grow" />
          <label className="select">
            <select
              value={wh}
              onChange={(e) => {
                setWh(e.target.value as Warehouse);
                setOffset(0);
              }}
              aria-label="Warehouse"
            >
              <option value="qty">Main Branch</option>
              {live || signedIn ? null : <option value="back">Reserve warehouse</option>}
              <option value="all">All warehouses</option>
            </select>
            <Icon name="ChevronDown" size={15} />
          </label>
          <label className="select">
            <select
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value as FilterValue);
                setOffset(0);
              }}
              aria-label="Stock status filter"
            >
              <option value="All">All statuses</option>
              <option value="Alerts">Stock alerts</option>
              <option value="In stock">In stock</option>
              <option value="Low stock">Low stock</option>
              <option value="Out of stock">Out of stock</option>
            </select>
            <Icon name="ChevronDown" size={15} />
          </label>
        </div>

        <DataTable
          heads={['Product name', 'SKU', 'Stock level', 'Reorder at', 'Status', 'Action']}
          rows={pageRows.map((r) => {
            const qty = wh === 'all' ? r.qty + r.back : wh === 'back' ? r.back : r.qty;
            const status = stockStatusOf(qty, r.min);
            return (
              <tr key={r.key} className={historyRow?.key === r.key ? 'clickable' : ''} onClick={() => setHistoryKey(r.key)}>
                <td>{r.name}</td>
                <td>{r.sku}</td>
                <td>
                  <StockBar qty={qty} min={r.min} />
                </td>
                <td>{num(r.min)} units</td>
                <td>
                  <Pill status={status} />
                </td>
                <td>
                  <button
                    type="button"
                    className="btn small"
                    onClick={(e) => {
                      e.stopPropagation();
                      openAdjust(r.key);
                    }}
                  >
                    Adjust
                  </button>
                </td>
              </tr>
            );
          })}
        />
        <Pager
          count={filtered.length}
          size={8}
          offset={offset}
          onPrev={() => setOffset(Math.max(0, offset - 8))}
          onNext={() => setOffset(offset + 8)}
        />
      </section>

      <section className="panel data-panel" style={{ marginTop: 18 }}>
        <div className="panel-head">
          <div>
            <h2>Movement history</h2>
            <p>{historyRow ? `Stock movements for ${historyRow.name}` : 'Select a product to see its movements.'}</p>
          </div>
          <label className="select">
            <select
              value={historyRow?.key ?? ''}
              onChange={(e) => setHistoryKey(e.target.value || null)}
              aria-label="Product for movement history"
            >
              {rows.map((r) => (
                <option key={r.key} value={r.key}>
                  {r.name}
                </option>
              ))}
            </select>
            <Icon name="ChevronDown" size={15} />
          </label>
        </div>
        {source === 'loading' || movLoading ? (
          <p className="note" style={{ padding: '0 20px 18px' }}>
            Loading movements…
          </p>
        ) : live ? (
          movements && movements.length > 0 ? (
            <DataTable
              heads={['Movement', 'Change', 'Reason', 'Reference']}
              rows={movements.map((m) => (
                <tr key={m.id}>
                  <td>{m.movement_type}</td>
                  <td className={Number(m.quantity_delta) >= 0 ? 'good' : 'warn'}>
                    {Number(m.quantity_delta) >= 0 ? '+' : ''}
                    {num(Number(m.quantity_delta))}
                  </td>
                  <td>{m.reason}</td>
                  <td>{m.reference_type ? `${m.reference_type} ${m.reference_id ?? ''}` : '—'}</td>
                </tr>
              ))}
            />
          ) : (
            <EmptyState title="No movements recorded" detail="Adjustments and sales for this product will appear here." icon="History" />
          )
        ) : (
          (() => {
            const list = demoMovements.filter((m) => historyRow && m.productId === historyRow.demoId);
            return list.length > 0 ? (
              <DataTable
                heads={['Movement', 'Change', 'Reason', 'Date']}
                rows={list.map((m) => (
                  <tr key={m.id}>
                    <td>{m.type}</td>
                    <td className={m.delta >= 0 ? 'good' : 'warn'}>
                      {m.delta >= 0 ? '+' : ''}
                      {num(m.delta)}
                    </td>
                    <td>{m.reason}</td>
                    <td>{dateAgo(0)}</td>
                  </tr>
                ))}
              />
            ) : (
              <EmptyState
                title="No movements recorded"
                detail={
                  signedIn
                    ? 'Could not load your movement history — the backend is unreachable.'
                    : 'Demo data has no movement ledger — adjustments you make in this session will appear here.'
                }
                icon="History"
              />
            );
          })()
        )}
      </section>

      <Modal
        open={adjustRow !== null}
        title="Adjust stock"
        sub={adjustRow ? `${adjustRow.name} · ${adjustRow.sku}` : undefined}
        icon="SlidersHorizontal"
        onClose={() => setAdjustKey(null)}
      >
        {adjustRow ? (
          <form onSubmit={submitAdjust}>
            <div className="form-grid">
              <label className="field">
                <span>Product</span>
                <span className="select">
                  <select
                    value={adjustKey ?? ''}
                    onChange={(e) => {
                      setAdjustKey(e.target.value);
                      setAdjustError('');
                    }}
                  >
                    {rows.map((r) => (
                      <option key={r.key} value={r.key}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                  <Icon name="ChevronDown" size={15} />
                </span>
              </label>
              <label className="field">
                <span>Warehouse</span>
                <span className="select">
                  <select value={adjustWh} onChange={(e) => setAdjustWh(e.target.value as 'qty' | 'back')}>
                    <option value="qty">Main Branch</option>
                    {live || signedIn ? null : <option value="back">Reserve warehouse</option>}
                  </select>
                  <Icon name="ChevronDown" size={15} />
                </span>
              </label>
              <label className="field">
                <span>Adjustment</span>
                <span className="select">
                  <select value={adjustOp} onChange={(e) => setAdjustOp(e.target.value as AdjustOp)}>
                    <option value="add">Add units</option>
                    <option value="remove">Remove units</option>
                    <option value="set">Set quantity</option>
                  </select>
                  <Icon name="ChevronDown" size={15} />
                </span>
              </label>
              <label className="field">
                <span>Units</span>
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={adjustUnits}
                  onChange={(e) => setAdjustUnits(e.target.value)}
                  placeholder="0"
                  autoFocus
                />
              </label>
              <label className="field">
                <span>Reason</span>
                <span className="select">
                  <select value={adjustReason} onChange={(e) => setAdjustReason(e.target.value)}>
                    {REASONS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                  <Icon name="ChevronDown" size={15} />
                </span>
              </label>
            </div>
            <div id="stock-preview" className="preview-total" style={{ marginTop: 18 }}>
              <div>
                <span>Current stock</span>
                <b>{num(adjustCurrent)} units</b>
              </div>
              <div>
                <span>New stock</span>
                <b>{num(Math.max(0, adjustNew))} units</b>
              </div>
            </div>
            {live ? null : signedIn ? (
              <p className="note">Could not update stock — the backend is unreachable.</p>
            ) : (
              <p className="note">Demo adjustment — saved in this browser only.</p>
            )}
            {adjustError ? (
              <p className="form-error" role="alert">
                {adjustError}
              </p>
            ) : null}
            <div className="form-actions">
              <button type="button" className="btn close" onClick={() => setAdjustKey(null)}>
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={adjustSaving}>
                {adjustSaving ? 'Saving…' : 'Update stock'}
              </button>
            </div>
          </form>
        ) : null}
      </Modal>

    </div>
  );
}

export default InventoryPage;
