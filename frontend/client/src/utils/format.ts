// Formatting helpers — ported from the HTML's arrow-function consts
// (tajir-data): num, money, round, initial, dateAgo, dateKey.
//
// Differences from the HTML, per the conversion spec:
//  - TODAY is the REAL current date, not the HTML's frozen 9 Dec 2026 16:30.
//  - money() takes the currency explicitly (the HTML read db.store.currency).

export function num(n: number, dec = 0): string {
  return n.toLocaleString('en-US', {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  });
}

export function round(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Currency prefix by store currency (HTML money(): PKR -> 'Rs', USD -> '$',
 *  GBP -> '£', anything else -> 'AED'). Display-only — no conversion. */
export function currencyPrefix(currency: string): string {
  return currency === 'PKR' ? 'Rs' : currency === 'USD' ? '$' : currency === 'GBP' ? '£' : 'AED';
}

export function money(n: number, currency: string, compact = false): string {
  const prefix = currencyPrefix(currency);
  if (compact && Math.abs(n) >= 1e6) return `${prefix} ${num(n / 1e6, 2)}M`;
  return `${prefix} ${num(n, 2)}`;
}

/** Initials: first letters of the first two words, uppercased. */
export function initial(name: string): string {
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
}

/** Date `n` days before today, formatted en-GB (default {day, month short}).
 *  Negative n = future dates (used for order due dates). */
export function dateAgo(n: number, opt?: Intl.DateTimeFormatOptions): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toLocaleDateString('en-GB', opt ?? { day: 'numeric', month: 'short' });
}

/** YYYY-MM-DD for `n` days before today. */
export function dateKey(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  const m = `${d.getMonth() + 1}`.padStart(2, '0');
  const day = `${d.getDate()}`.padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

export function formatTime(date: Date): string {
  return date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}
