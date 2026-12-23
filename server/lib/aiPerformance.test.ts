import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AiAccumulatorResponse,
  AiBriefingResponse,
  AiConfidenceBand,
  AiPick,
  AiPerformanceResponse,
} from '../../src/types/ai.ts';
import type { Fixture, MarketOption, MarketType } from '../../src/types/fixtures.ts';
import { makeFixture, makeMarket } from '../../src/utils/testFactories.ts';
import {
  clearAiDeskArchiveCache,
  recordAiAccumulator,
  recordAiBriefing,
} from './aiDeskArchive.ts';
import { computeAiPerformance } from './aiPerformance.ts';
import { writeArchivedSlate } from './slateArchive.ts';

const dateIso = '2026-11-24';
const scope = {
  dateIso,
  strategy: 'balanced' as const,
  marketFilter: 'all',
  competitionFilter: 'all',
};

async function useDataDirs(t: Pick<TestContext, 'after'>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'matchslip-ai-perf-'));
  const previousAi = process.env.MATCHSLIP_AI_DESK_DIR;
  const previousSlates = process.env.MATCHSLIP_ARCHIVE_DIR;
  const previousLedger = process.env.MATCHSLIP_LEDGER_DIR;
  process.env.MATCHSLIP_AI_DESK_DIR = path.join(dir, 'ai-desk');
  process.env.MATCHSLIP_ARCHIVE_DIR = path.join(dir, 'slates');
  process.env.MATCHSLIP_LEDGER_DIR = path.join(dir, 'ledger');
  clearAiDeskArchiveCache();
  t.after(async () => {
    if (previousAi === undefined) delete process.env.MATCHSLIP_AI_DESK_DIR;
    else process.env.MATCHSLIP_AI_DESK_DIR = previousAi;
    if (previousSlates === undefined) delete process.env.MATCHSLIP_ARCHIVE_DIR;
    else process.env.MATCHSLIP_ARCHIVE_DIR = previousSlates;
    if (previousLedger === undefined) delete process.env.MATCHSLIP_LEDGER_DIR;
    else process.env.MATCHSLIP_LEDGER_DIR = previousLedger;
    clearAiDeskArchiveCache();
    await fs.rm(dir, { recursive: true, force: true });
  });

  const market = (id: string, odds: number, type: MarketType, label: string): MarketOption =>
    makeMarket(id, odds, type, label);
  const fixtures: Fixture[] = [
    makeFixture({
      id: 'f1',
      matchDateIso: dateIso,
      status: 'Finished',
      score: { home: 2, away: 1 },
      markets: [market('f1-1x2-h', 2, '1X2', 'Home Win')],
    }),
    makeFixture({
      id: 'f2',
      matchDateIso: dateIso,
      status: 'Finished',
      score: { home: 1, away: 1 },
      markets: [market('f2-1x2-d', 3, '1X2', 'Draw')],
    }),
    makeFixture({
      id: 'f3',
      matchDateIso: dateIso,
      status: 'Finished',
      score: { home: 0, away: 2 },
      markets: [market('f3-1x2-h', 2.5, '1X2', 'Home Win')],
    }),
    makeFixture({
      id: 'f4',
      matchDateIso: dateIso,
      status: 'Finished',
      score: { home: 1, away: 1 },
      markets: [market('f4-dnb-h', 2, 'Draw No Bet', 'Home')],
    }),
  ];
  await writeArchivedSlate({
    dateIso,
    capturedAt: '2026-11-24T07:00:00.000Z',
    updatedAt: '2026-11-24T09:00:00.000Z',
    fixtures,
  });
}

function makePick(
  fixtureId: string,
  marketId: string,
  label: string,
  marketType: MarketType,
  odds: number,
  aiScore: number,
  band: AiConfidenceBand
): AiPick {
  return {
    fixtureId,
    homeTeam: 'Home FC',
    awayTeam: 'Away FC',
    competition: 'Test League',
    country: 'Testland',
    kickoffTime: '18:00 CAT',
    kickoffTimestamp: Date.UTC(2026, 10, 24, 16, 0),
    marketId,
    marketType,
    selectionKey: 'home',
    label,
    odds,
    bookmaker: null,
    pModel: 0.55,
    pStress: 0.51,
    pFair: 0.48,
    edge: 0.07,
    ev: 0.1,
    evStress: 0.02,
    aiScore,
    band,
    confidence: 0.8,
    disagreement: 0.03,
    stakePct: 0.01,
    frameworkStatus: null,
    frameworkConfidence: null,
    calibration: null,
    signals: {
      framework: 0.55,
      poisson: 0.54,
      provider: null,
      bookFair: 0.48,
      historyRoi: null,
      historySample: 0,
      promoted: false,
    },
    reasons: [],
    risks: [],
  };
}

function makeBriefing(generatedAt: string, modelVersion: string, topOdds: number): AiBriefingResponse {
  return {
    dateIso,
    displayDate: 'Tuesday, November 24, 2026',
    strategy: 'balanced',
    generatedAt,
    modelVersion,
    narrativeProvider: null,
    narrativeNote: '',
    avgClv: null,
    marketFilter: 'all',
    competitionFilter: 'all',
    summary: 'Test briefing.',
    inputs: [],
    picks: [
      makePick('f1', 'f1-1x2-h', 'Home Win', '1X2', topOdds, 92, 'High'),
      makePick('f2', 'f2-1x2-d', 'Draw', '1X2', 3, 75, 'Solid'),
      makePick('f3', 'f3-1x2-h', 'Home Win', '1X2', 2.5, 65, 'Moderate'),
      makePick('f4', 'f4-dnb-h', 'Home', 'Draw No Bet', 2, 85, 'High'),
    ],
    diagnostics: {
      fixturesScanned: 4,
      marketsScanned: 4,
      eligibleMarkets: 4,
      excludedStarted: 0,
      excludedNoModel: 0,
      cacheNote: '',
    },
    disclaimer: 'Research estimates, not certainties.',
  };
}

function row(report: AiPerformanceResponse, key: string) {
  const found = report.rows.find((item) => item.key === key);
  assert.ok(found, `expected a ${key} row`);
  return found;
}

test('grades archived picks by model-score band with one row per fixture/market', async (t) => {
  await useDataDirs(t);
  await recordAiBriefing(scope, makeBriefing('2026-11-24T08:00:00.000Z', 'v1', 2));
  await recordAiBriefing(scope, makeBriefing('2026-11-24T09:00:00.000Z', 'v2', 4));

  const report = await computeAiPerformance();

  assert.equal(report.sample.snapshots, 2);
  assert.equal(report.sample.archivedPicks, 8);
  assert.equal(report.sample.dedupedPicks, 4);
  assert.equal(report.sample.settled, 3);
  assert.equal(report.sample.wins, 2);
  assert.equal(report.sample.losses, 1);
  assert.equal(report.sample.voids, 1);
  assert.equal(report.sample.pending, 0);

  const overall = row(report, 'overall');
  assert.equal(overall.hitRate, 66.7);
  assert.equal(overall.profitUnits, 4);
  assert.equal(overall.roiPct, 133.3);
  assert.equal(overall.brierModel, 0.2358);
  assert.equal(overall.brierFair, 0.2571);

  const live = report.bySource.find((item) => item.key === 'live');
  const replayed = report.bySource.find((item) => item.key === 'reconstructed');
  assert.equal(live?.settled, 3);
  assert.equal(replayed?.settled, 0);

  const top = row(report, 'score-90');
  assert.equal(top.settled, 1);
  assert.equal(top.profitUnits, 3);
  assert.equal(top.roiPct, 300);

  const middle = row(report, 'score-70');
  assert.equal(middle.settled, 1);
  assert.equal(middle.profitUnits, 2);

  const low = row(report, 'score-60');
  assert.equal(low.settled, 1);
  assert.equal(low.profitUnits, -1);
  assert.equal(low.roiPct, -100);
});

test('grades archived accumulators with CLV, calibration and segment rows', async (t) => {
  await useDataDirs(t);
  await recordAiBriefing(scope, makeBriefing('2026-11-24T08:00:00.000Z', 'v1', 2));
  await recordAiBriefing(scope, makeBriefing('2026-11-24T09:00:00.000Z', 'v2', 4));

  const leg = (
    fixtureId: string,
    marketId: string,
    label: string,
    odds: number,
    pModel: number,
    pFair: number
  ) => ({
    fixtureId,
    marketId,
    homeTeam: 'Home FC',
    awayTeam: 'Away FC',
    competition: 'Test League',
    country: 'Testland',
    kickoffTime: '18:00 CAT',
    kickoffTimestamp: null,
    label,
    marketType: '1X2' as MarketType,
    odds,
    pModel,
    pStress: pModel * 0.95,
    pFair,
    aiScore: 80,
    band: 'High' as AiConfidenceBand,
  });
  const ticket = (
    legs: ReturnType<typeof leg>[],
    generatedAt: string
  ): AiAccumulatorResponse => {
    const totalOdds = legs.reduce((product, item) => product * item.odds, 1);
    const jointProbability = legs.reduce((product, item) => product * item.pModel, 1);
    return {
      dateIso,
      generatedAt,
      riskMode: 'balanced',
      targetOdds: 3,
      maxLegs: 5,
      legs,
      totalOdds,
      hitProbability: jointProbability,
      jointProbability,
      fairOdds: 1 / jointProbability,
      breakEvenProbability: 1 / totalOdds,
      evStress: jointProbability * totalOdds - 1,
      ticketEv: jointProbability * totalOdds - 1,
      stakePct: 0.01,
      targetReached: totalOdds >= 3,
      reason: 'Test accumulator.',
      risks: [],
      rejected: [],
      disclaimer: 'Research estimates, not certainties.',
    };
  };
  const config = (riskMode: AiAccumulatorResponse['riskMode']) => ({
    riskMode,
    targetOdds: 3,
    maxLegs: 5,
    minScore: 60,
  });

  const winning = ticket(
    [
      leg('f1', 'f1-1x2-h', 'Home Win', 2, 0.55, 0.5),
      leg('f2', 'f2-1x2-d', 'Draw', 3, 0.3, 0.25),
    ],
    '2026-11-24T08:00:00.000Z'
  );
  const losing = ticket(
    [
      leg('f1', 'f1-1x2-h', 'Home Win', 2, 0.55, 0.5),
      leg('f3', 'f3-1x2-h', 'Home Win', 2.5, 0.4, 0.4),
    ],
    '2026-11-24T08:01:00.000Z'
  );
  await recordAiAccumulator(scope, 'v1', config('balanced'), winning);
  await recordAiAccumulator(scope, 'v1', config('aggressive'), losing);
  // Same legs re-recorded under another snapshot must dedupe, not double-count.
  await recordAiAccumulator(scope, 'v2', config('balanced'), winning);

  const ledgerDir = process.env.MATCHSLIP_LEDGER_DIR as string;
  await fs.mkdir(ledgerDir, { recursive: true });
  await fs.writeFile(
    path.join(ledgerDir, 'tickets.json'),
    JSON.stringify({
      version: 1,
      updatedAt: '2026-11-24T12:00:00.000Z',
      tickets: [
        {
          id: 'closing-quotes',
          dateIso,
          createdAt: '2026-11-24T12:00:00.000Z',
          kind: 'strategy',
          strategy: 'balanced',
          label: 'Closing quotes',
          targetOdds: 3,
          maxLegs: 3,
          priceQuality: 'prematch',
          legCount: 1,
          totalOdds: 2.2,
          fairProbability: 50,
          stake: 1,
          status: 'Win',
          legs: [
            {
              fixtureId: 'f1',
              marketId: 'f1-1x2-h',
              marketLabel: 'Home Win',
              marketType: '1X2',
              odds: 2.2,
              closingOdds: 2.2,
              impliedProbability: 45,
            },
            {
              fixtureId: 'f2',
              marketId: 'f2-1x2-d',
              marketLabel: 'Draw',
              marketType: '1X2',
              odds: 3,
              closingOdds: 3.3,
              impliedProbability: 33,
            },
            {
              fixtureId: 'f3',
              marketId: 'f3-1x2-h',
              marketLabel: 'Home Win',
              marketType: '1X2',
              odds: 2.5,
              closingOdds: 2.5,
              impliedProbability: 40,
            },
          ],
        },
      ],
    })
  );

  const report = await computeAiPerformance();
  const accumulators = report.accumulators;

  assert.equal(accumulators.sample.archivedTickets, 3);
  assert.equal(accumulators.sample.dedupedTickets, 2);
  assert.equal(accumulators.sample.settled, 2);
  assert.equal(accumulators.sample.wins, 1);
  assert.equal(accumulators.sample.losses, 1);
  assert.equal(accumulators.sample.clvTickets, 2);

  const overall = accumulators.rows[0];
  assert.equal(overall.key, 'overall');
  assert.equal(overall.legs, 4);
  assert.equal(overall.hitRate, 50);
  assert.equal(overall.profitUnits, 4);
  assert.equal(overall.roiPct, 200);
  assert.ok(overall.brierModel !== null && overall.brierFair !== null);
  assert.ok(overall.logLossModel !== null && overall.logLossFair !== null);
  assert.ok(overall.avgClvPct !== null && overall.avgClvPct < 0);

  const under20 = accumulators.rows.find((item) => item.key === 'prob-under-20');
  assert.equal(under20?.settled, 1);
  assert.equal(under20?.profitUnits, 5);
  const from20 = accumulators.rows.find((item) => item.key === 'prob-20-39');
  assert.equal(from20?.settled, 1);
  assert.equal(from20?.profitUnits, -1);

  assert.equal(accumulators.byOddsBand.find((item) => item.key === 'odds-5-999')?.settled, 2);
  assert.equal(accumulators.byLegCount.find((item) => item.key === '2-legs')?.settled, 2);
  assert.equal(accumulators.byLeague.every((item) => item.settled === 2), true);
  assert.deepEqual(accumulators.flaggedSegments, []);
});

test('replayed snapshots are split from live ones', async (t) => {
  await useDataDirs(t);
  await recordAiBriefing(
    scope,
    makeBriefing('2026-11-24T08:00:00.000Z', 'v1+backfill', 2)
  );

  const report = await computeAiPerformance();

  const live = report.bySource.find((item) => item.key === 'live');
  const replayed = report.bySource.find((item) => item.key === 'reconstructed');
  assert.equal(live?.settled, 0);
  assert.equal(replayed?.settled, 3);
  assert.equal(replayed?.roiPct, 66.7);
});

test('a newer write wins when a replayed snapshot keeps its decision time', async (t) => {
  await useDataDirs(t);
  const generatedAt = '2026-11-24T08:00:00.000Z';
  await recordAiBriefing(
    scope,
    makeBriefing(generatedAt, 'v1', 2),
    Date.parse('2026-11-24T10:00:00.000Z')
  );
  await recordAiBriefing(
    scope,
    makeBriefing(generatedAt, 'v2', 4),
    Date.parse('2026-11-24T11:00:00.000Z')
  );

  const report = await computeAiPerformance();

  assert.equal(report.sample.dedupedPicks, 4);
  assert.equal(row(report, 'overall').profitUnits, 4);
});

test('model-version and date filters narrow the archived sample', async (t) => {
  await useDataDirs(t);
  await recordAiBriefing(scope, makeBriefing('2026-11-24T08:00:00.000Z', 'v1', 2));
  await recordAiBriefing(scope, makeBriefing('2026-11-24T09:00:00.000Z', 'v2', 4));

  const older = await computeAiPerformance({ modelVersion: 'v1' });
  assert.equal(older.sample.snapshots, 1);
  assert.equal(row(older, 'overall').profitUnits, 2);

  const empty = await computeAiPerformance({ fromDateIso: '2026-11-25' });
  assert.equal(empty.sample.dedupedPicks, 0);
  assert.equal(row(empty, 'overall').hitRate, null);
  assert.equal(row(empty, 'overall').roiPct, null);
});
