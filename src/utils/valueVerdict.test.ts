import test from 'node:test';
import assert from 'node:assert/strict';
import type { MarketFrameworkAssessment } from '../framework/assessment.ts';
import type { PickCandidate } from './pickSelection.ts';
import {
  buildTicketImpact,
  buildValueVerdict,
  hasModelNumbers,
  valueGateSummary,
} from './valueVerdict.ts';
import { makeFixture, makeLeg, makeMarket } from './testFactories.ts';

function framework(
  overrides: Partial<MarketFrameworkAssessment> = {}
): MarketFrameworkAssessment {
  const pModel = 0.58;
  const pFair = 0.52;
  const odds = 1.95;
  return {
    marketId: 'f-1x2-h',
    selectionKey: '1X2-H',
    status: 'QUALIFIED',
    reasonCodes: [],
    pModel,
    pFair,
    edge: pModel - pFair,
    relativeEdge: (pModel - pFair) / pFair,
    ev: pModel * odds - 1,
    evStress: (pModel - 0.25 * (pModel - pFair)) * odds - 1,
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
    staked: true,
    capReasonCodes: [],
    calibration: null,
    calibrationUnavailable: false,
    ...overrides,
  };
}

function candidate(marketId: string, eligible: boolean): PickCandidate {
  return {
    fixtureId: 'f',
    homeTeam: 'Home FC',
    awayTeam: 'Away FC',
    competition: 'Premier League',
    country: 'England',
    kickoffTime: '18:00 CAT',
    market: makeMarket(marketId, 1.95, '1X2', 'Home FC Win'),
    probability: 52,
    grade: 'Solid',
    role: 'Core selection',
    checks: [],
    eligible,
    rejectionReasons: eligible ? [] : ['Model edge below the required margin'],
    frameworkStatus: 'QUALIFIED',
    edgePts: 6,
    ev: 0.13,
    evStress: 0.04,
    confidence: 'High',
    confidenceDowngrades: [],
    marketComplete: true,
    selectedSlot: null,
  };
}

function fixtureWithMarket(frameworkValue: MarketFrameworkAssessment | undefined) {
  const market = {
    ...makeMarket('f-1x2-h', 1.95, '1X2', 'Home FC Win'),
    fairProbability: 52,
    ...(frameworkValue ? { framework: frameworkValue } : {}),
  };
  return {
    fixture: makeFixture({
      id: 'f',
      status: 'Scheduled',
      markets: [market],
    }),
    market,
  };
}

test('a cleared candidate is shown as a value pick with model and fair numbers', () => {
  const { fixture, market } = fixtureWithMarket(framework());
  const verdict = buildValueVerdict(fixture, market, candidate(market.id, true));

  assert.equal(verdict.state, 'value');
  assert.equal(verdict.eligible, true);
  assert.equal(verdict.numbers.pModel, 58);
  assert.equal(verdict.numbers.pFair, 52);
  assert.equal(verdict.numbers.edgePts, 6);
  assert.equal(verdict.numbers.impliedPct, 51.3);
  assert.equal(verdict.numbers.edgeVsPricePts, 6.7);
  assert.equal(verdict.numbers.priceVsBreakEvenPct, 13.1);
  assert.ok(
    verdict.numbers.fairBookOdds !== null &&
      Math.abs(verdict.numbers.fairBookOdds - 100 / 52) < 1e-9
  );
  assert.equal(verdict.numbers.staked, true);
  assert.equal(hasModelNumbers(verdict), true);
  assert.match(valueGateSummary(verdict), /Required edge 5 points/);
});

test('a rejected candidate becomes no bet, not a model recommendation', () => {
  const { fixture, market } = fixtureWithMarket(framework());
  const verdict = buildValueVerdict(
    fixture,
    market,
    candidate(market.id, false)
  );

  assert.equal(verdict.state, 'no-value');
  assert.equal(verdict.eligible, false);
  assert.equal(verdict.reason, 'Model edge below the required margin');
});

test('a book price without a framework decision is context only', () => {
  const { fixture, market } = fixtureWithMarket(undefined);
  const verdict = buildValueVerdict(fixture, market, null);

  assert.equal(verdict.state, 'no-model');
  assert.equal(hasModelNumbers(verdict), false);
  assert.equal(verdict.numbers.pModel, null);
});

test('a finished fixture reports an archived decision rather than a fresh bet', () => {
  const { fixture, market } = fixtureWithMarket(framework());
  fixture.status = 'Finished';
  const verdict = buildValueVerdict(fixture, market, null);

  assert.equal(verdict.state, 'settled');
  assert.equal(verdict.numbers.pModel, 58);
});

test('the card CLV is the placed price against the ledger closing quote', () => {
  const { fixture } = fixtureWithMarket(framework());
  const market = { ...makeMarket('f-1x2-h', 2.1, '1X2', 'Home FC Win'), closingOdds: 2 };
  const verdict = buildValueVerdict(fixture, market, null);

  assert.equal(verdict.numbers.closingOdds, 2);
  assert.equal(verdict.numbers.clvPct, 5);
});

test('no closing quote means no CLV, never a guessed one', () => {
  const { fixture, market } = fixtureWithMarket(framework());
  const verdict = buildValueVerdict(fixture, market, null);

  assert.equal(verdict.numbers.closingOdds, null);
  assert.equal(verdict.numbers.clvPct, null);
});

test('ticket impact combines leg EV and flags shared competition', () => {
  const { fixture, market } = fixtureWithMarket(framework());
  const leg = makeLeg('other', 'other-1x2-h', 2, {
    competition: 'Premier League',
    framework: framework({ pModel: 0.55, pFair: 0.5, ev: 0.1, evStress: 0.05 }),
  });

  const impact = buildTicketImpact(fixture, market, [leg]);

  assert.ok(impact);
  assert.equal(impact.inTicket, false);
  assert.equal(impact.legCount, 2);
  assert.ok(
    impact.beforeEv !== null && Math.abs(impact.beforeEv - 0.1) < 1e-9,
    'the before number is the ticket without the candidate'
  );
  assert.ok(impact.combinedEv !== null && impact.combinedEv > 0);
  assert.ok(
    impact.beforeEv !== null &&
      impact.combinedEv !== null &&
      impact.combinedEv > impact.beforeEv,
    'the delta is only meaningful when both sides are known'
  );
  assert.ok(impact.correlations.some((warning) => /Shares Premier League/.test(warning)));
});

test('a ticket with an unmodelled leg refuses to show combined EV', () => {
  const { fixture, market } = fixtureWithMarket(framework());
  const leg = makeLeg('other', 'other-1x2-h', 2);

  const impact = buildTicketImpact(fixture, market, [leg]);

  assert.ok(impact);
  assert.equal(impact.combinedEv, null);
  assert.equal(impact.missingModelLegs, 1);
});

test('an empty ticket has no impact line', () => {
  const { fixture, market } = fixtureWithMarket(framework());
  assert.equal(buildTicketImpact(fixture, market, []), null);
});
