import { fmtFixed } from './format.ts';

/** Display preference for decimal, fractional (UK) or American (US) odds. */
export type OddsFormat = 'decimal' | 'fractional' | 'american';

export const ODDS_FORMAT_STORAGE_KEY = 'matchslip:odds-format';

export const ODDS_FORMAT_OPTIONS: ReadonlyArray<{
  value: OddsFormat;
  label: string;
}> = [
  { value: 'decimal', label: 'Decimal' },
  { value: 'fractional', label: 'Fractional' },
  { value: 'american', label: 'American' },
];

export const ODDS_FORMAT_HEADER: Record<OddsFormat, string> = {
  decimal: 'Decimal odds',
  fractional: 'Fractional odds',
  american: 'American odds',
};

function isValidOdds(odds: number | null | undefined): odds is number {
  return typeof odds === 'number' && Number.isFinite(odds) && odds > 1;
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const next = x % y;
    x = y;
    y = next;
  }
  return x || 1;
}

/** Nearest common fraction for decimal odds, e.g. 2.1 -> 11/10. */
export function decimalToFractional(decimal: number): string {
  if (!isValidOdds(decimal)) return '—';
  const target = decimal - 1;
  let bestNum = 1;
  let bestDen = 1;
  let bestError = Number.POSITIVE_INFINITY;
  // Fractional odds are normally quoted to small denominators. Limit the
  // search so very long prices do not produce absurd-looking fractions.
  for (let den = 1; den <= 100; den += 1) {
    const num = Math.round(target * den);
    const error = Math.abs(num / den - target);
    if (error < bestError - 1e-9) {
      bestError = error;
      bestNum = num;
      bestDen = den;
    }
  }
  const divisor = gcd(bestNum, bestDen);
  return `${bestNum / divisor}/${bestDen / divisor}`;
}

/** American moneyline price: +105 for 2.05, -105 for 1.95. */
export function decimalToAmerican(decimal: number): string {
  if (!isValidOdds(decimal)) return '—';
  if (decimal >= 2) {
    return `+${Math.round((decimal - 1) * 100)}`;
  }
  return `-${Math.round(100 / (decimal - 1))}`;
}

/** Format one decimal price in the user's chosen odds notation. */
export function formatOddsValue(
  odds: number | null | undefined,
  format: OddsFormat,
  digits = 2
): string {
  if (!isValidOdds(odds)) return '—';
  if (format === 'fractional') return decimalToFractional(odds);
  if (format === 'american') return decimalToAmerican(odds);
  return fmtFixed(odds, digits);
}

export function isOddsFormat(value: unknown): value is OddsFormat {
  return value === 'decimal' || value === 'fractional' || value === 'american';
}

/** Read the saved preference, falling back to decimal odds. */
export function loadOddsFormat(): OddsFormat {
  if (typeof window === 'undefined') return 'decimal';
  try {
    const stored = window.localStorage.getItem(ODDS_FORMAT_STORAGE_KEY);
    return isOddsFormat(stored) ? stored : 'decimal';
  } catch {
    return 'decimal';
  }
}

/** Persist the preference; storage failures leave the in-memory choice intact. */
export function saveOddsFormat(format: OddsFormat): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ODDS_FORMAT_STORAGE_KEY, format);
  } catch {
    // Ignore private-mode/quota failures.
  }
}
