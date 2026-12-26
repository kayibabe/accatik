import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { AccaLeg, MarketOption, MarketType } from '../types/fixtures.ts';
import { makeLeg, makeMarket } from './testFactories.ts';
import {
  barredTicketSelectionKeys,
  filterTicketLegs,
  isPickSurfaceAllowed,
  isTicketAllowed,
  isTicketAllowedLeg,
  isTicketMarketAllowed,
  ticketPolicyFor,
} from './marketPolicy.ts';

function selection(
  id: string,
  label: string,
  marketType: MarketType = 'Goals'
) {
  return { id, label, marketType };
}

test('ordinary markets stay eligible for tickets', () => {
  assert.equal(
    isTicketAllowed(selection('f-1x2-h', 'Home Win', '1X2')),
    true
  );
  assert.equal(
    isTicketAllowed(selection('f-ou-25', 'Over 2.5 Goals')),
    true
  );
  assert.equal(
    isTicketAllowed(selection('f-ou-u45', 'Under 4.5 Goals')),
    true
  );
  assert.equal(isTicketAllowed(selection('f-btts-yes', 'BTTS Yes', 'BTTS')), true);
});

test('Over 1.5 and Under 3.5 are barred by id suffix', () => {
  assert.equal(isTicketAllowed(selection('f-ou-15', 'Over 1.5 Goals')), false);
  assert.equal(isTicketAllowed(selection('f-ou-u35', 'Under 3.5 Goals')), false);
});

test('the label fallback bars the same two selections in older archives', () => {
  assert.equal(
    isTicketAllowed(selection('f-unknown', 'Over 1.5 Goals')),
    false
  );
  assert.equal(
    isTicketAllowed(selection('f-unknown', 'Under 3.5 Goals')),
    false
  );
});

test('the 4.5 goal line is enabled on both sides', () => {
  for (const [id, label] of [
    ['f-ou-45', 'Over 4.5 Goals'],
    ['f-ou-u45', 'Under 4.5 Goals'],
  ] as const) {
    const market = selection(id, label);
    assert.equal(isTicketAllowed(market), true, `${label} ticket`);
    assert.equal(isPickSurfaceAllowed(market), true, `${label} pick`);
  }
});

test('goal lines above 4.5 are barred, including quarter lines and both sides', () => {
  for (const [id, label] of [
    ['f-ou-55', 'Over 5.5 Goals'],
    ['f-ou-u55', 'Under 5.5 Goals'],
    ['f-ou-65', 'Over 6.5 Goals'],
    ['f-ou-u65', 'Under 6.5 Goals'],
    ['f-ou-u05', 'Under 0.5 Goals'],
    ['f-ou-u1', 'Under 1 Goal'],
    ['f-ou-u15', 'Under 1.5 Goals'],
    ['f-ou-475', 'Over 4.75 Goals'],
    ['f-ou-u525', 'Under 5.25 Goals'],
  ] as const) {
    assert.equal(isTicketAllowed(selection(id, label)), false, label);
  }
  assert.equal(isTicketAllowed(selection('f-ou-05', 'Over 0.5 Goals')), true);
});

test('the fair-probability floor keeps sub-20% selections off every pick surface', () => {
  const low = { ...selection('f-1x2-a', 'Away Win', '1X2'), fairProbability: 19.9 };
  assert.equal(isPickSurfaceAllowed(low), false);
  assert.equal(isTicketAllowed(low), false);
  assert.equal(isPickSurfaceAllowed({ ...low, fairProbability: 20 }), true);
  assert.equal(isTicketAllowed({ ...low, fairProbability: 20 }), true);
  assert.equal(
    isPickSurfaceAllowed(selection('f-1x2-a', 'Away Win', '1X2')),
    true,
    'no fair estimate keeps the metadata-only answer'
  );
});

test('the model-probability floor keeps sub-30% Our-rating selections off every pick surface', () => {
  const low = {
    ...selection('f-1x2-a', 'Away Win', '1X2'),
    fairProbability: 40,
    framework: { pModel: 0.299 },
  };
  assert.equal(isPickSurfaceAllowed(low), false);
  assert.equal(isTicketAllowed(low), false);
  assert.equal(
    isPickSurfaceAllowed({ ...low, framework: { pModel: 0.3 } }),
    true,
    'at the 30% floor'
  );
  assert.equal(
    isTicketAllowed({ ...low, framework: { pModel: 0.3 } }),
    true,
    'at the 30% floor'
  );
  assert.equal(
    isPickSurfaceAllowed({
      ...selection('f-1x2-a', 'Away Win', '1X2'),
      fairProbability: 40,
    }),
    true,
    'no framework context keeps the metadata-only answer'
  );
  const policy = ticketPolicyFor(low);
  assert.equal(policy.allowInTicket, false);
  assert.match(policy.reason, /30% model chance/);
});

test('the model-probability floor is enforced through the market and leg ticket helpers', () => {
  const lowModel = { pModel: 0.25 } as MarketOption['framework'];
  const atFloor = { pModel: 0.3 } as MarketOption['framework'];
  const market = {
    ...makeMarket('f-1x2-h', 1.4, '1X2', 'Home Win'),
    fairProbability: 75,
    framework: lowModel,
  };
  assert.equal(isTicketMarketAllowed(market), false);
  assert.equal(
    isTicketMarketAllowed({ ...market, framework: atFloor }),
    true
  );
  const leg = makeLeg('a', 'a-1x2-h', 1.4, {
    fairProbability: 75,
    framework: lowModel,
  });
  assert.equal(isTicketAllowedLeg(leg), false);
  assert.equal(
    isTicketAllowedLeg({ ...leg, framework: atFloor }),
    true
  );
});

test('featured cards admit only high-fair, short-price selections', async () => {
  const { isFeaturedPickAllowed } = await import('./marketPolicy.ts');
  const base = { ...selection('f-1x2-h', 'Home Win', '1X2'), odds: 1.5 };
  assert.equal(isFeaturedPickAllowed({ ...base, fairProbability: 69.9 }), false);
  assert.equal(isFeaturedPickAllowed({ ...base, fairProbability: 70 }), true);
  assert.equal(
    isFeaturedPickAllowed({ ...base, fairProbability: 80, odds: 1.61 }),
    false
  );
  assert.equal(
    isFeaturedPickAllowed({ ...base, fairProbability: 80, odds: 1.6 }),
    true
  );
  assert.equal(isFeaturedPickAllowed(base), true, 'missing fair context keeps the old answer');
  assert.equal(
    isFeaturedPickAllowed({
      ...base,
      id: 'f-ou-55',
      label: 'Over 5.5 Goals',
      marketType: 'Goals',
      fairProbability: 90,
    }),
    false,
    'the tail bar applies before the featured band'
  );
});

test('ticket admission requires a finite fair probability of at least 70%', async () => {
  const { isTicketMarketAllowed } = await import('./marketPolicy.ts');
  const market = makeMarket('f-1x2-h', 1.4, '1X2', 'Home Win');
  assert.equal(isTicketMarketAllowed(market), false, 'missing fair probability');
  assert.equal(
    isTicketMarketAllowed({ ...market, fairProbability: 69.9 }),
    false,
    'below the floor'
  );
  assert.equal(
    isTicketMarketAllowed({ ...market, fairProbability: 70 }),
    true,
    'at the floor'
  );
  assert.equal(
    isTicketMarketAllowed({ ...market, fairProbability: 85 }),
    true,
    'above the floor'
  );
});

test('a barred policy carries a human-readable reason', () => {
  const policy = ticketPolicyFor(selection('f-ou-15', 'Over 1.5 Goals'));
  assert.equal(policy.allowInTicket, false);
  assert.match(policy.reason, /Over 1\.5/);
});

test('leg filtering removes only the barred selections', () => {
  const legs: AccaLeg[] = [
    makeLeg('a', 'a-ou-15', 1.2, {
      marketLabel: 'Over 1.5 Goals',
      marketType: 'Goals',
    }),
    makeLeg('b', 'b-ou-25', 1.8, {
      marketLabel: 'Over 2.5 Goals',
      marketType: 'Goals',
    }),
    makeLeg('c', 'c-ou-u35', 1.5, {
      marketLabel: 'Under 3.5 Goals',
      marketType: 'Goals',
    }),
    makeLeg('d', 'd-1x2-h', 1.6, {
      marketLabel: 'Home Win',
      marketType: '1X2',
    }),
  ];

  assert.deepEqual(
    filterTicketLegs(legs).map((leg) => leg.fixtureId),
    ['b', 'd']
  );
});

test('half-time goal lines stay analytics-only across every selection surface', () => {
  for (const [id, label] of [
    ['f-ou-1h-15', 'Over 1.5 Goals (1st Half)'],
    ['f-ou-u1h-25', 'Under 2.5 Goals (1st Half)'],
    ['f-ou-2h-05', 'Over 0.5 Goals (2nd Half)'],
    ['f-ou-u2h-25', 'Under 2.5 Goals (2nd Half)'],
    ['legacy-half', 'Over 1.5 Goals (2nd Half)'],
  ] as const) {
    const halfSelection = selection(id, label);
    assert.equal(isTicketAllowed(halfSelection), false, `${id} ticket`);
    assert.equal(isPickSurfaceAllowed(halfSelection), false, `${id} pick`);
    const policy = ticketPolicyFor(halfSelection);
    assert.equal(policy.allowInTicket, false);
    assert.match(policy.reason, /analytics-only/);
  }
});

test('every barred key is a goals selection we can explain', () => {
  const keys = barredTicketSelectionKeys();
  for (const expected of ['GOALS-O5', 'GOALS-U0.5', 'GOALS-U1.5', 'GOALS-1H-O1.5']) {
    assert.ok(keys.includes(expected), `${expected} missing from barred keys`);
  }
  for (const key of keys) {
    assert.match(key, /^GOALS-/);
  }
});

test('the policy reads the same canonical key the board uses', () => {
  // A market id and label resolve to the same key, so the gate cannot be
  // bypassed by a differently formatted archive row.
  assert.equal(
    isTicketAllowed(makeMarket('x-ou-15', 1.2, 'Goals', 'Over 1.5 Goals')),
    false
  );
  assert.equal(
    isTicketAllowed(makeMarket('x-ou-u35', 1.4, 'Goals', 'Under 3.5 Goals')),
    false
  );
});
