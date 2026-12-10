import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SavedTicket } from '../../types/fixtures.ts';
import { evaluateMarketSettlement } from '../../utils/accaMath.ts';
import type { TicketSettlementEntry } from '../../utils/slipActivity.ts';
import { isOpenSettlement } from '../../utils/uiTone.ts';

export interface UsePendingResultRefreshOptions {
  tickets: ReadonlyArray<SavedTicket>;
  settlements: ReadonlyMap<string, TicketSettlementEntry>;
  onRefreshResults: (
    fixtureIds: string[],
    forceRefresh?: boolean
  ) => Promise<unknown>;
  /** Maximum fixtures fetched by the automatic background pass. */
  batchSize?: number;
  concurrency?: number;
  /**
   * How often to re-check the open fixtures while the page is visible.
   * The server caches results briefly, so this only spends an upstream call
   * when a match has actually changed. Set to 0 to disable polling.
   */
  pollIntervalMs?: number;
}

export interface PendingResultRefresh {
  pendingFixtureIds: string[];
  isRefreshing: boolean;
  refreshError: string | null;
  requestResults: (
    fixtureIds: string[],
    forceRefresh?: boolean
  ) => Promise<void>;
  refreshPending: () => Promise<void>;
  clearError: () => void;
}

function chunks<T>(items: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size));
  }
  return result;
}

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  let next = 0;
  const runners = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (next < items.length) {
        const item = items[next++];
        await worker(item);
      }
    }
  );
  await Promise.all(runners);
}

const RESULT_GRACE_MS = 36 * 60 * 60 * 1000;

/**
 * Shared settlement-refresh loop for the slip archive and ticket history.
 * Only past-kickoff fixtures with an open settlement are requested, and IDs
 * already asked for are remembered so a silent feed cannot cause a loop.
 *
 * While the page is open it also re-checks those fixtures on a slow cadence,
 * so a slip can settle without the user hunting for the matchday. Fixtures the
 * server has already sealed after its grace window are left to manual refresh.
 */
export function usePendingResultRefresh({
  tickets,
  settlements,
  onRefreshResults,
  batchSize = 20,
  concurrency = 3,
  pollIntervalMs = 60_000,
}: UsePendingResultRefreshOptions): PendingResultRefresh {
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const requestedResultsRef = useRef<Set<string>>(new Set());
  const inFlightRef = useRef(0);
  const pollInFlightRef = useRef(false);

  const pendingIds = useMemo(() => {
    const nowMs = Date.now();
    const pending = new Set<string>();
    const pollable = new Set<string>();

    for (const ticket of tickets) {
      const pool = settlements.get(ticket.id)?.pool ?? [];
      const byId = new Map(pool.map((fixture) => [fixture.id, fixture]));

      for (const leg of ticket.legs) {
        const fixture = byId.get(leg.fixtureId);
        if (!fixture) {
          // No captured kickoff, so keep checking: the result may still arrive.
          pending.add(leg.fixtureId);
          pollable.add(leg.fixtureId);
          continue;
        }

        const status = evaluateMarketSettlement(fixture, {
          id: leg.marketId,
          label: leg.marketLabel,
          marketType: leg.marketType,
        });
        if (!isOpenSettlement(status)) continue;

        const kickoffInFuture =
          fixture.status === 'Scheduled' &&
          typeof fixture.kickoffTimestamp === 'number' &&
          fixture.kickoffTimestamp > nowMs;
        if (kickoffInFuture) continue;

        pending.add(leg.fixtureId);
        if (
          typeof fixture.kickoffTimestamp !== 'number' ||
          nowMs - fixture.kickoffTimestamp <= RESULT_GRACE_MS
        ) {
          pollable.add(leg.fixtureId);
        }
      }
    }

    return {
      pending: [...pending].sort(),
      pollable: [...pollable].sort(),
    };
  }, [tickets, settlements]);

  const pendingFixtureIds = pendingIds.pending;

  // The polling effect reads the latest IDs through a ref so a changed fixture
  // list does not tear down and restart the timer.
  const pollableRef = useRef(pendingIds.pollable);
  pollableRef.current = pendingIds.pollable;

  const runRequest = useCallback(
    async (
      fixtureIds: string[],
      forceRefresh: boolean,
      silent: boolean
    ) => {
      if (fixtureIds.length === 0) return;
      if (!silent) {
        inFlightRef.current += 1;
        setIsRefreshing(true);
        setRefreshError(null);
      }
      try {
        await runWithConcurrency(
          chunks(fixtureIds, batchSize),
          concurrency,
          async (batch) => {
            await onRefreshResults(batch, forceRefresh);
          }
        );
      } catch (error) {
        // A background poll should not replace the screen with an error for a
        // transient feed hiccup; the manual button still reports it.
        if (!silent) {
          setRefreshError(
            error instanceof Error
              ? error.message
              : 'Could not refresh match results.'
          );
        }
      } finally {
        if (!silent) {
          inFlightRef.current -= 1;
          if (inFlightRef.current === 0) setIsRefreshing(false);
        }
      }
    },
    [batchSize, concurrency, onRefreshResults]
  );

  const requestResults = useCallback(
    (fixtureIds: string[], forceRefresh = false) =>
      runRequest(fixtureIds, forceRefresh, false),
    [runRequest]
  );

  useEffect(() => {
    const batch = pendingIds.pollable
      .filter((id) => !requestedResultsRef.current.has(id))
      .slice(0, batchSize);
    if (batch.length === 0) return;

    for (const id of batch) requestedResultsRef.current.add(id);
    void requestResults(batch);
  }, [pendingIds.pollable, requestResults, batchSize]);

  // Re-check every still-open fixture while the tab is visible. This is what
  // turns a finished match into a settled slip without a manual refresh.
  useEffect(() => {
    if (pollIntervalMs <= 0 || typeof window === 'undefined') return;

    const tick = () => {
      if (pollInFlightRef.current) return;
      if (
        typeof document !== 'undefined' &&
        document.visibilityState !== 'visible'
      ) {
        return;
      }
      const ids = pollableRef.current;
      if (ids.length === 0) return;

      // Mark these as already requested so the one-shot effect above stays
      // quiet when the fixture list updates after this pass.
      requestedResultsRef.current = new Set(ids);
      pollInFlightRef.current = true;
      void runRequest(ids, false, true).finally(() => {
        pollInFlightRef.current = false;
      });
    };

    const interval = window.setInterval(tick, pollIntervalMs);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [pollIntervalMs, runRequest]);

  const refreshPending = useCallback(async () => {
    await requestResults(pendingFixtureIds, true);
  }, [pendingFixtureIds, requestResults]);

  const clearError = useCallback(() => setRefreshError(null), []);

  return {
    pendingFixtureIds,
    isRefreshing,
    refreshError,
    requestResults,
    refreshPending,
    clearError,
  };
}
