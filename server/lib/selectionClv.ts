import type { Fixture, MarketOption } from '../../src/types/fixtures.ts';
import type { LedgerFile } from '../../src/types/ledger.ts';
import {
  evaluateMarketSettlement,
  isDecidedSettlement,
} from '../../src/utils/accaMath.ts';
import { resolveMarketSelection } from '../../src/utils/marketSelection.ts';

/**
 * Selection-level closing-line value from immutable ledger observations.
 *
 * The placed quote is `leg.odds` at `leg.placedPricedAt`; the close is
 * `leg.closingOdds` at `leg.closingPricedAt`. Archived market odds are not a
 * substitute: scheduled recaptures replace them, often with the close itself.
 * Legacy legs without an exact placed timestamp count toward coverage but are
 * never assigned a fabricated CLV.
 *
 * A quote only counts as a close when it is close to kickoff. A capture hours
 * before kickoff is a mid-week price, not the closing line: comparing against
 * it mixes line movement with our own capture schedule and flatters or damns
 * a pick for the wrong reason. `MAX_CLOSING_QUOTE_AGE_MS` bounds that.
 */
export const MAX_CLOSING_QUOTE_AGE_MS = 60 * 60 * 1000;

export interface SelectionClvRow {
  key: string;
  label: string;
  total: number;
  covered: number;
  positive: number;
  sumPct: number;
  meanPct: number | null;
  /** Mean of the first half of covered matchdays (oldest first). */
  meanPctH1: number | null;
  /** Mean of the second half. A cell is promotable only when both are > 0. */
  meanPctH2: number | null;
}

export interface SelectionClvSummary {
  total: number;
  covered: number;
  positive: number;
  sumPct: number;
  meanPct: number | null;
  meanPctH1: number | null;
  meanPctH2: number | null;
  /** Fixture-clustered 95% interval for the mean, when there is enough data. */
  ci95: [number, number] | null;
  /** Legs with a quote that existed but was too old to count as a close. */
  staleQuotes: number;
  bySelection: SelectionClvRow[];
  byMarketLeague: SelectionClvRow[];
}

interface MutableRow extends SelectionClvRow {
  values: Array<{ dateIso: string; value: number }>;
}

interface ClvSample {
  /** Independent unit: a fixture for legs, a matchday for tickets. */
  clusterId: string;
  /** Observation date, when the caller needs split-half accounting. */
  dateIso?: string;
  value: number;
}

const round3 = (value: number): number => Math.round(value * 1000) / 1000;

/** Calendar midpoint of the observed matchdays, oldest first. */
function midpointOf(dates: string[]): string {
  const days = [...new Set(dates)].sort();
  return days[Math.floor((days.length - 1) / 2)] ?? '';
}

function rowFor(rows: Map<string, MutableRow>, key: string, label: string): MutableRow {
  const existing = rows.get(key);
  if (existing) return existing;
  const row: MutableRow = {
    key,
    label,
    total: 0,
    covered: 0,
    positive: 0,
    sumPct: 0,
    meanPct: null,
    meanPctH1: null,
    meanPctH2: null,
    values: [],
  };
  rows.set(key, row);
  return row;
}

/**
 * Mean CLV interval that resamples whole fixtures, not legs. Legs on one
 * fixture share a book and a line, so they are not independent evidence.
 */
export function clusteredMeanCi(
  samples: ClvSample[],
  iterations = 2000,
  random: () => number = Math.random
): [number, number] | null {
  if (samples.length < 2) return null;
  const clusters = new Map<string, number[]>();
  for (const sample of samples) {
    const list = clusters.get(sample.clusterId) ?? [];
    list.push(sample.value);
    clusters.set(sample.clusterId, list);
  }
  if (clusters.size < 2) return null;
  const keys = [...clusters.keys()];
  const means: number[] = [];

  for (let iteration = 0; iteration < iterations; iteration += 1) {
    let sum = 0;
    let count = 0;
    for (let draw = 0; draw < keys.length; draw += 1) {
      const cluster = clusters.get(keys[Math.floor(random() * keys.length)])!;
      for (const value of cluster) {
        sum += value;
        count += 1;
      }
    }
    means.push(count > 0 ? sum / count : 0);
  }
  means.sort((a, b) => a - b);
  return [
    round3(means[Math.floor(iterations * 0.025)]),
    round3(means[Math.floor(iterations * 0.975)]),
  ];
}

export function computeSelectionClv(
  ledger: LedgerFile,
  fixturesById: Map<string, Fixture>,
  options: { iterations?: number; random?: () => number } = {}
): SelectionClvSummary {
  const selections = new Map<string, MutableRow>();
  const marketLeagues = new Map<string, MutableRow>();
  const samples: ClvSample[] = [];
  const seen = new Set<string>();
  let total = 0;
  let covered = 0;
  let positive = 0;
  let sumPct = 0;
  let staleQuotes = 0;

  const tickets = [...ledger.tickets].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt)
  );
  for (const ticket of tickets) {
    if (ticket.status !== 'Win' && ticket.status !== 'Lost') continue;
    for (const leg of ticket.legs) {
      if (leg.priceQuality !== 'prematch' || leg.marketType === 'Draw No Bet') {
        continue;
      }
      const legKey = `${leg.fixtureId}:${leg.marketId}`;
      if (seen.has(legKey)) continue;
      const fixture = fixturesById.get(leg.fixtureId);
      if (!fixture) continue;
      const market: MarketOption = {
        id: leg.marketId,
        marketType: leg.marketType,
        label: leg.marketLabel,
        odds: leg.odds,
        impliedProbability: leg.impliedProbability,
        rationale: leg.rationale,
      };
      const outcome = evaluateMarketSettlement(fixture, market);
      if (!isDecidedSettlement(outcome) || outcome === 'Void') continue;
      seen.add(legKey);

      const selection = resolveMarketSelection(market, fixture);
      const selectionRow = rowFor(selections, selection.key, selection.label);
      const league = fixture.competition?.trim() || 'Unknown competition';
      const leagueRow = rowFor(
        marketLeagues,
        `${selection.key}|${league}`,
        `${selection.label} · ${league}`
      );
      for (const row of [selectionRow, leagueRow]) {
        row.total += 1;
      }
      total += 1;

      if (
        typeof leg.closingOdds !== 'number' ||
        leg.closingOdds <= 1 ||
        leg.odds <= 1 ||
        !leg.placedPricedAt ||
        !leg.closingPricedAt ||
        !Number.isFinite(fixture.kickoffTimestamp)
      ) {
        continue;
      }
      const placedMs = Date.parse(leg.placedPricedAt);
      const closingMs = Date.parse(leg.closingPricedAt);
      const kickoffMs = fixture.kickoffTimestamp as number;
      if (
        !Number.isFinite(placedMs) ||
        !Number.isFinite(closingMs) ||
        placedMs >= kickoffMs ||
        closingMs < placedMs ||
        closingMs >= kickoffMs
      ) {
        continue;
      }
      // A capture that is not near kickoff is not a closing line.
      if (kickoffMs - closingMs > MAX_CLOSING_QUOTE_AGE_MS) {
        staleQuotes += 1;
        continue;
      }

      const clvPct = round3((leg.odds / leg.closingOdds - 1) * 100);
      const dateIso = fixture.matchDateIso || ticket.dateIso;
      for (const row of [selectionRow, leagueRow]) {
        row.covered += 1;
        row.sumPct += clvPct;
        if (clvPct > 0) row.positive += 1;
        row.values.push({ dateIso, value: clvPct });
      }
      samples.push({ clusterId: leg.fixtureId, dateIso, value: clvPct });
      covered += 1;
      sumPct += clvPct;
      if (clvPct > 0) positive += 1;
    }
  }

  const midpoint = midpointOf(
    samples
      .map((sample) => sample.dateIso)
      .filter((dateIso): dateIso is string => typeof dateIso === 'string')
  );
  const halfMeans = (
    values: Array<{ dateIso?: string; value: number }>
  ): { meanPctH1: number | null; meanPctH2: number | null } => {
    const mean = (list: typeof values): number | null =>
      list.length > 0
        ? round3(list.reduce((sum, entry) => sum + entry.value, 0) / list.length)
        : null;
    return {
      meanPctH1: mean(
        values.filter(
          (entry) => entry.dateIso !== undefined && entry.dateIso <= midpoint
        )
      ),
      meanPctH2: mean(
        values.filter(
          (entry) => entry.dateIso !== undefined && entry.dateIso > midpoint
        )
      ),
    };
  };

  const finish = (rows: Map<string, MutableRow>): SelectionClvRow[] =>
    [...rows.values()]
      .map((row) => {
        const { values, ...rest } = row;
        return {
          ...rest,
          meanPct: row.covered > 0 ? round3(row.sumPct / row.covered) : null,
          ...halfMeans(values),
        };
      })
      .sort(
        (a, b) =>
          b.covered - a.covered ||
          b.total - a.total ||
          a.key.localeCompare(b.key)
      );

  const overallHalves = halfMeans(samples);
  return {
    total,
    covered,
    positive,
    sumPct: round3(sumPct),
    meanPct: covered > 0 ? round3(sumPct / covered) : null,
    ...overallHalves,
    ci95: clusteredMeanCi(
      samples,
      options.iterations ?? 2000,
      options.random ?? Math.random
    ),
    staleQuotes,
    bySelection: finish(selections),
    byMarketLeague: finish(marketLeagues),
  };
}
