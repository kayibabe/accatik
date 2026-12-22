import { useMemo, useState } from 'react';
import type { Fixture } from '../../types/fixtures.ts';
import type { ScoredPickRow } from '../../utils/slateDesk.ts';
import { scoreLabel } from '../../utils/slateDesk.ts';
import { fmtFixed } from '../../utils/format.ts';
import { ODDS_FORMAT_HEADER, formatOddsValue } from '../../utils/oddsFormat.ts';
import {
  SORT_ASC,
  SORT_DESC,
  sortRows,
  type SortAccessors,
  type SortState,
} from '../../utils/tableSort.ts';
import { InfoHint } from '../ui/DataCard.tsx';
import {
  RecordField,
  RecordList,
  RecordRow,
  RecordSortControl,
  type RecordSortChoice,
} from '../ui/RecordList.tsx';
import { useOddsFormat } from '../ui/OddsFormat.tsx';
import { EmptyState } from '../ui/States.tsx';
import { SettlementLabel } from '../SettlementLabel.tsx';
import { FixtureStateBadge, kickoffLabel } from './deskShared.tsx';

/**
 * The matchday register: one row per fixture with the model's strongest pick.
 *
 * Shared by the dashboard (a short preview) and the Fixtures page (the full
 * register), so the same fixture always reads the same in both places.
 */

interface RegisterRow {
  fixture: Fixture;
  pick: ScoredPickRow | null;
}

interface FixtureRegisterTableProps {
  fixtures: Fixture[];
  bestPicks: Map<string, ScoredPickRow>;
  caption: string;
  /** Opens the full match-detail stack for one fixture. */
  onOpenFixture?: (fixture: Fixture) => void;
}

const REGISTER_ACCESSORS: SortAccessors<RegisterRow> = {
  kickoff: ({ fixture }) => fixture.kickoffTimestamp ?? null,
  fixture: ({ fixture }) => `${fixture.homeTeam} ${fixture.awayTeam}`,
  pick: ({ pick }) => pick?.edgePts ?? null,
  odds: ({ pick }) => pick?.odds ?? null,
  league: ({ fixture }) => `${fixture.country} ${fixture.competition}`,
};

const REGISTER_SORT_CHOICES: ReadonlyArray<RecordSortChoice> = [
  { key: 'default', label: 'Slate order', defaultDirection: SORT_ASC },
  { key: 'kickoff', label: 'Kick-off', defaultDirection: SORT_ASC },
  { key: 'fixture', label: 'Fixture', defaultDirection: SORT_ASC },
  { key: 'pick', label: 'Model pick edge', defaultDirection: SORT_DESC },
  { key: 'odds', label: 'Odds', defaultDirection: SORT_DESC },
  { key: 'league', label: 'League', defaultDirection: SORT_ASC },
];

function registerRows(
  fixtures: Fixture[],
  bestPicks: Map<string, ScoredPickRow>
): RegisterRow[] {
  return [...fixtures]
    .sort(
      (a, b) =>
        (a.kickoffTimestamp ?? Number.MAX_SAFE_INTEGER) -
        (b.kickoffTimestamp ?? Number.MAX_SAFE_INTEGER)
    )
    .map((fixture) => ({ fixture, pick: bestPicks.get(fixture.id) ?? null }));
}

function edgeTone(edgePts: number | null | undefined): string {
  if (edgePts === null || edgePts === undefined) return 'text-slate-500';
  if (edgePts > 0) return 'text-emerald-700';
  if (edgePts < 0) return 'text-red-600';
  return 'text-slate-600';
}

export function FixtureRegisterTable({
  fixtures,
  bestPicks,
  caption,
  onOpenFixture,
}: FixtureRegisterTableProps) {
  const format = useOddsFormat();
  // The shared slate sort already ordered the rows before they reached this
  // table; a header click is a local refinement on top of that order.
  const [sort, setSort] = useState<SortState>({
    key: null,
    direction: SORT_ASC,
  });
  const rows = useMemo(
    () => registerRows(fixtures, bestPicks),
    [fixtures, bestPicks]
  );
  const sortedRows = useMemo(
    () => sortRows(rows, sort, REGISTER_ACCESSORS),
    [rows, sort]
  );

  if (rows.length === 0) {
    return (
      <EmptyState
        title="No fixtures match these filters"
        description="Clear the shared slate filters, or loosen the league, status or search scope, to see fixtures."
      />
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex justify-end px-1">
        <RecordSortControl
          value={sort.key ?? 'default'}
          direction={sort.direction}
          choices={REGISTER_SORT_CHOICES}
          onChange={(key, direction) =>
            setSort({ key: key === 'default' ? null : key, direction })
          }
        />
      </div>

      <RecordList ariaLabel={caption}>
        {sortedRows.map(({ fixture, pick }) => {
          const fixtureLabel = `${fixture.homeTeam} v ${fixture.awayTeam}`;
          const score = scoreLabel(fixture);
          const oddsTitle = pick
            ? `${
                pick.bookmaker ? `${pick.bookmaker} · ` : ''
              }Snapshot price, not live`
            : undefined;
          return (
            <RecordRow key={fixture.id} data-fixture-row>
              <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                    <span className="whitespace-nowrap font-mono tabular-nums text-slate-600">
                      {kickoffLabel(fixture.kickoffTime)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {fixture.country} · {fixture.competition}
                    </span>
                    {score && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="whitespace-nowrap font-mono tabular-nums text-slate-700">
                          {score}
                        </span>
                      </>
                    )}
                  </div>
                  {onOpenFixture ? (
                    <button
                      type="button"
                      onClick={() => onOpenFixture(fixture)}
                      title="Open match detail"
                      className="mt-0.5 block break-words text-left text-sm font-semibold text-slate-900 underline-offset-2 hover:text-emerald-800 hover:underline cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
                    >
                      {fixtureLabel}
                    </button>
                  ) : (
                    <p className="mt-0.5 break-words text-sm font-semibold text-slate-900">
                      {fixtureLabel}
                    </p>
                  )}
                  {(fixture.venue || fixture.referee) && (
                    <p className="mt-0.5 break-words text-xs text-slate-500">
                      {[
                        fixture.venue,
                        fixture.referee ? `Referee: ${fixture.referee}` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  )}
                </div>
                <FixtureStateBadge fixture={fixture} />
              </div>

              <dl className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-2 md:grid-cols-[minmax(0,1fr)_7.5rem_6rem]">
                <RecordField
                  label="Model pick"
                  className="col-span-2 md:col-span-1"
                >
                  {pick ? (
                    <div className="min-w-0">
                      <p className="break-words font-medium text-slate-800">
                        {pick.selectionLabel}
                        <span className="ml-1.5 inline-flex flex-wrap items-center gap-x-1 text-xs font-normal text-slate-500">
                          ({pick.family}
                          {' · '}
                          <SettlementLabel status={pick.result} past />)
                        </span>
                      </p>
                    </div>
                  ) : (
                    <span className="text-xs text-slate-500">
                      No model pick
                    </span>
                  )}
                </RecordField>
                <RecordField
                  label={
                    <>
                      {ODDS_FORMAT_HEADER[format]}{' '}
                      <InfoHint infoKey="archivedOdds" />
                    </>
                  }
                  align="right"
                >
                  <span
                    className="font-mono text-xs tabular-nums text-slate-700"
                    title={oddsTitle}
                  >
                    {pick ? formatOddsValue(pick.odds, format) : '—'}
                  </span>
                </RecordField>
                <RecordField
                  label={
                    <>
                      Edge (pp) <InfoHint infoKey="edgePp" />
                    </>
                  }
                  align="right"
                >
                  <span
                    className={`font-mono text-xs font-semibold tabular-nums ${edgeTone(
                      pick?.edgePts
                    )}`}
                  >
                    {pick?.edgePts !== null && pick?.edgePts !== undefined
                      ? fmtFixed(pick.edgePts, 1, { sign: true })
                      : '—'}
                  </span>
                </RecordField>
              </dl>
            </RecordRow>
          );
        })}
      </RecordList>
    </div>
  );
}
