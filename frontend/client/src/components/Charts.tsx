// Charts — hand-rolled SVG, NO chart library. Ported from the HTML's
// tajir-reports chart builders: smooth(), spark(), plot(), revenueChart(),
// donut(), catRing(), expenseSplit(). Pure SVG + the ported CSS.
//
// DEMO NOTE: catRing() / expenseSplit() use the HTML's hard-coded DEMO
// constants (category splits, purchase-order spend). Replace with real
// reporting data (reportsApi) before treating them as reports.

import { useId } from 'react';
import { BASE_CATEGORIES, CAT_COLORS, DEMO_CATEGORY_SPLITS, DEMO_DATA_SETS, DEMO_SPARK_SERIES, HUES } from '../data/demo';
import type { PurchaseOrder } from '../types';
import { money, num } from '../utils/format';

export type ChartColor = 'cyan' | 'violet' | 'mint' | 'gold' | 'pink' | 'red' | 'blue';

export function hue(color: string): string {
  return HUES[color] ?? HUES.cyan;
}

/** Catmull-Rom to cubic Bézier path (HTML smooth(), tension .92 default). */
export function smooth(pts: [number, number][], tension = 0.92): string {
  let p = `M${pts[0].join(' ')}`;
  for (let n = 0; n < pts.length - 1; n++) {
    const a = pts[n - 1] || pts[n];
    const b = pts[n];
    const c = pts[n + 1];
    const d = pts[n + 2] || c;
    p += ` C${b[0] + ((c[0] - a[0]) / 6) * tension},${b[1] + ((c[1] - a[1]) / 6) * tension} ${
      c[0] - ((d[0] - b[0]) / 6) * tension
    },${c[1] - ((d[1] - b[1]) / 6) * tension} ${c.join(' ')}`;
  }
  return p;
}

/** Tiny KPI sparkline (HTML spark()). Index 2 renders as bars, others as a
 *  smoothed area + line. Series are the HTML's hard-coded DEMO constants. */
export function Spark({ color, index }: { color: ChartColor; index: number }) {
  const ys = DEMO_SPARK_SERIES[index] ?? DEMO_SPARK_SERIES[0];
  const pts: [number, number][] = ys.map((y, i) => [i * (100 / (ys.length - 1)), y]);
  const d = smooth(pts, 1.25);
  const gid = useId();
  const fill = hue(color);
  return (
    <svg aria-hidden="true" className="spark" viewBox="-1 0 102 46" preserveAspectRatio="none">
      {index === 2 ? (
        ys.map((h, i) => (
          <rect
            key={i}
            x={i * 9.25}
            y={43 - h}
            width={5.7}
            height={h}
            rx={1.7}
            fill={fill}
            opacity={0.55 + i * 0.042}
          />
        ))
      ) : (
        <>
          <defs>
            <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
              <stop stopColor={fill} stopOpacity=".3" />
              <stop offset="1" stopColor={fill} stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={`${d} L100,46 L0,46Z`} fill={`url(#${gid})`} />
          <path
            d={d}
            stroke={fill}
            strokeWidth="2.2"
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
            fill="none"
          />
        </>
      )}
    </svg>
  );
}

export interface PlotSeries {
  label: string;
  color: ChartColor;
  values: number[];
}

export interface PlotProps {
  labels: string[];
  series: PlotSeries[];
  mode?: 'line' | 'bars' | 'stack';
  width?: number;
  height?: number;
  parts?: number;
  currency?: string;
}

/** Generic chart engine (HTML plot()). Line mode smooths with Catmull-Rom
 *  and fills a gradient area; bars/stack render grouped/stacked rects.
 *  Hover tooltips are native <title> elements on the data points (the HTML
 *  used .hit buttons + a .tip element; React keeps the same data, simpler
 *  affordance). */
export function Plot({ labels, series, mode = 'line', width = 700, height = 184, parts = 4, currency = 'PKR' }: PlotProps) {
  const gid = useId();
  const n = labels.length;
  const W = width;
  const H = height;
  const B = H - 28;
  const T = 10;
  const L = 48;
  const R = W - 24;
  const stacked = mode === 'stack';
  const bars = mode === 'bars' || stacked;
  const raw = Math.max(
    ...labels.map((_, i) =>
      stacked
        ? series.reduce((a, s) => a + s.values[i], 0)
        : Math.max(...series.map((s) => s.values[i])),
    ),
  );
  const step =
    [1, 2, 4, 5, 10, 15, 20, 25, 30, 40, 50, 60, 75, 100, 125, 150, 200, 250, 300, 400, 500, 600]
      .map((k) => k * 1000)
      .find((k) => k * parts >= raw * 1.03) || Math.ceil(raw / parts / 500000) * 500000;
  const max = step * parts;
  const x = (i: number) => L + ((R - L) * (i + (bars ? 0.5 : 0))) / (n - (bars ? 0 : 1));
  const y = (v: number) => B - ((B - T) * v) / max;
  const fmtAxis = (v: number) => (v >= 1e6 ? `${num(v / 1e6, 1)}M` : v >= 1000 ? `${num(v / 1000)}k` : `${v}`);
  const aria = series.map((s) => `${s.label} ${s.values.map((v) => money(v, currency)).join(', ')}`).join('. ');
  const barW = bars ? Math.min(34, ((R - L) / n) * 0.52) : 0;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={aria} className="plot">
      {/* gridlines + y-axis labels */}
      {Array.from({ length: parts + 1 }, (_, j) => {
        const v = step * j;
        return (
          <g key={j}>
            <line x1={L} x2={R} y1={y(v)} y2={y(v)} stroke="rgba(176,198,255,.08)" strokeWidth="1" />
            <text x={L - 10} y={y(v) + 4} textAnchor="end" fill="#8d9bb8" fontSize="12.5" fontWeight="450">
              {fmtAxis(v)}
            </text>
          </g>
        );
      })}
      {/* x-axis labels */}
      {labels.map((lb, i) => (
        <text key={i} x={x(i)} y={H - 8} textAnchor="middle" fill="#8d9bb8" fontSize="12.5" fontWeight="450">
          {lb}
        </text>
      ))}
      {stacked
        ? labels.map((_, i) => {
            let acc = 0;
            return series.map((s, si) => {
              const v = s.values[i];
              const rect = (
                <rect
                  key={`${i}-${si}`}
                  x={x(i) - barW / 2}
                  y={y(acc + v)}
                  width={barW}
                  height={Math.max(0, y(acc) - y(acc + v))}
                  rx="3"
                  fill={hue(s.color)}
                >
                  <title>{`${labels[i]} · ${s.label} ${money(v, currency)}`}</title>
                </rect>
              );
              acc += v;
              return rect;
            });
          })
        : mode === 'bars'
          ? series.map((s, si) =>
              s.values.map((v, i) => {
                const groupW = barW * series.length;
                return (
                  <rect
                    key={`${si}-${i}`}
                    x={x(i) - groupW / 2 + si * barW}
                    y={y(v)}
                    width={barW * 0.82}
                    height={Math.max(0, B - y(v))}
                    rx="3"
                    fill={hue(s.color)}
                  >
                    <title>{`${labels[i]} · ${s.label} ${money(v, currency)}`}</title>
                  </rect>
                );
              }),
            )
          : series.map((s, si) => {
              const pts: [number, number][] = s.values.map((v, i) => [x(i), y(v)]);
              const d = smooth(pts);
              const gradId = `${gid}-${si}`;
              return (
                <g key={si}>
                  <defs>
                    <linearGradient id={gradId} x1="0" x2="0" y1="0" y2="1">
                      <stop stopColor={hue(s.color)} stopOpacity=".27" />
                      <stop offset="1" stopColor={hue(s.color)} stopOpacity=".012" />
                    </linearGradient>
                  </defs>
                  <path d={`${d} L${x(n - 1)},${B} L${x(0)},${B}Z`} fill={`url(#${gradId})`} />
                  <path
                    d={d}
                    stroke={hue(s.color)}
                    strokeWidth="2.2"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    fill="none"
                    vectorEffect="non-scaling-stroke"
                  />
                  {pts.map(([px, py], i) => (
                    <circle key={i} cx={px} cy={py} r={3.9} fill="#101731" stroke={hue(s.color)} strokeWidth="2">
                      <title>{`${labels[i]} · ${s.label} ${money(s.values[i], currency)}`}</title>
                    </circle>
                  ))}
                </g>
              );
            })}
    </svg>
  );
}

/** Revenue (cyan) + Net profit (violet) chart (HTML revenueChart()). */
export function RevenueChart({
  days,
  mode = 'line',
  height = 184,
  currency = 'PKR',
}: {
  days: 7 | 30 | 90;
  mode?: 'line' | 'bars';
  height?: number;
  currency?: string;
}) {
  const d = DEMO_DATA_SETS[days];
  return (
    <Plot
      labels={d.labels}
      series={[
        { label: 'Revenue', color: 'cyan', values: d.revenue },
        { label: 'Net profit', color: 'violet', values: d.profit },
      ]}
      mode={mode}
      height={height}
      currency={currency}
    />
  );
}

export interface DonutRow {
  label: string;
  value: number; // percent
  color: ChartColor;
}

/** SVG ring chart + key list (HTML donut()). r=66, stroke-width 18. */
export function Donut({
  data,
  title,
  subtitle,
  className = '',
}: {
  data: DonutRow[];
  title: string;
  subtitle: string;
  className?: string;
}) {
  let off = 0;
  const r = 66;
  const len = Math.PI * 2 * r;
  const tot = data.reduce((t, row) => t + row.value, 0);
  return (
    <div className={`donut-wrap ${className}`.trim()}>
      <div className="ring">
        <svg viewBox="0 0 168 168" role="img" aria-label={subtitle}>
          {data.map(({ label, value, color }) => {
            const pct = value / (tot || 1);
            const sz = pct * len;
            const arc = (
              <circle
                key={label}
                r={r}
                cx="84"
                cy="84"
                fill="none"
                stroke={hue(color)}
                strokeWidth="18"
                strokeLinecap="butt"
                strokeDasharray={`${Math.max(0, sz - 4.4)} ${len - Math.max(0, sz - 4.4)}`}
                strokeDashoffset={-off}
                transform="rotate(-90 84 84)"
              >
                <title>{`${label} · ${num(value, 1)}%`}</title>
              </circle>
            );
            off += sz;
            return arc;
          })}
        </svg>
        <div>
          <b>{title}</b>
          <small>{subtitle}</small>
        </div>
      </div>
      <div className="donut-key">
        {data.map(({ label, value, color }) => (
          <div key={label}>
            <i className={`dot ${color}`} />
            <span>{label}</span>
            <b>{num(value, 1)}%</b>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Sales-by-category donut (HTML catRing()). DEMO: hard-coded % splits. */
export function CatRing({ days = 7, orders }: { days?: 7 | 30 | 90; orders?: number }) {
  const splits = DEMO_CATEGORY_SPLITS[days];
  const totalOrders = orders ?? DEMO_DATA_SETS[days].orders;
  return (
    <Donut
      data={BASE_CATEGORIES.map((c, i) => ({ label: c, value: splits[i], color: CAT_COLORS[i] as ChartColor }))}
      title={num(totalOrders)}
      subtitle="Orders"
    />
  );
}

/** Purchases "Spending by category" donut (HTML expenseSplit()).
 *  DEMO: computed from purchase-order spend (qty x unit per product
 *  category); centre shows the total in compact money. Order rows carry an
 *  optional `category` (resolved from the shop's products by the caller);
 *  without it, spend is grouped by product name. */
export function ExpenseSplit({
  orders,
  currency = 'PKR',
}: {
  orders: (PurchaseOrder & { category?: string })[];
  currency?: string;
}) {
  const total = orders.reduce((a, o) => a + o.qty * o.unit, 0);
  const rows = orders.reduce<{ label: string; value: number; color: ChartColor }[]>(
    (acc, o) => {
      const label = o.category ?? o.name;
      const existing = acc.find((r) => r.label === label);
      if (existing) existing.value += o.qty * o.unit;
      else
        acc.push({
          label,
          value: o.qty * o.unit,
          color: CAT_COLORS[acc.length % CAT_COLORS.length] as ChartColor,
        });
      return acc;
    },
    [],
  );
  const sorted = [...rows]
    .sort((a, b) => b.value - a.value)
    .map((r) => ({ ...r, value: (r.value / (total || 1)) * 100 }));
  return (
    <Donut
      data={sorted}
      title={money(total, currency, true)}
      subtitle={currency}
      className="purchase-ring"
    />
  );
}

export function Legend({ labels, colors }: { labels: string[]; colors: ChartColor[] }) {
  return (
    <div className="legend">
      {labels.map((s, i) => (
        <span key={s}>
          <i className={`dot ${colors[i]}`} />
          {s}
        </span>
      ))}
    </div>
  );
}
