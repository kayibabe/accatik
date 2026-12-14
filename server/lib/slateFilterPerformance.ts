import type {
  AccaStrategy,
  Fixture,
  MarketOption,
  SettlementStatus,
} from '../../src/types/fixtures.ts';
import type {
  MarketAnalyticsRow,
  SlateFilterAngleRow,
  SlateFilterPerformanceResponse,
  SlateFilterSelectionRow,
} from '../../src/types/analytics.ts';
import { DEFAULT_SLATE_FILTERS, MARKET_FILTERS, boardMarketPool, matchesSlateFilters } from '../../src/utils/slateFilters.ts';
import {
  evaluateMarketSettlement,
  isDecidedSettlement,
  marketSettlementMetrics,
} from '../../src/utils/accaMath.ts';
import { buildRecommendedAngle } from '../../src/utils/recommendedAngle.ts';
import { resolveMarketSelection } from '../../src/utils/marketSelection.ts';
import { isPriced } from '../../src/utils/pickResolver.ts';
import { isStrictPrematchPrice } from '../../src/utils/priceQuality.ts';
import { marketProbability } from '../../src/utils/probability.ts';
import { dnbModelEdge, dnbPriceKind } from '../../src/utils/dnbPricing.ts';
import { createTtlCache, registerAnalyticsCache } from './cache.ts';
import { listArchivedSlateDates, readArchivedSlate } from './slateArchive.ts';

const THRESHOLDS = [70, 80] as const;
const STRATEGIES: readonly AccaStrategy[] = [
  'balanced',
  'favorites',
  'goals',
  'high-yield',
  'probability',
];
const CACHE_TTL_MS = 10 * 60 * 1000;

const SELECTIONS = MARKET_FILTERS;
const SELECTION_KEYS = new Set(SELECTIONS.map((selection) => selection.key));

interface Tally {
  settled: number;
  wins: number;
  losses: number;
  /** Voided picks: stake returned, never part of stake, returns or hit rate. */
  voids: number;
  returns: number;
  oddsSum: number;
  probabilitySum: number;
  probabilityCount: number;
  /** Model-over-book gap sums, where the pick has a measurable edge. */
  edgeSum: number;
  edgeCount: number;
}

interface AngleTally extends Tally {
  fixtures: number;
  anglePicksAtThreshold: number;
}

const newTally = (): Tally => ({
  settled: 0,
  wins: 0,
  losses: 0,
  voids: 0,
  returns: 0,
  oddsSum: 0,
  probabilitySum: 0,
  probabilityCount: 0,
  edgeSum: 0,
  edgeCount: 0,
});

const newAngleTally = (): AngleTally => ({
  ...newTally(),
  fixtures: 0,
  anglePicksAtThreshold: 0,
});

function isSettled(status: SettlementStatus): boolean {
  return isDecidedSettlement(status);
}

function record(
  tally: Tally,
  fixture: Fixture,
  market: MarketOption,
  status: SettlementStatus
): void {
  const metrics = marketSettlementMetrics(status, market.odds, 1);
  if (metrics.settled === 0) return;
  if (metrics.stake === 0) {
    // Draw-no-bet on a full-time draw (or a full push): stake returned,
    // nothing risked. Quarter-line halves count only their risked half.
    tally.voids += metrics.voids;
    return;
  }
  tally.settled += metrics.stake;
  tally.oddsSum += market.odds * metrics.stake;
  tally.wins += metrics.wins;
  tally.losses += metrics.losses;
  tally.returns += metrics.returns;
  const probability = marketProbability(market);
  if (Number.isFinite(probability)) {
    tally.probabilitySum += probability * metrics.stake;
    tally.probabilityCount += metrics.stake;
  }
  const edge = dnbModelEdge(fixture, market);
  if (edge !== null) {
    tally.edgeSum += edge * metrics.stake;
    tally.edgeCount += metrics.stake;
  }
}

function toMarketRow(
  threshold: number,
  key: string,
  label: string,
  marketType: MarketAnalyticsRow['marketType'],
  tally: Tally
): SlateFilterSelectionRow {
  const stake = tally.wins + tally.losses;
  const returns = Math.round(tally.returns * 100) / 100;
  const netPnl = Math.round((returns - stake) * 100) / 100;
  return {
    key: `${threshold}:${key}`,
    label,
    marketType,
    threshold,
    settled: tally.settled,
    wins: tally.wins,
    losses: tally.losses,
    voids: tally.voids,
    hitRate:
      stake > 0 ? Math.round((tally.wins / stake) * 1000) / 10 : null,
    stake,
    returns,
    netPnl,
    roi:
      stake > 0
        ? Math.round((netPnl / stake) * 1000) / 10
        : null,
    avgOdds: stake > 0 ? Math.round((tally.oddsSum / stake) * 100) / 100 : null,
    avgProbability:
      tally.probabilityCount > 0
        ? Math.round(
            (tally.probabilitySum / tally.probabilityCount) * 10
          ) / 10
        : null,
    avgModelEdge:
      tally.edgeCount > 0
        ? Math.round((tally.edgeSum / tally.edgeCount) * 10) / 10
        : null,
  };
}

function toAngleRow(
  threshold: number,
  strategy: AccaStrategy,
  tally: AngleTally
): SlateFilterAngleRow {
  const stake = tally.wins + tally.losses;
  const returns = Math.round(tally.returns * 100) / 100;
  const netPnl = Math.round((returns - stake) * 100) / 100;
  return {
    key: `${threshold}:${strategy}`,
    threshold,
    strategy,
    fixtures: tally.fixtures,
    settled: stake,
    wins: tally.wins,
    losses: tally.losses,
    hitRate:
      stake > 0 ? Math.round((tally.wins / stake) * 1000) / 10 : null,
    stake,
    returns,
    netPnl,
    roi: stake > 0 ? Math.round((netPnl / stake) * 1000) / 10 : null,
    avgOdds: stake > 0 ? Math.round((tally.oddsSum / stake) * 100) / 100 : null,
    avgAngleProbability:
      tally.probabilityCount > 0
        ? Math.round(
            (tally.probabilitySum / tally.probabilityCount) * 10
          ) / 10
        : null,
    anglePicksAtThreshold: tally.anglePicksAtThreshold,
  };
}

function cleanedFixture(fixture: Fixture, dateIso: string): Fixture {
  // Historical DNB prices are First Half Winner quotes mislabeled as DNB; only
  // rows from the feed fix onward settle as genuine full-match DNB.
  if (dnbPriceKind(dateIso) === 'ft-dnb') return fixture;
  const stripDnb = (market: MarketOption) =>
    market.marketType !== 'Draw No Bet';
  return {
    ...fixture,
    markets: fixture.markets.filter(stripDnb),
    allMarkets: fixture.allMarkets?.filter(stripDnb),
  };
}

function hasSelectableMarket(fixture: Fixture, dateIso: string): boolean {
  return (fixture.allMarkets ?? fixture.markets).some((market) => {
    if (!isPriced(market)) return false;
    if (
      market.marketType === 'Draw No Bet' &&
      dnbPriceKind(dateIso) === 'fh-winner'
    ) {
      return false;
    }
    return SELECTION_KEYS.has(resolveMarketSelection(market, fixture).key);
  });
}

const cache = createTtlCache<SlateFilterPerformanceResponse>(CACHE_TTL_MS, 1);
registerAnalyticsCache(() => cache.clear());

/**
 * Replay the Match Slate's selected-market pool at its supported probability
 * floors. Historical DNB prices are included only from the feed fix onward
 * (earlier rows are mislabeled First Half Winner prices and are stripped); the
 * angle table follows the active strategy, while the selection table measures
 * each qualifying tile directly.
 */
export async function computeSlateFilterPerformance(
  force = false
): Promise<SlateFilterPerformanceResponse> {
  const cacheKey = 'all';
  const cached = cache.get(cacheKey);
  if (cached && !force) return cached;

  const dates = (await listArchivedSlateDates()).sort();
  const slates = await Promise.all(dates.map((dateIso) => readArchivedSlate(dateIso)));
  const fixtures: Array<{ dateIso: string; fixture: Fixture }> = [];
  let excludedDnbFixtures = 0;

  for (let index = 0; index < dates.length; index += 1) {
    const slate = slates[index];
    if (!slate) continue;
    const dateIso = dates[index];
    for (const raw of slate.fixtures) {
      if (
        raw.status !== 'Finished' ||
        typeof raw.score?.home !== 'number' ||
        typeof raw.score?.away !== 'number' ||
        !isStrictPrematchPrice(raw)
      ) {
        continue;
      }

      if (
        dnbPriceKind(dateIso) === 'fh-winner' &&
        (raw.markets.some((market) => market.marketType === 'Draw No Bet') ||
          raw.allMarkets?.some((market) => market.marketType === 'Draw No Bet'))
      ) {
        excludedDnbFixtures += 1;
      }
      const fixture = cleanedFixture(raw, dateIso);
      if (!hasSelectableMarket(fixture, dateIso)) continue;
      fixtures.push({ dateIso, fixture });
    }
  }

  const angleTallies = new Map<string, AngleTally>();
  const selectionTallies = new Map<string, Tally>();

  for (const threshold of THRESHOLDS) {
    const filters = {
      ...DEFAULT_SLATE_FILTERS,
      marketSelections: [...SELECTION_KEYS],
      minProbability: threshold,
    };

    for (const strategy of STRATEGIES) {
      angleTallies.set(
        `${threshold}:${strategy}`,
        newAngleTally()
      );
    }
    for (const selection of SELECTIONS) {
      selectionTallies.set(
        `${threshold}:${selection.key}`,
        newTally()
      );
    }

    for (const { fixture } of fixtures) {
      const pool = boardMarketPool(fixture, filters);

      // The visible tile must itself clear the fair-probability floor.
      for (const market of pool) {
        if (marketProbability(market) < threshold) continue;
        const status = evaluateMarketSettlement(fixture, market);
        if (!isSettled(status)) continue;
        const selection = resolveMarketSelection(market, fixture);
        const tally = selectionTallies.get(`${threshold}:${selection.key}`);
        if (tally) record(tally, fixture, market, status);
      }

      // Match Slate admits the fixture using the highest-probability market in
      // the selected pool, then displays each strategy's angle from that pool.
      for (const strategy of STRATEGIES) {
        const angle = buildRecommendedAngle(fixture, strategy, pool);
        if (!matchesSlateFilters(fixture, filters, angle, Date.now(), null)) {
          continue;
        }
        const tally = angleTallies.get(`${threshold}:${strategy}`)!;
        tally.fixtures += 1;
        if (!angle) continue;
        const status = evaluateMarketSettlement(fixture, angle.market);
        if (!isSettled(status)) continue;
        record(tally, fixture, angle.market, status);
        if (marketProbability(angle.market) >= threshold) {
          tally.anglePicksAtThreshold += 1;
        }
      }
    }
  }

  const sortedDates = [...new Set(fixtures.map((row) => row.dateIso))].sort();
  const result: SlateFilterPerformanceResponse = {
    generatedAt: new Date().toISOString(),
    firstDateIso: sortedDates[0] ?? null,
    lastDateIso: sortedDates[sortedDates.length - 1] ?? null,
    sampleDates: sortedDates.length,
    sampleFixtures: fixtures.length,
    thresholds: [...THRESHOLDS],
    angleRows: [...angleTallies.entries()].map(([key, tally]) => {
      const [thresholdText, strategy] = key.split(':');
      return toAngleRow(
        Number(thresholdText),
        strategy as AccaStrategy,
        tally
      );
    }),
    selectionRows: THRESHOLDS.flatMap((threshold) =>
      SELECTIONS.map((selection) =>
        toMarketRow(
          threshold,
          selection.key,
          selection.label,
          selection.marketType,
          selectionTallies.get(`${threshold}:${selection.key}`)!
        )
      )
    ),
    excludedDnbFixtures,
    caveats: [
      'Exact-timestamp prematch prices only (capture strictly before kickoff); one flat unit per settled pick. Later-date results are descriptive, not an untouched holdout.',
      'The probability floor admits a fixture using its highest-probability selected market; a strategy angle may be below that floor.',
      'Direct tile rows can overlap within a fixture and are diagnostics, not a combined betting strategy.',
      'Historical DNB prices before 2026-12-12 are excluded because the archive mislabeled First Half Winner prices as DNB; DNB rows from that date settle as genuine full-match Draw No Bet (draw -> stake returned), so settled counts start near zero and build as results land.',
    ],
  };
  cache.set(cacheKey, result);
  return result;
}
