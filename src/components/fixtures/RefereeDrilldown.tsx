import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { RefereeHistoryDetail } from '../../types/referee.ts';
import { apiFetch } from '../../utils/api.ts';
import {
  makeSortHandler,
  sortRows,
  type SortState,
} from '../../utils/tableSort.ts';
import { MIN_REFEREE_SAMPLE } from '../../utils/refereeRules.ts';
import { SortableTh } from '../SortableTh.tsx';

interface RefereeDrilldownProps {
  name: string;
  /** Matches behind the aggregate, when the slate already shipped a summary. */
  matches?: number | null;
  cardsPerMatch?: number | null;
  expectedCards?: number | null;
  /** Longer explanation, shown on the detail surface only. */
  note?: string;
  compact?: boolean;
}

/**
 * The referee's name plus an on-demand record of every archived match he took.
 * Averages are withheld below the shared sample floor; the match list is not,
 * because a single match is still evidence of who officiated.
 */
export function RefereeDrilldown({
  name,
  matches = null,
  cardsPerMatch = null,
  expectedCards = null,
  note,
  compact = false,
}: RefereeDrilldownProps) {
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<RefereeHistoryDetail | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestRef = useRef(0);
  const [matchSort, setMatchSort] = useState<SortState>({
    key: null,
    direction: 'asc',
  });
  const onMatchSort = makeSortHandler(setMatchSort);

  // A different match means a different referee: never show the previous
  // record while the new one loads.
  useEffect(() => {
    requestRef.current += 1;
    setOpen(false);
    setDetail(null);
    setError(null);
    setIsLoading(false);
  }, [name]);

  const showAverages =
    matches !== null &&
    matches >= MIN_REFEREE_SAMPLE &&
    cardsPerMatch !== null;

  const toggle = async () => {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    if (detail?.name === name) return;

    const requestId = ++requestRef.current;
    setIsLoading(true);
    setError(null);
    try {
      const result = await apiFetch<RefereeHistoryDetail>(
        '/api/fixtures/referees/detail',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name }),
        }
      );
      if (requestId !== requestRef.current) return;
      setDetail(result);
    } catch (caught) {
      if (requestId !== requestRef.current) return;
      setError(
        caught instanceof Error
          ? caught.message
          : 'Could not load the referee history.'
      );
    } finally {
      if (requestId === requestRef.current) setIsLoading(false);
    }
  };

  const sortedFixtures = detail
    ? sortRows([...detail.fixtures], matchSort, {
        date: (record) => record.dateIso,
        competition: (record) => record.competition,
        match: (record) => `${record.homeTeam} ${record.awayTeam}`,
        score: (record) => record.score ?? '',
        cards: (record) => record.cards,
      })
    : [];

  return (
    <div className="min-w-0 flex-1 space-y-1">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-left transition-colors hover:border-emerald-300 hover:bg-emerald-50/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
        title="Show every archived match taken by this referee"
      >
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-semibold text-slate-900 underline decoration-dotted underline-offset-2">
            {name}
          </span>
          {matches !== null && (
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              {matches} match{matches === 1 ? '' : 'es'}
            </span>
          )}
          {showAverages && (
            <>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                Cards / game {cardsPerMatch.toFixed(1)}
              </span>
              {expectedCards !== null && (
                <span className="font-mono text-xs text-slate-500 tabular-nums">
                  Expected cards {expectedCards.toFixed(1)}
                </span>
              )}
            </>
          )}
        </span>
        <span className="shrink-0 text-slate-500" aria-hidden="true">
          {open ? (
            <ChevronUp className="h-4 w-4" />
          ) : (
            <ChevronDown className="h-4 w-4" />
          )}
        </span>
      </button>

      {note && !compact && (
        <p className="text-xs leading-relaxed text-slate-500">{note}</p>
      )}

      {open && (
        <div className="rounded-lg border border-slate-300 bg-white p-3 shadow-sm">
          {isLoading ? (
            <p className="text-xs text-slate-500">Loading referee history…</p>
          ) : error ? (
            <p role="alert" className="text-xs text-amber-800">
              {error}
            </p>
          ) : !detail || detail.fixtures.length === 0 ? (
            <p className="text-xs text-slate-500">
              No archived matches for this referee yet. The collection job fills
              this in as matchdays are processed.
            </p>
          ) : (
            <>
              <p className="mb-1.5 font-mono text-xs text-slate-600 tabular-nums">
                {detail.matches} match(es) ·{' '}
                {detail.cardsPerMatch === null
                  ? 'no card average'
                  : `${detail.cardsPerMatch.toFixed(2)} cards/match`}
              </p>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <caption className="sr-only">
                    Every archived match taken by {detail.name}
                  </caption>
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <SortableTh
                        label="Date"
                        columnKey="date"
                        sort={matchSort}
                        onSort={onMatchSort}
                        className="py-1 pr-3 font-medium"
                      />
                      <SortableTh
                        label="Competition"
                        columnKey="competition"
                        sort={matchSort}
                        onSort={onMatchSort}
                        className="py-1 pr-3 font-medium"
                      />
                      <SortableTh
                        label="Match"
                        columnKey="match"
                        sort={matchSort}
                        onSort={onMatchSort}
                        className="py-1 pr-3 font-medium"
                      />
                      <SortableTh
                        label="Score"
                        columnKey="score"
                        sort={matchSort}
                        onSort={onMatchSort}
                        align="right"
                        className="py-1 pr-3 font-medium"
                      />
                      <SortableTh
                        label="Cards"
                        columnKey="cards"
                        sort={matchSort}
                        onSort={onMatchSort}
                        defaultDirection="desc"
                        align="right"
                        className="py-1 font-medium"
                      />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/80">
                    {sortedFixtures.map((record) => (
                      <tr key={record.fixtureId} className="text-slate-700">
                        <td className="py-1 pr-3 font-mono tabular-nums">{record.dateIso}</td>
                        <td className="py-1 pr-3">{record.competition}</td>
                        <td className="py-1 pr-3">
                          {record.homeTeam} v {record.awayTeam}
                        </td>
                        <td className="py-1 pr-3 text-right font-mono tabular-nums">{record.score ?? '—'}</td>
                        <td className="py-1 text-right font-mono tabular-nums">
                          {record.yellow}Y · {record.red}R
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
