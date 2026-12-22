import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLegsFromRefs,
  calculateCombinedImpliedProbability,
  calculatePotentialReturn,
  calculateTotalOdds,
  evaluateMarketSettlement,
  evaluateTicketSettlement,
  getFixtureMatchResultSummary,
  getFixtureResultLabel,
  marketSettlementMetrics,
  tallySettlements,
} from './accaMath.ts';
import { makeFixture, makeLeg, makeMarket } from './testFactories.ts';
import type { MarketOption } from '../types/fixtures.ts';

function qualified(market: MarketOption): MarketOption {
  return {
    ...market,
    fairProbability: 75,
    framework: {
      marketId: market.id,
      selectionKey: '1X2-H',
      status: 'QUALIFIED',
      reasonCodes: [],
      pModel: 0.75,
      pFair: 0.75,
      pUsed: 0.75,
      edge: 0,
      relativeEdge: 0,
      ev: 0.125,
      evStress: 0.125,
      pStress: 0.75,
      fairOdds: 1 / 0.75,
      confidence: 'Low',
      confidenceDowngrades: [],
      flags: [],
      marketContext: null,
      oddsAgeSeconds: 60,
      marketComplete: true,
      benchmarkBook: market.bookmaker ?? null,
      executionBook: market.bookmaker ?? null,
      value: null,
    },
  };
}

test('1X2 settles on the full-time score', () => {
  const fixture = makeFixture({ id: 'f1', score: { home: 2, away: 1 } });

  assert.equal(
    evaluateMarketSettlement(fixture, makeMarket('f1-1x2-h', 1.5, '1X2', 'Home FC Win')),
    'Win'
  );
  assert.equal(
    evaluateMarketSettlement(fixture, makeMarket('f1-1x2-d', 3.4, '1X2', 'Draw')),
    'Lost'
  );
  assert.equal(
    evaluateMarketSettlement(fixture, makeMarket('f1-1x2-a', 4.2, '1X2', 'Away FC Win')),
    'Lost'
  );
});

test('a draw settles draw and both double-chance sides', () => {
  const fixture = makeFixture({ id: 'f2', score: { home: 1, away: 1 } });

  assert.equal(
    evaluateMarketSettlement(fixture, makeMarket('f2-1x2-d', 3.1, '1X2', 'Draw')),
    'Win'
  );
  assert.equal(
    evaluateMarketSettlement(fixture, makeMarket('f2-dc-1x', 1.2, 'Double Chance', '1X (Home or Draw)')),
    'Win'
  );
  assert.equal(
    evaluateMarketSettlement(fixture, makeMarket('f2-dc-x2', 1.3, 'Double Chance', 'X2 (Draw or Away)')),
    'Win'
  );
});

test('double chance loses when the uncovered side wins', () => {
  const fixture = makeFixture({ id: 'f3', score: { home: 0, away: 2 } });

  assert.equal(
    evaluateMarketSettlement(fixture, makeMarket('f3-dc-1x', 1.4, 'Double Chance', '1X (Home or Draw)')),
    'Lost'
  );
  assert.equal(
    evaluateMarketSettlement(fixture, makeMarket('f3-dc-x2', 1.6, 'Double Chance', 'X2 (Draw or Away)')),
    'Win'
  );
});

test('draw no bet voids on a draw and wins on the backed side', () => {
  const draw = makeFixture({ id: 'f4', score: { home: 2, away: 2 } });
  const homeWin = makeFixture({ id: 'f5', score: { home: 3, away: 0 } });

  assert.equal(
    evaluateMarketSettlement(draw, makeMarket('f4-dnb-h', 1.8, 'Draw No Bet', 'Home FC DNB')),
    'Void'
  );
  assert.equal(
    evaluateMarketSettlement(homeWin, makeMarket('f5-dnb-h', 1.8, 'Draw No Bet', 'Home FC DNB')),
    'Win'
  );
});

test('goal lines read the line out of the label', () => {
  const threeGoals = makeFixture({ id: 'f6', score: { home: 2, away: 1 } });
  const twoGoals = makeFixture({ id: 'f7', score: { home: 1, away: 1 } });

  assert.equal(
    evaluateMarketSettlement(threeGoals, makeMarket('f6-ou-25', 1.9, 'Goals', 'Over 2.5 Goals')),
    'Win'
  );
  assert.equal(
    evaluateMarketSettlement(twoGoals, makeMarket('f7-ou-25', 1.9, 'Goals', 'Over 2.5 Goals')),
    'Lost'
  );
  assert.equal(
    evaluateMarketSettlement(twoGoals, makeMarket('f7-ou-u25', 2.0, 'Goals', 'Under 2.5 Goals')),
    'Win'
  );
});

test('half-time goal lines settle on the first-half and second-half scores', () => {
  const fixture = makeFixture({
    id: 'ht',
    // 1-0 at the break, 2-2 at 90 minutes: 1 first-half goal, 3 second-half goals.
    score: { home: 2, away: 2, halftimeHome: 1, halftimeAway: 0 },
  });

  assert.equal(
    evaluateMarketSettlement(fixture, makeMarket('ht-ou-1h-05', 1.2, 'Goals', 'Over 0.5 Goals (1st Half)')),
    'Win'
  );
  assert.equal(
    evaluateMarketSettlement(fixture, makeMarket('ht-ou-1h-15', 2.4, 'Goals', 'Over 1.5 Goals (1st Half)')),
    'Lost'
  );
  assert.equal(
    evaluateMarketSettlement(fixture, makeMarket('ht-ou-u1h-15', 1.55, 'Goals', 'Under 1.5 Goals (1st Half)')),
    'Win'
  );
  assert.equal(
    evaluateMarketSettlement(fixture, makeMarket('ht-ou-1h-10', 3.0, 'Goals', 'Over 1.0 Goals (1st Half)')),
    'Void'
  );
  assert.equal(
    evaluateMarketSettlement(fixture, makeMarket('ht-ou-2h-25', 2.1, 'Goals', 'Over 2.5 Goals (2nd Half)')),
    'Win'
  );
  assert.equal(
    evaluateMarketSettlement(fixture, makeMarket('ht-ou-u2h-25', 1.72, 'Goals', 'Under 2.5 Goals (2nd Half)')),
    'Lost'
  );
  assert.equal(
    evaluateMarketSettlement(fixture, makeMarket('ht-ou-2h-30', 4.0, 'Goals', 'Over 3.0 Goals (2nd Half)')),
    'Void'
  );
});

test('half-time goal lines stay pending when the halftime score is missing', () => {
  const fixture = makeFixture({
    id: 'noht',
    score: { home: 2, away: 1, halftimeHome: null, halftimeAway: null },
  });

  assert.equal(
    evaluateMarketSettlement(fixture, makeMarket('noht-ou-1h-05', 1.2, 'Goals', 'Over 0.5 Goals (1st Half)')),
    'Pending'
  );
  assert.equal(
    evaluateMarketSettlement(fixture, makeMarket('noht-ou-2h-05', 1.2, 'Goals', 'Over 0.5 Goals (2nd Half)')),
    'Pending'
  );
  // The full-time ladder still settles from the 90-minute score.
  assert.equal(
    evaluateMarketSettlement(fixture, makeMarket('noht-ou-25', 1.9, 'Goals', 'Over 2.5 Goals')),
    'Win'
  );
});

test('integer Asian totals push on equality', () => {
  const twoGoals = makeFixture({ id: 'asian-int', score: { home: 1, away: 1 } });

  assert.equal(
    evaluateMarketSettlement(twoGoals, makeMarket('asian-int-ou-20', 1.9, 'Goals', 'Over 2 Goals')),
    'Void'
  );
  assert.equal(
    evaluateMarketSettlement(twoGoals, makeMarket('asian-int-ou-u20', 1.9, 'Goals', 'Under 2 Goals')),
    'Void'
  );
  assert.equal(
    evaluateMarketSettlement(twoGoals, makeMarket('asian-int-ou-15', 1.9, 'Goals', 'Over 1.5 Goals')),
    'Win'
  );
});

test('quarter Asian totals return half-wins and half-losses on the middle score', () => {
  const twoGoals = makeFixture({ id: 'asian-two', score: { home: 2, away: 0 } });
  const threeGoals = makeFixture({ id: 'asian-three', score: { home: 2, away: 1 } });

  assert.equal(
    evaluateMarketSettlement(twoGoals, makeMarket('asian-two-ou-225', 2, 'Goals', 'Over 2.25 Goals')),
    'Half Loss'
  );
  assert.equal(
    evaluateMarketSettlement(twoGoals, makeMarket('asian-two-ou-u225', 2, 'Goals', 'Under 2.25 Goals')),
    'Half Win'
  );
  assert.equal(
    evaluateMarketSettlement(threeGoals, makeMarket('asian-three-ou-275', 2, 'Goals', 'Over 2.75 Goals')),
    'Half Win'
  );
  assert.equal(
    evaluateMarketSettlement(threeGoals, makeMarket('asian-three-ou-u275', 2, 'Goals', 'Under 2.75 Goals')),
    'Half Loss'
  );
});

test('half-line accounting excludes the pushed half from stake and returns', () => {
  const halfWin = marketSettlementMetrics('Half Win', 2, 1);
  assert.equal(halfWin.stake, 0.5);
  assert.equal(halfWin.returns, 1);
  assert.equal(halfWin.settledReturn, 1.5);
  assert.equal(halfWin.netPnl, 0.5);
  assert.equal(halfWin.wins, 0.5);
  assert.equal(halfWin.voids, 0.5);

  const halfLoss = marketSettlementMetrics('Half Loss', 2, 1);
  assert.equal(halfLoss.stake, 0.5);
  assert.equal(halfLoss.returns, 0);
  assert.equal(halfLoss.settledReturn, 0.5);
  assert.equal(halfLoss.netPnl, -0.5);
  assert.equal(halfLoss.losses, 0.5);
  assert.equal(halfLoss.voids, 0.5);

  const push = marketSettlementMetrics('Void', 2, 1);
  assert.equal(push.stake, 0);
  assert.equal(push.returns, 0);
  assert.equal(push.settledReturn, 1);
  assert.equal(push.netPnl, 0);
});

test('BTTS needs both teams to score', () => {
  const both = makeFixture({ id: 'f8', score: { home: 2, away: 2 } });
  const oneSide = makeFixture({ id: 'f9', score: { home: 1, away: 0 } });

  assert.equal(
    evaluateMarketSettlement(both, makeMarket('f8-btts-yes', 1.7, 'BTTS', 'BTTS Yes')),
    'Win'
  );
  assert.equal(
    evaluateMarketSettlement(oneSide, makeMarket('f9-btts-yes', 1.7, 'BTTS', 'BTTS Yes')),
    'Lost'
  );
});

test('unplayed fixtures stay pending, live fixtures stay live, void fixtures void', () => {
  const scheduled = makeFixture({ id: 'f10', status: 'Scheduled', statusShort: 'NS', score: { home: null, away: null } });
  const live = makeFixture({ id: 'f11', status: 'Live', statusShort: '2H', score: { home: 1, away: 0 } });
  const voided = makeFixture({ id: 'f12', status: 'Void', statusShort: 'PST', score: { home: null, away: null } });

  assert.equal(
    evaluateMarketSettlement(scheduled, makeMarket('f10-1x2-h', 1.5, '1X2', 'Home FC Win')),
    'Pending'
  );
  assert.equal(
    evaluateMarketSettlement(live, makeMarket('f11-1x2-h', 1.5, '1X2', 'Home FC Win')),
    'Live'
  );
  assert.equal(
    evaluateMarketSettlement(voided, makeMarket('f12-1x2-h', 1.5, '1X2', 'Home FC Win')),
    'Void'
  );
});

test('a finished match with no published score is pending, not settled', () => {
  const fixture = makeFixture({ id: 'f13', status: 'Finished', score: { home: null, away: null } });

  assert.equal(
    evaluateMarketSettlement(fixture, makeMarket('f13-1x2-h', 1.5, '1X2', 'Home FC Win')),
    'Pending'
  );
});

test('odds maths rounds to two decimals', () => {
  assert.equal(calculateTotalOdds([]), 0);
  assert.equal(calculateTotalOdds([makeLeg('a', 'a-1x2-h', 1.5), makeLeg('b', 'b-1x2-h', 1.4)]), 2.1);
  assert.equal(calculatePotentialReturn(2500, 5.06), 12_650);
  assert.equal(calculateCombinedImpliedProbability([makeLeg('a', 'a-1x2-h', 2)]), 50);
});

test('a lost leg zeroes the ticket return', () => {
  const fixtures = [
    makeFixture({ id: 'a', score: { home: 2, away: 0 } }),
    makeFixture({ id: 'b', score: { home: 0, away: 1 } }),
  ];
  const legs = [
    makeLeg('a', 'a-1x2-h', 1.5, { marketLabel: 'Home FC Win' }),
    makeLeg('b', 'b-1x2-h', 2, { marketLabel: 'Home FC Win' }),
  ];

  const summary = evaluateTicketSettlement(legs, fixtures, 100);
  assert.equal(summary.status, 'Lost');
  assert.equal(summary.settledReturn, 0);
  assert.equal(summary.lostCount, 1);
  assert.equal(summary.winCount, 1);
});

test('a void leg reprices to 1.00 and is excluded from the payout', () => {
  const fixtures = [
    makeFixture({ id: 'a', score: { home: 2, away: 0 } }),
    makeFixture({ id: 'c', score: { home: 1, away: 1 } }),
  ];
  const legs = [
    makeLeg('a', 'a-1x2-h', 2, { marketLabel: 'Home FC Win' }),
    makeLeg('c', 'c-dnb-h', 1.5, {
      marketType: 'Draw No Bet',
      marketLabel: 'Home FC DNB',
    }),
  ];

  const summary = evaluateTicketSettlement(legs, fixtures, 100);
  assert.equal(summary.status, 'Win');
  assert.equal(summary.voidCount, 1);
  assert.equal(summary.effectiveOdds, 2);
  assert.equal(summary.settledReturn, 200);
});

test('an all-void ticket returns the stake', () => {
  const fixtures = [makeFixture({ id: 'd', status: 'Void', statusShort: 'CANC' })];
  const legs = [makeLeg('d', 'd-1x2-h', 1.8, { marketLabel: 'Home FC Win' })];

  const summary = evaluateTicketSettlement(legs, fixtures, 250);
  assert.equal(summary.status, 'Void');
  assert.equal(summary.settledReturn, 250);
});

test('quarter-line legs split ticket returns instead of zeroing the whole ticket', () => {
  const halfLossFixtures = [
    makeFixture({ id: 'q1', score: { home: 1, away: 1 } }),
    makeFixture({ id: 'q2', score: { home: 2, away: 0 } }),
  ];
  const halfLossLegs = [
    makeLeg('q1', 'q1-ou-225', 2, { marketType: 'Goals', marketLabel: 'Over 2.25 Goals' }),
    makeLeg('q2', 'q2-1x2-h', 3, { marketLabel: 'Home FC Win' }),
  ];
  const halfLoss = evaluateTicketSettlement(halfLossLegs, halfLossFixtures, 100);
  assert.equal(halfLoss.status, 'Win');
  assert.equal(halfLoss.effectiveOdds, 1.5);
  assert.equal(halfLoss.settledReturn, 150);

  const halfWinFixtures = [
    makeFixture({ id: 'q3', score: { home: 2, away: 1 } }),
    makeFixture({ id: 'q4', score: { home: 2, away: 0 } }),
  ];
  const halfWinLegs = [
    makeLeg('q3', 'q3-ou-275', 2, { marketType: 'Goals', marketLabel: 'Over 2.75 Goals' }),
    makeLeg('q4', 'q4-1x2-h', 3, { marketLabel: 'Home FC Win' }),
  ];
  const halfWin = evaluateTicketSettlement(halfWinLegs, halfWinFixtures, 100);
  assert.equal(halfWin.status, 'Win');
  assert.equal(halfWin.effectiveOdds, 4.5);
  assert.equal(halfWin.settledReturn, 450);
});

test('a live leg keeps the ticket live', () => {
  const fixtures = [
    makeFixture({ id: 'a', score: { home: 2, away: 0 } }),
    makeFixture({ id: 'e', status: 'Live', statusShort: '1H', score: { home: 0, away: 0 } }),
  ];
  const legs = [
    makeLeg('a', 'a-1x2-h', 1.5, { marketLabel: 'Home FC Win' }),
    makeLeg('e', 'e-1x2-a', 2.5, { marketLabel: 'Away FC Win' }),
  ];

  assert.equal(evaluateTicketSettlement(legs, fixtures, 100).status, 'Live');
});

test('legs are built from refs without duplicating a fixture', () => {
  const fixture = makeFixture({
    id: 'f1',
    recommendedPickId: 'f1-1x2-h',
    markets: [
      qualified(makeMarket('f1-1x2-h', 1.5, '1X2', 'Home FC Win', 'Bet365')),
      qualified(makeMarket('f1-1x2-a', 4.2, '1X2', 'Away FC Win', 'Bet365')),
    ],
  });

  const legs = buildLegsFromRefs(
    [fixture],
    [
      { fixtureId: 'f1', marketId: 'f1-1x2-h' },
      { fixtureId: 'f1', marketId: 'f1-1x2-a' },
      { fixtureId: 'missing', marketId: 'x' },
    ]
  );

  assert.equal(legs.length, 1);
  assert.equal(legs[0].marketId, 'f1-1x2-h');
  assert.equal(legs[0].bookmaker, 'Bet365');
});

test('research-desk refs skip the framework gate but keep the ticket policy', () => {
  const base = qualified(makeMarket('f1-1x2-h', 2.2, '1X2', 'Home FC Win', 'Bet365'));
  const rejected = {
    ...base,
    framework: { ...base.framework!, status: 'REJECTED' as const },
  };
  const fixture = makeFixture({
    id: 'f1',
    recommendedPickId: 'f1-1x2-h',
    markets: [rejected],
  });
  const refs = [{ fixtureId: 'f1', marketId: 'f1-1x2-h' }];

  // The legacy path still refuses a framework rejection.
  assert.equal(buildLegsFromRefs([fixture], refs).length, 0);
  assert.equal(
    buildLegsFromRefs([fixture], refs, { researchDesk: true }).length,
    1
  );

  const barredFixture = makeFixture({
    id: 'f2',
    markets: [
      {
        ...makeMarket('f2-goals-u0.5', 1.05, 'Goals', 'Under 0.5'),
        fairProbability: 95,
      },
    ],
  });
  assert.equal(
    buildLegsFromRefs(
      [barredFixture],
      [{ fixtureId: 'f2', marketId: 'f2-goals-u0.5' }],
      { researchDesk: true }
    ).length,
    0
  );
});

test('finished score labels are past tense and never repeat the score', () => {
  assert.equal(
    getFixtureResultLabel(makeFixture({ id: 'a', score: { home: 2, away: 1 } })),
    'Home FC won'
  );
  assert.equal(
    getFixtureResultLabel(
      makeFixture({ id: 'b', score: { home: 1, away: 1 } })
    ),
    'Draw'
  );
  assert.equal(
    getFixtureResultLabel(
      makeFixture({
        id: 'c',
        status: 'Live',
        statusShort: '2H',
        score: { home: 1, away: 0 },
      })
    ),
    '2H'
  );
});

test('settlement tally counts wins, losses, voids and open picks', () => {
  assert.deepEqual(
    tallySettlements([
      'Win',
      'Half Win',
      'Lost',
      'Half Loss',
      'Void',
      'Live',
      'Pending',
    ]),
    { won: 2, lost: 2, voided: 1, live: 1, pending: 1, decided: 5 }
  );
  assert.deepEqual(tallySettlements([]), {
    won: 0,
    lost: 0,
    voided: 0,
    live: 0,
    pending: 0,
    decided: 0,
  });
});

test('match result summary is human readable', () => {
  assert.equal(
    getFixtureMatchResultSummary(makeFixture({ id: 'a', score: { home: 2, away: 1 } })),
    '2 - 1 (Home FC Win)'
  );
  assert.equal(
    getFixtureMatchResultSummary(
      makeFixture({ id: 'b', status: 'Scheduled', statusShort: 'NS', score: { home: null, away: null } })
    ),
    'Scheduled'
  );
});
