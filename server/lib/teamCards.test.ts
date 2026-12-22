import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseTeamCardStatistics,
  teamCardRates,
  teamCardsKey,
  type TeamCardsFile,
} from './teamCards.ts';

test('season card buckets are summed, not read as one interval', () => {
  const parsed = parseTeamCardStatistics({
    team: { id: 5 },
    fixtures: { played: { total: 10 } },
    cards: {
      yellow: {
        '0-15': { total: 2 },
        '16-30': { total: 3 },
        '31-45': { total: null },
      },
      red: { '0-15': { total: 1 } },
    },
  });
  assert.deepEqual(parsed, { matches: 10, yellow: 5, red: 1 });
});

test('a payload without matches or card buckets is not a zero-card team', () => {
  assert.equal(parseTeamCardStatistics({}), null);
  assert.equal(
    parseTeamCardStatistics({
      fixtures: { played: { total: 10 } },
      cards: {},
    }),
    null
  );
  assert.equal(
    parseTeamCardStatistics({
      fixtures: { played: { total: 0 } },
      cards: { yellow: { '0-15': { total: 1 } } },
    }),
    null
  );
  // Red without any yellow bucket is missing data, not a clean team.
  assert.equal(
    parseTeamCardStatistics({
      fixtures: { played: { total: 10 } },
      cards: { yellow: { '0-15': { total: null } }, red: { '0-15': { total: 2 } } },
    }),
    null
  );
  // One yellow in sixteen matches is a half-covered feed, not a clean side.
  assert.equal(
    parseTeamCardStatistics({
      fixtures: { played: { total: 16 } },
      cards: { yellow: { '0-15': { total: 1 } }, red: { '0-15': { total: 2 } } },
    }),
    null
  );
});

test('rates combine a team across competitions', () => {
  const file: TeamCardsFile = {
    version: 1,
    updatedAt: '',
    teams: {
      [teamCardsKey(1, 2026, 5)]: {
        teamId: 5,
        teamName: 'A',
        leagueId: 1,
        season: 2026,
        matches: 10,
        yellow: 20,
        red: 1,
      },
      [teamCardsKey(2, 2026, 5)]: {
        teamId: 5,
        teamName: 'A',
        leagueId: 2,
        season: 2026,
        matches: 5,
        yellow: 4,
        red: 0,
      },
    },
  };
  assert.deepEqual(teamCardRates(file), {
    'team:5': { matches: 15, cards: 25 },
  });
  assert.deepEqual(teamCardRates(null), {});
});
