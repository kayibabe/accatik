import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AccaStrategy } from '../../src/types/fixtures.ts';
import type {
  FeaturedAnalyticsRow,
  FeaturedPickSample,
  PickAnalyticsResponse,
  RoiRegistryEntry,
} from '../../src/types/analytics.ts';
import { readRoiRegistry, runDailyRoiPromotion, writeRoiRegistry } from './roiRegistry.ts';
import { DEFAULT_ROI_PROMOTION_CONFIG } from './roiPromotion.ts';

async function useRegistryFile(t: Pick<TestContext, 'after'>): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'matchslip-roi-registry-'));
  const file = path.join(dir, 'nested', 'registry.json');
  const previous = process.env.MATCHSLIP_ROI_REGISTRY_FILE;
  process.env.MATCHSLIP_ROI_REGISTRY_FILE = file;
  t.after(async () => {
    if (previous === undefined) delete process.env.MATCHSLIP_ROI_REGISTRY_FILE;
    else process.env.MATCHSLIP_ROI_REGISTRY_FILE = previous;
    await fs.rm(dir, { recursive: true, force: true });
  });
  return file;
}

function entry(
  strategy: AccaStrategy,
  selectionKey: string,
  overrides: Partial<RoiRegistryEntry> = {}
): RoiRegistryEntry {
  return {
    strategy,
    source: 'angle',
    selectionKey,
    marketType: '1X2',
    label: `${strategy} ${selectionKey}`,
    settled: 24,
    wins: 14,
    losses: 10,
    roi: 8.2,
    roiCiLow: 1.4,
    roiCiHigh: 14.8,
    hitRateCiLow: 40.1,
    hitRateCiHigh: 73.2,
    avgOdds: 2.1,
    firstDateIso: '2026-11-01',
    lastDateIso: '2026-11-24',
    status: 'watch',
    promotedAt: null,
    lastSeenDateIso: '2026-11-24',
    qualifyingStreak: 1,
    failingStreak: 0,
    reason: 'Test entry.',
    snapshotDateIso: '2026-11-24',
    ...overrides,
  };
}

function promotionAnalytics(snapshotDateIso: string): PickAnalyticsResponse {
  const featuredRow: FeaturedAnalyticsRow = {
    key: 'angle:1X2-H',
    label: 'Home Win',
    source: 'angle',
    selectionKey: '1X2-H',
    marketType: '1X2',
    settled: 78,
    wins: 69,
    losses: 9,
    voids: 0,
    hitRate: 88.5,
    stake: 78,
    returns: 86.25,
    netPnl: 8.25,
    roi: 10.6,
    avgOdds: 1.25,
    avgProbability: 75,
    firstDateIso: '2026-10-01',
    lastDateIso: snapshotDateIso,
  };
  const dates = Array.from({ length: 11 }, (_, index) => {
    const date = new Date(`${snapshotDateIso}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() - (10 - index));
    return date.toISOString().slice(0, 10);
  });
  const outcomes = [
    ...Array.from({ length: 69 }, () => true),
    ...Array.from({ length: 9 }, () => false),
  ];
  const samples: FeaturedPickSample[] = outcomes.map((won, index) => ({
    key: 'angle:1X2-H',
    dateIso: dates[index % dates.length],
    odds: 1.25,
    won,
  }));

  return {
    strategy: 'balanced',
    generatedAt: `${snapshotDateIso}T03:00:00.000Z`,
    firstDateIso: dates[0],
    lastDateIso: snapshotDateIso,
    sampleDates: 11,
    sampleFixtures: 100,
    marketPicks: 78,
    stakePerPick: 1,
    priceQuality: { prematch: 78, live: 0, unknown: 0 },
    featured: [],
    featuredBySelection: [featuredRow],
    marketsByType: [],
    marketsBySelection: [],
    daily: [],
    featuredSelectionSamples: samples,
  };
}

test('registry writes round-trip through the JSON store', async (t) => {
  const file = await useRegistryFile(t);
  const expected = entry('balanced', '1X2-H');

  await writeRoiRegistry([expected], 'balanced');

  assert.deepEqual(await readRoiRegistry('balanced'), [expected]);
  assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')), [expected]);
});

test('a strategy write replaces its rows and preserves other strategies', async (t) => {
  await useRegistryFile(t);
  const oldBalanced = entry('balanced', '1X2-H');
  const favorite = entry('favorites', 'GOALS-O2.5');
  const newBalanced = entry('balanced', 'DC-1X', { status: 'promoted' });

  await writeRoiRegistry([oldBalanced, favorite]);
  await writeRoiRegistry([newBalanced], 'balanced');

  assert.deepEqual(await readRoiRegistry('balanced'), [newBalanced]);
  assert.deepEqual(await readRoiRegistry('favorites'), [favorite]);
  assert.deepEqual(await readRoiRegistry(), [favorite, newBalanced]);
});

test('concurrent strategy writes preserve both strategies', async (t) => {
  await useRegistryFile(t);
  const balanced = entry('balanced', '1X2-H');
  const favorite = entry('favorites', 'GOALS-O2.5');

  await Promise.all([
    writeRoiRegistry([balanced], 'balanced'),
    writeRoiRegistry([favorite], 'favorites'),
  ]);

  assert.deepEqual(await readRoiRegistry('balanced'), [balanced]);
  assert.deepEqual(await readRoiRegistry('favorites'), [favorite]);
});

test('concurrent daily promotions serialize same-strategy state transitions', async (t) => {
  await useRegistryFile(t);
  const run = (snapshotDateIso: string) =>
    runDailyRoiPromotion(
      'balanced',
      DEFAULT_ROI_PROMOTION_CONFIG,
      false,
      snapshotDateIso,
      async () => promotionAnalytics(snapshotDateIso)
    );

  await run('2026-11-20');
  await Promise.all([run('2026-11-21'), run('2026-11-22')]);

  const [stored] = await readRoiRegistry('balanced');
  assert.equal(stored.snapshotDateIso, '2026-11-22');
  assert.equal(stored.qualifyingStreak, 3);
  assert.equal(stored.status, 'promoted');
});

test('an older daily snapshot cannot regress newer promotion state', async (t) => {
  await useRegistryFile(t);
  const run = (snapshotDateIso: string) =>
    runDailyRoiPromotion(
      'balanced',
      DEFAULT_ROI_PROMOTION_CONFIG,
      false,
      snapshotDateIso,
      async () => promotionAnalytics(snapshotDateIso)
    );

  await run('2026-11-22');
  await assert.rejects(run('2026-11-21'), /older than persisted snapshot/);

  const [stored] = await readRoiRegistry('balanced');
  assert.equal(stored.snapshotDateIso, '2026-11-22');
  assert.equal(stored.qualifyingStreak, 1);
});
