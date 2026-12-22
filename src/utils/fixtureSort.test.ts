import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_FIXTURE_SORT, sortFixtures } from './fixtureSort.ts';
import { makeFixture } from './testFactories.ts';

const kickoff = (hour: number) => Date.UTC(2026, 11, 22, hour, 0);

test('fixtures sort by kickoff ascending by default', () => {
  const fixtures = [
    makeFixture({ id: 'late', kickoffTimestamp: kickoff(20) }),
    makeFixture({ id: 'early', kickoffTimestamp: kickoff(12) }),
    makeFixture({ id: 'mid', kickoffTimestamp: kickoff(15) }),
  ];

  assert.deepEqual(
    sortFixtures(fixtures, DEFAULT_FIXTURE_SORT).map((fixture) => fixture.id),
    ['early', 'mid', 'late']
  );
  assert.deepEqual(
    sortFixtures(fixtures, { key: 'kickoff', direction: 'desc' }).map(
      (fixture) => fixture.id
    ),
    ['late', 'mid', 'early']
  );
});

test('a missing kickoff sinks instead of jumping to the top', () => {
  const fixtures = [
    makeFixture({ id: 'unknown', kickoffTimestamp: undefined }),
    makeFixture({ id: 'known', kickoffTimestamp: kickoff(12) }),
  ];

  assert.deepEqual(
    sortFixtures(fixtures, DEFAULT_FIXTURE_SORT).map((fixture) => fixture.id),
    ['known', 'unknown']
  );
});

test('league sort reads country before competition', () => {
  const fixtures = [
    makeFixture({ id: 'eng-b', competition: 'Championship', country: 'England' }),
    makeFixture({ id: 'esp', competition: 'La Liga', country: 'Spain' }),
    makeFixture({ id: 'eng-a', competition: 'Premier League', country: 'England' }),
  ];

  assert.deepEqual(
    sortFixtures(fixtures, { key: 'league', direction: 'asc' }).map(
      (fixture) => fixture.id
    ),
    ['eng-b', 'eng-a', 'esp']
  );
});

test('equal keys keep the incoming order', () => {
  const fixtures = [
    makeFixture({ id: 'first', kickoffTimestamp: kickoff(12) }),
    makeFixture({ id: 'second', kickoffTimestamp: kickoff(12) }),
    makeFixture({ id: 'third', kickoffTimestamp: kickoff(12) }),
  ];

  assert.deepEqual(
    sortFixtures(fixtures, DEFAULT_FIXTURE_SORT).map((fixture) => fixture.id),
    ['first', 'second', 'third']
  );
});
