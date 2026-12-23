import test from 'node:test';
import assert from 'node:assert/strict';
import type { MarketFrameworkAssessment } from '../../src/framework/assessment.ts';
import type {
  Fixture,
  MarketType,
  PriceQuality,
} from '../../src/types/fixtures.ts';
import type {
  LedgerFile,
  LedgerLeg,
  LedgerTicket,
} from '../../src/types/ledger.ts';
import {
  computeMarketCalibration,
  deriveRestrictedMarketLeagueWhitelist,
} from './marketCalibration.ts';

function finishedFixture(id: string, home: number, away: number): Fixture {
  return {
    id,
    homeTeam: 'Home FC',
    awayTeam: 'Away FC',
    competition: 'Premier League',
    country: 'England',
    matchDate: '22 Nov 2026',
    matchDateIso: '2026-11-22',
    kickoffTime: '18:00 CAT',
    status: 'Finished',
    score: { home, away },
    venue: 'Home Park',
    formHome: '',
    formAway: '',
    tacticalSummary: '',
    recommendedPickId: `${id}-1x2-h`,
    hasLiveOdds: false,
    markets: [],
  };
}

function framework(pModel: number): MarketFrameworkAssessment {
  return {
    marketId: 'm',
    selectionKey: '1X2-H',
    status: 'QUALIFIED',
    reasonCodes: [],
    pModel,
    pFair: 0.45,
    edge: 0.05,
    relativeEdge: 0.1,
    ev: 0.1,
    evStress: 0.08,
    pStress: pModel - 0.02,
    fairOdds: 2.2,
    confidence: 'High',
    confidenceDowngrades: [],
    flags: [],
    marketContext: null,
    oddsAgeSeconds: 0,
    marketComplete: true,
    benchmarkBook: 'Book A',
    executionBook: 'Book A',
    value: null,
  };
}

function leg(
  fixtureId: string,
  pModel: number | null,
  priceQuality: PriceQuality = 'prematch'
): LedgerLeg {
  const marketId = `${fixtureId}-1x2-h`;
  return {
    fixtureId,
    homeTeam: 'Home FC',
    awayTeam: 'Away FC',
    competition: 'Premier League',
    matchDate: '22 Nov 2026',
    kickoffTime: '18:00 CAT',
    marketId,
    marketLabel: 'Home Win',
    marketType: '1X2' as MarketType,
    odds: 2.1,
    impliedProbability: 47.6,
    fairProbability: 45,
    rationale: 'test leg',
    priceQuality,
    framework: pModel === null ? undefined : framework(pModel),
  };
}

function ticket(id: string, legs: LedgerLeg[], status: LedgerTicket['status']): LedgerTicket {
  return {
    id,
    dateIso: '2026-11-22',
    createdAt: '2026-11-22T10:00:00.000Z',
    kind: 'strategy',
    strategy: 'balanced',
    label: 'Test',
    targetOdds: 2,
    maxLegs: 1,
    priceQuality: 'prematch',
    legCount: legs.length,
    totalOdds: 2.1,
    fairProbability: 0.45,
    stake: 1,
    status,
    legs,
  };
}

test('market calibration uses settled prematch model probabilities once per selection', () => {
  const fixtures = new Map<string, Fixture>([
    ['f1', finishedFixture('f1', 2, 0)],
    ['f2', finishedFixture('f2', 0, 1)],
    ['f3', finishedFixture('f3', 1, 0)],
    ['f4', finishedFixture('f4', 1, 0)],
  ]);
  const ledger: LedgerFile = {
    version: 1,
    updatedAt: '2026-11-22T12:00:00.000Z',
    tickets: [
      ticket('t1', [leg('f1', 0.8)], 'Win'),
      ticket('t2', [leg('f2', 0.3)], 'Lost'),
      // Same selection repeated by another strategy: not independent evidence.
      ticket('t3', [leg('f1', 0.8)], 'Win'),
      // Live prices and missing model probabilities cannot calibrate a model.
      ticket('t4', [leg('f3', 0.9, 'live')], 'Win'),
      ticket('t5', [leg('f4', null)], 'Win'),
      // Open tickets have no outcome yet.
      ticket('t6', [leg('f1', 0.8)], 'Pending'),
    ],
  };

  const calibration = computeMarketCalibration(ledger, fixtures);

  assert.deepEqual(calibration['1X2-H'], { settled: 2, brier: 0.065, roi: 0.05 });
  assert.deepEqual(Object.keys(calibration), ['1X2-H']);
});

test('missing archive fixtures and void outcomes contribute no calibration record', () => {
  const fixtures = new Map<string, Fixture>([
    ['f1', { ...finishedFixture('f1', 2, 0), status: 'Void' }],
  ]);
  const ledger: LedgerFile = {
    version: 1,
    updatedAt: '2026-11-22T12:00:00.000Z',
    tickets: [
      ticket('t1', [leg('f1', 0.8)], 'Win'),
      ticket('t2', [leg('missing', 0.8)], 'Win'),
    ],
  };

  assert.deepEqual(computeMarketCalibration(ledger, fixtures), {});
});

test('whitelist promotion needs positive CLV in both halves', () => {
  const fixtures = new Map<string, Fixture>();
  const makePromoLeg = (id: string, closingOdds: number): LedgerLeg => {
    fixtures.set(id, {
      ...finishedFixture(id, 2, 1),
      kickoffTimestamp: Date.UTC(2026, 10, 22, 16),
    });
    return {
      fixtureId: id,
      homeTeam: 'Home FC',
      awayTeam: 'Away FC',
      competition: 'Premier League',
      matchDate: '22 Nov 2026',
      kickoffTime: '18:00 CAT',
      marketId: `${id}-o05`,
      marketLabel: 'Over 0.5 Goals',
      marketType: 'Goals',
      odds: 1.5,
      impliedProbability: 66.7,
      rationale: 'test leg',
      priceQuality: 'prematch',
      closingOdds,
      placedPricedAt: '2026-11-22T10:00:00.000Z',
      closingPricedAt: '2026-11-22T15:00:00.000Z',
    };
  };

  // First half strongly positive, second half strongly negative: the overall
  // mean is positive, but the run is not stable.
  const unstable: LedgerLeg[] = [
    ...Array.from({ length: 50 }, (_, index) => makePromoLeg(`a${index}`, 1.2)),
    ...Array.from({ length: 50 }, (_, index) => makePromoLeg(`b${index}`, 1.9)),
  ];
  const unstableLedger: LedgerFile = {
    version: 1,
    updatedAt: '2026-11-22T18:00:00.000Z',
    tickets: [
      { ...ticket('t1', unstable.slice(0, 50), 'Win'), dateIso: '2026-11-20' },
      { ...ticket('t2', unstable.slice(50), 'Win'), dateIso: '2026-11-22' },
    ],
  };
  const unstableEntry = deriveRestrictedMarketLeagueWhitelist(
    unstableLedger,
    fixtures
  )[0];
  assert.ok(unstableEntry.clvPct > 0, 'overall CLV is positive');
  assert.equal(unstableEntry.enabled, false, 'one negative half blocks promotion');

  // The same sample made stable in both halves promotes.
  const stableFixtures = new Map<string, Fixture>();
  const stableLegs = Array.from({ length: 100 }, (_, index) => {
    const id = `s${index}`;
    stableFixtures.set(id, {
      ...finishedFixture(id, 2, 1),
      kickoffTimestamp: Date.UTC(2026, 10, 22, 16),
    });
    return {
      ...makePromoLeg(id, 1.3),
    };
  });
  const stableLedger: LedgerFile = {
    version: 1,
    updatedAt: '2026-11-22T18:00:00.000Z',
    tickets: [
      { ...ticket('t3', stableLegs.slice(0, 50), 'Win'), dateIso: '2026-11-20' },
      { ...ticket('t4', stableLegs.slice(50), 'Win'), dateIso: '2026-11-22' },
    ],
  };
  const stableEntry = deriveRestrictedMarketLeagueWhitelist(
    stableLedger,
    stableFixtures
  )[0];
  assert.equal(stableEntry.enabled, true);
});

test('restricted whitelist needs 100 unique settled legs and positive CLV', () => {
  const fixtures = new Map<string, Fixture>();
  const legs: LedgerLeg[] = [];
  for (let index = 0; index < 100; index += 1) {
    const id = `f${index}`;
    fixtures.set(id, {
      ...finishedFixture(id, 2, 1),
      kickoffTimestamp: Date.UTC(2026, 10, 22, 16),
    });
    const marketId = `${id}-o05`;
    legs.push({
      fixtureId: id,
      homeTeam: 'Home FC',
      awayTeam: 'Away FC',
      competition: 'Premier League',
      matchDate: '22 Nov 2026',
      kickoffTime: '18:00 CAT',
      marketId,
      marketLabel: 'Over 0.5 Goals',
      marketType: 'Goals',
      odds: 1.4,
      impliedProbability: 71.4,
      rationale: 'test leg',
      priceQuality: 'prematch',
      closingOdds: 1.5,
      placedPricedAt: '2026-11-22T10:00:00.000Z',
      closingPricedAt: '2026-11-22T15:00:00.000Z',
    });
  }
  const ledger: LedgerFile = {
    version: 1,
    updatedAt: '2026-11-22T18:00:00.000Z',
    // A second shadow arm repeating the same legs must not inflate the sample.
    tickets: [
      ticket('t1', legs, 'Win'),
      ticket('t2', legs, 'Win'),
    ],
  };

  const entries = deriveRestrictedMarketLeagueWhitelist(ledger, fixtures);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].marketKey, 'GOALS-O0.5');
  assert.equal(entries[0].league, 'Premier League');
  assert.equal(entries[0].sample, 100);
  assert.ok(entries[0].clvPct < 0);
  assert.equal(entries[0].enabled, false);
});
