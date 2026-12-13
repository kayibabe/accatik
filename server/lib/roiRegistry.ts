import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { AccaStrategy } from '../../src/types/fixtures.ts';
import type {
  PickAnalyticsResponse,
  RoiPromotionConfig,
  RoiPromotionResult,
  RoiRegistryEntry,
} from '../../src/types/analytics.ts';
import { updateJsonAtomic } from './atomicWrite.ts';
import { computePickAnalytics } from './pickAnalytics.ts';
import {
  applyRoiPromotion,
  DEFAULT_ROI_PROMOTION_CONFIG,
  registryKey,
} from './roiPromotion.ts';

/** Local JSON store for the daily ROI promotion registry. */

function registryFile(): string {
  return (
    process.env.MATCHSLIP_ROI_REGISTRY_FILE ??
    path.join(process.cwd(), 'data', 'roi', 'registry.json')
  );
}

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

export async function readRoiRegistry(
  strategy?: AccaStrategy
): Promise<RoiRegistryEntry[]> {
  const entries = await readJson<RoiRegistryEntry[]>(registryFile(), []);
  return strategy ? entries.filter((entry) => entry.strategy === strategy) : entries;
}

function mergeRegistryEntries(
  current: RoiRegistryEntry[],
  entries: RoiRegistryEntry[],
  strategy?: AccaStrategy
): RoiRegistryEntry[] {
  // A strategy-scoped write replaces that strategy's rows so removed picks do
  // not linger. A full write still merges by key to preserve unrelated rows.
  const retained = strategy
    ? current.filter((entry) => entry.strategy !== strategy)
    : current;
  const byKey = new Map(
    retained.map((entry) => [
      registryKey(entry.strategy, entry.source, entry.selectionKey),
      entry,
    ])
  );
  for (const entry of entries) {
    byKey.set(registryKey(entry.strategy, entry.source, entry.selectionKey), entry);
  }
  return [...byKey.values()];
}

export async function writeRoiRegistry(
  entries: RoiRegistryEntry[],
  strategy?: AccaStrategy
): Promise<void> {
  await updateJsonAtomic<RoiRegistryEntry[]>(
    registryFile(),
    [],
    (current) => mergeRegistryEntries(current, entries, strategy)
  );
}

/**
 * Runs one snapshot end to end: clean analytics -> state transitions -> store.
 * Exported so API handlers and local CLI scripts share one path.
 */
export async function runDailyRoiPromotion(
  strategy: AccaStrategy,
  config: RoiPromotionConfig = DEFAULT_ROI_PROMOTION_CONFIG,
  force = false,
  snapshotDateIso?: string,
  loadAnalytics: (
    strategy: AccaStrategy,
    force: boolean,
    options: { prematchOnly?: boolean }
  ) => Promise<PickAnalyticsResponse> = computePickAnalytics
): Promise<RoiPromotionResult> {
  const analytics = await loadAnalytics(strategy, force, {
    prematchOnly: config.prematchOnly,
  });
  const effectiveSnapshotDate = snapshotDateIso ?? analytics.generatedAt.slice(0, 10);
  let result: RoiPromotionResult | null = null;

  await updateJsonAtomic<RoiRegistryEntry[]>(registryFile(), [], (current) => {
    const previous = current.filter((entry) => entry.strategy === strategy);
    const latestSnapshotDate = previous.reduce(
      (latest, entry) => entry.snapshotDateIso > latest ? entry.snapshotDateIso : latest,
      ''
    );
    if (latestSnapshotDate && effectiveSnapshotDate < latestSnapshotDate) {
      throw new Error(
        `ROI snapshot ${effectiveSnapshotDate} is older than persisted snapshot ${latestSnapshotDate}.`
      );
    }
    result = applyRoiPromotion(
      previous,
      analytics,
      strategy,
      config,
      effectiveSnapshotDate
    );
    return mergeRegistryEntries(current, result.entries, strategy);
  });

  if (!result) throw new Error('ROI promotion did not produce a result.');
  return result;
}
