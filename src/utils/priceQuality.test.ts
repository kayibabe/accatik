import test from 'node:test';
import assert from 'node:assert/strict';
import {
  combinePriceQuality,
  inferPriceQuality,
  isPreMatchFixture,
  isStrictPrematchPrice,
} from './priceQuality.ts';
import { makeFixture, makeMarket } from './testFactories.ts';

const KICKOFF = Date.UTC(2026, 10, 19, 18, 0);

test('an explicit price quality wins over inference', () => {
  assert.equal(
    inferPriceQuality(
      makeFixture({
        id: 'a',
        status: 'Scheduled',
        priceQuality: 'live',
        pricedAt: new Date(KICKOFF - 60_000).toISOString(),
        kickoffTimestamp: KICKOFF,
        markets: [makeMarket('a-1x2-h', 1.5)],
      })
    ),
    'live'
  );
});

test('a price captured before kickoff is pre-match', () => {
  assert.equal(
    inferPriceQuality(
      makeFixture({
        id: 'a',
        status: 'Scheduled',
        pricedAt: new Date(KICKOFF - 60_000).toISOString(),
        kickoffTimestamp: KICKOFF,
        markets: [makeMarket('a-1x2-h', 1.5)],
      })
    ),
    'prematch'
  );
});

test('a backfilled price captured after kickoff is not pre-match', () => {
  assert.equal(
    inferPriceQuality(
      makeFixture({
        id: 'a',
        status: 'Finished',
        pricedAt: new Date(KICKOFF + 60_000).toISOString(),
        kickoffTimestamp: KICKOFF,
        markets: [makeMarket('a-1x2-h', 1.5)],
      })
    ),
    'live'
  );
});

test('a price with no capture time cannot be verified', () => {
  assert.equal(
    inferPriceQuality(
      makeFixture({
        id: 'a',
        status: 'Scheduled',
        kickoffTimestamp: KICKOFF,
        markets: [makeMarket('a-1x2-h', 1.5)],
      })
    ),
    'unknown'
  );
});

test('a ticket is only pre-match when every leg is', () => {
  assert.equal(combinePriceQuality(['prematch', 'prematch']), 'prematch');
  assert.equal(combinePriceQuality(['prematch', 'unknown']), 'unknown');
  assert.equal(combinePriceQuality(['prematch', 'live']), 'live');
  assert.equal(combinePriceQuality([]), 'unknown');
});

test('only scheduled, resolved fixtures accept new bets', () => {
  assert.equal(
    isPreMatchFixture({ status: 'Scheduled', awaitingResult: false }),
    true
  );
  assert.equal(
    isPreMatchFixture({ status: 'Scheduled', awaitingResult: true }),
    false
  );
  assert.equal(isPreMatchFixture({ status: 'Live' }), false);
  assert.equal(isPreMatchFixture({ status: 'Finished' }), false);
});

test('the strict gate verifies exact capture timestamps', () => {
  const before = new Date(KICKOFF - 60_000).toISOString();
  const after = new Date(KICKOFF + 60_000).toISOString();
  const base = { status: 'Finished' as const, kickoffTimestamp: KICKOFF };

  // Verified pre-match, even without an explicit quality label.
  assert.equal(
    isStrictPrematchPrice(
      makeFixture({
        id: 'a',
        ...base,
        pricedAt: before,
        markets: [makeMarket('a-1x2-h', 1.5)],
      })
    ),
    true
  );

  // A "prematch" claim with no capture time cannot be verified.
  assert.equal(
    isStrictPrematchPrice(
      makeFixture({ id: 'b', ...base, priceQuality: 'prematch', markets: [makeMarket('b-1x2-h', 1.5)] })
    ),
    false
  );

  // A "prematch" claim whose capture is at/after kickoff is rejected.
  assert.equal(
    isStrictPrematchPrice(
      makeFixture({
        id: 'c',
        ...base,
        priceQuality: 'prematch',
        pricedAt: after,
        markets: [makeMarket('c-1x2-h', 1.5)],
      })
    ),
    false
  );

  // An explicit live label vetoes otherwise clean timestamps.
  assert.equal(
    isStrictPrematchPrice(
      makeFixture({
        id: 'd',
        ...base,
        priceQuality: 'live',
        pricedAt: before,
        markets: [makeMarket('d-1x2-h', 1.5)],
      })
    ),
    false
  );

  // Unparseable capture times and empty price blocks never verify.
  assert.equal(
    isStrictPrematchPrice(
      makeFixture({ id: 'e', ...base, pricedAt: 'not-a-date', markets: [makeMarket('e-1x2-h', 1.5)] })
    ),
    false
  );
  assert.equal(
    isStrictPrematchPrice(
      makeFixture({ id: 'f', ...base, pricedAt: before, markets: [] })
    ),
    false
  );
});
