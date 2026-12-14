import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Fixture } from '../../src/types/fixtures.ts';
import type { LedgerFile, LedgerLeg, LedgerTicket } from '../../src/types/ledger.ts';
import { makeFixture } from '../../src/utils/testFactories.ts';
import { computeSelectionClv } from './selectionClv.ts';

const NOW = Date.UTC(2026, 11, 14, 12, 0);

function fixture(id: string): Fixture {
  return makeFixture({
    id,
    status: 'Finished',
    score: { home: 2, away: 0 },
    kickoffTimestamp: NOW + 60 * 60 * 1000,
    pricedAt: new Date(NOW - 60_000).toISOString(),
    priceQuality: 'prematch',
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
  assert.ok(Math.abs(summary.sumPct - (2 / 1.8 - 1) * 100) < 1e-9);
  const row = summary.bySelection.find((entry) => entry.key === '1X2-H');
  assert.equal(row?.total, 2);
  assert.equal(row?.covered, 1);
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
