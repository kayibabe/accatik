import test from 'node:test';
import assert from 'node:assert/strict';
import { makeFixture, makeMarket } from './testFactories.ts';
import {
  DNB_FEED_FIX_DATE,
  dnbEvPct,
  dnbMarketSide,
  dnbModelEdge,
  dnbModelProbability,
  dnbPriceKind,
  settleDnbSide,
} from './dnbPricing.ts';

test('dnbPriceKind splits the archive at the feed-fix date', () => {
  assert.equal(dnbPriceKind('2026-12-11'), 'fh-winner');
  assert.equal(dnbPriceKind(DNB_FEED_FIX_DATE), 'ft-dnb');
  assert.equal(dnbPriceKind('2026-12-13'), 'ft-dnb');
});

test('dnbMarketSide resolves canonical DNB selections', () => {
  const fixture = makeFixture({ id: 'f1', homeTeam: 'Alpha', awayTeam: 'Beta' });
  assert.equal(
    dnbMarketSide(makeMarket('f1-dnb-h', 2, 'Draw No Bet', 'Alpha DNB'), fixture),
    'home'
  );
  assert.equal(
    dnbMarketSide(makeMarket('f1-dnb-a', 2, 'Draw No Bet', 'Beta DNB'), fixture),
    'away'
  );
  assert.equal(
    dnbMarketSide(makeMarket('f1-1x2-h', 2, '1X2', 'Alpha Win'), fixture),
    null
  );
});

test('dnbModelProbability renormalizes the model over decisive outcomes', () => {
  const fixture = makeFixture({
    id: 'f1',
    modelProbabilities: { home: 45, draw: 30, away: 25 },
  });
  assert.equal(dnbModelProbability(fixture, 'home'), 64.3);
  assert.equal(dnbModelProbability(fixture, 'away'), 35.7);
  assert.equal(
    dnbModelProbability(makeFixture({ id: 'f2' }), 'home'),
    null
  );
});

test('dnbModelEdge compares the renormalized model with the de-vigged book', () => {
  const fixture = makeFixture({
    id: 'f1',
    homeTeam: 'Alpha',
    awayTeam: 'Beta',
    modelProbabilities: { home: 50, draw: 25, away: 25 },
  });
  const market = makeMarket('f1-dnb-h', 2, 'Draw No Bet', 'Alpha DNB');
  // Fair probability is not precomputed on a bare market, so seed it.
  market.fairProbability = 40;
  // Model DNB share = 50 / (50 + 25) = 66.7 -> edge = +26.7 points.
  assert.equal(dnbModelEdge(fixture, market), 26.7);
  assert.equal(dnbModelEdge(makeFixture({ id: 'f2' }), market), null);
});

test('dnbEvPct prices the void asymmetry from unconditional model probabilities', () => {
  const fixture = makeFixture({
    id: 'f1',
    homeTeam: 'Alpha',
    awayTeam: 'Beta',
    modelProbabilities: { home: 50, draw: 25, away: 25 },
  });
  const market = makeMarket('f1-dnb-h', 2.2, 'Draw No Bet', 'Alpha DNB');
  // EV = 50 x (2.2 - 1) - 25 = +35 percent of stake.
  assert.equal(dnbEvPct(fixture, market), 35);
  const short = makeMarket('f1-dnb-a', 1.4, 'Draw No Bet', 'Beta DNB');
  // EV = 25 x 0.4 - 50 = -40.
  assert.equal(dnbEvPct(fixture, short), -40);
});

test('settleDnbSide applies first-half rules pre-fix and full-match rules post-fix', () => {
  const fixture = makeFixture({
    id: 'f1',
    status: 'Finished',
    score: { home: 1, away: 1, halftimeHome: 1, halftimeAway: 0 },
  });
  // Full-time draw voids genuine DNB...
  assert.equal(settleDnbSide(fixture, 'home', 'ft-dnb'), 'Void');
  assert.equal(settleDnbSide(fixture, 'away', 'ft-dnb'), 'Void');
  // ...but the same day's First Half Winner prices settle on the HT score.
  assert.equal(settleDnbSide(fixture, 'home', 'fh-winner'), 'Win');
  assert.equal(settleDnbSide(fixture, 'away', 'fh-winner'), 'Lost');
});

test('settleDnbSide stays pending without the score its kind needs', () => {
  const noHt = makeFixture({
    id: 'f1',
    score: { home: 2, away: 1, halftimeHome: null, halftimeAway: null },
  });
  assert.equal(settleDnbSide(noHt, 'home', 'fh-winner'), 'Pending');
  assert.equal(settleDnbSide(noHt, 'home', 'ft-dnb'), 'Win');
  const scheduled = makeFixture({ id: 'f2', status: 'Scheduled' });
  assert.equal(settleDnbSide(scheduled, 'home', 'ft-dnb'), 'Pending');
});
