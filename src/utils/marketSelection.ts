import type { Fixture, MarketOption, MarketType } from '../types/fixtures.ts';

/**
 * Stable identity for a priced selection.
 *
 * Market ids contain the fixture id, and labels contain team names, so neither
 * can be used as an analytics grouping key on its own: "Arsenal Win" and
 * "Chelsea Win" are the same bet as far as a performance table is concerned.
 * This module maps both the id suffix and the human label onto one canonical
 * key per selection so inception-to-date records can be compared across teams
 * and across archive formats.
 */
export interface MarketSelection {
  key: string;
  /** Long name used in tables and records. */
  label: string;
  /** Compact betting-shop code used by filter chips (1, X, O2.5, X2, ...). */
  shortLabel?: string;
  marketType: MarketType;
}

/** Period carried by a canonical goal-line selection key. */
export type GoalSelectionPeriod = 'FT' | '1H' | '2H';

/**
 * Half-time goal ladders share the Goals market type but must never share
 * identities with the 90-minute ladder in settlement, ROI or calibration.
 */
export function goalPeriodFromSelectionKey(
  key: string
): GoalSelectionPeriod | null {
  const match = /^GOALS-(?:(1H|2H)-)?[OU]\d/.exec(key);
  if (!match) return null;
  return (match[1] as '1H' | '2H' | undefined) ?? 'FT';
}

export function isHalfGoalSelectionKey(key: string): boolean {
  return /^GOALS-(?:1H|2H)-/.test(key);
}

/**
 * Goal lines the selection lists show: the standard half-ball ladder
 * (0.5, 1.5, 2.5, ...).
 *
 * Quarter lines (x.25 / x.75) split a stake across two outcomes and integer
 * lines can push, so both settle as half results or voids. They stay in the
 * archive, in settlement and in analytics; only the desk's selection lists
 * hide them.
 */
export function isListedGoalLine(line: number): boolean {
  return Number.isFinite(line) && Math.round(line * 100) % 100 === 50;
}

/** True for a goal selection on a line the selection lists hide. */
export function isHiddenGoalSelectionKey(key: string): boolean {
  const match = /^GOALS-(?:(?:1H|2H)-)?[OU](\d+(?:\.\d+)?)$/.exec(key);
  if (!match) return false;
  return !isListedGoalLine(Number(match[1]));
}

/** True when this priced market is a hidden goal line. */
export function isHiddenGoalMarket(
  market: Pick<MarketOption, 'id' | 'label' | 'marketType'>,
  fixture?: Pick<Fixture, 'homeTeam' | 'awayTeam'>
): boolean {
  if (market.marketType !== 'Goals') return false;
  return isHiddenGoalSelectionKey(
    resolveMarketSelection(market, fixture).key
  );
}

function goalPeriodFromLabel(label: string): '1H' | '2H' | null {
  if (/\b(?:first|1st)\s+half\b/i.test(label)) return '1H';
  if (/\b(?:second|2nd)\s+half\b/i.test(label)) return '2H';
  return null;
}

/** Period of a priced goal market, independent of type-only market checks. */
export function goalMarketPeriod(
  market: Pick<MarketOption, 'id' | 'label' | 'marketType'>
): GoalSelectionPeriod | null {
  const { key } = resolveMarketSelection(market);
  return goalPeriodFromSelectionKey(key);
}

export const MARKET_PERIOD_ORDER: readonly GoalSelectionPeriod[] = [
  'FT',
  '1H',
  '2H',
];

export const MARKET_PERIOD_LABELS: Record<GoalSelectionPeriod, string> = {
  FT: 'Full time',
  '1H': '1st half',
  '2H': '2nd half',
};

export interface MarketPeriodGroup<T> {
  period: GoalSelectionPeriod;
  markets: T[];
}

/**
 * Splits a card's priced ladder into its 90-minute, first-half and
 * second-half tabs. Non-goal markets belong to full time.
 */
export function groupMarketsByPeriod<
  T extends Pick<MarketOption, 'id' | 'label' | 'marketType'>,
>(markets: T[]): MarketPeriodGroup<T>[] {
  return MARKET_PERIOD_ORDER.map((period) => ({
    period,
    markets: markets.filter(
      (market) => (goalMarketPeriod(market) ?? 'FT') === period
    ),
  })).filter((group) => group.markets.length > 0);
}

/** Market order used by the grouped analytics table. */
export const SELECTION_MARKET_ORDER: MarketType[] = [
  '1X2',
  'Goals',
  'BTTS',
  'Double Chance',
  'Draw No Bet',
];

/** Selection order inside each market, matching the board's betting vocabulary. */
const SELECTION_ORDER = [
  '1X2-H',
  '1X2-D',
  '1X2-A',
  'GOALS-O0.5',
  'GOALS-O1.5',
  'GOALS-O2.5',
  'GOALS-O3.5',
  'GOALS-O4.5',
  'GOALS-O5.5',
  'GOALS-U5.5',
  'GOALS-U4.5',
  'GOALS-U3.5',
  'GOALS-U2.5',
  'GOALS-U1.5',
  'GOALS-U0.5',
  'GOALS-1H-O0.5',
  'GOALS-1H-O1.5',
  'GOALS-1H-O2.5',
  'GOALS-1H-U0.5',
  'GOALS-1H-U1.5',
  'GOALS-1H-U2.5',
  'GOALS-2H-O0.5',
  'GOALS-2H-O1.5',
  'GOALS-2H-O2.5',
  'GOALS-2H-U0.5',
  'GOALS-2H-U1.5',
  'GOALS-2H-U2.5',
  'BTTS-YES',
  'BTTS-NO',
  'DC-1X',
  'DC-12',
  'DC-X2',
  'DNB-1',
  'DNB-2',
];

const ORDER_INDEX = new Map(SELECTION_ORDER.map((key, index) => [key, index]));

const DC_LABELS: Record<string, string> = {
  'DC-1X': '1X (Home or Draw)',
  'DC-12': '12 (Home or Away)',
  'DC-X2': 'X2 (Draw or Away)',
};

/**
 * Every selection the app understands, including lines no archive has priced
 * yet. The analytics view uses this to show empty rows on request instead of
 * silently omitting a market the collector will start publishing later.
 */
export const MARKET_SELECTION_CATALOG: MarketSelection[] = SELECTION_ORDER.map(
  (key): MarketSelection => {
    if (key.startsWith('GOALS-')) {
      const half = /^GOALS-(1H|2H)-(.*)$/.exec(key);
      const side = half ? half[2] : key.slice('GOALS-'.length);
      const period = half
        ? half[1] === '1H'
          ? ' (1st Half)'
          : ' (2nd Half)'
        : '';
      const sideLabel = `${side[0] === 'O' ? 'Over' : 'Under'} ${side.slice(1)}`;
      return {
        key,
        label: `${sideLabel} Goals${period}`,
        shortLabel: half ? `${half[1]} ${side}` : side,
        marketType: 'Goals',
      };
    }
    const [group, side] = key.split('-');
    if (group === '1X2') {
      const label =
        side === 'H' ? 'Home Win' : side === 'A' ? 'Away Win' : 'Draw';
      return {
        key,
        label,
        shortLabel: side === 'H' ? '1' : side === 'A' ? '2' : 'X',
        marketType: '1X2',
      };
    }
    if (group === 'BTTS') {
      const label = side === 'NO' ? 'BTTS No' : 'BTTS Yes';
      return { key, label, shortLabel: label, marketType: 'BTTS' };
    }
    if (group === 'DC') {
      return {
        key,
        label: DC_LABELS[key],
        shortLabel: side,
        marketType: 'Double Chance',
      };
    }
    const dnbLabel = side === '1' ? '1 (DNB)' : '2 (DNB)';
    return {
      key,
      label: dnbLabel,
      shortLabel: dnbLabel,
      marketType: 'Draw No Bet',
    };
  }
);

const KNOWN_SELECTIONS = new Map(
  MARKET_SELECTION_CATALOG.map((selection) => [selection.key, selection])
);

/**
 * The fixed market shortlist studied by the combination ROI report.
 *
 * Order is the betting-shop order used in the report, not the canonical
 * catalog order: 1X2 sides, the goal ladder, BTTS, then the cover markets.
 * Keeping it here means the API, the table and any future export agree on
 * exactly which 18 selections are measured.
 */
export const COMBINATION_ROI_MARKET_KEYS: readonly string[] = [
  '1X2-H',
  '1X2-A',
  'GOALS-O1.5',
  'GOALS-O2.5',
  'GOALS-O3.5',
  'GOALS-O4.5',
  'GOALS-U1.5',
  'GOALS-U2.5',
  'GOALS-U3.5',
  'GOALS-U4.5',
  'BTTS-YES',
  'BTTS-NO',
  'DC-1X',
  '1X2-D',
  'DC-12',
  'DC-X2',
  'DNB-1',
  'DNB-2',
];

/** Resolves the study shortlist to the shared labels and identities. */
export function combinationRoiMarkets(): MarketSelection[] {
  return COMBINATION_ROI_MARKET_KEYS.map(
    (key) => KNOWN_SELECTIONS.get(key) ?? { key, label: key, marketType: '1X2' }
  );
}

function withShortLabel(
  key: string,
  label: string,
  marketType: MarketType
): MarketSelection {
  return {
    key,
    label,
    shortLabel: KNOWN_SELECTIONS.get(key)?.shortLabel ?? label,
    marketType,
  };
}

/**
 * `15` -> `1.5`, `275` -> `2.75`, `075` -> `0.75`.
 * Goal lines are stored compactly in market ids with the decimal removed.
 */
function formatLine(compact: string): string {
  if (compact.length <= 1) return `0.${compact}`;
  const formatted = `${compact[0]}.${compact.slice(1)}`;
  return formatted.replace(/\.0$/, '');
}

function sideFromLabel(
  label: string,
  fixture?: Pick<Fixture, 'homeTeam' | 'awayTeam'>
): 'H' | 'A' | 'D' | null {
  if (/^draw\b|^x$|draw no bet/i.test(label)) return 'D';
  const home = fixture?.homeTeam.trim().toLowerCase();
  const away = fixture?.awayTeam.trim().toLowerCase();
  if (home && label.includes(home)) return 'H';
  if (away && label.includes(away)) return 'A';
  if (/^home\b|\bhome win\b|^1$/i.test(label)) return 'H';
  if (/^away\b|\baway win\b|^2$/i.test(label)) return 'A';
  return null;
}

function goalLineFromLabel(label: string): { side: 'O' | 'U'; line: string } | null {
  const match = /\b(over|under)\s+(\d+(?:\.\d+)?)/i.exec(label);
  if (!match) return null;
  const line = Number(match[2]);
  if (!Number.isFinite(line) || line < 0.5 || line > 6.5) return null;
  return {
    side: match[1].toLowerCase() === 'over' ? 'O' : 'U',
    line: String(line),
  };
}

/**
 * Resolve any priced market - new or archived - to its canonical selection.
 *
 * Id suffixes are authoritative because they survive team-name changes; the
 * label is the fallback for older archive rows with an unfamiliar id.
 */
export function resolveMarketSelection(
  market: Pick<MarketOption, 'id' | 'label' | 'marketType'>,
  fixture?: Pick<Fixture, 'homeTeam' | 'awayTeam'>
): MarketSelection {
  const type = market.marketType;
  const suffix = market.id.replace(/^\d+-/, '').toLowerCase();
  const label = market.label.trim().replace(/\s+/g, ' ');
  const lower = label.toLowerCase();

  if (type === '1X2') {
    const side =
      suffix === '1x2-h'
        ? 'H'
        : suffix === '1x2-d'
          ? 'D'
          : suffix === '1x2-a'
            ? 'A'
            : sideFromLabel(lower, fixture);
    if (side) {
      const key = `1X2-${side}`;
      return withShortLabel(
        key,
        side === 'D' ? 'Draw' : side === 'H' ? 'Home Win' : 'Away Win',
        type
      );
    }
  }

  if (type === 'Goals') {
    let side: 'O' | 'U' | null = null;
    let line: string | null = null;
    let period: GoalSelectionPeriod = 'FT';
    const idMatch = /^ou-(u?)(?:(1h|2h)-)?(\d+)$/.exec(suffix);
    if (idMatch) {
      side = idMatch[1] ? 'U' : 'O';
      period = idMatch[2] === '1h' ? '1H' : idMatch[2] === '2h' ? '2H' : 'FT';
      line = formatLine(idMatch[3]);
    } else {
      const fromLabel = goalLineFromLabel(lower);
      if (fromLabel) {
        side = fromLabel.side;
        line = fromLabel.line;
        period = goalPeriodFromLabel(lower) ?? 'FT';
      }
    }
    if (side && line) {
      const periodPrefix = period === 'FT' ? '' : `${period}-`;
      const key = `GOALS-${periodPrefix}${side}${line}`;
      const periodLabel =
        period === 'FT' ? '' : period === '1H' ? ' (1st Half)' : ' (2nd Half)';
      return withShortLabel(
        key,
        `${side === 'O' ? 'Over' : 'Under'} ${line} Goals${periodLabel}`,
        type
      );
    }
  }

  if (type === 'BTTS') {
    const isNo = suffix === 'btts-no' || /\bno\b/.test(lower);
    return withShortLabel(
      isNo ? 'BTTS-NO' : 'BTTS-YES',
      isNo ? 'BTTS No' : 'BTTS Yes',
      type
    );
  }

  if (type === 'Double Chance') {
    const key = suffix === 'dc-12' || /^12\b/.test(lower)
      ? 'DC-12'
      : suffix === 'dc-x2' || /^x2\b/.test(lower)
        ? 'DC-X2'
        : suffix === 'dc-1x' || /^1x\b/.test(lower)
          ? 'DC-1X'
          : null;
    if (key) {
      const labels: Record<string, string> = {
        'DC-1X': '1X (Home or Draw)',
        'DC-12': '12 (Home or Away)',
        'DC-X2': 'X2 (Draw or Away)',
      };
      return withShortLabel(key, labels[key], type);
    }
  }

  if (type === 'Draw No Bet') {
    // A DNB label often contains the words "draw no bet", so the generic
    // draw check would misclassify it. Resolve the backed side directly.
    const home = fixture?.homeTeam.trim().toLowerCase();
    const away = fixture?.awayTeam.trim().toLowerCase();
    const side =
      suffix === 'dnb-h'
        ? 'H'
        : suffix === 'dnb-a'
          ? 'A'
          : home && lower.includes(home)
            ? 'H'
            : away && lower.includes(away)
              ? 'A'
              : /\bhome\b|\b1\b/.test(lower)
                ? 'H'
                : /\baway\b|\b2\b/.test(lower)
                  ? 'A'
                  : null;
    if (side) {
      const key = side === 'H' ? 'DNB-1' : 'DNB-2';
      return withShortLabel(key, side === 'H' ? '1 (DNB)' : '2 (DNB)', type);
    }
  }

  // Never drop an unfamiliar bet: it still gets a stable, distinct row.
  const key = `${type}|${label}`;
  return withShortLabel(key, label, type);
}

/** Canonical order: market first, then the known selection, then the label. */
export function compareSelections(
  a: Pick<MarketSelection, 'marketType' | 'key' | 'label'>,
  b: Pick<MarketSelection, 'marketType' | 'key' | 'label'>
): number {
  const marketDiff =
    SELECTION_MARKET_ORDER.indexOf(a.marketType) -
    SELECTION_MARKET_ORDER.indexOf(b.marketType);
  if (marketDiff !== 0) return marketDiff;
  const aIndex = ORDER_INDEX.get(a.key) ?? Number.MAX_SAFE_INTEGER;
  const bIndex = ORDER_INDEX.get(b.key) ?? Number.MAX_SAFE_INTEGER;
  if (aIndex !== bIndex) return aIndex - bIndex;
  return a.label.localeCompare(b.label);
}

export function compareMarketTypes(a: MarketType, b: MarketType): number {
  return SELECTION_MARKET_ORDER.indexOf(a) - SELECTION_MARKET_ORDER.indexOf(b);
}
