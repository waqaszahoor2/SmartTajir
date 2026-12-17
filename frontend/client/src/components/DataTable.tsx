// DataTable helpers — ported from the HTML's dataTable(), pager(), pill(),
// chip(), avatar(), dot(), empty() and categoryTag() builders.
// Class names are preserved so the ported CSS applies unchanged.

import type { ReactNode } from 'react';
import { CAT_COLORS } from '../data/demo';
import { initial } from '../utils/format';
import { Icon } from './Icon';

export const STATUS_PILL_COLOR: Record<string, string> = {
  Paid: 'mint',
  'In stock': 'mint',
  'Low stock': 'gold',
  'Out of stock': 'red',
  Pending: 'gold',
  Received: 'mint',
  Confirmed: 'cyan',
  'In transit': 'violet',
  Refunded: 'red',
  Active: 'mint',
};

export function Pill({ status, color }: { status: string; color?: string }) {
  const c = color ?? STATUS_PILL_COLOR[status] ?? 'cyan';
  return <span className={`pill ${c}`}>{status}</span>;
}

export function Dot({ color }: { color: string }) {
  return <i className={`dot ${color}`} />;
}

export function Chip({ icon, color = 'cyan', size = 18 }: { icon: string; color?: string; size?: number }) {
  return (
    <span className={`chip ${color}`}>
      <Icon name={icon} size={size} />
    </span>
  );
}

export function Avatar({ name, color = 'violet' }: { name: string; color?: string }) {
  return <span className={`avatar ${color}`}>{initial(name)}</span>;
}

/** Category colour cycle: index in db.categories modulo 5 (HTML colorCat()). */
export function categoryColor(category: string, categories: string[]): string {
  const idx = Math.max(categories.indexOf(category), 0) % CAT_COLORS.length;
  return CAT_COLORS[idx];
}

export function CategoryTag({ category, categories }: { category: string; categories: string[] }) {
  const color = categoryColor(category, categories);
  return (
    <span className="category-text">
      <Dot color={color} />
      {category}
    </span>
  );
}

export function EmptyState({
  title,
  detail = 'Try changing your search or filters.',
  icon = 'SearchX',
}: {
  title: string;
  detail?: string;
  icon?: string;
}) {
  return (
    <div className="empty">
      <Icon name={icon} size={30} />
      <b>{title}</b>
      {detail ? <span>{detail}</span> : null}
    </div>
  );
}

export interface DataTableProps {
  heads: string[];
  rows: ReactNode[];
  className?: string;
  noData?: string;
}

export function DataTable({ heads, rows, className = '', noData = 'No matching records' }: DataTableProps) {
  return (
    <div className="table-scroll">
      <table className={className}>
        <thead>
          <tr>
            {heads.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>{rows}</tbody>
      </table>
      {rows.length === 0 ? <EmptyState title={noData} /> : null}
    </div>
  );
}

export interface PagerProps {
  count: number;
  size: number;
  offset: number;
  onPrev: () => void;
  onNext: () => void;
}

/** Offset pager — "X–Y of Z" + Previous/Next (HTML pager()). */
export function Pager({ count, size, offset, onPrev, onNext }: PagerProps) {
  return (
    <footer className="pager">
      <span>
        {count ? offset + 1 : 0}–{Math.min(offset + size, count)} of {count}
      </span>
      <div>
        <button type="button" className="btn small" disabled={offset === 0} onClick={onPrev}>
          Previous
        </button>
        <button type="button" className="btn small" disabled={offset + size >= count} onClick={onNext}>
          Next
        </button>
      </div>
    </footer>
  );
}
