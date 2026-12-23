import test from 'node:test';
import assert from 'node:assert/strict';
import type { Fixture, MarketOption, MarketType } from '../types/fixtures.ts';
import type { FeaturedPickSource, RoiRegistryEntry } from '../types/analytics.ts';
import {
  buildRoiAcca,
  guardRoiAcca,
  isLiveStakingRequest,
} from './roiAcca.ts';
import { makeFixture, makeMarket } from './testFactories.ts';

function entry(
  source: FeaturedPickSource,
  selectionKey: string,
  overrides: Partial<RoiRegistryEntry> = {}
): RoiRegistryEntry {
  return {
    strategy: 'balanced',
    source,
    selectionKey,
    marketType: '1X2',
    label: selectionKey,
    settled: 80,
    wins: 70,
    losses: 10,
    roi: 3.1,
    roiCiLow: 0.5,
    roiCiHigh: 6,
    hitRateCiLow: 70,
    hitRateCiHigh: 95,
    avgOdds: 1.2,
    firstDateIso: '2026-10-01',
    lastDateIso: '2026-11-20',
    status: 'promoted',
    promotedAt: '2026-11-20',
    lastSeenDateIso: '2026-11-20',
    qualifyingStreak: 2,
    failingStreak: 0,
    reason: 'Promoted: positive clustered ROI.',
    snapshotDateIso: '2026-11-20',
    ...overrides,
  };
}

type TestSelectionKey =
  | '1X2-H'
  | 'GOALS-O2.5'
  | 'GOALS-U2.5'
  | 'BTTS-YES'
  | 'DNB-1'
  | 'DNB-2';

const TEST_MARKETS: Record<
  TestSelectionKey,
  { suffix: string; type: MarketType; label: string }
> = {
  '1X2-H': { suffix: '1x2-h', type: '1X2', label: 'Home FC Win' },
  'GOALS-O2.5': { suffix: 'ou-25', type: 'Goals', label: 'Over 2.5 Goals' },
  'GOALS-U2.5': { suffix: 'u25', type: 'Goals', label: 'Under 2.5 Goals' },
  'BTTS-YES': { suffix: 'btts-y', type: 'BTTS', label: 'BTTS Yes' },
  'DNB-1': { suffix: 'dnb-h', type: 'Draw No Bet', label: '1 (DNB)' },
  'DNB-2': { suffix: 'dnb-a', type: 'Draw No Bet', label: '2 (DNB)' },
};

function eligibleMarket(
  market: MarketOption,
  selectionKey: TestSelectionKey = '1X2-H'
): MarketOption {
  return {
    ...market,
    fairProbability: 75,
    framework: {
      marketId: market.id,
      selectionKey,
      status: 'QUALIFIED',
      reasonCodes: [],
      pModel: 0.75,
      pFair: 0.75,
      pUsed: 0.75,
      edge: 0,
      relativeEdge: 0,
      ev: 0.1,
      evStress: 0.1,
      pStress: 0.75,
      fairOdds: 1 / 0.75,
      confidence: 'Low',
      confidenceDowngrades: [],
      flags: [],
      marketContext: null,
      oddsAgeSeconds: 60,
      marketComplete: true,
      benchmarkBook: 'Bet365',
      executionBook: 'Bet365',
      value: null,
    },
  };
}

function homeFixture(
  id: string,
  odds = 1.6,
  competition = 'Premier League',
  selectionKey: TestSelectionKey = '1X2-H'
): Fixture {
  const spec = TEST_MARKETS[selectionKey];
  const marketId = `${id}-${spec.suffix}`;
  return makeFixture({
    id,
    competition,
    status: 'Scheduled',
    statusShort: 'NS',
    priceQuality: 'prematch',
    score: { home: null, away: null },
    kickoffTimestamp: Date.UTC(2026, 10, 20, 16),
    recommendedPickId: marketId,
    markets: [
      eligibleMarket(
        makeMarket(marketId, odds, spec.type, spec.label),
        selectionKey
      ),
    ],
  });
}

const later = Date.UTC(2026, 10, 20, 10);

test('uses only promoted pairs and reaches a 5.00 target within the three-leg cap', () => {
  const keys: TestSelectionKey[] = [
    '1X2-H',
    'GOALS-O2.5',
    'BTTS-YES',
    'GOALS-U2.5',
    'DNB-1',
    '1X2-H',
  ];
  const fixtures = keys.map((key, index) =>
    homeFixture(`f${index}`, 1.75, `League ${index}`, key)
  );
  const registry = [...new Set(keys)].map((key) => entry('angle', key));

  const built = buildRoiAcca(fixtures, registry, 'balanced', {
    targetOdds: 5,
    maxLegs: 8,
    nowMs: later,
  });

  assert.equal(built.legs.length, 3);
  assert.equal(built.targetReached, true);
  assert.ok(built.totalOdds >= 5);
  assert.equal(new Set(built.legs.map((leg) => leg.fixtureId)).size, 3);
  assert.equal(new Set(built.legs.map((leg) => leg.marketType)).size, 3);
});

test('never combines two selections from one fixture', () => {
  const fixture = makeFixture({
    id: 'multi',
    status: 'Scheduled',
    statusShort: 'NS',
    priceQuality: 'prematch',
    score: { home: null, away: null },
    kickoffTimestamp: Date.UTC(2026, 10, 20, 16),
    recommendedPickId: 'multi-1x2-h',
    markets: [
      eligibleMarket(makeMarket('multi-1x2-h', 1.6, '1X2', 'Home FC Win'), '1X2-H'),
      {
        ...eligibleMarket(
          makeMarket('multi-ou-25', 1.6, 'Goals', 'Over 2.5 Goals'),
          'GOALS-O2.5'
        ),
        fairProbability: 80,
      },
    ],
  });
  const registry = [entry('angle', '1X2-H'), entry('cover', 'GOALS-O2.5')];

  const built = buildRoiAcca([fixture], registry, 'balanced', {
    targetOdds: 5,
    maxLegs: 8,
    nowMs: later,
  });

  assert.equal(built.legs.length, 1);
  assert.ok(
    built.rejected.some((row) => row.reason.includes('already on the ticket'))
  );
});

test('rejects opposite DNB sides from the same match', () => {
  const fixture = makeFixture({
    id: 'dnb',
    status: 'Scheduled',
    statusShort: 'NS',
    priceQuality: 'prematch',
    score: { home: null, away: null },
    kickoffTimestamp: Date.UTC(2026, 10, 20, 16),
    recommendedPickId: 'dnb-dnb-h',
    modelAdvice: 'Away Win',
    analystNoteMarketId: 'dnb-dnb-a',
    markets: [
      eligibleMarket(makeMarket('dnb-dnb-h', 1.5, 'Draw No Bet', '1 (DNB)'), 'DNB-1'),
      eligibleMarket(makeMarket('dnb-dnb-a', 2.1, 'Draw No Bet', '2 (DNB)'), 'DNB-2'),
    ],
  });
  const registry = [entry('angle', 'DNB-1'), entry('note', 'DNB-2')];

  const built = buildRoiAcca([fixture], registry, 'balanced', {
    targetOdds: 5,
    maxLegs: 8,
    nowMs: later,
  });

  assert.equal(built.legs.length, 1);
  assert.ok(
    built.rejected.some((row) => row.reason.includes('already on the ticket'))
  );
});

test('applies the hard leg-EV gate and per-league exposure cap', () => {
  const weak = homeFixture('weak', 1.2, 'League A');
  const sameLeague = [
    homeFixture('l1', 1.75, 'League B', '1X2-H'),
    homeFixture('l2', 1.75, 'League B', 'GOALS-O2.5'),
    homeFixture('l3', 1.75, 'League B', 'BTTS-YES'),
  ];
  const registry = ['1X2-H', 'GOALS-O2.5', 'BTTS-YES'].map((key) =>
    entry('angle', key)
  );

  const weakBuilt = buildRoiAcca([weak], registry, 'balanced', {
    targetOdds: 5,
    maxLegs: 5,
    nowMs: later,
  });
  assert.equal(weakBuilt.legs.length, 0);
  assert.ok(
    weakBuilt.rejected.some((row) => row.reason.includes('hard model-EV gate'))
  );

  const concentrated = buildRoiAcca(sameLeague, registry, 'balanced', {
    targetOdds: 10,
    maxLegs: 5,
    nowMs: later,
  });
  assert.equal(concentrated.legs.length, 2);
  assert.ok(
    concentrated.rejected.some((row) => row.reason.includes('Exposure policy'))
  );
});

test('skips legs already committed on another ticket for the same day', () => {
  const fixtures = [
    homeFixture('a', 1.6, 'League A', '1X2-H'),
    homeFixture('b', 1.6, 'League B', 'GOALS-O2.5'),
  ];
  const registry = [entry('angle', '1X2-H'), entry('angle', 'GOALS-O2.5')];

  const built = buildRoiAcca(fixtures, registry, 'balanced', {
    targetOdds: 5,
    maxLegs: 5,
    nowMs: later,
    existingLegs: [{ fixtureId: 'a', marketId: 'a-1x2-h' }],
  });

  assert.deepEqual(
    built.legs.map((leg) => leg.fixtureId),
    ['b']
  );
  assert.ok(
    built.rejected.some((row) => row.reason.includes('already on another ticket today'))
  );
});

test('leaves the ticket short instead of adding non-qualifying legs', () => {
  const fixtures = [
    homeFixture('a', 1.6, 'League A', '1X2-H'),
    homeFixture('b', 1.6, 'League B', 'GOALS-O2.5'),
  ];
  const registry = [entry('angle', '1X2-H'), entry('angle', 'GOALS-O2.5')];

  const built = buildRoiAcca(fixtures, registry, 'balanced', {
    targetOdds: 5,
    maxLegs: 8,
    nowMs: later,
  });

  assert.equal(built.legs.length, 2);
  assert.equal(built.targetReached, false);
  assert.ok(built.totalOdds < 5);
});

test('ignores watched selections, started fixtures and non-prematch prices', () => {
  const upcoming = homeFixture('up');
  const started = homeFixture('started');
  started.kickoffTimestamp = later - 1;
  const live = homeFixture('live');
  live.priceQuality = 'live';

  const registry = [
    entry('angle', '1X2-H', { status: 'watch' }),
  ];
  const promoted = [entry('angle', '1X2-H')];

  assert.equal(
    buildRoiAcca([upcoming], registry, 'balanced', { targetOdds: 5, maxLegs: 8, nowMs: later }).legs.length,
    0
  );
  const built = buildRoiAcca(
    [started, live, upcoming],
    promoted,
    'balanced',
    { targetOdds: 5, maxLegs: 8, nowMs: later }
  );
  assert.deepEqual(
    built.legs.map((leg) => leg.fixtureId),
    ['up']
  );
});

test('research guard trims long tickets to the five-leg cap and never recommends them', () => {
  const legs = Array.from({ length: 6 }, (_, i) => homeFixture(`g${i}`)).map(
    (fixture) => ({
      fixtureId: fixture.id,
      homeTeam: fixture.homeTeam,
      awayTeam: fixture.awayTeam,
      competition: fixture.competition,
      kickoffTime: fixture.kickoffTime,
      marketId: `${fixture.id}-1x2-h`,
      marketLabel: 'Home FC Win',
      marketType: '1X2' as const,
      odds: 1.35,
      impliedProbability: 74.1,
      fairProbability: 65,
      rationale: '',
    })
  );
  const graded = guardRoiAcca(legs);

  assert.equal(graded.recommended, false);
  assert.equal(graded.economics.legCount, 5);
  assert.match(graded.riskWarning, /Research only/);
  assert.match(graded.reason, /not a recommendation/);
});

test('generated tickets cannot be turned into live stakes', () => {
  assert.equal(isLiveStakingRequest({ strategy: 'balanced' }), false);
  assert.equal(isLiveStakingRequest({ targetOdds: 5, maxLegs: 8 }), false);
  assert.equal(isLiveStakingRequest(null), false);

  assert.equal(isLiveStakingRequest({ stake: 100 }), true);
  assert.equal(isLiveStakingRequest({ stakeAmount: 10 }), true);
  assert.equal(isLiveStakingRequest({ placeBet: true }), true);
  assert.equal(isLiveStakingRequest({ live: true }), true);
  assert.equal(isLiveStakingRequest({ mode: 'live' }), true);
  assert.equal(isLiveStakingRequest({ recommended: true }), true);
});
