import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { AccaLeg, Fixture, MarketOption } from '../types/fixtures.ts';
import type {
  O25ScanIndexEntry,
  O25ScanPayload,
  O25ScanRow,
} from '../types/o25.ts';
import { apiFetch } from '../utils/api.ts';
import { fmtPercent, fmtUnits } from '../utils/format.ts';
import { resolveMarketSelection } from '../utils/marketSelection.ts';
import {
  SORT_ASC,
  SORT_DESC,
  makeSortHandler,
  sortRows,
  type SortState,
  type SortValue,
} from '../utils/tableSort.ts';
import { SortableTh } from './SortableTh.tsx';
import { EmptyState, ErrorState, LoadingState } from './ui/States.tsx';
import { useMatchDetail } from './fixtures/MatchDetailProvider.tsx';

interface ScansResponse {
  available: O25ScanIndexEntry[];
  selectedLabel: string | null;
  selected: O25ScanPayload | null;
}

interface O25QualifiersViewProps {
  /** Fixtures for the currently loaded matchday, used to add legs to the slip. */
  fixtures: Fixture[];
  selectedLegs: AccaLeg[];
  onToggleMarket: (fixture: Fixture, market: MarketOption) => void;
  /** Switch matchday and return to the board, for rows on another date. */
  onOpenDate: (dateIso: string) => void;
  onGoToSlate: () => void;
}

const OVER_25_KEY = 'GOALS-O2.5';

/** Scanner rows keep the archive's status string; map it onto the slate shape. */
function toFixtureStatus(status: string | undefined): Fixture['status'] {
  return status === 'Live' || status === 'Finished' || status === 'Void'
    ? status
    : 'Scheduled';
}

/**
 * A row on another matchday has no loaded Fixture. Build the thin shell the
 * shared detail dialog needs; the archived package fills the rest in.
 */
function fixtureFromScanRow(row: O25ScanRow): Fixture {
  const [homeTeam = row.match, awayTeam = ''] = row.match.split(' vs ');
  return {
    id: row.fixtureId,
    homeTeam: homeTeam.trim(),
    awayTeam: awayTeam.trim(),
    competition: row.competition,
    country: row.country,
    matchDate: row.dateIso,
    matchDateIso: row.dateIso,
    kickoffTime: row.kickoff,
    status: toFixtureStatus(row.matchStatus),
    venue: '',
    formHome: '',
    formAway: '',
    tacticalSummary: '',
    recommendedPickId: '',
    hasLiveOdds: false,
    markets: [],
  };
}

function findOver25Market(fixture: Fixture): MarketOption | undefined {
  const all = fixture.allMarkets ?? fixture.markets;
  return all.find(
    (market) => resolveMarketSelection(market, fixture).key === OVER_25_KEY
  );
}

/** Fractions (model probability, EV) scale to points before formatting. */
function percent(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : fmtPercent(value * 100);
}

function resultTone(result: string | undefined): string {
  if (result === 'Win') return 'text-emerald-700';
  if (result === 'Lost') return 'text-rose-700';
  if (result === 'Void') return 'text-slate-500';
  return 'text-amber-700';
}

type O25SortKey =
  | 'date'
  | 'ko'
  | 'match'
  | 'competition'
  | 'odds'
  | 'status'
  | 'results'
  | 'pModel'
  | 'ev'
  | 'framework'
  | 'slip';

interface RowTableProps {
  rows: O25ScanRow[];
  fixturesById: Map<string, Fixture>;
  selectedIds: Set<string>;
  onToggleMarket: (fixture: Fixture, market: MarketOption) => void;
  onOpenDate: (dateIso: string) => void;
}

function RowTable({
  rows,
  fixturesById,
  selectedIds,
  onToggleMarket,
  onOpenDate,
}: RowTableProps) {
  const { openFixture } = useMatchDetail();
  const [sort, setSort] = useState<SortState>({
    key: null,
    direction: SORT_ASC,
  });
  const onSort = makeSortHandler(setSort);

  const accessors = useMemo(() => {
    const slipState = (row: O25ScanRow): string => {
      const fixture = fixturesById.get(row.fixtureId);
      const market = fixture ? findOver25Market(fixture) : undefined;
      if (market && selectedIds.has(`${row.fixtureId}:${market.id}`)) {
        return 'Added';
      }
      return market ? 'Add to slip' : 'Open date';
    };

    const values: Record<O25SortKey, (row: O25ScanRow) => SortValue> = {
      date: (row) => row.dateIso,
      ko: (row) => row.kickoff,
      match: (row) => row.match,
      competition: (row) => row.competition,
      odds: (row) => row.odds,
      status: (row) => row.matchStatus ?? '',
      results: (row) => row.matchResult ?? row.selectionResult ?? '',
      pModel: (row) => row.pModel,
      ev: (row) => row.ev,
      framework: (row) =>
        `${row.status} ${row.reasonCodes.join(', ')}`.trim(),
      slip: slipState,
    };
    return values;
  }, [fixturesById, selectedIds]);

  const sortedRows = useMemo(
    () => sortRows([...rows], sort, accessors),
    [rows, sort, accessors]
  );

  const headerClass = 'px-3 py-2.5 font-semibold';
  const numericFirstClick = SORT_DESC;

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="w-full min-w-[1180px] text-left text-sm">
        <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
          <tr>
            <SortableTh label="Date" columnKey="date" sort={sort} onSort={onSort} className={headerClass} />
            <SortableTh label="KO" columnKey="ko" sort={sort} onSort={onSort} className={headerClass} />
            <SortableTh label="Match" columnKey="match" sort={sort} onSort={onSort} className={headerClass} />
            <SortableTh label="Competition" columnKey="competition" sort={sort} onSort={onSort} className={headerClass} />
            <SortableTh label="Odds" columnKey="odds" sort={sort} onSort={onSort} defaultDirection={numericFirstClick} align="right" className={headerClass} />
            <SortableTh label="Status" columnKey="status" sort={sort} onSort={onSort} className={headerClass} />
            <SortableTh label="Results" columnKey="results" sort={sort} onSort={onSort} className={headerClass} />
            <SortableTh label="Model P" columnKey="pModel" sort={sort} onSort={onSort} defaultDirection={numericFirstClick} align="right" className={headerClass} />
            <SortableTh label="EV" columnKey="ev" sort={sort} onSort={onSort} defaultDirection={numericFirstClick} align="right" className={headerClass} />
            <SortableTh label="Framework" columnKey="framework" sort={sort} onSort={onSort} className={headerClass} />
            <SortableTh label="Slip" columnKey="slip" sort={sort} onSort={onSort} className={headerClass} />
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {sortedRows.map((row) => {
            const fixture = fixturesById.get(row.fixtureId);
            const market = fixture ? findOver25Market(fixture) : undefined;
            const addable = Boolean(fixture && market);
            const added = Boolean(
              market && selectedIds.has(`${row.fixtureId}:${market.id}`)
            );
            const qualified = row.status === 'QUALIFIED';

            return (
              <tr key={`${row.fixtureId}-${row.dateIso}`} className="hover:bg-slate-50">
                <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">
                  {row.dateIso}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">
                  {row.kickoff}
                </td>
                <td className="px-3 py-2.5 font-medium text-slate-900">
                  {openFixture ? (
                    <button
                      type="button"
                      onClick={() =>
                        openFixture(fixture ?? fixtureFromScanRow(row))
                      }
                      title="Open match detail"
                      className="text-left underline-offset-2 hover:text-emerald-800 hover:underline cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
                    >
                      {row.match}
                    </button>
                  ) : (
                    row.match
                  )}
                </td>
                <td className="px-3 py-2.5 text-slate-600">{row.competition}</td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums text-slate-900">
                  {row.odds.toFixed(2)}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">
                  {row.matchStatus ?? '—'}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5">
                  {row.matchResult ? (
                    <span className="font-semibold tabular-nums text-slate-900">
                      {row.matchResult}
                    </span>
                  ) : (
                    <span className="text-slate-400">—</span>
                  )}
                  {row.selectionResult && (
                    <span
                      className={`ml-1.5 text-xs font-semibold ${resultTone(row.selectionResult)}`}
                    >
                      {row.selectionResult}
                    </span>
                  )}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-slate-700">
                  {percent(row.pModel)}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-emerald-700">
                  {percent(row.ev)}
                </td>
                <td className="px-3 py-2.5">
                  <span
                    className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${
                      qualified
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                    title={row.reasonCodes.join(', ') || 'No reason codes'}
                  >
                    {qualified ? 'QUALIFIED' : row.status}
                  </span>
                  {!qualified && row.reasonCodes.length > 0 && (
                    <span className="ml-2 text-xs text-slate-500">
                      {row.reasonCodes.join(', ')}
                    </span>
                  )}
                </td>
                <td className="px-3 py-2.5">
                  {addable && market && fixture ? (
                    <button
                      type="button"
                      onClick={() => onToggleMarket(fixture, market)}
                      className={`whitespace-nowrap rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                        added
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {added ? 'Remove' : 'Add to slip'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onOpenDate(row.dateIso)}
                      className="whitespace-nowrap rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
                      title="Load this matchday on the board first"
                    >
                      Open date
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function O25QualifiersView({
  fixtures,
  selectedLegs,
  onToggleMarket,
  onOpenDate,
  onGoToSlate,
}: O25QualifiersViewProps) {
  const [response, setResponse] = useState<ScansResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const selectedLabelRef = useRef<string | null>(null);
  selectedLabelRef.current = response?.selectedLabel ?? null;

  const load = useCallback(
    async (label?: string, options?: { silent?: boolean }) => {
      const silent = options?.silent ?? false;
      if (!silent) {
        setLoading(true);
        setError(null);
      }
      try {
        const query = label ? `?scan=${encodeURIComponent(label)}` : '';
        const data = await apiFetch<ScansResponse>(
          `/api/analytics/o25-scans${query}`
        );
        setResponse(data);
        if (silent) setError(null);
      } catch (err) {
        // A background poll must not replace a working table with an error.
        if (!silent) {
          setError(
            err instanceof Error ? err.message : 'Could not load saved scans.'
          );
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    void load();
  }, [load]);

  // The server settles saved scan rows from the archive in the background, so
  // re-read the file while this page is open instead of showing stale Pending.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const refresh = () =>
      void load(selectedLabelRef.current ?? undefined, { silent: true });
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, 60_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [load]);

  const fixturesById = useMemo(
    () => new Map(fixtures.map((fixture) => [fixture.id, fixture])),
    [fixtures]
  );
  const selectedIds = useMemo(
    () => new Set(selectedLegs.map((leg) => `${leg.fixtureId}:${leg.marketId}`)),
    [selectedLegs]
  );

  const scan = response?.selected ?? null;
  const criteria = scan?.criteria;

  return (
    <section id="o25-qualifiers" className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            Over 2.5 Goals qualifiers
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            Cached scanner results over the archived slates, not live prices.
            Re-run{' '}
            <code className="rounded bg-slate-100 px-1 py-0.5 text-xs">
              npm run o25:backfill
            </code>{' '}
            to refresh.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load(response?.selectedLabel ?? undefined)}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Refresh
        </button>
      </div>

      {loading && <LoadingState label="Loading saved scans" />}

      {!loading && error && (
        <ErrorState
          title="Could not load scanner results"
          description={error}
          onRetry={() => void load(response?.selectedLabel ?? undefined)}
        />
      )}

      {!loading && !error && !scan && (
        <EmptyState
          title="No scans saved yet"
          description="Run npm run o25:scan from the project folder, then refresh this page."
          action={
            <button
              type="button"
              onClick={() => void load()}
              className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 transition-colors cursor-pointer"
            >
              Check again
            </button>
          }
        />
      )}

      {!loading && !error && scan && (
        <>
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-4">
            <label htmlFor="o25-scan-picker" className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Scan
            </label>
            <select
              id="o25-scan-picker"
              value={response?.selectedLabel ?? ''}
              onChange={(event) => void load(event.target.value)}
              className="min-w-0 max-w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-800"
            >
              {(response?.available ?? []).map((entry) => (
                <option key={entry.label} value={entry.label}>
                  {entry.isBackfill
                    ? 'Cached backfill · all archived slates'
                    : entry.dateFrom ?? entry.label}
                  {!entry.isBackfill &&
                    entry.dateTo &&
                    entry.dateTo !== entry.dateFrom &&
                    ` .. ${entry.dateTo}`}{' '}
                  — {entry.qualifying} qualifiers
                </option>
              ))}
            </select>
            {criteria && (
              <div className="ml-auto flex flex-wrap items-center gap-2 text-xs">
                {response?.selectedLabel === 'backfill' && (
                  <span className="rounded-full bg-emerald-100 px-2.5 py-1 font-semibold text-emerald-800">
                    Cached backfill
                  </span>
                )}
                <span className="rounded-full bg-slate-100 px-2.5 py-1 font-semibold text-slate-700">
                  Over 2.5
                </span>
                <span className="rounded-full bg-slate-100 px-2.5 py-1 font-semibold text-slate-700">
                  odds ≥ {criteria.minOdds.toFixed(2)}
                </span>
                <span className="rounded-full bg-slate-100 px-2.5 py-1 font-semibold text-slate-700">
                  model P ≥ {(criteria.minPModel * 100).toFixed(1)}%
                </span>
                <span className="text-slate-500">
                  {scan.summary.qualifying} of {scan.summary.o25MarketsChecked} markets ·{' '}
                  {new Date(scan.generatedAt).toLocaleString()}
                </span>
              </div>
            )}
          </div>

          {scan.backtest && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="font-semibold">
                  Backtest · flat 1u · {scan.backtest.scope}
                </span>
                <span>
                  {scan.backtest.settled} settled · {scan.backtest.wins}W /{' '}
                  {scan.backtest.losses}L / {scan.backtest.voids}V
                </span>
                <span>
                  Hit <strong>{fmtPercent(scan.backtest.hitRate)}</strong>
                </span>
                <span>
                  Net <strong>{fmtUnits(scan.backtest.netPnl)}</strong>
                </span>
                <span>
                  ROI <strong>{fmtPercent(scan.backtest.roi)}</strong>
                </span>
                <span>{scan.backtest.pending} pending</span>
              </div>
              {scan.backtest.settled === 0 && (
                <p className="mt-1 text-xs text-emerald-800">
                  No prematch-priced qualifier in this scan has a settled result
                  yet.
                </p>
              )}
            </div>
          )}

          {scan.rows.length > 0 ? (
            <RowTable
              rows={scan.rows}
              fixturesById={fixturesById}
              selectedIds={selectedIds}
              onToggleMarket={onToggleMarket}
              onOpenDate={onOpenDate}
            />
          ) : (
            <EmptyState
              title="No matches qualify in this scan"
              description="The closest Over 2.5 markets with odds at or above the floor are listed below."
              action={
                <button
                  type="button"
                  onClick={onGoToSlate}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  Open matchday slate
                </button>
              }
            />
          )}

          {scan.nearMisses.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold text-slate-700">
                Closest markets below the probability floor
              </h3>
              <RowTable
                rows={scan.nearMisses}
                fixturesById={fixturesById}
                selectedIds={selectedIds}
                onToggleMarket={onToggleMarket}
                onOpenDate={onOpenDate}
              />
            </div>
          )}
        </>
      )}
    </section>
  );
}
