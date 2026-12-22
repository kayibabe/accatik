import type { Fixture, MarketOption } from '../types/fixtures.ts';
import { resolveMarketSelection } from './marketSelection.ts';
import { ticketPolicyFor } from './marketPolicy.ts';
import { marketProbability } from './probability.ts';

/**
 * Line-level view of a goal ladder.
 *
 * A full bookmaker ladder carries every quarter step (2.25, 2.75, ...) on both
 * sides, so a card can render dozens of near-identical tiles. This module keeps
 * the ladder intact but answers the two questions the grid needs: which line is
 * the market's main line, and which handful of lines deserves the default view.
 * Line fractions are never hidden: a quarter line is a real, settleable bet.
 */

export type GoalPeriodKey = 'FT' | '1H' | '2H';

export interface GoalMarketParts {
  period: GoalPeriodKey;
  side: 'O' | 'U';
  line: number;
}

/** Splits a goal market into period, side and line, or null for other markets. */
export function goalMarketParts(
  market: Pick<MarketOption, 'id' | 'label' | 'marketType'>
): GoalMarketParts | null {
  if (market.marketType !== 'Goals') return null;
  const { key } = resolveMarketSelection(market);
  const match = /^GOALS-(?:(1H|2H)-)?([OU])(\d+(?:\.\d+)?)$/.exec(key);
  if (!match) return null;
  const line = Number(match[3]);
  if (!Number.isFinite(line)) return null;
  return {
    period: (match[1] as GoalPeriodKey | undefined) ?? 'FT',
    side: match[2] as 'O' | 'U',
    line,
  };
}

/**
 * One market per canonical selection.
 *
 * Archive snapshots and merged bookmaker feeds can publish the same selection
 * twice under different ids. Keeping both doubles the tile count and lets the
 * worse price win by accident. Prefer the copy that carries a framework
 * decision, then the better price.
 */
export function dedupeMarkets(
  markets: MarketOption[],
  fixture?: Pick<Fixture, 'homeTeam' | 'awayTeam'>
): MarketOption[] {
  const chosen = new Map<string, MarketOption>();
  for (const market of markets) {
    const key = resolveMarketSelection(market, fixture).key;
    const current = chosen.get(key);
    chosen.set(key, current ? preferMarket(current, market) : market);
  }
  return [...chosen.values()];
}

function preferMarket(a: MarketOption, b: MarketOption): MarketOption {
  const aDecision = a.framework ? 1 : 0;
  const bDecision = b.framework ? 1 : 0;
  if (aDecision !== bDecision) return aDecision > bDecision ? a : b;
  if (b.odds !== a.odds) return b.odds > a.odds ? b : a;
  return a;
}

export interface GoalLineRow {
  line: number;
  over: MarketOption | null;
  under: MarketOption | null;
  /** Implied total of the pair, in percent; null when a side is missing. */
  impliedTotalPct: number | null;
  /** Book margin of the pair in percent (implied total − 100). */
  marginPct: number | null;
  /** |pOver − pUnder| in percentage points; lower is more balanced. */
  balancePts: number | null;
  /** The most balanced line, used as the ladder's anchor. */
  main: boolean;
}

export interface GroupGoalLinesOptions {
  /**
   * Lines where no side passes this predicate never become the main line.
   * The grid passes the ticket policy so a barred longshot ladder cannot
   * anchor the default view.
   */
  isAllowed?: (market: MarketOption) => boolean;
}

/** Pairs Over/Under by line, ascending, and marks the main line. */
export function groupGoalLines(
  markets: MarketOption[],
  options: GroupGoalLinesOptions = {}
): GoalLineRow[] {
  const byLine = new Map<
    number,
    { over: MarketOption | null; under: MarketOption | null }
  >();
  for (const market of markets) {
    const parts = goalMarketParts(market);
    if (!parts) continue;
    const entry = byLine.get(parts.line) ?? { over: null, under: null };
    if (parts.side === 'O') entry.over ??= market;
    else entry.under ??= market;
    byLine.set(parts.line, entry);
  }

  const rows: GoalLineRow[] = [...byLine.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([line, entry]) => {
      const overProb = entry.over ? marketProbability(entry.over) : null;
      const underProb = entry.under ? marketProbability(entry.under) : null;
      const impliedTotalPct =
        entry.over && entry.under
          ? round1(
              entry.over.impliedProbability + entry.under.impliedProbability
            )
          : null;
      return {
        line,
        over: entry.over,
        under: entry.under,
        impliedTotalPct,
        marginPct: impliedTotalPct === null ? null : round1(impliedTotalPct - 100),
        balancePts:
          overProb !== null && underProb !== null
            ? round1(Math.abs(overProb - underProb))
            : null,
        main: false,
      };
    });

  const eligible = rows.filter((row) => {
    if (!options.isAllowed) return row.over !== null || row.under !== null;
    return [row.over, row.under].some(
      (market) => market !== null && options.isAllowed?.(market)
    );
  });
  const mainLine = pickMainLine(eligible);
  return rows.map((row) => ({ ...row, main: row.line === mainLine }));
}

function pickMainLine(rows: GoalLineRow[]): number | null {
  let best: GoalLineRow | null = null;
  for (const row of rows) {
    if (!best || isBetterMainLine(row, best)) best = row;
  }
  return best?.line ?? null;
}

function isBetterMainLine(a: GoalLineRow, b: GoalLineRow): boolean {
  const aBalance = a.balancePts ?? Number.POSITIVE_INFINITY;
  const bBalance = b.balancePts ?? Number.POSITIVE_INFINITY;
  if (aBalance !== bBalance) return aBalance < bBalance;
  const aMargin = a.marginPct ?? Number.POSITIVE_INFINITY;
  const bMargin = b.marginPct ?? Number.POSITIVE_INFINITY;
  return aMargin < bMargin;
}

export interface CurateMarketOptions {
  /** Market already on the ticket; always kept, even when policy bars it. */
  selectedMarketId?: string | null;
  /** The board's recommended pick. */
  pickMarketId?: string | null;
  /** The higher-probability alternative shown on the card. */
  coverMarketId?: string | null;
  /** Lines kept either side of the main line. Default 1. */
  neighbourLines?: number;
}

export interface CuratedLadder {
  /** Main line, its neighbours, pinned and actionable markets. */
  primary: MarketOption[];
  /** Every deduped market, in its original order. */
  all: MarketOption[];
  /** Main line per goal period, when the ladder has an allowed line. */
  mainLines: Partial<Record<GoalPeriodKey, number>>;
  hiddenCount: number;
}

/**
 * The default ladder: do not hide line fractions, hide lines the reader has no
 * reason to act on. The main line and its neighbours stay, as does anything
 * pinned (ticket, pick, cover) or carrying a qualified/positive-EV decision.
 * Barred longshots stay available through the full ladder.
 */
export function curateMarketLadder(
  markets: MarketOption[],
  fixture: Pick<Fixture, 'homeTeam' | 'awayTeam'>,
  options: CurateMarketOptions = {}
): CuratedLadder {
  const all = dedupeMarkets(markets, fixture);
  const pinned = new Set(
    [options.selectedMarketId, options.pickMarketId, options.coverMarketId].filter(
      (id): id is string => typeof id === 'string' && id.length > 0
    )
  );
  const neighbours = Math.max(0, options.neighbourLines ?? 1);

  const byPeriod = new Map<GoalPeriodKey, MarketOption[]>();
  for (const market of all) {
    const parts = goalMarketParts(market);
    if (!parts) continue;
    const list = byPeriod.get(parts.period) ?? [];
    list.push(market);
    byPeriod.set(parts.period, list);
  }

  const mainLines: Partial<Record<GoalPeriodKey, number>> = {};
  const keep = new Set<string>();

  for (const [period, periodMarkets] of byPeriod) {
    // A ladder with no allowed side (every half-time ladder) is research
    // only, so it keeps its natural main line instead of losing the anchor.
    const policyRows = groupGoalLines(periodMarkets, {
      isAllowed: (market) => ticketPolicyFor(market, fixture).allowInTicket,
    });
    const rows = policyRows.some((row) => row.main)
      ? policyRows
      : groupGoalLines(periodMarkets);
    const mainIndex = rows.findIndex((row) => row.main);
    if (mainIndex >= 0) mainLines[period] = rows[mainIndex].line;
    const windowLines = new Set(
      rows
        .slice(
          Math.max(0, mainIndex - neighbours),
          mainIndex + neighbours + 1
        )
        .map((row) => row.line)
    );
    const hasAllowedLine = rows.some((row) =>
      [row.over, row.under].some(
        (market) =>
          market !== null && ticketPolicyFor(market, fixture).allowInTicket
      )
    );

    for (const row of rows) {
      for (const market of [row.over, row.under]) {
        if (!market) continue;
        const allowed = ticketPolicyFor(market, fixture).allowInTicket;
        if (!allowed && hasAllowedLine && !pinned.has(market.id)) continue;
        if (
          windowLines.has(row.line) ||
          // The half-goal ladder (0.5, 1.5, 2.5, ...) is the standard betting
          // vocabulary: keep every priced half line in every period, not just
          // the ones next to the main line. The policy guard above still drops
          // barred longshots when the period has an allowed line.
          isHalfLine(row.line) ||
          pinned.has(market.id) ||
          (allowed && hasActionableDecision(market))
        ) {
          keep.add(market.id);
        }
      }
    }
  }

  // 1X2, BTTS, DC and DNB are a short list; keeping them all never bloats the
  // card, and hiding one would hide a whole market family.
  for (const market of all) {
    if (!goalMarketParts(market)) keep.add(market.id);
  }

  const primary = all.filter((market) => keep.has(market.id));
  return {
    primary,
    all,
    mainLines,
    hiddenCount: all.length - primary.length,
  };
}

function hasActionableDecision(market: MarketOption): boolean {
  const framework = market.framework;
  if (!framework) return false;
  if (framework.status === 'QUALIFIED') return true;
  const ev = framework.value?.ev ?? framework.ev;
  return typeof ev === 'number' && ev > 0;
}

/** True for the standard half-goal ladder: 0.5, 1.5, 2.5, ... */
function isHalfLine(line: number): boolean {
  return Math.round(line * 100) % 100 === 50;
}

const round1 = (value: number): number => Math.round(value * 10) / 10;
