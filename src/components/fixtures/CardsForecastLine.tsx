import { useMemo, useState } from 'react';
import type { CardsForecast, CardsForecastSource } from '../../types/cards.ts';
import { fmtPercent } from '../../utils/format.ts';
import { cardsThresholdLabel } from '../../utils/plainCopy.ts';
import {
  makeSortHandler,
  sortRows,
  type SortState,
} from '../../utils/tableSort.ts';
import { SortableTh } from '../SortableTh.tsx';

/**
 * The card-market base rate for one match: expected cards and the over/under
 * probability at each standard line. Source and sample size travel with the
 * number so a competition baseline is never mistaken for the referee's record.
 *
 * `compact` keeps the one-line summary for dense fixture cards; the match
 * detail renders the full line matrix.
 */

const SOURCE_LABEL: Record<CardsForecastSource, string> = {
  referee: 'Referee history',
  teams: 'Team history',
  competition: 'Competition history',
  global: 'Archive average',
};

const SOURCE_TITLE: Record<CardsForecastSource, string> = {
  referee:
    'The card rate of this match’s referee, blended with the competition rate and adjusted for both teams.',
  teams:
    'Card rates for these two teams from the archive or the provider’s season statistics.',
  competition:
    'The card rate of this competition, adjusted for the referee and both teams.',
  global:
    'No referee, competition or team card history for this match yet, so every such match shows the same archive average.',
};

function SourceBadge({ forecast }: { forecast: CardsForecast }) {
  return (
    <span
      className="whitespace-nowrap rounded border border-amber-200 bg-white/70 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800"
      title={SOURCE_TITLE[forecast.source]}
    >
      {SOURCE_LABEL[forecast.source]} · {forecast.sampleSize} matches
    </span>
  );
}

export function CardsForecastLine({
  forecast,
  className = '',
  compact = false,
}: {
  forecast: CardsForecast;
  className?: string;
  /** One-line summary for dense cards; the default is the full matrix. */
  compact?: boolean;
}) {
  const [sort, setSort] = useState<SortState>({ key: null, direction: 'asc' });
  const onSort = makeSortHandler(setSort);
  const sortedLines = useMemo(
    () =>
      sortRows([...forecast.lines], sort, {
        line: (line) => line.line,
        over: (line) => line.over,
        under: (line) => line.under,
      }),
    [forecast.lines, sort]
  );

  if (compact) {
    // A shared archive average is identical on every card, and an unvalidated
    // model has not earned a match-specific claim: both stay in the brief,
    // where the provenance note is visible.
    if (forecast.source === 'global' || forecast.validated !== true) return null;
    return (
      <div
        className={`rounded-lg border border-amber-200 bg-amber-50/70 px-2.5 py-1.5 ${className}`}
        title={forecast.note}
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <span className="font-semibold text-amber-900">Cards</span>
          <span className="font-mono font-semibold tabular-nums text-slate-800">
            about {forecast.expectedCards.toFixed(1)} expected
          </span>
          {/* The compact card keeps only the main line: four near-identical
              lines from one shared average read as fake precision. The full
              matrix lives in the match brief. */}
          {forecast.lines.slice(0, 1).map((line) => (
            <span
              key={line.line}
              className="font-mono tabular-nums text-slate-600"
              title={`${fmtPercent(line.under * 100, 0)} chance of ${
                line.line
              } or fewer cards`}
            >
              {cardsThresholdLabel(line.line)}: {fmtPercent(line.over * 100, 0)}
            </span>
          ))}
          <span className="ml-auto">
            <SourceBadge forecast={forecast} />
          </span>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`overflow-hidden rounded-lg border border-amber-200 bg-white ${className}`}
      title={forecast.note}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50/70 px-3 py-2">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs">
          <span className="font-semibold uppercase tracking-wide text-amber-900">
            Cards
          </span>
          <span className="font-mono font-semibold tabular-nums text-slate-800">
            about {forecast.expectedCards.toFixed(1)} expected
          </span>
          {forecast.rangeLow !== undefined &&
            forecast.rangeHigh !== undefined && (
              <span className="text-slate-500">
                usually {forecast.rangeLow}–{forecast.rangeHigh}
              </span>
            )}
        </div>
        <span className="flex flex-wrap items-center gap-1.5">
          {forecast.validated !== true && (
            <span
              className="whitespace-nowrap rounded border border-slate-300 bg-white/70 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600"
              title="The model has not beaten a constant average on a holdout yet, so treat these lines as context, not a match forecast."
            >
              Not yet validated
            </span>
          )}
          <SourceBadge forecast={forecast} />
        </span>
      </div>

      {forecast.lines.length === 0 ? (
        <p className="px-3 py-2 text-xs text-slate-500">
          No standard card lines are available for this match.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <caption className="sr-only">
              Card-market over and under probabilities at each standard line
            </caption>
            <thead className="bg-slate-50 text-slate-500">
              <tr className="border-b border-slate-200">
                <SortableTh
                  label="Line"
                  columnKey="line"
                  sort={sort}
                  onSort={onSort}
                  defaultDirection="asc"
                  align="right"
                  className="px-3 py-2 font-medium"
                />
                <SortableTh
                  label="Over"
                  columnKey="over"
                  sort={sort}
                  onSort={onSort}
                  defaultDirection="desc"
                  align="right"
                  className="px-3 py-2 font-medium"
                />
                <SortableTh
                  label="Under"
                  columnKey="under"
                  sort={sort}
                  onSort={onSort}
                  defaultDirection="desc"
                  align="right"
                  className="px-3 py-2 font-medium"
                />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sortedLines.map((line) => (
                <tr key={line.line}>
                  <td className="px-3 py-1.5 text-right font-mono font-semibold tabular-nums text-slate-800">
                    {line.line.toFixed(1)}
                  </td>
                  <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-700">
                    {fmtPercent(line.over * 100, 0)}
                  </td>
                  <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-700">
                    {fmtPercent(line.under * 100, 0)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="border-t border-amber-100 bg-amber-50/40 px-3 py-2 text-[11px] leading-relaxed text-slate-600">
        {forecast.note}
      </p>
    </div>
  );
}
