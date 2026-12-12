import test from 'node:test';
import assert from 'node:assert/strict';
import { findDuplicateTicket, isSameBetRecord } from './ticketIdentity.ts';
import { makeLeg, makeTicket } from './testFactories.ts';

const base = {
  date: '11 Dec 2026',
  dateIso: '2026-12-11',
  stake: 1000,
  legs: [makeLeg('f-1', 'm-1', 1.8), makeLeg('f-2', 'm-2', 2.4)],
};

test('the same selections, matchday and stake are one bet record', () => {
  // Reordered legs and a different slip name are presentation, not identity.
  const reordered = { ...base, legs: [...base.legs].reverse() };

  assert.equal(isSameBetRecord(base, reordered), true);
});

test('leg order does not change which saved slip counts as the same ticket', () => {
  const saved = [
    makeTicket({
      id: 'slip-1',
      stake: base.stake,
      date: base.date,
      dateIso: base.dateIso,
      legs: [...base.legs].reverse(),
    }),
  ];

  assert.equal(findDuplicateTicket(saved, base)?.id, 'slip-1');
});

test('a different stake is a different bet record', () => {
  const saved = [
    makeTicket({
      id: 'slip-1',
      stake: base.stake,
      date: base.date,
      dateIso: base.dateIso,
      legs: base.legs,
    }),
  ];

  assert.equal(findDuplicateTicket(saved, { ...base, stake: 500 }), undefined);
  assert.equal(isSameBetRecord(base, { ...base, stake: 500 }), false);
});

test('the same stake written with different precision is still the same bet', () => {
  assert.equal(isSameBetRecord(base, { ...base, stake: 1000.0 }), true);
});

test('a different matchday is a different bet record', () => {
  const saved = [
    makeTicket({
      id: 'slip-1',
      stake: base.stake,
      date: base.date,
      dateIso: base.dateIso,
      legs: base.legs,
    }),
  ];

  const otherDay = { ...base, date: '12 Dec 2026', dateIso: '2026-12-12' };
  assert.equal(findDuplicateTicket(saved, otherDay), undefined);
});

test('a changed selection or an extra leg is not the same ticket', () => {
  const saved = [
    makeTicket({
      id: 'slip-1',
      stake: base.stake,
      date: base.date,
      dateIso: base.dateIso,
      legs: base.legs,
    }),
  ];

  const swappedMarket = {
    ...base,
    legs: [makeLeg('f-1', 'm-other', 1.8), base.legs[1]],
  };
  assert.equal(findDuplicateTicket(saved, swappedMarket), undefined);

  const extraLeg = { ...base, legs: [...base.legs, makeLeg('f-3', 'm-3', 3)] };
  assert.equal(findDuplicateTicket(saved, extraLeg), undefined);
});

test('a slip saved before ISO dates is still recognised by its display date', () => {
  // The archive holds a legacy slip with no dateIso; the live ticket always
  // has one, so the matchday has to fall back to the display date.
  const legacy = makeTicket({
    id: 'slip-legacy',
    stake: base.stake,
    date: base.date,
    dateIso: undefined,
    legs: base.legs,
  });

  assert.equal(findDuplicateTicket([legacy], base)?.id, 'slip-legacy');
  assert.equal(
    findDuplicateTicket([legacy], { ...base, date: '12 Dec 2026' }),
    undefined
  );
});

test('an empty ticket never matches an archived slip', () => {
  const saved = [
    makeTicket({
      id: 'slip-1',
      stake: base.stake,
      date: base.date,
      dateIso: base.dateIso,
      legs: base.legs,
    }),
  ];

  assert.equal(findDuplicateTicket(saved, { ...base, legs: [] }), undefined);
  assert.equal(isSameBetRecord({ ...base, legs: [] }, base), false);
});
