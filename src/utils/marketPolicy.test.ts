import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { AccaLeg, MarketType } from '../types/fixtures.ts';
import { makeLeg, makeMarket } from './testFactories.ts';
import {
  barredTicketSelectionKeys,
  filterTicketLegs,
  isPickSurfaceAllowed,
  isTicketAllowed,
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
    ['f-ou-475', 'Over 4.75 Goals'],
    ['f-ou-u525', 'Under 5.25 Goals'],
  ] as const) {
    assert.equal(isTicketAllowed(selection(id, label)), false, label);
  }
  assert.equal(isTicketAllowed(selection('f-ou-05', 'Over 0.5 Goals')), true);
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
  const halfKeys = [0.5, 1.5, 2.5].flatMap((line) => [
    `GOALS-1H-O${line}`,
    `GOALS-1H-U${line}`,
    `GOALS-2H-O${line}`,
    `GOALS-2H-U${line}`,
  ]);
  assert.deepEqual(barredTicketSelectionKeys().sort(), [
    'GOALS-O1.5',
    'GOALS-O5',
    'GOALS-O5.5',
    'GOALS-O6',
    'GOALS-O6.5',
    'GOALS-U0.5',
    'GOALS-U3.5',
    'GOALS-U5',
    'GOALS-U5.5',
    'GOALS-U6',
    'GOALS-U6.5',
    ...halfKeys,
  ].sort());
  for (const key of barredTicketSelectionKeys()) {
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
