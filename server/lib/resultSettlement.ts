import type { Fixture } from '../../src/types/fixtures.ts';
import { clearAnalyticsCaches } from './cache.ts';
import {
  fetchApiFootball,
  getApiFootballLimits,
  resolveApiFootballKey,
  type RawApiFixture,
} from './apiFootball.ts';
import { toFixture } from './markets.ts';
import { settleSavedO25Scans } from './o25Scans.ts';
import {
  isFixtureFinal,
  listArchivedSlateDates,
  readArchivedSlate,
  writeArchivedSlate,
} from './slateArchive.ts';
import { settleLedgerFromArchives, updateClosingPrices } from './ticketLedger.ts';
import { settleDecisionOutcomes } from './frameworkDecisionLog.ts';

/**
 * Automatic settlement sweep.
 *
 * The browser views already poll while they are open, but a finished match
 * must also settle when nobody is looking at that matchday. This pass walks the
 * durable archive, asks the feed only about fixtures that have kicked off but
 * are not final yet, and overlays status/score onto the frozen prices. It then
 * settles the shadow ledger and the saved Over 2.5 scans from those archives.
 *
 * Nothing here changes a price, pick or snapshot. Per-date cooldowns keep a
 * live matchday cheap to watch: only a fixture the feed reports as live is
 * polled every minute, and stale unresolved matches back off automatically.
 */

const ID_BATCH_SIZE = 20;
const DEFAULT_MIN_QUOTA_REMAINING = 5;

/** Result fields only; archived prices, picks and snapshots stay frozen. */
function overlayResults(archived: Fixture[], fresh: Fixture[]): Fixture[] {
  const byId = new Map(fresh.map((fixture) => [fixture.id, fixture]));
  return archived.map((fixture) => {
    const update = byId.get(fixture.id);
    if (!update) return fixture;
    return {
      ...fixture,
      status: update.status,
      statusShort: update.statusShort,
      statusLong: update.statusLong,
      awaitingResult: update.awaitingResult,
      score: update.score,
    };
  });
}

function hasChangedResult(before: Fixture, after: Fixture): boolean {
  return (
    before.status !== after.status ||
    before.statusShort !== after.statusShort ||
    before.awaitingResult !== after.awaitingResult ||
    before.score?.home !== after.score?.home ||
    before.score?.away !== after.score?.away ||
    before.score?.halftimeHome !== after.score?.halftimeHome ||
    before.score?.halftimeAway !== after.score?.halftimeAway
  );
}

function isPollable(fixture: Fixture, nowMs: number): boolean {
  return (
    /^\d+$/.test(fixture.id) &&
    typeof fixture.kickoffTimestamp === 'number' &&
    fixture.kickoffTimestamp <= nowMs &&
    !isFixtureFinal(fixture, nowMs)
  );
}

/**
 * How soon this date should be checked again. A live match is the only case
 * that deserves a per-minute poll; a feed that is slow to publish a final score
 * is retried less aggressively so one unresolved fixture cannot drain quota.
 */
function cooldownFor(fixtures: Fixture[], nowMs: number): number {
  let cooldown = 15 * 60 * 1000;
  for (const fixture of fixtures) {
    if (fixture.status === 'Live') return 60 * 1000;
    if (fixture.status === 'Finished') {
      cooldown = Math.min(cooldown, 5 * 60 * 1000);
      continue;
    }
    const ageMs =
      typeof fixture.kickoffTimestamp === 'number'
        ? nowMs - fixture.kickoffTimestamp
        : Number.POSITIVE_INFINITY;
    if (ageMs < 3.5 * 60 * 60 * 1000) {
      cooldown = Math.min(cooldown, 2 * 60 * 1000);
    }
  }
  return cooldown;
}

function quotaExhausted(minRemaining: number): boolean {
  const limits = getApiFootballLimits();
  return (
    limits?.requestsRemaining !== null &&
    limits?.requestsRemaining !== undefined &&
    limits.requestsRemaining <= minRemaining
  );
}

export interface SettlementSweepOptions {
  nowMs?: number;
  batchSize?: number;
  /** Ignore per-date cooldowns (manual refresh or tests). */
  force?: boolean;
  /** Stop before spending the last upstream calls on a nearly empty quota. */
  minQuotaRemaining?: number;
  /** Injected for tests; the default calls API-Football `/fixtures?ids=`. */
  fetchFixtures?: (
    ids: string[],
    dateIso: string,
    nowMs: number
  ) => Promise<Fixture[]>;
  /** Lets the running server update its in-memory slate/result caches. */
  onFixturesUpdated?: (dateIso: string, fixtures: Fixture[]) => void;
  settleTickets?: boolean;
  settleScans?: boolean;
  /** Write decided Won/Lost/Void outcomes onto the durable decision records. */
  persistOutcomes?: boolean;
}

export interface SettlementSweepResult {
  checkedDates: string[];
  changedDates: string[];
  finished: number;
  voided: number;
  stillOpen: number;
  requests: number;
  settledTickets: number;
  /** Decision records that gained a persisted pick outcome. */
  settledOutcomes: number;
  o25: { files: number; rows: number };
  errors: string[];
  skipped?: string;
}

const lastCheckedAt = new Map<string, number>();

/** Clears the in-process cooldown memory; useful for tests and manual runs. */
export function resetSettlementCooldowns(): void {
  lastCheckedAt.clear();
}

async function fetchFixturesFromFeed(
  ids: string[],
  dateIso: string,
  nowMs: number
): Promise<Fixture[]> {
  const response = await fetchApiFootball<RawApiFixture>('/fixtures', {
    ids: ids.join('-'),
  });
  return (response.response ?? []).map((raw) =>
    toFixture(raw, undefined, dateIso, nowMs)
  );
}

export async function settlePendingResults(
  options: SettlementSweepOptions = {}
): Promise<SettlementSweepResult> {
  const result: SettlementSweepResult = {
    checkedDates: [],
    changedDates: [],
    finished: 0,
    voided: 0,
    stillOpen: 0,
    requests: 0,
    settledTickets: 0,
    settledOutcomes: 0,
    o25: { files: 0, rows: 0 },
    errors: [],
  };

  const nowMs = options.nowMs ?? Date.now();
  const batchSize = options.batchSize ?? ID_BATCH_SIZE;
  const fetchFixtures = options.fetchFixtures ?? fetchFixturesFromFeed;

  if (!options.fetchFixtures && !resolveApiFootballKey()) {
    result.skipped = 'API_FOOTBALL_KEY is not configured; results are unchanged.';
    return result;
  }

  const dates = await listArchivedSlateDates();
  const closingCandidates: Fixture[] = [];

  for (const dateIso of dates) {
    const slate = await readArchivedSlate(dateIso);
    if (!slate) continue;
    // Closing quotes must be captured for every open ticket on every
    // matchday, not only the ones a user happened to view (the only other
    // path that observed closing prices). Accumulated and applied once below;
    // applyClosingPrices self-filters to Scheduled, prematch, pre-kickoff
    // fixtures and skips the write when nothing changed.
    if (options.settleTickets !== false) {
      closingCandidates.push(...slate.fixtures);
    }

    const pollable = slate.fixtures.filter((fixture) =>
      isPollable(fixture, nowMs)
    );
    if (pollable.length === 0) continue;

    if (!options.force) {
      const lastChecked = lastCheckedAt.get(dateIso);
      if (
        lastChecked !== undefined &&
        nowMs - lastChecked < cooldownFor(pollable, nowMs)
      ) {
        continue;
      }
    }
    result.checkedDates.push(dateIso);

    const fresh: Fixture[] = [];
    let stampCooldown = false;
    try {
      for (let offset = 0; offset < pollable.length; offset += batchSize) {
        if (quotaExhausted(options.minQuotaRemaining ?? DEFAULT_MIN_QUOTA_REMAINING)) {
          result.skipped = 'API-Football quota is nearly exhausted; retrying later.';
          break;
        }
        const batch = pollable
          .slice(offset, offset + batchSize)
          .map((fixture) => fixture.id);
        const fixtures = await fetchFixtures(batch, dateIso, Date.now());
        result.requests += 1;
        fresh.push(...fixtures);
      }
      if (result.skipped) break;

      if (fresh.length === 0) {
        result.stillOpen += pollable.length;
        stampCooldown = true;
        continue;
      }

      const fixtures = overlayResults(slate.fixtures, fresh);
      const beforeById = new Map(
        slate.fixtures.map((fixture) => [fixture.id, fixture])
      );
      const updatedById = new Map(
        fixtures.map((fixture) => [fixture.id, fixture])
      );

      const changed = fixtures.some((fixture) => {
        const before = beforeById.get(fixture.id);
        return before ? hasChangedResult(before, fixture) : false;
      });

      result.finished += pollable.filter((fixture) => {
        const updated = updatedById.get(fixture.id);
        return (
          updated?.status === 'Finished' &&
          isFixtureFinal(updated, nowMs) &&
          !isFixtureFinal(fixture, nowMs)
        );
      }).length;
      result.voided += pollable.filter((fixture) => {
        const updated = updatedById.get(fixture.id);
        return updated?.status === 'Void' && fixture.status !== 'Void';
      }).length;
      result.stillOpen += pollable.filter(
        (fixture) =>
          !isFixtureFinal(updatedById.get(fixture.id) ?? fixture, nowMs)
      ).length;

      if (changed) {
        const written = await writeArchivedSlate(
          {
            dateIso,
            capturedAt: slate.capturedAt,
            updatedAt: new Date(nowMs).toISOString(),
            fixtures,
          },
          { expectedUpdatedAt: slate.updatedAt }
        );
        if (!written) continue;
        result.changedDates.push(dateIso);
        options.onFixturesUpdated?.(dateIso, fixtures);

        // The final score just landed: score the system's picks against it
        // while the fresh fixtures are still in hand.
        if (options.persistOutcomes !== false) {
          try {
            const settled = await settleDecisionOutcomes(
              [[dateIso, fixtures]],
              nowMs
            );
            result.settledOutcomes += settled.records;
          } catch (error) {
            const message =
              error instanceof Error ? error.message : String(error);
            result.errors.push(`outcomes ${dateIso}: ${message}`);
          }
        }
      }
      stampCooldown = true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      result.errors.push(`${dateIso}: ${message}`);
      // Auth and quota failures are systemic; stop rather than spend the rest
      // of the run failing on every remaining date.
      if (/quota|request limit|token|api key|subscription/i.test(message)) {
        result.skipped = 'API-Football rejected the key or ran out of quota.';
        break;
      }
    } finally {
      // A failed or partial sweep must be retryable on the next pass. Only a
      // completely successful feed/read/write cycle earns the normal cooldown.
      if (stampCooldown) lastCheckedAt.set(dateIso, nowMs);
    }
  }

  if (result.changedDates.length > 0) clearAnalyticsCaches();

  if (options.settleTickets !== false) {
    if (closingCandidates.length > 0) {
      await updateClosingPrices(closingCandidates, nowMs);
    }
    try {
      result.settledTickets = await settleLedgerFromArchives();
    } catch (error) {
      result.errors.push(
        `ledger: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  if (options.settleScans !== false) {
    try {
      result.o25 = await settleSavedO25Scans();
    } catch (error) {
      result.errors.push(
        `o25: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  return result;
}
