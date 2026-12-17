// DashboardPage — dashboard() from the HTML, plus the two panels the
// conversion brief adds (low-stock card, top selling products).
//
// HTML layout, in order: heading (date description, range select, New sale)
// -> KPI grid (kpi() + spark()) -> Revenue overview (revenueChart, line/bars
// switch, legend) + Sales by category (catRing) -> Recent sales (saleTable
// short) + Recent activity.
//
// DATA — demo by default, clearly labelled DEMO. When the backend is
// reachable the live figures are preferred:
//  - KPIs: GET /api/v1/reports/sales/weekly|monthly or /reports/sales
//    (revenue, estimated_net_profit, sale_count). The API has NO customer
//    count, so the Customers KPI stays a labelled demo figure.
//  - Revenue chart: daily revenue aggregated from GET /api/v1/pos/sales
//    (latest 100). The API has NO per-day profit series, so the live chart
//    plots Revenue only and says so.
//  - Category donut: GET /api/v1/reports/products/top (limit 100) grouped
//    by catalogue category; falls back to the demo catRing splits.
//  - Top selling products: GET /api/v1/reports/products/top (limit 5).
//  - Low stock: GET /api/v1/inventory/low-stock.
//  - Recent sales: GET /api/v1/pos/sales (totals only — no customer,
//    payment or line items, per API_INVENTORY.md §7).
// Any live call failing (unreachable, 401, 403) falls back to demo data
// with a visible "Demo data" label — but ONLY in the explicit demo
// preview. v2.6: when a real session is active, a failed live call shows
// an error and the user's figures as zero/empty, never the City Mart demo
// figures; nothing is ever presented as live when it is not.

import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useShop } from '../hooks/useShop';
import { useToast } from '../hooks/useToast';
import {
  BASE_CATEGORIES,
  CAT_COLORS,
  DEMO_CATEGORY_SPLITS,
  DEMO_DEFAULT_ACTIVITIES,
  demoSummaryForRange,
} from '../data/demo';
import {
  ApiError,
  catalogApi,
  inventoryApi,
  newIdempotencyKey,
  posApi,
  reportsApi,
  toNum,
} from '../services/api';
import type { ApiSalesReport, ApiTopProduct } from '../types';
import { dateAgo, money, num } from '../utils/format';
import { Icon } from '../components/Icon';
import { CategoryTag, Chip, Pill } from '../components/DataTable';
import { CatRing, Donut, Legend, Plot, RevenueChart, Spark } from '../components/Charts';
import type { ChartColor } from '../components/Charts';
import { Modal } from '../components/Modal';
import {
  BillRow,
  InvoiceModal,
  PanelHead,
  SaleTable,
  demoSaleRow,
  liveSaleRow,
  settleDemoSaleInShop,
  type SaleRow,
} from './shared';

type Range = 7 | 30 | 90;

interface KpiDef {
  label: string;
  value: string;
  icon: string;
  color: ChartColor;
  delta: number;
  idx: number;
  /** True when this KPI has no live source and always shows demo data. */
  demoOnly?: boolean;
}

export function DashboardPage() {
  const shop = useShop();
  const { notify } = useToast();
  const navigate = useNavigate();
  const currency = shop.store.currency;
  // v2.6: a signed-in user never sees demo figures — failed live calls
  // show an error and zero/empty values instead.
  const signedIn = shop.signedIn;

  const [range, setRange] = useState<Range>(7);
  const [chartMode, setChartMode] = useState<'line' | 'bars'>('line');
  const [liveState, setLiveState] = useState<'idle' | 'loading' | 'live' | 'demo'>('idle');
  const [liveSummary, setLiveSummary] = useState<ApiSalesReport | null>(null);
  const [liveDaily, setLiveDaily] = useState<{ labels: string[]; revenue: number[] } | null>(null);
  const [liveTop, setLiveTop] = useState<ApiTopProduct[] | null>(null);
  const [liveCatSplits, setLiveCatSplits] = useState<number[] | null>(null);
  const [liveLow, setLiveLow] = useState<{ product_id: string; sku: string; name: string }[] | null>(null);
  const [liveSales, setLiveSales] = useState<SaleRow[] | null>(null);

  const [categoryOpen, setCategoryOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [invoiceRow, setInvoiceRow] = useState<SaleRow | null>(null);
  const [settleBusy, setSettleBusy] = useState(false);
  const [settleError, setSettleError] = useState<string | null>(null);

  useEffect(() => {
    document.title = 'Dashboard · SMART TAJIR';
  }, []);

  // --- live figures -------------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    setLiveState('loading');
    // v2.4: drop every live figure from the previous range immediately, so
    // no stale live value from another range can be shown while the new
    // range loads (or if its fetch fails).
    setLiveSummary(null);
    setLiveDaily(null);
    setLiveTop(null);
    setLiveCatSplits(null);
    setLiveLow(null);
    setLiveSales(null);
    const now = new Date();
    const start = new Date(now);
    start.setDate(now.getDate() - (range - 1));
    const startISO = start.toISOString();
    const endISO = now.toISOString();
    const summaryP =
      range === 7
        ? reportsApi.salesWeekly()
        : range === 30
          ? reportsApi.salesMonthly()
          : reportsApi.sales(startISO, endISO);
    Promise.allSettled([
      summaryP,
      posApi.listSales(),
      reportsApi.topProducts(startISO, endISO, 5),
      reportsApi.topProducts(startISO, endISO, 100),
      inventoryApi.lowStock(),
      catalogApi.listProducts({ page_size: 100 }),
      catalogApi.listCategories(),
    ]).then(([summaryR, salesR, topR, topAllR, lowR, prodsR, catsR]) => {
      if (cancelled) return;
      if (summaryR.status === 'fulfilled') {
        setLiveSummary(summaryR.value);
        setLiveState('live');
      } else {
        setLiveSummary(null);
        setLiveState('demo');
      }
      if (salesR.status === 'fulfilled') {
        const byDay = new Map<string, { label: string; revenue: number; sort: number }>();
        for (const s of salesR.value) {
          if (!s.created_at) continue;
          const d = new Date(s.created_at);
          const key = d.toISOString().slice(0, 10);
          const label = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
          const cur = byDay.get(key) ?? { label, revenue: 0, sort: d.getTime() };
          cur.revenue += toNum(s.total_amount);
          byDay.set(key, cur);
        }
        const days = [...byDay.values()].sort((a, b) => a.sort - b.sort);
        setLiveDaily({ labels: days.map((d) => d.label), revenue: days.map((d) => d.revenue) });
        setLiveSales(salesR.value.slice(0, 3).map(liveSaleRow));
      } else {
        setLiveDaily(null);
        setLiveSales(null);
      }
      setLiveTop(topR.status === 'fulfilled' ? topR.value.items : null);
      setLiveLow(lowR.status === 'fulfilled' ? lowR.value.items : null);
      if (
        topAllR.status === 'fulfilled' &&
        prodsR.status === 'fulfilled' &&
        catsR.status === 'fulfilled'
      ) {
        const catById = new Map(catsR.value.map((c) => [c.id, c.name]));
        const catByProduct = new Map(
          prodsR.value.items.map((p) => [
            p.id,
            p.category_id ? (catById.get(p.category_id) ?? 'Groceries') : 'Groceries',
          ]),
        );
        const totals = new Map<string, number>();
        let grand = 0;
        for (const t of topAllR.value.items) {
          const cat = catByProduct.get(t.product_id) ?? 'Groceries';
          const v = toNum(t.sales_value);
          totals.set(cat, (totals.get(cat) ?? 0) + v);
          grand += v;
        }
        setLiveCatSplits(
          shop.categories.map((c) => (grand ? ((totals.get(c) ?? 0) / grand) * 100 : 0)),
        );
      } else {
        setLiveCatSplits(null);
      }
    });
    return () => {
      cancelled = true;
    };
    // shop.categories is stable in practice; refetch when it changes.
  }, [range, shop.categories]);

  // --- demo summary (HTML summary(): dataSets + new-sale deltas) ----------
  const demo = useMemo(() => {
    // v2.4: all four KPIs come from the single range-keyed helper, so they
    // can never be read from different ranges. Fresh demo sales are folded
    // into the last bucket and the totals are re-summed from the series.
    const summary = demoSummaryForRange(range);
    const revenue = [...summary.set.revenue];
    const profit = [...summary.set.profit];
    const fresh = shop.sales.filter((s) => s.newSale);
    revenue[6] += fresh.reduce((a, s) => a + s.total - s.tax, 0);
    profit[6] += fresh.reduce(
      (a, s) => a + s.total - s.tax - s.items.reduce((b, p) => b + p.cost * p.qty, 0),
      0,
    );
    return {
      labels: summary.set.labels,
      revenue,
      profit,
      orders: summary.orders + fresh.length,
      customers: summary.customers,
      change: summary.set.change,
      rev: revenue.reduce((a, b) => a + b, 0),
      net: profit.reduce((a, b) => a + b, 0),
    };
  }, [range, shop.sales]);

  const isLive = liveState === 'live' && liveSummary !== null;
  const liveRev = liveSummary ? toNum(liveSummary.revenue) : 0;
  const liveNet = liveSummary ? toNum(liveSummary.estimated_net_profit) : 0;
  const liveOrders = liveSummary ? liveSummary.sale_count : 0;

  const kpis: KpiDef[] = [
    {
      label: 'Total sales',
      value: money(isLive ? liveRev : signedIn ? 0 : demo.rev, currency, true),
      icon: 'Wallet',
      color: 'cyan',
      delta: demo.change[0],
      idx: 0,
    },
    {
      label: 'Net profit',
      value: money(isLive ? liveNet : signedIn ? 0 : demo.net, currency, true),
      icon: 'TrendingUp',
      color: 'violet',
      delta: demo.change[1],
      idx: 1,
    },
    {
      label: 'Total orders',
      value: num(isLive ? liveOrders : signedIn ? 0 : demo.orders),
      icon: 'ShoppingBag',
      color: 'mint',
      delta: demo.change[2],
      idx: 2,
    },
    {
      label: 'Customers',
      value: num(signedIn ? 0 : demo.customers),
      icon: 'UsersRound',
      color: 'gold',
      delta: demo.change[3],
      idx: 3,
      demoOnly: true, // the API has no customer count
    },
  ];

  const vsText = range === 7 ? 'vs last week' : range === 30 ? 'vs last month' : 'vs last 90d';

  // --- recent sales / activity --------------------------------------------
  const recentRows: SaleRow[] =
    liveSales ?? shop.sales.slice(0, 3).map((s) => demoSaleRow(s, (id) => shop.contactById(id)?.name ?? 'Walk-in customer'));
  // v2.6: signed in, the demo activity feed is not the user's activity.
  const activities = signedIn ? shop.events : [...shop.events, ...DEMO_DEFAULT_ACTIVITIES];

  const activityRows = (limit: number) => (
    <div className="activity-list">
      {activities.slice(0, limit).map((a, i) => (
        <button
          key={i}
          type="button"
          className="activity"
          onClick={() => {
            if (a.go) navigate(`/${a.go}`);
          }}
        >
          <Chip icon={a.icon} color={a.color} size={17} />
          <span>
            <b>{a.title}</b>
            <small>{a.info}</small>
          </span>
        </button>
      ))}
    </div>
  );

  // --- top selling (demo: aggregate the demo ledger) ----------------------
  const topDemo = useMemo(() => {
    const map = new Map<number, { name: string; category: string; qty: number; revenue: number }>();
    for (const s of shop.sales) {
      for (const it of s.items) {
        const cur = map.get(it.id) ?? { name: it.name, category: it.category, qty: 0, revenue: 0 };
        cur.qty += it.qty;
        cur.revenue += it.qty * it.price;
        map.set(it.id, cur);
      }
    }
    return [...map.values()].sort((a, b) => b.qty - a.qty).slice(0, 5);
  }, [shop.sales]);

  // --- category splits ------------------------------------------------------
  // v2.6: signed in with no live splits, the splits are zeros — never the
  // demo category splits.
  const splits = liveCatSplits ?? (signedIn ? [0, 0, 0, 0, 0] : DEMO_CATEGORY_SPLITS[range]);
  const totalOrders = isLive ? liveOrders : signedIn ? 0 : demo.orders;

  // --- invoice settle -------------------------------------------------------
  const settleInvoice = async (row: SaleRow) => {
    setSettleError(null);
    if (row.live && row.apiId) {
      setSettleBusy(true);
      try {
        const due = row.balanceDue ?? toNum((await posApi.getSale(row.apiId)).balance_due);
        if (due > 0) {
          await posApi.salePayment(row.apiId, {
            method: 'cash',
            amount: due,
            idempotency_key: newIdempotencyKey(),
          });
        }
        setLiveSales((prev) =>
          prev ? prev.map((r) => (r.key === row.key ? { ...r, status: 'Paid', payment: 'Cash' } : r)) : prev,
        );
        setInvoiceRow({ ...row, status: 'Paid', payment: 'Cash' });
        notify('Cash payment recorded');
      } catch (err) {
        setSettleError(err instanceof ApiError ? err.message : 'Payment failed. Try again.');
      } finally {
        setSettleBusy(false);
      }
      return;
    }
    if (row.demoId !== undefined && settleDemoSaleInShop(shop, row.demoId)) {
      setInvoiceRow({ ...row, status: 'Paid', payment: 'Cash' });
      notify('Cash payment recorded');
    }
  };

  return (
    <div className="dash">
      <div className="heading">
        <div>
          <h1>Dashboard</h1>
          <p>{dateAgo(0, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
        </div>
        <div className="actions">
          <div className="date-select">
            <Icon name="CalendarDays" size={16} />
            <label className="select">
              <Icon name="ChevronDown" size={15} />
              <select
                value={range}
                onChange={(e) => setRange(Number(e.target.value) as Range)}
                aria-label="Date range"
              >
                <option value={7}>Last 7 days</option>
                <option value={30}>Last 30 days</option>
                <option value={90}>Last 90 days</option>
              </select>
            </label>
          </div>
          <button type="button" className="btn primary" onClick={() => navigate('/pos')}>
            <Icon name="Plus" size={17} />
            New sale
          </button>
        </div>
      </div>

      <p className="note">
        {liveState === 'loading' ? (
          'Loading live figures…'
        ) : isLive ? (
          <>
            <span className="pill mint">Live data</span> Revenue, profit and orders from the backend
            reports API.{' '}
            {signedIn
              ? 'The Customers figure has no live source and is shown as zero.'
              : 'The Customers figure is demo data — the API has no customer count.'}
          </>
        ) : signedIn ? (
          <>
            Could not load your live figures — the backend is unreachable. Your figures are shown
            as zero, not demo data.
          </>
        ) : (
          <>
            <span className="pill gold">Demo data</span> Backend unreachable or not signed in — showing
            the City Mart demo figures.
          </>
        )}
      </p>

      <div className="kpi-grid">
        {kpis.map((k) => (
          <article key={k.label} className={`panel kpi ${k.color}`}>
            <div className="kpi-top">
              <Chip icon={k.icon} color={k.color} size={19} />
              <span>{k.label}</span>
            </div>
            <div className="kpi-value">{k.value}</div>
            <div className="kpi-foot">
              {isLive && !k.demoOnly ? (
                <>
                  <b>Live</b>
                  <span>from the reports API</span>
                </>
              ) : k.demoOnly && isLive ? (
                <>
                  <b>{signedIn ? '—' : 'Demo'}</b>
                  <span>no live source</span>
                </>
              ) : signedIn ? (
                <>
                  <b>—</b>
                  <span>No live data</span>
                </>
              ) : (
                <>
                  <b>
                    <Icon name="TrendingUp" size={15} />
                    {num(k.delta, 1)}%
                  </b>
                  <span>{vsText}</span>
                </>
              )}
            </div>
            <Spark color={k.color} index={k.idx} />
          </article>
        ))}
      </div>

      <div className="dash-grid graph-row">
        <section className="panel rev-panel">
          <PanelHead
            title="Revenue overview"
            actions={
              <div className="segment chart-switch">
                <button
                  type="button"
                  aria-pressed={chartMode === 'line'}
                  className={chartMode === 'line' ? 'selected' : ''}
                  onClick={() => setChartMode('line')}
                >
                  <Icon name="ChartSpline" size={17} />
                  <span className="sr">Line chart</span>
                </button>
                <button
                  type="button"
                  aria-pressed={chartMode === 'bars'}
                  className={chartMode === 'bars' ? 'selected' : ''}
                  onClick={() => setChartMode('bars')}
                >
                  <Icon name="ChartColumn" size={17} />
                  <span className="sr">Bar chart</span>
                </button>
              </div>
            }
          />
          {isLive ? (
            <>
              <Legend labels={['Revenue']} colors={['cyan']} />
              {liveDaily && liveDaily.labels.length > 0 ? (
                <Plot
                  labels={liveDaily.labels}
                  series={[{ label: 'Revenue', color: 'cyan', values: liveDaily.revenue }]}
                  mode={chartMode}
                  height={184}
                  currency={currency}
                />
              ) : (
                <p className="note">No live sales in this period.</p>
              )}
              <p className="note">
                Daily revenue from the latest 100 sales. The live API has no per-day profit series, so
                Net profit is not plotted.
              </p>
            </>
          ) : signedIn ? (
            <p className="note">Could not load your revenue — the backend is unreachable.</p>
          ) : (
            <>
              <Legend labels={['Revenue', 'Net profit']} colors={['cyan', 'violet']} />
              <RevenueChart days={range} mode={chartMode} height={184} currency={currency} />
            </>
          )}
        </section>

        <section className="panel categories">
          <PanelHead
            title="Sales by category"
            actions={
              <button
                type="button"
                className="icon-btn"
                title="Category details"
                aria-label="Category details"
                onClick={() => setCategoryOpen(true)}
              >
                <Icon name="Ellipsis" size={18} />
              </button>
            }
          />
          {isLive && liveCatSplits ? (
            <Donut
              data={BASE_CATEGORIES.map((c, i) => ({
                label: c,
                value: splits[i],
                color: CAT_COLORS[i] as ChartColor,
              }))}
              title={num(totalOrders)}
              subtitle="Orders"
            />
          ) : signedIn ? (
            <p className="note">Could not load your category sales — the backend is unreachable.</p>
          ) : (
            <CatRing days={range} orders={totalOrders} />
          )}
        </section>
      </div>

      <div className="dash-grid last-row">
        <section className="panel transactions">
          <PanelHead
            title="Recent sales"
            actions={
              <Link className="textlink" to="/sales">
                View all
              </Link>
            }
          />
          <SaleTable rows={recentRows} short onRowClick={setInvoiceRow} currency={currency} />
        </section>
        <section className="panel activity-panel">
          <PanelHead
            title="Recent activity"
            actions={
              <button type="button" className="textlink" onClick={() => setActivityOpen(true)}>
                View all
              </button>
            }
          />
          {activityRows(3)}
        </section>
      </div>

      <div className="dash-grid last-row">
        <section className="panel">
          <PanelHead
            title="Low stock"
            actions={
              <Link className="textlink" to="/inventory">
                View all
              </Link>
            }
          />
          {isLive && liveLow ? (
            liveLow.length ? (
              <div>
                {liveLow.slice(0, 5).map((p) => (
                  <BillRow
                    key={p.product_id}
                    k={
                      <span>
                        {p.name} <small className="muted">{p.sku}</small>
                      </span>
                    }
                    v={<Pill status="Low stock" />}
                  />
                ))}
                <p className="note">At or below reorder level. The live API returns no quantities.</p>
              </div>
            ) : (
              <p className="note">All products are above their reorder levels.</p>
            )
          ) : shop.lowStock().length ? (
            <div>
              {shop.lowStock().slice(0, 5).map((p) => (
                <BillRow
                  key={p.id}
                  k={
                    <span>
                      {p.name} <small className="muted">{p.qty} left</small>
                    </span>
                  }
                  v={<Pill status={p.qty === 0 ? 'Out of stock' : 'Low stock'} />}
                />
              ))}
            </div>
          ) : signedIn && shop.products.length === 0 ? (
            <p className="note">You have no products yet — add your first product.</p>
          ) : (
            <p className="note">All products are above their reorder levels.</p>
          )}
        </section>

        <section className="panel">
          <PanelHead title="Top selling products" />
          {isLive && liveTop ? (
            liveTop.length ? (
              <div>
                {liveTop.map((t, i) => (
                  <BillRow
                    key={t.product_id}
                    k={
                      <span>
                        {i + 1}. {t.name} <small className="muted">{t.sku}</small>
                      </span>
                    }
                    v={
                      <span>
                        {num(toNum(t.quantity))} sold · {money(toNum(t.sales_value), currency)}
                      </span>
                    }
                  />
                ))}
              </div>
            ) : (
              <p className="note">No live sales in this period.</p>
            )
          ) : topDemo.length ? (
            <div>
              {topDemo.map((t, i) => (
                <BillRow
                  key={t.name}
                  k={
                    <span>
                      {i + 1}. {t.name} <small className="muted">{t.category}</small>
                    </span>
                  }
                  v={
                    <span>
                      {num(t.qty)} sold · {money(t.revenue, currency)}
                    </span>
                  }
                />
              ))}
            </div>
          ) : (
            <p className="note">No sales yet.</p>
          )}
        </section>
      </div>

      {/* Sales by category — the HTML's categoryDetails() modal. */}
      <Modal
        open={categoryOpen}
        title="Sales by category"
        sub={`Last ${range} days`}
        icon="ChartPie"
        className="small-modal"
        onClose={() => setCategoryOpen(false)}
      >
        <div className="category-list">
          {BASE_CATEGORIES.map((c, i) => (
            <BillRow
              key={c}
              k={<CategoryTag category={c} categories={shop.categories} />}
              v={`${num(splits[i], 1)}%`}
            />
          ))}
        </div>
        <BillRow k="Total orders" v={num(totalOrders)} className="total" />
        {isLive && !liveCatSplits ? (
          <p className="note">
            {signedIn
              ? 'Category split is not available from the live API.'
              : 'Category split: demo data.'}
          </p>
        ) : null}
        <div className="form-actions">
          <button
            type="button"
            className="btn primary"
            onClick={() => {
              setCategoryOpen(false);
              navigate('/analytics');
            }}
          >
            <Icon name="ChartNoAxesCombined" size={17} />
            View report
          </button>
        </div>
      </Modal>

      {/* Recent activity — the HTML's `activity` modal (12 items). */}
      <Modal
        open={activityOpen}
        title="Recent activity"
        sub="Latest updates from your store"
        className="activity-modal"
        onClose={() => setActivityOpen(false)}
      >
        {activityRows(12)}
      </Modal>

      <InvoiceModal
        open={invoiceRow !== null}
        row={invoiceRow}
        currency={currency}
        storeName={shop.store.name}
        storeAddress={shop.store.address}
        banner={
          invoiceRow?.live
            ? 'Live sale from the backend. Line items are not returned by the live API.'
            : undefined
        }
        onClose={() => {
          setInvoiceRow(null);
          setSettleError(null);
        }}
        onSettle={settleInvoice}
        settleBusy={settleBusy}
        settleError={settleError}
      />
    </div>
  );
}

export default DashboardPage;
