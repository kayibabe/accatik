import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { AccaLeg, MarketType } from '../types/fixtures.ts';
import { makeLeg, makeMarket } from './testFactories.ts';
import {
  barredTicketSelectionKeys,
  filterTicketLegs,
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

test('every barred key is a goals selection we can explain', () => {
  assert.deepEqual(barredTicketSelectionKeys().sort(), [
    'GOALS-O1.5',
    'GOALS-U3.5',
  ]);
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
