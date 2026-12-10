import { useCallback, useMemo, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { AccaLeg, Fixture, SavedTicket } from '../types/fixtures.ts';
import { formatTicketForCopy } from '../utils/accaMath.ts';
import {
  resolveSettlementPool,
  type FixtureSnapshots,
} from '../utils/fixtureSnapshots.ts';
import {
  fmtCount,
  fmtPercent,
  fmtSignedPercent,
  fmtUnits,
} from '../utils/format.ts';
import { groupTicketsByDate, ticketDateIso } from '../utils/savedTicketGroups.ts';
import { buildSlipActivityData } from '../utils/slipActivity.ts';
import { SavedMatchDetailDialog } from './SavedMatchDetailDialog.tsx';
import { ShadowLedgerPanel } from './ShadowLedgerPanel.tsx';
import { SlipDateGroups } from './tickets/SlipDateGroups.tsx';
import { usePendingResultRefresh } from './tickets/usePendingResultRefresh.ts';
import { DataStatus } from './ui/DataStatus.tsx';
import { useDateGroupExpansion } from './ui/DateGroups.tsx';
import { PageHeader } from './ui/PageHeader.tsx';
import { EmptyState, ErrorState, InlineLoading } from './ui/States.tsx';

interface SavedSlipsViewProps {
  savedTickets: SavedTicket[];
  fixtures: Fixture[];
  fixtureSnapshots: FixtureSnapshots;
  /** CAT calendar date, used for "Today"/"Yesterday" labels. */
  todayDate: string;
  /** Matchday selected in the date bar, whose group opens by default. */
  selectedDate: string;
  /** Whether loading a saved ticket would replace picks already in the builder. */
  hasCurrentTicket: boolean;
  onLoadTicket: (ticket: SavedTicket) => void;
  onDeleteTicket: (ticketId: string) => void;
  onGoToSlate: () => void;
  /**
   * Opens the authoritative analytics screen. Optional so existing callers
   * keep working; the slate is used as a safe fallback.
   */
  onGoToActivity?: () => void;
  onRefreshResults: (
    fixtureIds: string[],
    forceRefresh?: boolean
  ) => Promise<Fixture[]>;
  /** Reads the archived matchday board for one or more fixtures. */
  onLoadMatchDetails: (
    dateIso: string,
    fixtureIds: string[]
  ) => Promise<Fixture[]>;
}

const RESULT_REQUEST_BATCH = 20;

export function SavedSlipsView({
  savedTickets,
  fixtures,
  fixtureSnapshots,
  todayDate,
  selectedDate,
  hasCurrentTicket,
  onLoadTicket,
  onDeleteTicket,
  onGoToSlate,
  onGoToActivity,
  onRefreshResults,
  onLoadMatchDetails,
}: SavedSlipsViewProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [selectedMatch, setSelectedMatch] = useState<{
    ticket: SavedTicket;
    legs: AccaLeg[];
  } | null>(null);
  const [matchDetails, setMatchDetails] = useState<Record<string, Fixture>>({});
  const [isLoadingMatchDetail, setIsLoadingMatchDetail] = useState(false);
  const [matchDetailError, setMatchDetailError] = useState<string | null>(null);
  const matchDetailRequestRef = useRef(0);

  const goToActivity = onGoToActivity ?? onGoToSlate;

  // Personal activity projection, shared with the My Activity view so both
  // screens report identical settlement and performance numbers. The detailed
  // panels are rendered only on that authoritative screen.
  const activity = useMemo(
    () => buildSlipActivityData(savedTickets, fixtures, fixtureSnapshots),
    [savedTickets, fixtures, fixtureSnapshots]
  );
  const { settlements, analytics } = activity;

  const groups = useMemo(() => groupTicketsByDate(savedTickets), [savedTickets]);
  const expansion = useDateGroupExpansion(groups, selectedDate);

  // One shared loop drives the automatic pass, the visible poll and the manual
  // button, so a finished match settles without the user reopening its matchday.
  const {
    pendingFixtureIds,
    isRefreshing,
    refreshError,
    refreshPending,
    clearError,
  } = usePendingResultRefresh({
    tickets: savedTickets,
    settlements,
    onRefreshResults,
    batchSize: RESULT_REQUEST_BATCH,
    pollIntervalMs: 60_000,
  });

  const toggleAllGroups = () => expansion.setAll(!expansion.allExpanded);

  const handleCopy = async (ticket: SavedTicket) => {
    try {
      const pool = resolveSettlementPool(ticket, fixtureSnapshots, fixtures);
      await navigator.clipboard.writeText(
        formatTicketForCopy(ticket.legs, ticket.stake, ticket.date, pool)
      );
      setCopiedId(ticket.id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // Ignore clipboard error
    }
  };

  const handleSelectMatch = async (ticket: SavedTicket, legs: AccaLeg[]) => {
    const fixtureId = legs[0].fixtureId;
    setSelectedMatch({ ticket, legs });
    setMatchDetailError(null);

    if (matchDetails[fixtureId]) {
      setIsLoadingMatchDetail(false);
      return;
    }

    const pool = settlements.get(ticket.id)?.pool ?? [];
    const fixture = pool.find((entry) => entry.id === fixtureId);
    const dateIso =
      fixture?.matchDateIso || ticket.dateIso || ticketDateIso(ticket);
    const requestId = ++matchDetailRequestRef.current;
    setIsLoadingMatchDetail(true);

    try {
      const fixtures = await onLoadMatchDetails(dateIso, [fixtureId]);
      if (requestId !== matchDetailRequestRef.current) return;

      const detail = fixtures.find((entry) => entry.id === fixtureId);
      if (detail) {
        setMatchDetails((prev) => ({ ...prev, [detail.id]: detail }));
      } else {
        setMatchDetailError(
          'No archived board is stored for this matchday — showing the saved picks and result only.'
        );
      }
    } catch (error) {
      if (requestId !== matchDetailRequestRef.current) return;
      setMatchDetailError(
        error instanceof Error
          ? error.message
          : 'Could not load the archived matchday.'
      );
    } finally {
      if (requestId === matchDetailRequestRef.current) {
        setIsLoadingMatchDetail(false);
      }
    }
  };

  const closeMatchDetail = useCallback(() => {
    matchDetailRequestRef.current += 1;
    setSelectedMatch(null);
    setMatchDetailError(null);
    setIsLoadingMatchDetail(false);
  }, []);

  const selectedSettlementFixture = selectedMatch
    ? (settlements
        .get(selectedMatch.ticket.id)
        ?.pool.find(
          (fixture) => fixture.id === selectedMatch.legs[0].fixtureId
        ) ?? null)
    : null;

  const handleManualRefresh = async () => {
    if (isRefreshing || pendingFixtureIds.length === 0) return;
    clearError();
    await refreshPending();
  };

  return (
    <section aria-label="Saved Accumulator Slips" className="space-y-6">
      <PageHeader
        eyebrow="Ticket Archive"
        title="Saved Accumulator Slips"
        description="Your personal archive of saved slips. Settlements come from captured price snapshots and the live slate."
        scope="personal"
        onBack={onGoToSlate}
      />

      <DataStatus
        source="Saved slip archive"
        mode="Archived price snapshots"
        note={
          <span className="font-mono tabular-nums">
            Matchday {todayDate} ·{' '}
            {fmtCount(Object.keys(fixtureSnapshots).length)} snapshot days
          </span>
        }
      />

      {savedTickets.length === 0 ? (
        <EmptyState
          title="No saved accumulator slips yet"
          description="Saving a pre-match accumulator stores its legs, odds, stake and captured price snapshot here. Settlements and personal performance are tracked automatically as results arrive."
          action={
            <button
              type="button"
              onClick={onGoToSlate}
              className="px-4 py-2 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors cursor-pointer"
            >
              Build First Slip
            </button>
          }
        />
      ) : (
        <>
          <section
            aria-label="Saved slip status"
            className="rounded-xl border border-slate-200 bg-white overflow-hidden"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2.5">
              <h2 className="text-sm font-bold uppercase tracking-wide text-slate-600">
                Status snapshot
              </h2>
              <button
                type="button"
                onClick={goToActivity}
                className="text-sm font-semibold text-emerald-700 hover:text-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 cursor-pointer"
              >
                Full performance in My Performance
              </button>
            </div>
            <div className="grid grid-cols-1 divide-y divide-slate-200 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
              <div className="px-4 py-3">
                <p className="text-xs font-medium text-slate-600">Open slips</p>
                <p className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900">
                  {fmtCount(analytics.open)}
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  {fmtCount(analytics.total)} saved in this browser
                </p>
              </div>
              <div className="px-4 py-3">
                <p className="text-xs font-medium text-slate-600">Settled slips</p>
                <p className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900">
                  {fmtCount(analytics.decided + analytics.voided)}
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  {fmtPercent(analytics.hitRate)} hit rate
                </p>
              </div>
              <div className="px-4 py-3">
                <p className="text-xs font-medium text-slate-600">ROI</p>
                <p className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900">
                  {fmtSignedPercent(analytics.roi)}
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  Net {fmtUnits(analytics.netPnl)} · full breakdown in My Performance
                </p>
              </div>
            </div>
          </section>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-slate-500">
              {pendingFixtureIds.length > 0
                ? `${fmtCount(pendingFixtureIds.length)} fixture${
                    pendingFixtureIds.length === 1 ? '' : 's'
                  } not yet final`
                : analytics.live > 0
                  ? `${fmtCount(analytics.live)} slip${
                      analytics.live === 1 ? '' : 's'
                    } in play — all finished matches are settled`
                  : analytics.pending > 0
                    ? 'All finished matches are settled; open slips are waiting on kickoff.'
                    : 'Every match on these slips is settled.'}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {isRefreshing && <InlineLoading label="Refreshing results…" />}
              {pendingFixtureIds.length > 0 && (
                <button
                  type="button"
                  onClick={handleManualRefresh}
                  disabled={isRefreshing}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>{isRefreshing ? 'Refreshing…' : 'Refresh Results'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={toggleAllGroups}
                className="px-3 py-1.5 text-sm font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
              >
                {expansion.allExpanded ? 'Collapse all' : 'Expand all'}
              </button>
            </div>
          </div>

          {refreshError && (
            <ErrorState
              title="Could not refresh results"
              description={refreshError}
              onRetry={handleManualRefresh}
            />
          )}

          <SlipDateGroups
            groups={groups}
            todayDate={todayDate}
            settlements={settlements}
            expansion={expansion}
            copiedId={copiedId}
            onCopy={handleCopy}
            onLoad={onLoadTicket}
            onDelete={onDeleteTicket}
            hasCurrentTicket={hasCurrentTicket}
            onSelectMatch={handleSelectMatch}
          />

          <ShadowLedgerPanel />
        </>
      )}

      {selectedMatch && (
        <SavedMatchDetailDialog
          ticket={selectedMatch.ticket}
          legs={selectedMatch.legs}
          fixture={matchDetails[selectedMatch.legs[0].fixtureId] ?? null}
          settlementFixture={selectedSettlementFixture}
          isLoading={isLoadingMatchDetail}
          error={matchDetailError}
          onClose={closeMatchDetail}
        />
      )}
    </section>
  );
}
