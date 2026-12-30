const moneyFormatter = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const integerFormatter = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

const dateFormatter = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

const dateTimeFormatter = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** 1234.5 -> "1,234.50" */
export function fmtMoney(value: number): string {
  if (!Number.isFinite(value)) return '0.00';
  return moneyFormatter.format(value);
}

/** 1234.5 -> "AED 1,234.50" */
export function fmtAed(value: number): string {
  return `AED ${fmtMoney(value)}`;
}

/** Trim trailing zeros: 1.500 -> "1.5", 25 -> "25". */
export function fmtQty(value: number, maxDecimals = 3): string {
  if (!Number.isFinite(value)) return '0';
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: maxDecimals }).format(value);
}

export function fmtQtyUom(value: number, uom: string, maxDecimals = 3): string {
  return `${fmtQty(value, maxDecimals)} ${uom}`;
}

/** 22.835 -> "22.8%", 30 -> "30%" */
export function fmtPct(value: number | null | undefined, maxDecimals = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${new Intl.NumberFormat('en-US', { maximumFractionDigits: maxDecimals }).format(value)}%`;
}

export function fmtSignedPct(value: number, maxDecimals = 1): string {
  const sign = value > 0 ? '+' : value < 0 ? '−' : '';
  return `${sign}${fmtPct(Math.abs(value), maxDecimals)}`;
}

/** "2027-01-05" -> "05 Jan 2027" */
export function fmtDate(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return iso;
  return dateFormatter.format(date);
}

/** Whole days from today (local date) until the ISO date. Negative = expired. */
export function daysUntil(iso: string | null): number | null {
  if (!iso) return null;
  const target = Date.parse(`${iso}T00:00:00Z`);
  if (Number.isNaN(target)) return null;
  const now = new Date();
  const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target - todayUtc) / 86_400_000);
}

/** SQLite UTC datetime ("YYYY-MM-DD HH:MM:SS") or ISO string -> "30 Dec 2026, 14:05" in local time. */
export function fmtDateTime(value: string | null): string {
  if (!value) return '—';
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)
    ? `${value.replace(' ', 'T')}Z`
    : value;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return value;
  return dateTimeFormatter.format(date);
}

/** Format an integer with thousands separators. */
export function fmtInt(value: number): string {
  return integerFormatter.format(value);
}

/** Round to a fixed number of decimals and return a number (for inputs). */
export function roundTo(value: number, decimals = 3): number {
  const f = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * f) / f;
}
