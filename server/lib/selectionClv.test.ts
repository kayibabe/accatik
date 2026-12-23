import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Fixture } from '../../src/types/fixtures.ts';
import type { LedgerFile, LedgerLeg, LedgerTicket } from '../../src/types/ledger.ts';
import { makeFixture } from '../../src/utils/testFactories.ts';
import { computeSelectionClv, clusteredMeanCi } from './selectionClv.ts';

const NOW = Date.UTC(2026, 11, 14, 12, 0);

function fixture(id: string, overrides: Partial<Fixture> = {}): Fixture {
  return makeFixture({
    id,
    status: 'Finished',
    score: { home: 2, away: 0 },
    kickoffTimestamp: NOW + 60 * 60 * 1000,
    pricedAt: new Date(NOW - 60_000).toISOString(),
    priceQuality: 'prematch',
    ...overrides,
  });
}

function leg(
  fixtureId: string,
  marketId: string,
  overrides: Partial<LedgerLeg> = {}
): LedgerLeg {
  return {
    fixtureId,
    homeTeam: 'Home FC',
    awayTeam: 'Away FC',
    competition: 'Premier League',
    kickoffTime: '18:00 CAT',
    marketId,
    marketLabel: 'Home Win',
    marketType: '1X2',
    odds: 2,
    impliedProbability: 50,
    fairProbability: 55,
    rationale: 'test',
    priceQuality: 'prematch',
    placedPricedAt: new Date(NOW - 60_000).toISOString(),
    closingOdds: 1.8,
    closingPricedAt: new Date(NOW).toISOString(),
    ...overrides,
  };
}

function ticket(
  id: string,
  createdAt: string,
  legs: LedgerLeg[]
): LedgerTicket {
  return {
    id,
    dateIso: '2026-12-14',
    createdAt,
    kind: 'strategy',
    strategy: 'balanced',
    label: 'test',
    targetOdds: 2,
    maxLegs: 3,
    priceQuality: 'prematch',
    legCount: legs.length,
    totalOdds: legs.reduce((product, entry) => product * entry.odds, 1),
    fairProbability: null,
    stake: 1,
    status: 'Lost',
    legs,
  };
}

test('selection CLV uses exact placed and closing quotes and deduplicates legs', () => {
  const first = leg('f1', 'f1-1x2-h');
  const second = leg('f2', 'f2-1x2-h', {
    placedPricedAt: undefined,
    closingOdds: 1.5,
  });
  const ledger: LedgerFile = {
    version: 1,
    updatedAt: new Date(NOW).toISOString(),
    tickets: [
      ticket('early', new Date(NOW - 50_000).toISOString(), [first, second]),
      ticket(
        'duplicate',
        new Date(NOW - 40_000).toISOString(),
        [leg('f1', 'f1-1x2-h', { closingOdds: 1.5 })]
      ),
    ],
  };
  const fixtures = new Map([
    ['f1', fixture('f1')],
    ['f2', fixture('f2')],
  ]);

  const summary = computeSelectionClv(ledger, fixtures);
  assert.equal(summary.total, 2);
  assert.equal(summary.covered, 1);
  assert.equal(summary.positive, 1);
  assert.ok(Math.abs(summary.sumPct - (2 / 1.8 - 1) * 100) < 1e-3);
  assert.ok(summary.meanPct !== null && summary.meanPct > 0);
  assert.equal(summary.staleQuotes, 0);
  const row = summary.bySelection.find((entry) => entry.key === '1X2-H');
  assert.equal(row?.total, 2);
  assert.equal(row?.covered, 1);
  assert.equal(row?.meanPct, summary.meanPct);
});

test('an unchanged newer close is measured as zero, while an invalid close stays unknown', () => {
  const ledger: LedgerFile = {
    version: 1,
    updatedAt: new Date(NOW).toISOString(),
    tickets: [
      ticket('same', new Date(NOW - 50_000).toISOString(), [
        leg('f1', 'f1-1x2-h', { closingOdds: 2 }),
      ]),
      ticket('late', new Date(NOW - 50_000).toISOString(), [
        leg('f2', 'f2-1x2-h', {
          closingPricedAt: new Date(NOW + 2 * 60 * 60 * 1000).toISOString(),
        }),
      ]),
    ],
  };
  const fixtures = new Map([
    ['f1', fixture('f1')],
    ['f2', fixture('f2')],
  ]);

  const summary = computeSelectionClv(ledger, fixtures);
  assert.equal(summary.total, 2);
  assert.equal(summary.covered, 1);
  assert.equal(summary.positive, 0);
  assert.equal(summary.sumPct, 0);
});

test('a quote captured hours before kickoff is not counted as a closing line', () => {
  const fixtures = new Map([
    [
      'f1',
      fixture('f1', { kickoffTimestamp: NOW + 3 * 60 * 60 * 1000 }),
    ],
  ]);
  const ledger: LedgerFile = {
    version: 1,
    updatedAt: new Date(NOW).toISOString(),
    tickets: [
      ticket('stale', new Date(NOW - 50_000).toISOString(), [
        leg('f1', 'f1-1x2-h', { closingPricedAt: new Date(NOW).toISOString() }),
      ]),
    ],
  };

  const summary = computeSelectionClv(ledger, fixtures);
  assert.equal(summary.total, 1);
  assert.equal(summary.covered, 0);
  assert.equal(summary.staleQuotes, 1);
  assert.equal(summary.meanPct, null);
});

test('CLV is also grouped by selection and competition', () => {
  const fixtures = new Map([
    ['f1', fixture('f1', { competition: 'Premier League', matchDateIso: '2026-11-10' })],
    ['f2', fixture('f2', { competition: 'La Liga', matchDateIso: '2026-11-20' })],
  ]);
  const ledger: LedgerFile = {
    version: 1,
    updatedAt: new Date(NOW).toISOString(),
    tickets: [
      ticket('one', new Date(NOW - 50_000).toISOString(), [
        leg('f1', 'f1-1x2-h'),
        leg('f2', 'f2-1x2-h', { closingOdds: 1.5 }),
      ]),
    ],
  };

  const summary = computeSelectionClv(ledger, fixtures);
  const premier = summary.byMarketLeague.find((row) =>
    row.label.includes('Premier League')
  );
  const laliga = summary.byMarketLeague.find((row) => row.label.includes('La Liga'));
  assert.equal(premier?.covered, 1);
  assert.equal(laliga?.covered, 1);
  assert.ok((premier?.meanPct ?? 0) > 0);
  assert.ok((laliga?.meanPct ?? 0) > 0);
  // Two matchdays split into one per half, so both halves are measurable.
  assert.ok(summary.meanPctH1 !== null);
  assert.ok(summary.meanPctH2 !== null);
});

test('the clustered mean interval resamples fixtures and brackets the mean', () => {
  const samples = [
    { clusterId: 'a', value: 2 },
    { clusterId: 'a', value: 4 },
    { clusterId: 'b', value: 6 },
    { clusterId: 'c', value: -1 },
    { clusterId: 'c', value: 1 },
  ];
  const mean = samples.reduce((sum, sample) => sum + sample.value, 0) / samples.length;
  let seed = 7;
  const random = (): number => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };

  const ci = clusteredMeanCi(samples, 500, random);
  assert.ok(ci);
  assert.ok(ci![0] <= mean && mean <= ci![1]);
  assert.equal(clusteredMeanCi([{ clusterId: 'a', value: 1 }]), null);
});
