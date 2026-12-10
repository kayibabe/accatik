import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Fixture } from '../../src/types/fixtures.ts';
import { makeFixture, makeMarket } from '../../src/utils/testFactories.ts';
import {
  readArchivedSlate,
  writeArchivedSlate,
} from './slateArchive.ts';
import {
  resetSettlementCooldowns,
  settlePendingResults,
} from './resultSettlement.ts';

const HOUR = 1000 * 60 * 60;
const NOW = Date.UTC(2026, 10, 17, 20, 0);
const DATE = '2026-11-17';

interface TempEnv {
  archive: string;
  scans: string;
  ledger: string;
}

/** Isolates archive, scan and ledger paths so a test never touches real data. */
async function withTempDirs<T>(
  run: (env: TempEnv) => Promise<T>
): Promise<T> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'matchslip-settle-'));
  const env: TempEnv = {
    archive: path.join(root, 'slates'),
    scans: path.join(root, 'o25-scans'),
    ledger: path.join(root, 'ledger'),
  };
  const previous = {
    archive: process.env.MATCHSLIP_ARCHIVE_DIR,
    scans: process.env.MATCHSLIP_O25_SCAN_DIR,
    ledger: process.env.MATCHSLIP_LEDGER_DIR,
  };
  process.env.MATCHSLIP_ARCHIVE_DIR = env.archive;
  process.env.MATCHSLIP_O25_SCAN_DIR = env.scans;
  process.env.MATCHSLIP_LEDGER_DIR = env.ledger;
  resetSettlementCooldowns();

  try {
    return await run(env);
  } finally {
    resetSettlementCooldowns();
    if (previous.archive === undefined) delete process.env.MATCHSLIP_ARCHIVE_DIR;
    else process.env.MATCHSLIP_ARCHIVE_DIR = previous.archive;
    if (previous.scans === undefined) delete process.env.MATCHSLIP_O25_SCAN_DIR;
    else process.env.MATCHSLIP_O25_SCAN_DIR = previous.scans;
    if (previous.ledger === undefined) delete process.env.MATCHSLIP_LEDGER_DIR;
    else process.env.MATCHSLIP_LEDGER_DIR = previous.ledger;
    await fs.rm(root, { recursive: true, force: true });
  }
}

function liveFixture(id: string, overrides: Partial<Fixture> = {}): Fixture {
  return makeFixture({
    id,
    status: 'Live',
    statusShort: '2H',
    score: { home: 1, away: 0, halftimeHome: 0, halftimeAway: 0 },
    kickoffTimestamp: NOW - HOUR,
    markets: [makeMarket(`${id}-ou-25`, 1.9, 'Goals', 'Over 2.5 Goals')],
    recommendedPickId: `${id}-ou-25`,
    ...overrides,
  });
}

function finishedFixture(id: string): Fixture {
  return makeFixture({
    id,
    status: 'Finished',
    statusShort: 'FT',
    score: { home: 2, away: 1, halftimeHome: 1, halftimeAway: 0 },
    kickoffTimestamp: NOW - HOUR,
    markets: [makeMarket(`${id}-ou-25`, 1.2, 'Goals', 'Over 2.5 Goals')],
    recommendedPickId: `${id}-ou-25`,
  });
}

test('a live match settles in the archive without replacing frozen prices', async () => {
  await withTempDirs(async () => {
    await writeArchivedSlate({
      dateIso: DATE,
      capturedAt: '2026-11-17T16:00:00.000Z',
      updatedAt: '2026-11-17T16:00:00.000Z',
      fixtures: [liveFixture('1001')],
    });

    let published: Fixture[] = [];
    const result = await settlePendingResults({
      nowMs: NOW,
      force: true,
      settleTickets: false,
      settleScans: false,
      fetchFixtures: async (ids, dateIso) => {
        assert.deepEqual(ids, ['1001']);
        assert.equal(dateIso, DATE);
        return [finishedFixture('1001')];
      },
      onFixturesUpdated: (_dateIso, fixtures) => {
        published = fixtures;
      },
    });

    assert.deepEqual(result.checkedDates, [DATE]);
    assert.deepEqual(result.changedDates, [DATE]);
    assert.equal(result.finished, 1);
    assert.equal(result.requests, 1);
    assert.deepEqual(result.errors, []);

    const archived = await readArchivedSlate(DATE);
    assert.equal(archived?.fixtures[0].status, 'Finished');
    assert.equal(archived?.fixtures[0].score?.home, 2);
    assert.equal(archived?.fixtures[0].score?.away, 1);
    // Prices and picks stay exactly as the slip was built against them.
    assert.equal(archived?.fixtures[0].markets[0].odds, 1.9);
    assert.equal(archived?.fixtures[0].recommendedPickId, '1001-ou-25');
    assert.equal(archived?.updatedAt, new Date(NOW).toISOString());

    assert.equal(published.length, 1);
    assert.equal(published[0].status, 'Finished');
  });
});

test('a finished fixture with no published score is asked again', async () => {
  await withTempDirs(async () => {
    await writeArchivedSlate({
      dateIso: DATE,
      capturedAt: '2026-11-17T16:00:00.000Z',
      updatedAt: '2026-11-17T16:00:00.000Z',
      fixtures: [
        makeFixture({
          id: '2002',
          status: 'Finished',
          statusShort: 'FT',
          score: { home: null, away: null },
          kickoffTimestamp: NOW - HOUR,
        }),
      ],
    });

    let called = 0;
    const result = await settlePendingResults({
      nowMs: NOW,
      force: true,
      settleTickets: false,
      settleScans: false,
      fetchFixtures: async () => {
        called += 1;
        return [finishedFixture('2002')];
      },
    });

    assert.equal(called, 1);
    assert.equal(result.finished, 1);
    const archived = await readArchivedSlate(DATE);
    assert.equal(archived?.fixtures[0].score?.home, 2);
  });
});

test('a live date is not hammered on every tick, but force bypasses the cooldown', async () => {
  await withTempDirs(async () => {
    await writeArchivedSlate({
      dateIso: DATE,
      capturedAt: '2026-11-17T16:00:00.000Z',
      updatedAt: '2026-11-17T16:00:00.000Z',
      fixtures: [liveFixture('3003')],
    });

    let calls = 0;
    const fetchFixtures = async () => {
      calls += 1;
      return [liveFixture('3003')];
    };

    const first = await settlePendingResults({
      nowMs: NOW,
      settleTickets: false,
      settleScans: false,
      fetchFixtures,
    });
    assert.deepEqual(first.checkedDates, [DATE]);
    assert.equal(calls, 1);

    // Ten seconds later the live-match cooldown (one minute) still holds.
    const second = await settlePendingResults({
      nowMs: NOW + 10_000,
      settleTickets: false,
      settleScans: false,
      fetchFixtures,
    });
    assert.deepEqual(second.checkedDates, []);
    assert.equal(calls, 1);
    assert.equal(second.requests, 0);

    const forced = await settlePendingResults({
      nowMs: NOW + 10_000,
      force: true,
      settleTickets: false,
      settleScans: false,
      fetchFixtures,
    });
    assert.deepEqual(forced.checkedDates, [DATE]);
    assert.equal(calls, 2);
  });
});

test('a future or long-sealed matchday is left alone', async () => {
  await withTempDirs(async () => {
    await writeArchivedSlate({
      dateIso: '2026-11-18',
      capturedAt: '2026-11-17T16:00:00.000Z',
      updatedAt: '2026-11-17T16:00:00.000Z',
      fixtures: [
        makeFixture({
          id: '4004',
          status: 'Scheduled',
          score: { home: null, away: null },
          kickoffTimestamp: NOW + 2 * HOUR,
        }),
      ],
    });
    await writeArchivedSlate({
      dateIso: '2026-11-15',
      capturedAt: '2026-11-15T16:00:00.000Z',
      updatedAt: '2026-11-15T16:00:00.000Z',
      fixtures: [
        makeFixture({
          id: '5005',
          status: 'Scheduled',
          awaitingResult: true,
          score: { home: null, away: null },
          kickoffTimestamp: NOW - 40 * HOUR,
        }),
      ],
    });

    let calls = 0;
    const result = await settlePendingResults({
      nowMs: NOW,
      force: true,
      settleTickets: false,
      settleScans: false,
      fetchFixtures: async () => {
        calls += 1;
        return [];
      },
    });

    assert.equal(calls, 0);
    assert.deepEqual(result.checkedDates, []);
  });
});
