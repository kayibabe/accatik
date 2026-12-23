import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAccaToTargetOdds,
  buildRecommendedAcca,
  completeAccaToTargetOdds,
  OPEN_ENDED_LEGS,
} from './accaEngine.ts';
import { calculateTotalOdds } from './accaMath.ts';
import { withFairProbabilities } from './probability.ts';
import { makeFixture, makeLeg, makeMarket } from './testFactories.ts';
import type { Fixture, MarketOption } from '../types/fixtures.ts';

function frameworkSummary(
  status: NonNullable<Fixture['framework']>['status']
): NonNullable<Fixture['framework']> {
  return {
    version: '1.2',
    modelVersion: 'test-model',
    status,
    confidence: 'Medium',
    dataOk: true,
    flags: [],
    reasonCodes: [],
    model: null,
    summary: 'test summary',
    counts: {
      qualified: status === 'QUALIFIED' ? 1 : 0,
      review: 0,
      screenOnly: 0,
      rejected: status === 'REJECTED' ? 1 : 0,
      insufficient: 0,
    },
  };
}

function marketFramework(
  marketId: string,
  status: NonNullable<MarketOption['framework']>['status'],
  pModel = 0.75
): NonNullable<MarketOption['framework']> {
  return {
    marketId,
    selectionKey: '1X2-H',
    status,
    reasonCodes: status === 'REJECTED' ? ['EDGE_BELOW_MIN'] : [],
    pModel,
    pFair: 0.72,
    edge: pModel - 0.72,
    relativeEdge: 0.1,
    ev: pModel * 2 - 1,
    evStress: 0.01,
    pStress: Math.max(0.01, pModel - 0.03),
    fairOdds: 1 / pModel,
    confidence: 'Medium',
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

function qualifiedMarket(market: MarketOption): MarketOption {
  const fairProbability = market.fairProbability ?? 75;
  // The test model must clear the hard leg-EV gate at the quoted price.
  const pModel =
    market.framework?.pModel ??
    Math.min(0.96, Math.max(fairProbability / 100, 1.08 / market.odds));
  return {
    ...market,
    fairProbability,
    framework: market.framework ?? {
      ...marketFramework(market.id, 'QUALIFIED', pModel),
      pFair: fairProbability / 100,
      fairOdds: 1 / (fairProbability / 100),
    },
  };
}

function pricedFixture(id: string, odds: number, overrides: Partial<Fixture> = {}) {
  return makeFixture({
    id,
    status: 'Scheduled',
    statusShort: 'NS',
    score: { home: null, away: null },
    markets: [qualifiedMarket(makeMarket(`${id}-1x2-h`, odds, '1X2', `${id} Win`))],
    framework: frameworkSummary('QUALIFIED'),
    ...overrides,
  });
}

const SPREAD_FAMILIES = [
  { suffix: '1x2-h', type: '1X2' as const, label: 'Home FC Win' },
  { suffix: 'ou-u25', type: 'Goals' as const, label: 'Under 2.5 Goals' },
  { suffix: 'btts-yes', type: 'BTTS' as const, label: 'BTTS Yes' },
  { suffix: 'dc-1x', type: 'Double Chance' as const, label: '1X (Home or Draw)' },
  { suffix: 'dnb-h', type: 'Draw No Bet' as const, label: '1 (DNB)' },
] as const;

/** Diversified fixture: two per league and a cycling market family. */
function spreadFixture(
  index: number,
  odds: number,
  overrides: Partial<Fixture> = {}
): Fixture {
  const id = overrides.id ?? `s${index}`;
  const family = SPREAD_FAMILIES[index % SPREAD_FAMILIES.length]!;
  return makeFixture({
    id,
    competition: `League ${Math.floor(index / 2)}`,
    status: 'Scheduled',
    statusShort: 'NS',
    score: { home: null, away: null },
    markets: [
      qualifiedMarket(makeMarket(`${id}-${family.suffix}`, odds, family.type, family.label)),
    ],
    framework: frameworkSummary('QUALIFIED'),
    ...overrides,
  });
}

test('builds a ticket that reaches the target without repeating a fixture', () => {
  const fixtures = ['a', 'b', 'c', 'd', 'e'].map((id, index) =>
    spreadFixture(index, 1.75, { id })
  );

  const legs = buildRecommendedAcca(fixtures, 5, 'balanced', 8);

  assert.ok(calculateTotalOdds(legs) >= 5, 'target odds reached');
  assert.equal(new Set(legs.map((leg) => leg.fixtureId)).size, legs.length);
});

test('keeps adding legs until the target or the policy ceiling', () => {
  const fixtures = Array.from({ length: 10 }, (_, index) =>
    spreadFixture(index, 1.2)
  );

  // These 1.20 legs sit at 90% model probability, so the sixth-leg
  // high-probability exception applies; a seventh leg is never admitted.
  // 1.20^6 = 2.99, just short of a 3.00 target, so the policy ceiling decides.
  const open = buildRecommendedAcca(fixtures, 3, 'balanced');
  assert.equal(open.length, 6);
  assert.ok(calculateTotalOdds(open) < 3);

  // An explicit budget is still honoured when a caller asks for one.
  assert.equal(buildRecommendedAcca(fixtures, 3, 'balanced', 4).length, 4);
});

test('high-odds requests stop at three short legs instead of padding the ticket', () => {
  const fixtures = Array.from({ length: 6 }, (_, index) =>
    spreadFixture(index, 1.5)
  );

  const build = buildAccaToTargetOdds(
    fixtures,
    [],
    10,
    'balanced',
    OPEN_ENDED_LEGS
  );

  assert.equal(build.legs.length, 3);
  assert.equal(build.reached, false);
  assert.equal(build.cappedAtLegs, true);
  assert.ok(calculateTotalOdds(build.legs) < 10);
});

test('an unreachable target reports the exhausted pool, not a dead boost', () => {
  const fixtures = [0, 1].map((index) => spreadFixture(index, 1.3));

  const build = buildAccaToTargetOdds(fixtures, [], 5, 'balanced');

  // 1.3 x 1.3 = 1.69: both qualified fixtures are used and 5.00 stays out of
  // reach. That is what lets the ticket disable Boost and explain why.
  assert.equal(build.reached, false);
  assert.equal(build.poolExhausted, true);
  assert.equal(build.cappedAtLegs, false);
  assert.equal(build.candidateCount, 2);
  assert.equal(build.legs.length, 2);
  assert.ok(calculateTotalOdds(build.legs) < 5);
});

test('a reachable target reports success', () => {
  const fixtures = [0, 1, 2].map((index) => spreadFixture(index, 1.75));

  const build = buildAccaToTargetOdds(fixtures, [], 5, 'balanced');

  assert.equal(build.reached, true);
  assert.equal(build.poolExhausted, false);
  assert.ok(calculateTotalOdds(build.legs) >= 5);
});

test('a leg budget that stops the build is not called an exhausted pool', () => {
  const fixtures = Array.from({ length: 5 }, (_, index) =>
    spreadFixture(index, 1.2)
  );

  const build = buildAccaToTargetOdds(fixtures, [], 100, 'balanced', 2);

  assert.equal(build.reached, false);
  assert.equal(build.cappedAtLegs, true);
  assert.equal(build.poolExhausted, false);
  assert.equal(build.legs.length, 2);
});

test('a research boost admits a rejected market the honest builder refuses', () => {
  const fixture = makeFixture({
    id: 'research',
    status: 'Scheduled',
    statusShort: 'NS',
    score: { home: null, away: null },
    markets: [
      {
        ...makeMarket('research-1x2-h', 4, '1X2', 'Research FC Win'),
        fairProbability: 75,
        framework: marketFramework('research-1x2-h', 'REJECTED'),
      },
    ],
    framework: frameworkSummary('REJECTED'),
  });

  // Default: the framework gate keeps the rejected market out.
  assert.equal(buildRecommendedAcca([fixture], 2, 'balanced').length, 0);

  // Explicit research override: one clearly non-qualified leg, target reached.
  const research = buildAccaToTargetOdds(
    [fixture],
    [],
    2,
    'balanced',
    OPEN_ENDED_LEGS,
    { allowUnqualified: true }
  );
  assert.equal(research.legs.length, 1);
  assert.equal(research.reached, true);
  assert.equal(research.legs[0].framework?.status, 'REJECTED');
});

test('a research boost still prefers a qualified market when one exists', () => {
  const fixture = makeFixture({
    id: 'mixed',
    status: 'Scheduled',
    statusShort: 'NS',
    score: { home: null, away: null },
    markets: [
      {
        ...makeMarket('mixed-1x2-h', 4, '1X2', 'Mixed FC Win'),
        fairProbability: 75,
        framework: marketFramework('mixed-1x2-h', 'REJECTED'),
      },
      {
        ...makeMarket('mixed-ou-25', 1.9, 'Goals', 'Over 2.5 Goals'),
        fairProbability: 75,
        framework: marketFramework('mixed-ou-25', 'QUALIFIED'),
      },
    ],
    framework: frameworkSummary('QUALIFIED'),
  });

  const research = buildAccaToTargetOdds(
    [fixture],
    [],
    1.5,
    'balanced',
    OPEN_ENDED_LEGS,
    { allowUnqualified: true }
  );

  assert.equal(research.legs[0].marketId, 'mixed-ou-25');
  assert.equal(research.legs[0].framework?.status, 'QUALIFIED');
});

test('skips void fixtures and fixtures without prices', () => {
  const voided = pricedFixture('void', 2, { status: 'Void', statusShort: 'PST' });
  const unpriced = makeFixture({ id: 'free', status: 'Scheduled', statusShort: 'NS', markets: [] });
  const playable = pricedFixture('play', 1.5);

  const legs = buildRecommendedAcca([voided, unpriced, playable], 1.4, 'balanced');

  assert.deepEqual(
    legs.map((leg) => leg.fixtureId),
    ['play']
  );
});

test('never tops up a pre-match ticket with live or finished fixtures', () => {
  const upcoming = ['u1', 'u2', 'u3'].map((id, index) =>
    spreadFixture(index, 1.5, {
      id,
      kickoffTimestamp: Date.UTC(2026, 10, 16, 16 + index),
    })
  );
  const finished = ['p1', 'p2'].map((id) =>
    makeFixture({
      id,
      status: 'Finished',
      statusShort: 'FT',
      score: { home: 1, away: 0 },
      markets: [makeMarket(`${id}-1x2-h`, 1.5, '1X2', `${id} Win`)],
    })
  );

  const legs = buildRecommendedAcca([...finished, ...upcoming], 5, 'balanced', 8);

  // 1.5^3 = 3.375, so the target stays unmet. The old builder would have
  // reached 5.00 by adding a match that had already kicked off.
  assert.deepEqual(
    legs.map((leg) => leg.fixtureId),
    ['u1', 'u2', 'u3']
  );
  assert.ok(calculateTotalOdds(legs) < 5);
});

test('the goals strategy prefers goal markets over match winners', () => {
  const fixture = makeFixture({
    id: 'g',
    status: 'Scheduled',
    statusShort: 'NS',
    score: { home: null, away: null },
    markets: [
      qualifiedMarket(makeMarket('g-1x2-h', 1.6, '1X2', 'Home FC Win')),
      qualifiedMarket(makeMarket('g-ou-25', 1.9, 'Goals', 'Over 2.5 Goals')),
    ],
    framework: frameworkSummary('QUALIFIED'),
  });

  const legs = buildRecommendedAcca([fixture], 1.5, 'goals');

  assert.equal(legs[0].marketType, 'Goals');
});

test('only framework-qualified markets are eligible for the recommended acca', () => {
  const fixture = makeFixture({
    id: 'fw',
    status: 'Scheduled',
    statusShort: 'NS',
    score: { home: null, away: null },
    markets: [
      {
        ...makeMarket('fw-1x2-h', 1.6, '1X2', 'Home FC Win'),
        fairProbability: 75,
        framework: marketFramework('fw-1x2-h', 'REJECTED'),
      },
      {
        ...makeMarket('fw-ou-25', 1.9, 'Goals', 'Over 2.5 Goals'),
        fairProbability: 75,
        framework: marketFramework('fw-ou-25', 'QUALIFIED'),
      },
    ],
    framework: frameworkSummary('QUALIFIED'),
  });

  const legs = buildRecommendedAcca([fixture], 1.4, 'balanced');

  assert.equal(legs.length, 1);
  assert.equal(legs[0].marketId, 'fw-ou-25');
  assert.equal(legs[0].framework?.status, 'QUALIFIED');
});

test('O1.5 and U3.5 never enter the auto ticket', () => {
  const fixture = makeFixture({
    id: 'barred',
    status: 'Scheduled',
    statusShort: 'NS',
    score: { home: null, away: null },
    markets: [
      { ...makeMarket('barred-ou-15', 1.12, 'Goals', 'Over 1.5 Goals'), fairProbability: 85 },
      { ...makeMarket('barred-ou-u35', 1.2, 'Goals', 'Under 3.5 Goals'), fairProbability: 80 },
      { ...makeMarket('barred-1x2-h', 1.9, '1X2', 'Home FC Win'), fairProbability: 75 },
    ],
    recommendedPickId: 'barred-ou-15',
  });

  const legs = buildRecommendedAcca([fixture], 1.1, 'probability', 3, {
    allowUnassessedReplay: true,
  });

  assert.deepEqual(
    legs.map((leg) => leg.marketId),
    ['barred-1x2-h']
  );
});

test('a framework-QUALIFIED Over 1.5 is still barred from the ticket', () => {
  const fixture = makeFixture({
    id: 'fwb',
    status: 'Scheduled',
    statusShort: 'NS',
    score: { home: null, away: null },
    markets: [
      {
        ...makeMarket('fwb-ou-15', 1.12, 'Goals', 'Over 1.5 Goals'),
        fairProbability: 85,
        framework: marketFramework('fwb-ou-15', 'QUALIFIED'),
      },
      {
        ...makeMarket('fwb-1x2-h', 1.8, '1X2', 'Home FC Win'),
        fairProbability: 75,
        framework: marketFramework('fwb-1x2-h', 'QUALIFIED'),
      },
    ],
    framework: frameworkSummary('QUALIFIED'),
  });

  const legs = buildRecommendedAcca([fixture], 1.1, 'balanced');

  assert.deepEqual(
    legs.map((leg) => leg.marketId),
    ['fwb-1x2-h']
  );
});

test('completing a ticket drops an existing barred leg', () => {
  const legs = completeAccaToTargetOdds(
    [pricedFixture('keep', 1.5)],
    [makeLeg('old', 'old-ou-15', 1.2, {
      marketLabel: 'Over 1.5 Goals',
      marketType: 'Goals',
    })],
    1.1,
    'balanced'
  );

  assert.deepEqual(
    legs.map((leg) => leg.marketId),
    ['keep-1x2-h']
  );
});

test('a fixture with no framework-qualified market contributes no leg', () => {
  const fixture = makeFixture({
    id: 'none',
    status: 'Scheduled',
    statusShort: 'NS',
    score: { home: null, away: null },
    markets: [
      {
        ...makeMarket('none-1x2-h', 1.6, '1X2', 'Home FC Win'),
        framework: marketFramework('none-1x2-h', 'REJECTED'),
      },
    ],
    framework: frameworkSummary('REJECTED'),
  });

  const legs = buildRecommendedAcca([fixture], 1.4, 'balanced');

  assert.deepEqual(legs, []);
});

test('a manual leg survives completion even when its framework assessment was rejected', () => {
  const fixture = makeFixture({
    id: 'manual',
    status: 'Scheduled',
    statusShort: 'NS',
    score: { home: null, away: null },
    markets: [
      {
        ...makeMarket('manual-1x2-h', 1.6, '1X2', 'Home FC Win'),
        fairProbability: 75,
        framework: marketFramework('manual-1x2-h', 'REJECTED'),
      },
    ],
    framework: frameworkSummary('REJECTED'),
  });
  const manualLeg = makeLeg('manual', 'manual-1x2-h', 1.6, {
    fairProbability: 75,
    framework: marketFramework('manual-1x2-h', 'REJECTED'),
    manual: true,
  });

  const legs = completeAccaToTargetOdds([fixture], [manualLeg], 5, 'balanced');

  assert.deepEqual(
    legs.map((leg) => leg.marketId),
    ['manual-1x2-h']
  );
});

test('an auto-built rejected leg is still dropped by completion', () => {
  const fixture = makeFixture({
    id: 'auto',
    status: 'Scheduled',
    statusShort: 'NS',
    score: { home: null, away: null },
    markets: [
      {
        ...makeMarket('auto-1x2-h', 1.6, '1X2', 'Home FC Win'),
        fairProbability: 75,
        framework: marketFramework('auto-1x2-h', 'REJECTED'),
      },
    ],
    framework: frameworkSummary('REJECTED'),
  });
  const staleLeg = makeLeg('auto', 'auto-1x2-h', 1.6, {
    fairProbability: 75,
    framework: marketFramework('auto-1x2-h', 'REJECTED'),
  });

  const legs = completeAccaToTargetOdds([fixture], [staleLeg], 5, 'balanced');

  assert.deepEqual(legs, []);
});

test('a manual below-floor leg survives completion', () => {
  const fixture = makeFixture({
    id: 'below',
    status: 'Scheduled',
    statusShort: 'NS',
    score: { home: null, away: null },
    markets: [
      {
        ...makeMarket('below-1x2-h', 3.5, '1X2', 'Home FC Win'),
        fairProbability: 40,
        framework: marketFramework('below-1x2-h', 'REJECTED'),
      },
    ],
    framework: frameworkSummary('REJECTED'),
  });
  const manualLeg = makeLeg('below', 'below-1x2-h', 3.5, {
    fairProbability: 40,
    framework: marketFramework('below-1x2-h', 'REJECTED'),
    manual: true,
  });

  const legs = completeAccaToTargetOdds([fixture], [manualLeg], 5, 'balanced');

  assert.deepEqual(
    legs.map((leg) => leg.marketId),
    ['below-1x2-h'],
    'the floor applies to auto-built legs, not a user pick'
  );
});

test('an auto-built below-floor leg is still dropped by completion', () => {
  const fixture = makeFixture({
    id: 'auto-below',
    status: 'Scheduled',
    statusShort: 'NS',
    score: { home: null, away: null },
    markets: [
      {
        ...makeMarket('auto-below-1x2-h', 3.5, '1X2', 'Home FC Win'),
        fairProbability: 40,
        framework: marketFramework('auto-below-1x2-h', 'QUALIFIED'),
      },
    ],
    framework: frameworkSummary('QUALIFIED'),
  });
  const staleLeg = makeLeg('auto-below', 'auto-below-1x2-h', 3.5, {
    fairProbability: 40,
    framework: marketFramework('auto-below-1x2-h', 'QUALIFIED'),
  });

  const legs = completeAccaToTargetOdds([fixture], [staleLeg], 5, 'balanced');

  assert.deepEqual(legs, []);
});

test('unqualified markets cannot enter product or measurement tickets', () => {
  const fixture = makeFixture({
    id: 'shadow',
    status: 'Scheduled',
    statusShort: 'NS',
    score: { home: null, away: null },
    markets: [
      {
        ...makeMarket('shadow-1x2-h', 1.6, '1X2', 'Home FC Win'),
        fairProbability: 75,
        framework: marketFramework('shadow-1x2-h', 'REJECTED'),
      },
    ],
    framework: frameworkSummary('REJECTED'),
  });

  assert.deepEqual(buildRecommendedAcca([fixture], 1.4, 'balanced'), []);
  // Even an explicit offline replay cannot turn a rejected assessment into a
  // ticket; the escape hatch exists only for archives with no assessment.
  assert.deepEqual(
    buildRecommendedAcca([fixture], 1.4, 'balanced', 3, {
      allowUnassessedReplay: true,
    }),
    []
  );
});

test('an unreachable target never swaps a chosen market for a longer price', () => {
  const fixture = makeFixture({
    id: 'u',
    status: 'Scheduled',
    statusShort: 'NS',
    score: { home: null, away: null },
    markets: [
      qualifiedMarket(makeMarket('u-1x2-h', 1.2, '1X2', 'Home FC Win')),
      qualifiedMarket(makeMarket('u-ou-25', 2, 'Goals', 'Over 2.5 Goals')),
    ],
    framework: frameworkSummary('QUALIFIED'),
  });

  const locked = completeAccaToTargetOdds(
    [fixture],
    [makeLeg('u', 'u-1x2-h', 1.2, {
      locked: true,
      fairProbability: 80,
      framework: marketFramework('u-1x2-h', 'QUALIFIED'),
    })],
    5,
    'balanced'
  );
  assert.equal(locked[0].odds, 1.2);

  const unlocked = completeAccaToTargetOdds(
    [fixture],
    [makeLeg('u', 'u-1x2-h', 1.2, {
      fairProbability: 80,
      framework: marketFramework('u-1x2-h', 'QUALIFIED'),
    })],
    5,
    'balanced'
  );
  assert.equal(unlocked[0].odds, 1.2);
  assert.equal(unlocked[0].marketId, 'u-1x2-h');
});

test('an existing ticket already past the target is returned untouched', () => {
  const legs = completeAccaToTargetOdds(
    [pricedFixture('a', 1.5)],
    [makeLeg('x', 'x-1x2-h', 2.6, {
      fairProbability: 75,
      framework: marketFramework('x-1x2-h', 'QUALIFIED'),
    })],
    2.5,
    'balanced'
  );

  assert.equal(legs.length, 1);
  assert.equal(legs[0].odds, 2.6);
});

test('each leg carries the bookmaker that priced it', () => {
  const fixture = makeFixture({
    id: 'b',
    status: 'Scheduled',
    statusShort: 'NS',
    score: { home: null, away: null },
    markets: [qualifiedMarket(makeMarket('b-1x2-h', 1.5, '1X2', 'Home FC Win', 'Bet365'))],
    framework: frameworkSummary('QUALIFIED'),
    recommendedPickId: 'b-1x2-h',
  });

  const legs = buildRecommendedAcca([fixture], 1.4, 'balanced');

  assert.equal(legs[0].bookmaker, 'Bet365');
});

test('the curated slip and the builder share one algorithm', () => {
  const fixtures = ['a', 'b', 'c', 'd'].map((id, index) =>
    spreadFixture(index, 1.5, {
      id,
      kickoffTimestamp: Date.UTC(2026, 10, 16, 16 + index),
    })
  );

  assert.deepEqual(
    buildRecommendedAcca(fixtures, 5, 'balanced', 7),
    completeAccaToTargetOdds(fixtures, [], 5, 'balanced', 7)
  );
});

test('bigger leagues break ties between equally priced picks', () => {
  const fixtures = [
    pricedFixture('small', 1.5, { competition: 'National League', country: 'England' }),
    pricedFixture('big', 1.5, { competition: 'Premier League', country: 'England' }),
  ];

  const legs = buildRecommendedAcca(fixtures, 1.4, 'balanced');

  assert.equal(legs[0].fixtureId, 'big');
});

test('the probability strategy takes the most likely outcome on each fixture', () => {
  const fixtures = [
    makeFixture({
      id: 'p1',
      status: 'Scheduled',
      statusShort: 'NS',
      score: { home: null, away: null },
      markets: [
        qualifiedMarket(makeMarket('p1-1x2-h', 2.2, '1X2', 'Home FC Win')),
        {
          ...qualifiedMarket(makeMarket('p1-ou-25', 1.24, 'Goals', 'Over 2.5 Goals')),
          fairProbability: 85,
        },
      ],
      framework: frameworkSummary('QUALIFIED'),
      recommendedPickId: 'p1-1x2-h',
    }),
  ];

  const legs = buildRecommendedAcca(fixtures, 1.2, 'probability');

  assert.equal(legs[0].marketId, 'p1-ou-25');
  assert.ok((legs[0].fairProbability ?? 0) > 70);
});

test('the probability strategy orders legs from highest to lowest probability', () => {
  const fixtures = [
    makeFixture({
      id: 'fav',
      status: 'Scheduled',
      statusShort: 'NS',
      score: { home: null, away: null },
      markets: [
        {
          ...qualifiedMarket(makeMarket('fav-1x2-h', 1.4, '1X2', 'Fav Win')),
          fairProbability: 80,
        },
      ],
      framework: frameworkSummary('QUALIFIED'),
      kickoffTimestamp: Date.UTC(2026, 10, 16, 18),
    }),
    makeFixture({
      id: 'outsider',
      status: 'Scheduled',
      statusShort: 'NS',
      score: { home: null, away: null },
      markets: [
        {
          ...qualifiedMarket(makeMarket('out-btts-yes', 2.4, 'BTTS', 'BTTS Yes')),
          fairProbability: 72,
        },
      ],
      framework: frameworkSummary('QUALIFIED'),
      kickoffTimestamp: Date.UTC(2026, 10, 16, 16),
    }),
  ];

  // Kickoff order puts the outsider first; probability must override it.
  const legs = buildRecommendedAcca(fixtures, 3, 'probability', 4);

  assert.deepEqual(
    legs.map((leg) => leg.fixtureId),
    ['fav', 'outsider']
  );
  const probabilities = legs.map((leg) => leg.fairProbability ?? 0);
  assert.deepEqual(probabilities, [...probabilities].sort((a, b) => b - a));
});

test('the most likely picks are kept even when the target is unreachable', () => {
  interface TestMarket {
    suffix: string;
    type: '1X2' | 'Goals' | 'BTTS' | 'Double Chance';
    label: string;
    odds: number;
    fair: number;
  }
  const make = (
    id: string,
    competition: string,
    likely: TestMarket,
    long: TestMarket
  ) =>
    makeFixture({
      id,
      competition,
      status: 'Scheduled',
      statusShort: 'NS',
      score: { home: null, away: null },
      markets: [likely, long].map((market) => {
        const marketId = `${id}-${market.suffix}`;
        const pModel = Math.min(
          0.96,
          Math.max(market.fair / 100 + 0.08, 1.1 / market.odds)
        );
        return {
          ...makeMarket(marketId, market.odds, market.type, market.label),
          fairProbability: market.fair,
          framework: marketFramework(marketId, 'QUALIFIED', pModel),
        };
      }),
      framework: frameworkSummary('QUALIFIED'),
    });

  // Pick order is a, b, c. The target is unreachable inside three legs, and
  // the builder must leave it unmet rather than upgrading to 3.00 longshots.
  // Market families and leagues are diversified so the exposure policy holds.
  const fixtures = [
    make(
      'a',
      'League A',
      { suffix: '1x2-h', type: '1X2', label: 'Home Win', odds: 1.18, fair: 80.9 },
      { suffix: 'ou-25', type: 'Goals', label: 'Over 2.5 Goals', odds: 3.0, fair: 33 }
    ),
    make(
      'b',
      'League B',
      { suffix: 'btts-yes', type: 'BTTS', label: 'BTTS Yes', odds: 1.3, fair: 73.5 },
      { suffix: '1x2-h', type: '1X2', label: 'Home Win', odds: 2.4, fair: 40 }
    ),
    make(
      'c',
      'League C',
      { suffix: 'ou-u25', type: 'Goals', label: 'Under 2.5 Goals', odds: 1.42, fair: 72 },
      { suffix: 'dc-1x', type: 'Double Chance', label: '1X (Home or Draw)', odds: 2.0, fair: 47 }
    ),
  ];

  const legs = buildRecommendedAcca(fixtures, 12, 'probability', 5);

  assert.deepEqual(
    legs.map((leg) => leg.fixtureId),
    ['a', 'b', 'c']
  );
  assert.deepEqual(
    legs.map((leg) => leg.odds),
    [1.18, 1.3, 1.42]
  );
  assert.ok(calculateTotalOdds(legs) < 12);
  const probabilities = legs.map((leg) => leg.fairProbability ?? 0);
  assert.deepEqual(probabilities, [...probabilities].sort((x, y) => y - x));
});

test('probability legs carry the de-vigged value through to the ticket', () => {
  const fixture = makeFixture({
    id: 'carry',
    status: 'Scheduled',
    statusShort: 'NS',
    score: { home: null, away: null },
    markets: withFairProbabilities([
      makeMarket('carry-ou-25', 1.25, 'Goals', 'Over 2.5 Goals'),
    ]).map((market) => ({
      ...market,
      framework: marketFramework(market.id, 'QUALIFIED', 0.9),
    })),
    framework: frameworkSummary('QUALIFIED'),
  });

  const [leg] = buildRecommendedAcca([fixture], 1.1, 'probability');

  assert.equal(typeof leg.fairProbability, 'number');
  // Margin removed, so the fair figure sits below the raw 80% implied price.
  assert.ok((leg.fairProbability ?? 0) < leg.impliedProbability);
  assert.ok((leg.fairProbability ?? 0) > 70);
});
