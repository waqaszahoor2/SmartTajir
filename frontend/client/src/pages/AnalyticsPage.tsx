// AnalyticsPage — /analytics. Ported from the HTML's analyticsView()
// (revenueChart, catRing, donut, plot stack, financial summary).
//
// Data: GET /api/v1/reports/sales (per-bucket ranges), /reports/products/top,
// /expenses and /reports/inventory when the backend is reachable — the
// backend has NO timeseries endpoint, so the chart series are built from
// per-bucket summary calls (7 daily buckets for 7 days, 5 weekly buckets
// for 30 days). Otherwise the HTML's hard-coded DEMO dataSets are used,
// clearly labelled DEMO — the HTML's fictional figures are never presented
// as real. Losses are synthetic ratios in the HTML; live mode has no loss
// tracking on the backend, so losses are shown as 0 with a note.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useShop } from '../hooks/useShop';
import { useToast } from '../hooks/useToast';
import { expensesApi, reportsApi, toNum } from '../services/api';
import type { ApiSalesReport, ApiTopProduct } from '../types';
import { DEMO_CATEGORY_SPLITS, DEMO_DATA_SETS, DEMO_LOSS_RATIOS } from '../data/demo';
import { dateAgo, money, num } from '../utils/format';
import { DataTable } from '../components/DataTable';
import { Chip } from '../components/DataTable';
import { Icon } from '../components/Icon';
import { CatRing, Donut, Legend, Plot } from '../components/Charts';

type ReportType = 'revenue' | 'profit' | 'category';
type Days = 7 | 30;

interface LiveData {
  labels: string[];
  revenue: number[];
  profit: number[];
  expenses: number[];
  losses: number[];
  orders: number;
  growth: number | null;
  top: ApiTopProduct[];
  expenseByCat: { label: string; value: number }[];
  lowStock: { id: string; sku: string; name: string }[];
  valuation: number;
}

function isoDay(offsetDaysAgo: number, endOfDay: boolean): string {
  const d = new Date();
  d.setDate(d.getDate() - offsetDaysAgo);
  if (endOfDay) d.setHours(23, 59, 59, 999);
  else d.setHours(0, 0, 0, 0);
  return d.toISOString();
}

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

export function AnalyticsPage() {
  const shop = useShop();
  const { notify } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [reportType, setReportType] = useState<ReportType>('revenue');
  const [days, setDays] = useState<Days>(7);
  const [chartMode, setChartMode] = useState<'line' | 'bars'>('line');
  const [source, setSource] = useState<'loading' | 'live' | 'demo'>('loading');
  const [liveData, setLiveData] = useState<LiveData | null>(null);
  const loadedRef = useRef(false);
  const currency = shop.store.currency;

  // Deep-link from the Assistant: /analytics?days=7|30.
  useEffect(() => {
    const d = searchParams.get('days');
    if (d === '7' || d === '30') {
      setDays(Number(d) as Days);
      setSearchParams({}, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (loadedRef.current) return;
    loadedRef.current = true;
    void loadLive(7);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadLive = async (d: Days) => {
    setSource('loading');
    try {
      // Buckets: 7 daily buckets, or 5 weekly buckets for 30 days.
      const bucketEnds = d === 7 ? [6, 5, 4, 3, 2, 1, 0] : [29, 22, 15, 8, 1];
      const bucketStarts = d === 7 ? [6, 5, 4, 3, 2, 1, 0] : [23, 16, 9, 2, 0];
      const labels = bucketEnds.map((end) => dateAgo(end));
      const bucketCalls = bucketEnds.map((end, i) => reportsApi.sales(isoDay(bucketStarts[i], false), isoDay(end, true)));
      const prev = await reportsApi.sales(isoDay(d * 2 - 1, false), isoDay(d, true));
      const buckets = await Promise.all(bucketCalls);
      const [top, expenses, inv] = await Promise.all([
        reportsApi.topProducts(isoDay(d - 1, false), isoDay(0, true), 10),
        expensesApi.list({ page_size: 100 }),
        reportsApi.inventory(),
      ]);
      const revenue = buckets.map((b: ApiSalesReport) => toNum(b.revenue));
      const profit = buckets.map((b: ApiSalesReport) => toNum(b.estimated_net_profit));
      const expensesArr = buckets.map((b: ApiSalesReport) => toNum(b.expenses));
      const losses = buckets.map(() => 0);
      const revTotal = revenue.reduce((a, b) => a + b, 0);
      const prevRev = toNum(prev.revenue);
      const rangeStart = new Date();
      rangeStart.setDate(rangeStart.getDate() - (d - 1));
      rangeStart.setHours(0, 0, 0, 0);
      const expenseByCat = expenses.items
        .filter((e) => new Date(e.incurred_at) >= rangeStart)
        .reduce<{ label: string; value: number }[]>((acc, e) => {
          const found = acc.find((r) => r.label === e.category);
          if (found) found.value += toNum(e.amount);
          else acc.push({ label: e.category, value: toNum(e.amount) });
          return acc;
        }, [])
        .sort((a, b) => b.value - a.value);
      setLiveData({
        labels,
        revenue,
        profit,
        expenses: expensesArr,
        losses,
        orders: buckets.reduce((a, b) => a + b.sale_count, 0),
        growth: prevRev > 0 ? ((revTotal - prevRev) / prevRev) * 100 : null,
        top: top.items,
        expenseByCat,
        lowStock: inv.low_stock,
        valuation: toNum(inv.valuation),
      });
      setSource('live');
    } catch {
      setSource('demo');
      setLiveData(null);
    }
  };

  const onDaysChange = (d: Days) => {
    setDays(d);
    if (source === 'live' || source === 'loading') void loadLive(d);
  };

  const live = source === 'live' && liveData !== null;
  const demo = DEMO_DATA_SETS[days];
  // v2.6: a signed-in user never sees demo figures — a failed live call
  // shows an error and zero/empty values instead.
  const signedIn = shop.signedIn;

  // --- demo-derived figures (labelled DEMO) ---
  const demoRev = demo.revenue.reduce((a, b) => a + b, 0);
  const demoNet = demo.profit.reduce((a, b) => a + b, 0);
  const demoLosses = demo.revenue.map((r, i) => r * (DEMO_LOSS_RATIOS[i] ?? 0.03));
  const demoLossTotal = demoLosses.reduce((a, b) => a + b, 0);
  const demoExpense = demo.revenue.map((r, i) => r - demoLosses[i] - demo.profit[i]);
  const demoExpenseTotal = demoExpense.reduce((a, b) => a + b, 0);

  const rev = live && liveData ? liveData.revenue.reduce((a, b) => a + b, 0) : signedIn ? 0 : demoRev;
  const net = live && liveData ? liveData.profit.reduce((a, b) => a + b, 0) : signedIn ? 0 : demoNet;
  const lossTotal = live ? 0 : signedIn ? 0 : demoLossTotal;
  const expenseTotal = live && liveData ? liveData.expenses.reduce((a, b) => a + b, 0) : signedIn ? 0 : demoExpenseTotal;
  const orders = live && liveData ? liveData.orders : signedIn ? 0 : demo.orders;
  const growth = live && liveData ? liveData.growth : signedIn ? null : demo.change[0];

  const labels = live && liveData ? liveData.labels : signedIn ? [] : demo.labels;
  const revenueSeries = live && liveData ? liveData.revenue : signedIn ? [] : demo.revenue;
  const profitSeries = live && liveData ? liveData.profit : signedIn ? [] : demo.profit;
  const expenseSeries = live && liveData ? liveData.expenses : signedIn ? [] : demoExpense;
  const lossSeries = live && liveData ? liveData.losses : signedIn ? [] : demoLosses;

  const margin = rev ? (net / rev) * 100 : 0;
  const breakdown = [
    { label: 'Expenses', value: rev ? (expenseTotal / rev) * 100 : 0, color: 'violet' as const },
    { label: 'Net profit', value: margin, color: 'mint' as const },
    { label: 'Losses', value: rev ? (lossTotal / rev) * 100 : 0, color: 'gold' as const },
  ];

  const lowStockDemo = useMemo(() => shop.lowStock(), [shop]);
  const expenseBreakdown = useMemo(() => {
    if (live && liveData) return liveData.expenseByCat;
    // v2.6: signed in with no live data — never the demo category splits.
    if (signedIn) return [];
    const splits = DEMO_CATEGORY_SPLITS[days];
    const cats = shop.categories;
    return splits.map((pct, i) => ({ label: cats[i] ?? `Category ${i + 1}`, value: (demoExpenseTotal * pct) / 100 }));
  }, [live, liveData, days, demoExpenseTotal, shop.categories, signedIn]);

  const exportReport = () => {
    downloadCsv('report', [
      ['Metric', 'Amount'],
      ['Revenue', rev],
      ['Operating expenses', expenseTotal],
      ['Losses & write-offs', lossTotal],
      ['Net profit', net],
      ['Orders', orders],
      [],
      ['Top products', 'Quantity', 'Sales value'],
      ...(live && liveData
        ? liveData.top.map((t) => [t.name, toNum(t.quantity), toNum(t.sales_value)])
        : []),
    ]);
    notify('Exported report.csv');
  };

  const minis = [
    { label: 'Revenue', value: money(rev, currency, true), icon: 'Wallet', color: 'cyan' },
    { label: 'Net profit', value: money(net, currency, true), icon: 'TrendingUp', color: 'mint' },
    { label: 'Losses', value: money(lossTotal, currency), icon: 'TrendingDown', color: 'red' },
    { label: 'Sales growth', value: growth === null ? '—' : `+${num(growth, 1)}%`, icon: 'ChartNoAxesCombined', color: 'violet' },
  ];

  return (
    <div>
      <div className="heading">
        <div>
          <h1>Analytics &amp; reports</h1>
          <p>
            Revenue, profit and costs for the last {days} days.{' '}
            {live ? (
              <span className="pill mint">Live</span>
            ) : signedIn ? null : (
              <span className="pill gold">DEMO</span>
            )}
          </p>
        </div>
        <div className="actions">
          <label className="date-select">
            <Icon name="CalendarDays" size={16} />
            <span className="select">
              <select
                value={days}
                onChange={(e) => onDaysChange(Number(e.target.value) as Days)}
                aria-label="Report period"
              >
                <option value={7}>Last 7 days</option>
                <option value={30}>Last 30 days</option>
              </select>
              <Icon name="ChevronDown" size={15} />
            </span>
          </label>
          <button type="button" className="btn primary" onClick={exportReport}>
            <Icon name="Download" size={17} /> Export report
          </button>
        </div>
      </div>

      {source === 'loading' ? <p className="note">Loading reports…</p> : null}
      {live ? null : signedIn ? (
        <p className="note">
          Could not load your reports — the backend is unreachable. Your figures are shown as zero,
          not demo data.
        </p>
      ) : (
        <p className="note">
          Showing demo figures — the backend is unreachable. The HTML&apos;s hard-coded report totals do not
          reconcile with the demo sales ledger and are shown only as sample data.
        </p>
      )}

      <div className="segment tabs" role="tablist" aria-label="Report type">
        {(
          [
            ['revenue', 'Revenue'],
            ['profit', 'Profit'],
            ['category', 'Category'],
          ] as [ReportType, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={reportType === key}
            className={reportType === key ? 'selected' : ''}
            onClick={() => setReportType(key)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="mini-grid grid4" style={{ marginTop: 18 }}>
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

      {reportType === 'revenue' ? (
        <div className="dash-grid report-row">
          <section className="panel">
            <div className="panel-head">
              <div>
                <h2>Revenue &amp; profit</h2>
              </div>
              <span className="segment chart-switch">
                <button
                  type="button"
                  className={chartMode === 'line' ? 'selected' : ''}
                  aria-label="Area chart"
                  onClick={() => setChartMode('line')}
                >
                  <Icon name="ChartSpline" size={17} />
                </button>
                <button
                  type="button"
                  className={chartMode === 'bars' ? 'selected' : ''}
                  aria-label="Bar chart"
                  onClick={() => setChartMode('bars')}
                >
                  <Icon name="ChartColumn" size={17} />
                </button>
              </span>
            </div>
            <Legend labels={['Revenue', 'Net profit']} colors={['cyan', 'violet']} />
            {signedIn && !live ? (
              <p className="note" style={{ padding: '0 20px 18px' }}>
                Could not load your sales trend — the backend is unreachable.
              </p>
            ) : (
              <Plot
                labels={labels}
                series={[
                  { label: 'Revenue', color: 'cyan', values: revenueSeries },
                  { label: 'Net profit', color: 'violet', values: profitSeries },
                ]}
                mode={chartMode}
                height={202}
                currency={currency}
              />
            )}
          </section>
          <section className="panel">
            <div className="panel-head">
              <div>
                <h2>Revenue breakdown</h2>
              </div>
            </div>
            <Donut data={breakdown} title={`${num(margin, 1)}%`} subtitle="Net margin" />
          </section>
        </div>
      ) : null}

      {reportType === 'profit' ? (
        <div className="dash-grid report-row second">
          <section className="panel">
            <div className="panel-head">
              <div>
                <h2>Profit, expenses &amp; losses</h2>
              </div>
            </div>
            <Legend labels={['Profit', 'Expenses', 'Losses']} colors={['mint', 'violet', 'gold']} />
            {signedIn && !live ? (
              <p className="note" style={{ padding: '0 20px 18px' }}>
                Could not load your profit, expenses and losses — the backend is unreachable.
              </p>
            ) : (
              <Plot
                labels={labels}
                series={[
                  { label: 'Profit', color: 'mint', values: profitSeries },
                  { label: 'Expenses', color: 'violet', values: expenseSeries },
                  { label: 'Losses', color: 'gold', values: lossSeries },
                ]}
                mode="stack"
                height={178}
                currency={currency}
              />
            )}
          </section>
          <section className="panel financial">
            <div className="panel-head">
              <div>
                <h2>Profit &amp; loss</h2>
              </div>
            </div>
            <div className="bill-row">
              <span>Revenue</span>
              <b>{money(rev, currency)}</b>
            </div>
            <div className="bill-row">
              <span>Operating expenses</span>
              <b>− {money(expenseTotal, currency)}</b>
            </div>
            <div className="bill-row">
              <span>Losses &amp; write-offs</span>
              <b>− {money(lossTotal, currency)}</b>
            </div>
            <div className="bill-row total">
              <span>Net profit</span>
              <b>{money(net, currency)}</b>
            </div>
            {live ? (
              <p className="note">The backend has no loss tracking — losses are shown as 0.</p>
            ) : signedIn ? (
              <p className="note">Could not load your reports — the backend is unreachable.</p>
            ) : (
              <p className="note">Losses are synthetic ratios from the demo data, not a real ledger.</p>
            )}
          </section>
        </div>
      ) : null}

      {reportType === 'category' ? (
        <div className="dash-grid report-row">
          <section className="panel">
            <div className="panel-head">
              <div>
                <h2>Sales by category</h2>
              </div>
            </div>
            {live && liveData ? (
              <Donut
                data={liveData.top.slice(0, 5).map((t, i) => ({
                  label: t.name,
                  value: (toNum(t.sales_value) / (rev || 1)) * 100,
                  color: (['cyan', 'violet', 'mint', 'gold', 'pink'] as const)[i],
                }))}
                title={num(orders)}
                subtitle="Orders"
              />
            ) : signedIn ? (
              <p className="note" style={{ padding: '0 20px 18px' }}>
                Could not load your category sales — the backend is unreachable.
              </p>
            ) : (
              <CatRing days={days} />
            )}
            {live ? <p className="note">Top products by sales value — the backend has no category sales breakdown.</p> : null}
          </section>
          <section className="panel">
            <div className="panel-head">
              <div>
                <h2>Top products</h2>
              </div>
            </div>
            {live && liveData ? (
              <DataTable
                heads={['Product', 'Quantity', 'Sales value']}
                rows={liveData.top.map((t) => (
                  <tr key={t.product_id}>
                    <td>{t.name}</td>
                    <td>{num(toNum(t.quantity))}</td>
                    <td className="sum">{money(toNum(t.sales_value), currency)}</td>
                  </tr>
                ))}
                noData="No sales in this period"
              />
            ) : signedIn ? (
              <p className="note" style={{ padding: '0 20px 18px' }}>
                Could not load your category sales — the backend is unreachable.
              </p>
            ) : (
              <DataTable
                heads={['Category', 'Share']}
                rows={DEMO_CATEGORY_SPLITS[days].map((pct, i) => (
                  <tr key={shop.categories[i] ?? i}>
                    <td>{shop.categories[i] ?? `Category ${i + 1}`}</td>
                    <td className="sum">{num(pct, 1)}%</td>
                  </tr>
                ))}
              />
            )}
          </section>
        </div>
      ) : null}

      <div className="grid2" style={{ marginTop: 18 }}>
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>Expense breakdown</h2>
              <p>By category, last {days} days</p>
            </div>
          </div>
          {expenseBreakdown.length > 0 ? (
            <div style={{ padding: '0 20px 18px' }}>
              {expenseBreakdown.map((e) => (
                <div key={e.label} className="bill-row">
                  <span>{e.label}</span>
                  <b>{money(e.value, currency)}</b>
                </div>
              ))}
              <div className="bill-row total">
                <span>Total expenses</span>
                <b>{money(expenseTotal, currency)}</b>
              </div>
            </div>
          ) : (
            <p className="note" style={{ padding: '0 20px 18px' }}>
              {signedIn
                ? 'Could not load your expenses — the backend is unreachable.'
                : 'No expenses recorded in this period.'}
            </p>
          )}
        </section>
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>Low-stock trend</h2>
              <p>{live && liveData ? `Inventory value ${money(liveData.valuation, currency)}` : 'Products at or below reorder level'}</p>
            </div>
          </div>
          {live && liveData ? (
            liveData.lowStock.length > 0 ? (
              <div style={{ padding: '0 20px 18px' }}>
                {liveData.lowStock.map((p) => (
                  <div key={p.id} className="bill-row">
                    <span>
                      {p.name} <small>· {p.sku}</small>
                    </span>
                    <b className="warn">Low stock</b>
                  </div>
                ))}
              </div>
            ) : (
              <p className="note" style={{ padding: '0 20px 18px' }}>
                No products are low on stock.
              </p>
            )
          ) : signedIn ? (
            <p className="note" style={{ padding: '0 20px 18px' }}>
              Could not load your stock — the backend is unreachable.
            </p>
          ) : lowStockDemo.length > 0 ? (
            <div style={{ padding: '0 20px 18px' }}>
              {lowStockDemo.map((p) => (
                <div key={p.id} className="bill-row">
                  <span>
                    {p.name} <small>· {num(p.qty)} left, reorder at {num(p.min)}</small>
                  </span>
                  <b className={p.qty === 0 ? 'warn' : ''}>{p.qty === 0 ? 'Out of stock' : 'Low stock'}</b>
                </div>
              ))}
            </div>
          ) : (
            <p className="note" style={{ padding: '0 20px 18px' }}>
              No products are low on stock.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}

export default AnalyticsPage;
