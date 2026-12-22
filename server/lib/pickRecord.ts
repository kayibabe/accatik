import type {
  AccaStrategy,
  Fixture,
  PickRecordEntry,
  PickRecordsResponse,
  SettlementStatus,
} from '../../src/types/fixtures.ts';
import {
  evaluateMarketSettlement,
  marketSettlementMetrics,
} from '../../src/utils/accaMath.ts';
import { resolveFeaturedPick } from '../../src/utils/featuredPickSnapshot.ts';
import { createTtlCache } from './cache.ts';
import { listArchivedSlateDates, readArchivedSlate } from './slateArchive.ts';

/**
 * Hit rates for the three per-match picks shown on the board.
 *
 * Every archived slate keeps its prices and its final score, so the pick can be
 * rebuilt with the *current* strategy and settled from the score that actually
 * happened. Void picks are reported but excluded from the hit rate.
 */
const MAX_SAMPLE_DATES = 30;
const RECORD_TTL_MS = 10 * 60 * 1000;

interface Tally {
  settled: number;
  wins: number;
  losses: number;
  voids: number;
  /** Risked stake at flat 1u, excluding voids and pushed halves. */
  stake: number;
  /** Return on the risked stake at the frozen price. */
  returns: number;
}

const emptyTally = (): Tally => ({
  settled: 0,
  wins: 0,
  losses: 0,
  voids: 0,
  stake: 0,
  returns: 0,
});

function record(tally: Tally, status: SettlementStatus, odds: number): void {
  const metrics = marketSettlementMetrics(status, odds, 1);
  if (metrics.settled === 0) return;
  tally.settled += metrics.settled;
  tally.wins += metrics.wins;
  tally.losses += metrics.losses;
  tally.voids += metrics.voids;
  tally.stake += metrics.stake;
  tally.returns += metrics.returns;
}

const round1 = (value: number): number => Math.round(value * 10) / 10;

function toEntry(
  key: PickRecordEntry['key'],
  label: string,
  tally: Tally
): PickRecordEntry {
  const decided = tally.wins + tally.losses;
  return {
    key,
    label,
    settled: tally.settled,
    wins: tally.wins,
    losses: tally.losses,
    voids: tally.voids,
    hitRate: decided > 0 ? round1((tally.wins / decided) * 100) : null,
    roi:
      tally.stake > 0
        ? round1(((tally.returns - tally.stake) / tally.stake) * 100)
        : null,
  };
}

function sampleFixture(fixture: Fixture): boolean {
  return (
    fixture.status === 'Finished' &&
    fixture.markets.length > 0 &&
    fixture.score?.home !== null &&
    fixture.score?.home !== undefined &&
    fixture.score?.away !== null &&
    fixture.score?.away !== undefined
  );
}

const cache = createTtlCache<PickRecordsResponse>(RECORD_TTL_MS, 8);

export async function computePickRecords(
  strategy: AccaStrategy
): Promise<PickRecordsResponse> {
  const cached = cache.get(strategy);
  if (cached) return cached;

  const dates = (await listArchivedSlateDates()).slice(0, MAX_SAMPLE_DATES);
  const angle = emptyTally();
  const cover = emptyTally();
  const note = emptyTally();
  let sampleDates = 0;
  let sampleFixtures = 0;

  for (const dateIso of dates) {
    const slate = await readArchivedSlate(dateIso);
    if (!slate) continue;

    let usedDate = false;
    for (const fixture of slate.fixtures) {
      if (!sampleFixture(fixture)) continue;
      const angleMarket = resolveFeaturedPick(fixture, strategy, 'angle');
      if (!angleMarket) continue;

      sampleFixtures += 1;
      usedDate = true;
      record(
        angle,
        evaluateMarketSettlement(fixture, angleMarket),
        angleMarket.odds
      );
      const coverMarket = resolveFeaturedPick(fixture, strategy, 'cover');
      if (coverMarket) {
        record(
          cover,
          evaluateMarketSettlement(fixture, coverMarket),
          coverMarket.odds
        );
      }
      const noteMarket = resolveFeaturedPick(fixture, strategy, 'note');
      if (noteMarket) {
        record(
          note,
          evaluateMarketSettlement(fixture, noteMarket),
          noteMarket.odds
        );
      }
    }
    if (usedDate) sampleDates += 1;
  }

  const result: PickRecordsResponse = {
    strategy,
    sampleDates,
    sampleFixtures,
    records: [
      toEntry('angle', 'Model angle', angle),
      toEntry('cover', 'Alternative cover', cover),
      toEntry('note', 'Research note', note),
    ],
    generatedAt: new Date().toISOString(),
  };
  cache.set(strategy, result);
  return result;
}
