import test from 'node:test';
import assert from 'node:assert/strict';
import type { MarketFrameworkAssessment } from '../framework/assessment.ts';
import {
  curateMarketLadder,
  dedupeMarkets,
  goalMarketParts,
  groupGoalLines,
} from './marketLadder.ts';
import { makeFixture, makeMarket } from './testFactories.ts';

function goalMarket(
  line: number,
  side: 'O' | 'U',
  odds: number,
  period: '1h' | '2h' | '' = ''
) {
  const label = `${side === 'O' ? 'Over' : 'Under'} ${line} Goals${
    period === '1h' ? ' (1st Half)' : period === '2h' ? ' (2nd Half)' : ''
  }`;
  return makeMarket(
    `f-ou-${side === 'U' ? 'u' : ''}${period ? `${period}-` : ''}${String(line).replace('.', '')}`,
    odds,
    'Goals',
    label
  );
}

function framework(
  overrides: Partial<MarketFrameworkAssessment> = {}
): MarketFrameworkAssessment {
  const pModel = 0.58;
  const pFair = 0.52;
  return {
    marketId: 'm',
    selectionKey: '1X2-H',
    status: 'QUALIFIED',
    reasonCodes: [],
    pModel,
    pFair,
    edge: pModel - pFair,
    relativeEdge: (pModel - pFair) / pFair,
    ev: 0.1,
    evStress: 0.05,
    pStress: pModel - 0.25 * (pModel - pFair),
    fairOdds: 1 / pModel,
    confidence: 'High',
    confidenceDowngrades: [],
    flags: [],
    marketContext: null,
    oddsAgeSeconds: 120,
    marketComplete: true,
    benchmarkBook: 'TestBook',
    executionBook: 'TestBook',
    value: null,
    staked: false,
    capReasonCodes: [],
    calibration: null,
    calibrationUnavailable: false,
    ...overrides,
  };
}

test('goal markets split into period, side and quarter line', () => {
  assert.deepEqual(goalMarketParts(goalMarket(2.75, 'O', 2)), {
    period: 'FT',
    side: 'O',
    line: 2.75,
  });
  assert.deepEqual(goalMarketParts(goalMarket(1.5, 'U', 2, '1h')), {
    period: '1H',
    side: 'U',
    line: 1.5,
  });
  assert.equal(
    goalMarketParts(makeMarket('f-1x2-h', 2, '1X2', 'Home Win')),
    null
  );
});

test('one market per canonical selection, decision first then best price', () => {
  const worse = makeMarket('a-ou-25', 1.8, 'Goals', 'Over 2.5 Goals');
  const better = makeMarket('b-ou-25', 2.0, 'Goals', 'Over 2.5 Goals');

  assert.deepEqual(
    dedupeMarkets([worse, better]).map((market) => market.id),
    ['b-ou-25']
  );

  const withDecision = { ...worse, framework: framework() };
  assert.deepEqual(
    dedupeMarkets([better, withDecision]).map((market) => market.id),
    ['a-ou-25'],
    'a framework decision is worth more than two extra points of price'
  );
});

test('lines pair Over/Under in ascending order and the balanced line is main', () => {
  const rows = groupGoalLines([
    goalMarket(4.5, 'O', 1.5),
    goalMarket(4.5, 'U', 2.4),
    goalMarket(3.5, 'O', 1.9),
    goalMarket(3.5, 'U', 1.9),
    goalMarket(2.5, 'O', 1.4),
    goalMarket(2.5, 'U', 3.0),
  ]);

  assert.deepEqual(
    rows.map((row) => row.line),
    [2.5, 3.5, 4.5]
  );
  assert.equal(rows.find((row) => row.main)?.line, 3.5);
  assert.equal(rows[0].under?.id, 'f-ou-u25');
  assert.ok(rows[1].marginPct !== null);
  assert.ok(Math.abs((rows[1].marginPct ?? 0) - 5.2) < 0.11);
});

test('a barred line cannot anchor the ladder', () => {
  const rows = groupGoalLines(
    [
      goalMarket(3.5, 'O', 1.9),
      goalMarket(3.5, 'U', 1.9),
      goalMarket(4.5, 'O', 1.5),
      goalMarket(4.5, 'U', 2.4),
    ],
    { isAllowed: (market) => !market.label.includes('3.5') }
  );

  assert.equal(rows.find((row) => row.main)?.line, 4.5);
});

test('every priced half line survives in a research-only period', () => {
  const ladder = [
    goalMarket(0.5, 'O', 1.2, '1h'),
    goalMarket(1.25, 'O', 2.0, '1h'),
    goalMarket(1.5, 'O', 2.1, '1h'),
    goalMarket(1.5, 'U', 1.8, '1h'),
    goalMarket(1.75, 'O', 2.3, '1h'),
    goalMarket(2.5, 'O', 3.0, '1h'),
  ];
  const fixture = makeFixture({ id: 'f', markets: ladder });
  const curated = curateMarketLadder(ladder, fixture);
  const lines = new Set(
    curated.primary
      .map((market) => goalMarketParts(market)?.line)
      .filter((line): line is number => line !== undefined)
  );

  assert.deepEqual([...lines].sort((a, b) => a - b), [0.5, 1.25, 1.5, 1.75, 2.5]);
});

test('the default ladder keeps main ±1, pins decisions, drops barred longshots', () => {
  const ladder = [
    goalMarket(2.5, 'O', 1.5),
    goalMarket(2.5, 'U', 2.5),
    goalMarket(3.5, 'O', 1.9),
    goalMarket(3.5, 'U', 1.9),
    goalMarket(4.5, 'O', 2.2),
    goalMarket(4.5, 'U', 1.65),
    goalMarket(5.5, 'O', 3.4),
    goalMarket(5.5, 'U', 1.3),
    makeMarket('f-1x2-h', 1.6, '1X2', 'Home Win'),
  ];
  const pinned = { ...goalMarket(1.5, 'O', 1.3), id: 'f-ou-pinned' };
  const qualified = {
    ...makeMarket('f-1x2-qualified', 2.1, '1X2', 'Away Win'),
    framework: framework(),
  };
  const fixture = makeFixture({ id: 'f', markets: ladder });

  const curated = curateMarketLadder(
    [...ladder, pinned, qualified],
    fixture,
    { selectedMarketId: pinned.id }
  );

  assert.equal(curated.mainLines.FT, 3.5);
  const lines = new Set(
    curated.primary
      .map((market) => goalMarketParts(market)?.line)
      .filter((line): line is number => line !== undefined)
  );
  assert.deepEqual([...lines].sort((a, b) => a - b), [1.5, 2.5, 3.5, 4.5]);
  assert.ok(
    curated.primary.some((market) => market.id === 'f-1x2-h'),
    'a whole market family is never hidden'
  );
  assert.ok(
    curated.primary.some((market) => market.id === pinned.id),
    'the selected market stays even outside the window'
  );
  assert.ok(
    curated.primary.some((market) => market.id === 'f-1x2-qualified'),
    'a qualified decision is actionable'
  );
  assert.ok(
    !curated.primary.some((market) => goalMarketParts(market)?.line === 5.5),
    'a barred longshot stays in the full ladder only'
  );
  assert.ok(curated.hiddenCount > 0);
  assert.equal(curated.all.length, new Set(curated.all.map((m) => m.id)).size);
});
