import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { RawApiEvent } from './apiFootball.ts';
import { makeFixture } from '../../src/utils/testFactories.ts';
import {
  attachKnownReferees,
  normalizeRefereeKey,
  readCachedCardEvents,
  readRefereeCheckTimes,
  readRefereeDetail,
  readRefereeSummaries,
  rebuildRefereeHistory,
  summarizeCardEvents,
  summarizeRefereeMatches,
  writeCachedCardEvents,
  writeRefereeCheckTimes,
  writeRefereeHistoryFile,
  type CachedCardEvents,
  type RefereeMatchRecord,
} from './refereeHistory.ts';

const capturedAt = '2026-12-20T10:00:00.000Z';

test('referee keys are accent-insensitive and punctuation-stable', () => {
  assert.equal(
    normalizeRefereeKey('Ojaos Valera, Alejandro'),
    'ojaos-valera-alejandro'
  );
  assert.equal(normalizeRefereeKey('José Pérez'), 'jose-perez');
  assert.equal(normalizeRefereeKey('  A. Ref  '), 'a-ref');
});

test('card events count by type and attribute the team by id or name', () => {
  const fixture = makeFixture({
    id: '77',
    homeTeam: 'Alpha',
    awayTeam: 'Beta',
    homeTeamId: 10,
    awayTeamId: 11,
  });
  const events: RawApiEvent[] = [
    { type: 'Card', detail: 'Yellow Card', team: { id: 10 } },
    { type: 'Card', detail: 'Red Card', team: { id: 11, name: 'Beta' } },
    { type: 'Card', detail: 'Yellow Card', team: { name: 'Beta' } },
    { type: 'Card', detail: 'Second Yellow card', team: { id: 10 } },
    { type: 'Goal', detail: 'Normal Goal', team: { id: 10 } },
  ];

  assert.deepEqual(summarizeCardEvents(fixture, events, capturedAt), {
    fixtureId: '77',
    capturedAt,
    yellow: 3,
    red: 1,
    homeYellow: 2,
    homeRed: 0,
    awayYellow: 1,
    awayRed: 1,
  });
});

test('an empty event feed is unavailable, not a card-free match', () => {
  const fixture = makeFixture({ id: '78' });
  const summary = summarizeCardEvents(fixture, [], capturedAt);
  assert.equal(summary.unavailable, true);
  assert.equal(summary.yellow + summary.red, 0);
});

test('referee averages use every match and stay null with no sample', () => {
  const record = (
    cards: number,
    yellow: number,
    red: number
  ): RefereeMatchRecord => ({
    fixtureId: String(cards),
    dateIso: '2026-12-01',
    referee: 'A. Ref',
    competition: 'League',
    homeTeam: 'Alpha',
    awayTeam: 'Beta',
    score: '1-0',
    yellow,
    red,
    cards,
  });

  const summary = summarizeRefereeMatches([
    record(3, 3, 0),
    record(5, 4, 1),
  ]);
  assert.equal(summary.matches, 2);
  assert.equal(summary.cardsPerMatch, 4);
  assert.equal(summary.yellowPerMatch, 3.5);
  assert.equal(summary.redPerMatch, 0.5);

  assert.deepEqual(summarizeRefereeMatches([]), {
    matches: 0,
    cardsPerMatch: null,
    yellowPerMatch: null,
    redPerMatch: null,
  });
});

test('history rebuild needs both a referee and cached events', () => {
  const withReferee = makeFixture({
    id: '1',
    referee: 'A. Ref',
    competition: 'League One',
    score: { home: 2, away: 1 },
  });
  const withIdentity = makeFixture({ id: '2', referee: undefined });
  const withoutReferee = makeFixture({ id: '3', referee: undefined });
  const withoutEvents = makeFixture({ id: '4', referee: 'B. Ref' });

  const events: Record<string, CachedCardEvents> = {
    '1': {
      fixtureId: '1',
      capturedAt,
      yellow: 2,
      red: 0,
      homeYellow: 1,
      homeRed: 0,
      awayYellow: 1,
      awayRed: 0,
    },
    '2': {
      fixtureId: '2',
      capturedAt,
      yellow: 1,
      red: 1,
      homeYellow: 1,
      homeRed: 1,
      awayYellow: 0,
      awayRed: 0,
    },
    '3': {
      fixtureId: '3',
      capturedAt,
      yellow: 4,
      red: 0,
      homeYellow: 2,
      homeRed: 0,
      awayYellow: 2,
      awayRed: 0,
    },
  };
  const identities = { '2': 'A. Ref' };

  const history = rebuildRefereeHistory(
    [withReferee, withIdentity, withoutReferee, withoutEvents],
    identities,
    events,
    0
  );

  assert.deepEqual(Object.keys(history.fixtures).sort(), ['1', '2']);
  assert.equal(history.fixtures['1'].referee, 'A. Ref');
  assert.equal(history.fixtures['1'].score, '2-1');
  assert.equal(history.fixtures['1'].cards, 2);
  assert.equal(history.fixtures['2'].cards, 2);
});

test('summaries read one history file and match names by their stable key', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'referee-'));
  const previous = process.env.MATCHSLIP_REFEREES_DIR;
  process.env.MATCHSLIP_REFEREES_DIR = directory;
  t.after(async () => {
    if (previous === undefined) delete process.env.MATCHSLIP_REFEREES_DIR;
    else process.env.MATCHSLIP_REFEREES_DIR = previous;
    await fs.rm(directory, { recursive: true, force: true });
  });

  const record = (fixtureId: string, cards: number): RefereeMatchRecord => ({
    fixtureId,
    dateIso: '2026-12-01',
    referee: 'A. Ref',
    competition: 'League',
    homeTeam: 'Alpha',
    awayTeam: 'Beta',
    score: '1-0',
    yellow: cards,
    red: 0,
    cards,
  });
  await writeRefereeHistoryFile({
    version: 1,
    updatedAt: capturedAt,
    fixtures: {
      '1': record('1', 2),
      '2': record('2', 6),
      '3': { ...record('3', 9), referee: 'B. Ref' },
    },
  });

  const summaries = await readRefereeSummaries(['a ref', 'Nobody']);
  assert.equal(summaries.get('a ref')?.matches, 2);
  assert.equal(summaries.get('a ref')?.cardsPerMatch, 4);
  assert.equal(summaries.get('Nobody')?.matches, 0);
  assert.equal(summaries.get('Nobody')?.cardsPerMatch, null);
});

test('the drill-down returns one referee’s matches newest first', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'referee-detail-'));
  const previous = process.env.MATCHSLIP_REFEREES_DIR;
  process.env.MATCHSLIP_REFEREES_DIR = directory;
  t.after(async () => {
    if (previous === undefined) delete process.env.MATCHSLIP_REFEREES_DIR;
    else process.env.MATCHSLIP_REFEREES_DIR = previous;
    await fs.rm(directory, { recursive: true, force: true });
  });

  const record = (
    fixtureId: string,
    dateIso: string,
    referee: string,
    cards: number
  ): RefereeMatchRecord => ({
    fixtureId,
    dateIso,
    referee,
    competition: 'League',
    homeTeam: 'Alpha',
    awayTeam: 'Beta',
    score: '1-0',
    yellow: cards,
    red: 0,
    cards,
  });
  await writeRefereeHistoryFile({
    version: 1,
    updatedAt: capturedAt,
    fixtures: {
      '1': record('1', '2026-11-01', 'A. Ref', 3),
      '2': record('2', '2026-12-01', 'a ref', 5),
      '3': record('3', '2026-10-01', 'B. Ref', 8),
    },
  });

  const detail = await readRefereeDetail('A. REF');
  // The archive's spelling wins over the request's.
  assert.equal(detail.name, 'a ref');
  assert.equal(detail.matches, 2);
  assert.equal(detail.cardsPerMatch, 4);
  assert.deepEqual(
    detail.fixtures.map((entry) => entry.fixtureId),
    ['2', '1']
  );

  const unknown = await readRefereeDetail('Nobody');
  assert.equal(unknown.matches, 0);
  assert.equal(unknown.cardsPerMatch, null);
  assert.deepEqual(unknown.fixtures, []);
});

test('a known referee is attached without rewriting the archive', () => {
  const stored = makeFixture({ id: '1', referee: undefined });
  const hasOwn = makeFixture({ id: '2', referee: 'B. Ref' });

  const result = attachKnownReferees([stored, hasOwn], {
    '1': 'A. Ref',
    '2': 'C. Ref',
  });

  assert.equal(result[0].referee, 'A. Ref');
  assert.equal(result[1].referee, 'B. Ref');
  // The input fixture is copied, never mutated.
  assert.equal(stored.referee, undefined);
});

test('cached card events round-trip through their own files', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'referee-events-'));
  const previous = process.env.MATCHSLIP_REFEREES_DIR;
  process.env.MATCHSLIP_REFEREES_DIR = directory;
  t.after(async () => {
    if (previous === undefined) delete process.env.MATCHSLIP_REFEREES_DIR;
    else process.env.MATCHSLIP_REFEREES_DIR = previous;
    await fs.rm(directory, { recursive: true, force: true });
  });

  const entry: CachedCardEvents = {
    fixtureId: '42',
    capturedAt,
    yellow: 3,
    red: 1,
    homeYellow: 2,
    homeRed: 0,
    awayYellow: 1,
    awayRed: 1,
  };
  await writeCachedCardEvents(entry);
  assert.deepEqual(await readCachedCardEvents(), { '42': entry });

  await writeRefereeCheckTimes({ '42': capturedAt });
  assert.deepEqual(await readRefereeCheckTimes(), { '42': capturedAt });
});
