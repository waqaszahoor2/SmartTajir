// SalesPage — salesView() / selectedSales() / saleTable() / dateDialog()
// / exportData('sales') from the HTML, verbatim in structure and copy,
// with the date-range control as pills (Today / 7 Days / 30 Days / Custom)
// per the conversion brief, and KPI cards summarising the shown sales.
//
// DATA — demo by default, clearly labelled DEMO. When the backend is
// reachable, GET /api/v1/pos/sales supplies the rows (latest 100, totals
// only — NO line items, NO customer, NO payment method, NO filters or
// pagination on the endpoint, per API_INVENTORY.md §7). Filtering,
// grouping and pagination therefore happen client-side over the fetched
// rows. The live trend chart plots daily revenue only: the API has no
// per-day profit series. Any live call failing falls back to demo data
// with a visible "Demo data" label — but ONLY in the explicit demo
// preview. v2.6: when a real session is active, a failed live call shows
// an error and an empty history, never the City Mart demo sales.

import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useShop } from '../hooks/useShop';
import { useToast } from '../hooks/useToast';
import { DEMO_DATA_SETS } from '../data/demo';
import { ApiError, healthApi, newIdempotencyKey, posApi, toNum } from '../services/api';
import { dateAgo, dateKey, money, num } from '../utils/format';
import { Icon } from '../components/Icon';
import { Chip, Pager } from '../components/DataTable';
import { Legend, Plot } from '../components/Charts';
import type { ChartColor } from '../components/Charts';
import { Modal } from '../components/Modal';
import {
  InvoiceModal,
  PanelHead,
  SaleTable,
  demoSaleRow,
  downloadCsv,
  liveSaleRow,
  settleDemoSaleInShop,
  type SaleRow,
} from './shared';

type Range = 'today' | 7 | 30 | 'custom';
type StatusFilter = 'All' | 'Paid' | 'Pending';

const PAGE_SIZE = 5;

interface ChartData {
  labels: string[];
  series: { label: string; color: ChartColor; values: number[] }[];
  legend: string[];
  mode: 'line' | 'bars';
}

export function SalesPage() {
  const shop = useShop();
  const { notify } = useToast();
  const navigate = useNavigate();
  const currency = shop.store.currency;
  // v2.6: a signed-in user never sees demo sales — a failed live call
  // shows an error and an empty history instead.
  const signedIn = shop.signedIn;

  const [range, setRange] = useState<Range>(7);
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [filter, setFilter] = useState<StatusFilter>('All');
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [liveState, setLiveState] = useState<'idle' | 'loading' | 'live' | 'demo'>('idle');
  const [liveRows, setLiveRows] = useState<SaleRow[] | null>(null);
  const [invoiceRow, setInvoiceRow] = useState<SaleRow | null>(null);
  const [settleBusy, setSettleBusy] = useState(false);
  const [settleError, setSettleError] = useState<string | null>(null);
  const [dateOpen, setDateOpen] = useState(false);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [dateError, setDateError] = useState<string | null>(null);

  useEffect(() => {
    document.title = 'Sales history · SMART TAJIR';
  }, []);

  // Live rows: GET /api/v1/pos/sales (latest 100, totals only). Any failure
  // — unreachable, 401, 403 — falls back to the demo ledger.
  useEffect(() => {
    let cancelled = false;
    setLiveState('loading');
    healthApi
      .check()
      .then(() => {
        if (cancelled) return;
        posApi
          .listSales()
          .then((sales) => {
            if (cancelled) return;
            setLiveRows(sales.map(liveSaleRow));
            setLiveState('live');
          })
          .catch(() => {
            if (!cancelled) {
              setLiveRows(null);
              setLiveState('demo');
            }
          });
      })
      .catch(() => {
        if (!cancelled) {
          setLiveRows(null);
          setLiveState('demo');
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const allRows: SaleRow[] = useMemo(
    () =>
      liveRows ??
      shop.sales.map((s) => demoSaleRow(s, (id) => shop.contactById(id)?.name ?? 'Walk-in customer')),
    [liveRows, shop.sales],
  );

  // selectedSales() from the HTML: date window, status filter, query.
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allRows.filter((r) => {
      let inWindow: boolean;
      if (range === 'custom') {
        inWindow =
          !!customFrom && !!customTo && r.dateKeyStr >= customFrom && r.dateKeyStr <= customTo;
      } else {
        const days = range === 'today' ? 1 : range;
        inWindow = r.dayAgo < days;
      }
      if (!inWindow) return false;
      if (filter !== 'All' && r.status !== filter) return false;
      if (q && !`${r.invoiceLabel} ${r.customer} ${r.payment}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [allRows, range, customFrom, customTo, filter, query]);

  const pageRows = filtered.slice(offset, offset + PAGE_SIZE);

  // --- trend chart ---------------------------------------------------------
  const chart: ChartData = useMemo(() => {
    const custom = range === 'custom';
    const grouped = custom || filter !== 'All' || query.trim() !== '';
    // v2.6: signed in, a failed live fetch is NOT a demo chart — fall
    // through to the live branch, which plots the (empty) filtered rows.
    if (!liveRows && !signedIn) {
      // Demo: unfiltered chart comes from the demo dataSets (HTML behaviour).
      if (!grouped && range !== 'today') {
        const set = DEMO_DATA_SETS[range as 7 | 30];
        return {
          labels: set.labels,
          series: [
            { label: 'Revenue', color: 'cyan', values: set.revenue },
            { label: 'Net profit', color: 'violet', values: set.profit },
          ],
          legend: ['Revenue', 'Net profit'],
          mode: 'line',
        };
      }
      if (!grouped && range === 'today') {
        const today = shop.sales.filter((s) => s.day === 0);
        const rev = today.reduce((a, s) => a + s.total, 0);
        const profit = today.reduce(
          (a, s) => a + s.total - s.tax - s.items.reduce((b, p) => b + p.cost * p.qty, 0),
          0,
        );
        return {
          labels: [dateAgo(0)],
          series: [
            { label: 'Revenue', color: 'cyan', values: [rev] },
            { label: 'Net profit', color: 'violet', values: [profit] },
          ],
          legend: ['Revenue', 'Net profit'],
          mode: 'bars',
        };
      }
      // Filtered / custom / searched: rebuild from the rows, Paid vs
      // Pending per day (HTML salesView() behaviour).
      const days = [...new Set(filtered.map((r) => r.dayAgo))].sort((a, b) => b - a);
      const ds = days.length ? days : [0];
      const summ = (day: number, status: string) =>
        filtered.filter((r) => r.dayAgo === day && r.status === status).reduce((a, r) => a + r.total, 0);
      return {
        labels: ds.map((d) => dateAgo(d)),
        series: [
          { label: 'Paid', color: 'cyan', values: ds.map((d) => summ(d, 'Paid')) },
          { label: 'Pending', color: 'violet', values: ds.map((d) => summ(d, 'Pending')) },
        ],
        legend: ['Paid', 'Pending'],
        mode: ds.length <= 1 ? 'bars' : 'line',
      };
    }
    // Live: daily revenue from the filtered live rows. No per-day profit
    // series exists in the API, so Revenue is plotted alone.
    const byDay = new Map<string, { label: string; revenue: number; sort: number }>();
    for (const r of filtered) {
      const cur = byDay.get(r.dateKeyStr) ?? {
        label: r.dateLabel,
        revenue: 0,
        sort: new Date(r.dateKeyStr).getTime(),
      };
      cur.revenue += r.total;
      byDay.set(r.dateKeyStr, cur);
    }
    const days = [...byDay.values()].sort((a, b) => a.sort - b.sort);
    return {
      labels: days.map((d) => d.label),
      series: [{ label: 'Revenue', color: 'cyan', values: days.map((d) => d.revenue) }],
      legend: ['Revenue'],
      mode: days.length <= 1 ? 'bars' : 'line',
    };
  }, [liveRows, filtered, range, filter, query, shop.sales]);

  // --- KPI cards (summarise the shown sales) -------------------------------
  const kpiTotal = filtered.reduce((a, r) => a + r.total, 0);
  const kpiPending = filtered
    .filter((r) => r.status === 'Pending')
    .reduce((a, r) => a + r.total, 0);

  // --- CSV export (HTML exportData('sales')) --------------------------------
  const exportSales = () => {
    downloadCsv(
      'Sales',
      [
        ['Invoice', 'Date', 'Customer', 'Method', 'Status', `Amount ${currency}`],
        ...filtered.map((r) => [r.invoiceLabel, r.dateKeyStr, r.customer, r.payment, r.status, r.total]),
      ],
      notify,
    );
  };

  // --- custom date range (HTML dateDialog()) ---------------------------------
  function submitDates(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (dateFrom > dateTo) {
      setDateError('The end date must be on or after the start date.');
      return;
    }
    setDateError(null);
    setCustomFrom(dateFrom);
    setCustomTo(dateTo);
    setRange('custom');
    setOffset(0);
    setDateOpen(false);
  }

  // --- invoice settle ---------------------------------------------------------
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
        setLiveRows((prev) =>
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

  const setRangePill = (r: Range) => {
    setRange(r);
    setOffset(0);
  };

  return (
    <div>
      <div className="heading">
        <div>
          <h1>Sales history</h1>
        </div>
        <div className="actions">
          <button type="button" className="btn" onClick={exportSales}>
            <Icon name="Download" size={17} />
            Export
          </button>
          <button type="button" className="btn primary" onClick={() => navigate('/pos')}>
            <Icon name="Plus" size={17} />
            New sale
          </button>
        </div>
      </div>

      <p className="note">
        {liveState === 'loading' ? (
          'Loading live sales…'
        ) : liveRows ? (
          <>
            <span className="pill mint">Live data</span> Latest 100 sales from the backend. The API
            returns totals only — no line items, customer or payment method.
          </>
        ) : signedIn ? (
          <>
            Could not load your sales — the backend is unreachable. Your sales history is empty,
            not demo data.
          </>
        ) : (
          <>
            <span className="pill gold">Demo data</span> Backend unreachable or not signed in — showing
            the City Mart demo sales.
          </>
        )}
      </p>

      <div className="mini-grid grid3">
        <article className="panel mini cyan">
          <Chip icon="Wallet" color="cyan" size={21} />
          <div>
            <span>Total sales</span>
            <b>{money(kpiTotal, currency)}</b>
          </div>
        </article>
        <article className="panel mini mint">
          <Chip icon="ShoppingBag" color="mint" size={21} />
          <div>
            <span>Orders</span>
            <b>{num(filtered.length)}</b>
          </div>
        </article>
        <article className="panel mini gold">
          <Chip icon="NotebookTabs" color="gold" size={21} />
          <div>
            <span>Pending amount</span>
            <b>{money(kpiPending, currency)}</b>
          </div>
        </article>
      </div>

      <section className="panel trend">
        <PanelHead
          title="Sales trend"
          actions={
            <div className="segment">
              {(
                [
                  ['today', 'Today'],
                  [7, '7 Days'],
                  [30, '30 Days'],
                ] as [Range, string][]
              ).map(([v, label]) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={range === v}
                  className={range === v ? 'selected' : ''}
                  onClick={() => setRangePill(v)}
                >
                  {label}
                </button>
              ))}
              <button
                type="button"
                aria-pressed={range === 'custom'}
                className={range === 'custom' ? 'selected' : ''}
                onClick={() => {
                  setDateFrom(customFrom || dateKey(6));
                  setDateTo(customTo || dateKey(0));
                  setDateError(null);
                  setDateOpen(true);
                }}
              >
                {range === 'custom' && customFrom && customTo ? `${customFrom} – ${customTo}` : 'Custom'}
              </button>
            </div>
          }
        />
        <Legend labels={chart.legend} colors={chart.series.map((s) => s.color)} />
        {chart.labels.length ? (
          <Plot
            labels={chart.labels}
            series={chart.series}
            mode={chart.mode}
            width={1100}
            height={144}
            parts={3}
            currency={currency}
          />
        ) : (
          <p className="note">No sales in this period.</p>
        )}
        {liveRows ? (
          <p className="note">
            Live trend shows daily revenue only — the API has no per-day profit series.
          </p>
        ) : null}
      </section>

      <section className="panel data-panel">
        <div className="toolbar">
          <label className="searchbox">
            <Icon name="Search" size={17} />
            <input
              aria-label="Search invoice or customer"
              placeholder="Search invoice or customer"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setOffset(0);
              }}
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
          <div className="grow" />
          <div className="segment">
            {(['All', 'Paid', 'Pending'] as StatusFilter[]).map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={filter === f}
                className={filter === f ? 'selected' : ''}
                onClick={() => {
                  setFilter(f);
                  setOffset(0);
                }}
              >
                {f}
              </button>
            ))}
          </div>
        </div>
        <SaleTable rows={pageRows} onRowClick={setInvoiceRow} currency={currency} />
        <Pager
          count={filtered.length}
          size={PAGE_SIZE}
          offset={offset}
          onPrev={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
          onNext={() => setOffset(offset + PAGE_SIZE)}
        />
      </section>

      {/* Custom date range — the HTML's dateDialog(). */}
      <Modal
        open={dateOpen}
        title="Custom date range"
        icon="CalendarDays"
        className="small-modal"
        onClose={() => setDateOpen(false)}
      >
        <form onSubmit={submitDates}>
          <label className="field">
            <span>From</span>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              max={dateKey(0)}
              required
            />
          </label>
          <label className="field">
            <span>To</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              max={dateKey(0)}
              required
            />
          </label>
          {dateError ? (
            <div className="form-error" role="alert">
              {dateError}
            </div>
          ) : (
            <div className="form-error" />
          )}
          <div className="form-actions">
            <button type="button" className="btn" onClick={() => setDateOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn primary">
              Apply dates
            </button>
          </div>
        </form>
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

export default SalesPage;
