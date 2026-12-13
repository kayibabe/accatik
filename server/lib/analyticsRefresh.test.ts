import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Fixture } from '../../src/types/fixtures.ts';
import { makeFixture } from '../../src/utils/testFactories.ts';
import { readArchivedSlate, writeArchivedSlate } from './slateArchive.ts';
import {
  refreshAnalyticsArchives,
  resetAnalyticsRefreshCooldowns,
} from './analyticsRefresh.ts';

const NOW = Date.UTC(2026, 11, 13, 20, 0);
const DATE = '2026-12-13';

function liveFixture(): Fixture {
  return makeFixture({
    id: '5005',
    status: 'Live',
    statusShort: '2H',
    score: { home: 1, away: 0 },
    kickoffTimestamp: NOW - 60 * 60 * 1000,
  });
}

async function withTempArchive(run: () => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'matchslip-analytics-refresh-'));
  const previous = process.env.MATCHSLIP_ARCHIVE_DIR;
  process.env.MATCHSLIP_ARCHIVE_DIR = dir;
  resetAnalyticsRefreshCooldowns();
  try {
    await run();
  } finally {
    resetAnalyticsRefreshCooldowns();
    if (previous === undefined) delete process.env.MATCHSLIP_ARCHIVE_DIR;
    else process.env.MATCHSLIP_ARCHIVE_DIR = previous;
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('analytics refresh retries failures and only success starts the cooldown', async () => {
  await withTempArchive(async () => {
    await writeArchivedSlate({
      dateIso: DATE,
      capturedAt: '2026-12-13T16:00:00.000Z',
      updatedAt: '2026-12-13T16:00:00.000Z',
      fixtures: [liveFixture()],
    });

    let calls = 0;
    const options = {
      todayIso: DATE,
      lookbackDays: 0,
      maxDates: 1,
      cooldownMs: 120_000,
    };
    const first = await refreshAnalyticsArchives({
      ...options,
      nowMs: NOW,
      fetchFixtures: async () => {
        calls += 1;
        throw new Error('temporary network failure');
      },
    });
    assert.equal(calls, 1);
    assert.match(first.errors[0], /temporary network failure/);

    const second = await refreshAnalyticsArchives({
      ...options,
      nowMs: NOW + 1000,
      fetchFixtures: async (ids) => {
        calls += 1;
        assert.deepEqual(ids, ['5005']);
        return [liveFixture()];
      },
    });
    assert.equal(calls, 2);
    assert.deepEqual(second.errors, []);
    assert.deepEqual(second.refreshedDates, [DATE]);

    const third = await refreshAnalyticsArchives({
      ...options,
      nowMs: NOW + 2000,
      fetchFixtures: async () => {
        calls += 1;
        return [liveFixture()];
      },
    });
    assert.deepEqual(third.refreshedDates, []);
    assert.equal(calls, 2);

    const archived = await readArchivedSlate(DATE);
    assert.equal(archived?.fixtures[0].status, 'Live');
  });
});
