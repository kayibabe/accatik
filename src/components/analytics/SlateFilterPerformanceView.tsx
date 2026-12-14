import { useEffect, useMemo, useState } from 'react';
import type {
  DataTableColumn,
} from '../ui/DataTable.tsx';
import { DataTable } from '../ui/DataTable.tsx';
import { EmptyState, LoadingState } from '../ui/States.tsx';
import type {
  SlateFilterAngleRow,
  SlateFilterPerformanceResponse,
  SlateFilterSelectionRow,
} from '../../types/analytics.ts';
import { apiFetch } from '../../utils/api.ts';
import {
  fmtCount,
  fmtOdds,
  fmtPercent,
  fmtSignedPercent,
  fmtUnits,
} from '../../utils/format.ts';
import { pnlTone } from '../../utils/uiTone.ts';
import { STRATEGY_LABELS } from '../../utils/strategy.ts';

interface SlateFilterPerformanceViewProps {
  refreshKey: number;
}

function angleColumns(): ReadonlyArray<DataTableColumn<SlateFilterAngleRow>> {
  return [
    {
      key: 'threshold',
      header: 'Win-prob floor',
      cell: (row) => `≥${row.threshold}%`,
      sortValue: (row) => row.threshold,
      defaultSortDirection: 'asc',
      priority: 'primary',
    },
    {
      key: 'strategy',
      header: 'Strategy',
      cell: (row) => STRATEGY_LABELS[row.strategy],
      sortValue: (row) => STRATEGY_LABELS[row.strategy],
      priority: 'primary',
    },
    {
      key: 'fixtures',
      header: 'Fixtures',
      cell: (row) => fmtCount(row.fixtures),
      sortValue: (row) => row.fixtures,
      defaultSortDirection: 'desc',
      align: 'right',
      priority: 'secondary',
    },
    {
      key: 'settled',
      header: 'Picks',
      cell: (row) => fmtCount(row.settled),
      sortValue: (row) => row.settled,
      defaultSortDirection: 'desc',
      align: 'right',
      priority: 'secondary',
    },
    {
      key: 'record',
      header: 'W-L',
      cell: (row) => `${fmtCount(row.wins)}-${fmtCount(row.losses)}`,
      sortValue: (row) => row.wins - row.losses,
      align: 'right',
      priority: 'tertiary',
    },
    {
      key: 'hitRate',
      header: 'Hit rate',
      cell: (row) => fmtPercent(row.hitRate),
      sortValue: (row) => row.hitRate,
      defaultSortDirection: 'desc',
      align: 'right',
      priority: 'primary',
    },
    {
      key: 'anglePicksAtThreshold',
      header: 'Angle clears floor',
      cell: (row) =>
        `${fmtCount(row.anglePicksAtThreshold)} / ${fmtCount(row.settled)} (${fmtPercent(
          row.settled > 0
            ? (row.anglePicksAtThreshold / row.settled) * 100
            : null
        )})`,
      sortValue: (row) =>
        row.settled > 0
          ? (row.anglePicksAtThreshold / row.settled) * 100
          : null,
      defaultSortDirection: 'desc',
      align: 'right',
      priority: 'tertiary',
    },
    {
      key: 'avgAngleProbability',
      header: 'Avg angle fair prob',
      cell: (row) => fmtPercent(row.avgAngleProbability),
      sortValue: (row) => row.avgAngleProbability,
      defaultSortDirection: 'desc',
      align: 'right',
      priority: 'tertiary',
    },
    {
      key: 'netPnl',
      header: 'Net P&L',
      cell: (row) => (
        <span className={pnlTone(row.netPnl)}>{fmtUnits(row.netPnl)}</span>
      ),
      sortValue: (row) => row.netPnl,
      defaultSortDirection: 'desc',
      align: 'right',
      priority: 'primary',
    },
    {
      key: 'roi',
      header: 'ROI',
      cell: (row) => (
        <span className={pnlTone(row.roi)}>{fmtSignedPercent(row.roi)}</span>
      ),
      sortValue: (row) => row.roi,
      defaultSortDirection: 'desc',
      align: 'right',
      priority: 'primary',
    },
  ];
}

function selectionColumns(): ReadonlyArray<
  DataTableColumn<SlateFilterSelectionRow>
> {
  return [
    {
      key: 'threshold',
      header: 'Win-prob floor',
      cell: (row) => `≥${row.threshold}%`,
      sortValue: (row) => row.threshold,
      defaultSortDirection: 'asc',
      priority: 'primary',
    },
    {
      key: 'label',
      header: 'Market selection',
      cell: (row) => row.label,
      sortValue: (row) => row.label,
      priority: 'primary',
    },
    {
      key: 'marketType',
      header: 'Market',
      cell: (row) => row.marketType,
      sortValue: (row) => row.marketType,
      priority: 'secondary',
    },
    {
      key: 'settled',
      header: 'Picks',
      cell: (row) => fmtCount(row.settled),
      sortValue: (row) => row.settled,
      defaultSortDirection: 'desc',
      align: 'right',
      priority: 'secondary',
    },
    {
      key: 'record',
      header: 'W-L',
      cell: (row) => `${fmtCount(row.wins)}-${fmtCount(row.losses)}`,
      sortValue: (row) => row.wins - row.losses,
      align: 'right',
      priority: 'tertiary',
    },
    {
      key: 'voids',
      header: 'Voids',
      cell: (row) => fmtCount(row.voids),
      sortValue: (row) => row.voids,
      defaultSortDirection: 'desc',
      align: 'right',
      priority: 'tertiary',
    },
    {
      key: 'hitRate',
      header: 'Hit rate',
      cell: (row) => fmtPercent(row.hitRate),
      sortValue: (row) => row.hitRate,
      defaultSortDirection: 'desc',
      align: 'right',
      priority: 'primary',
    },
    {
      key: 'avgProbability',
      header: 'Avg fair prob',
      cell: (row) => fmtPercent(row.avgProbability),
      sortValue: (row) => row.avgProbability,
      defaultSortDirection: 'desc',
      align: 'right',
      priority: 'tertiary',
    },
    {
      key: 'avgModelEdge',
      header: 'Avg model edge',
      cell: (row) => fmtSignedPercent(row.avgModelEdge),
      sortValue: (row) => row.avgModelEdge,
      defaultSortDirection: 'desc',
      align: 'right',
      priority: 'tertiary',
    },
    {
      key: 'avgOdds',
      header: 'Avg odds',
      cell: (row) => fmtOdds(row.avgOdds),
      sortValue: (row) => row.avgOdds,
      defaultSortDirection: 'desc',
      align: 'right',
      priority: 'tertiary',
    },
    {
      key: 'netPnl',
      header: 'Net P&L',
      cell: (row) => (
        <span className={pnlTone(row.netPnl)}>{fmtUnits(row.netPnl)}</span>
      ),
      sortValue: (row) => row.netPnl,
      defaultSortDirection: 'desc',
      align: 'right',
      priority: 'primary',
    },
    {
      key: 'roi',
      header: 'ROI',
      cell: (row) => (
        <span className={pnlTone(row.roi)}>{fmtSignedPercent(row.roi)}</span>
      ),
      sortValue: (row) => row.roi,
      defaultSortDirection: 'desc',
      align: 'right',
      priority: 'primary',
    },
  ];
}

export function SlateFilterPerformanceView({
  refreshKey,
}: SlateFilterPerformanceViewProps) {
  const [data, setData] = useState<SlateFilterPerformanceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    void apiFetch<SlateFilterPerformanceResponse>(
      '/api/analytics/slate-filters',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force: refreshKey > 0 }),
      }
    )
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : 'Could not load slate-filter performance.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  const angleCols = useMemo(() => angleColumns(), []);
  const selectionCols = useMemo(() => selectionColumns(), []);

  if (loading && !data) {
    return <LoadingState label="Replaying Match Slate filters…" count={4} />;
  }
  if (!data) {
    return (
      <EmptyState
        title="Could not load Match Slate filter results"
        description={error ?? 'Try refreshing the analytics archive.'}
      />
    );
  }

  return (
    <section
      id="slate-filters"
      aria-label="Match Slate filter performance"
      className="space-y-4"
    >
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">
          Match Slate probability filters
        </h2>
        <p className="mt-1 text-sm leading-relaxed text-slate-700">
          Replays the selected market chips at fair win-probability floors of
          70% and 80% using one flat unit per settled pick. Sample:{' '}
          {fmtCount(data.sampleFixtures)} prematch fixtures across{' '}
          {fmtCount(data.sampleDates)} matchdays
          {data.firstDateIso && data.lastDateIso
            ? ` (${data.firstDateIso} to ${data.lastDateIso})`
            : ''}
          .
        </p>
        <p className="mt-2 text-xs leading-relaxed text-amber-900">
          DNB is excluded because historical DNB prices were mislabeled as First
          Half Winner ({fmtCount(data.excludedDnbFixtures)} prematch fixtures
          affected). A fixture passes when its most probable selected market
          clears the floor; the strategy angle shown may itself be below it.
          Selection rows below are individual tile diagnostics and can overlap
          within a fixture. The later dates are descriptive, not a fresh holdout.
        </p>
        {error && (
          <p role="status" className="mt-2 text-xs text-red-700">
            Refresh warning: {error}
          </p>
        )}
      </div>

      <section aria-labelledby="slate-filter-angles-title" className="space-y-2">
        <div>
          <h3
            id="slate-filter-angles-title"
            className="text-sm font-bold uppercase tracking-wide text-slate-500"
          >
            Strategy angle · one pick per qualifying fixture
          </h3>
          <p className="mt-1 text-xs text-slate-600">
            Sort any column header. The probability floor qualifies fixtures
            from the selected pool; it does not necessarily constrain the
            strategy&apos;s chosen angle.
          </p>
        </div>
        <DataTable
          columns={angleCols}
          rows={data.angleRows}
          rowKey={(row) => row.key}
          caption="Strategy angle performance at Match Slate fair-probability floors"
          minWidth="min-w-[1040px]"
        />
      </section>

      <section aria-labelledby="slate-filter-selections-title" className="space-y-2">
        <div>
          <h3
            id="slate-filter-selections-title"
            className="text-sm font-bold uppercase tracking-wide text-slate-500"
          >
            Direct market tile performance
          </h3>
          <p className="mt-1 text-xs text-slate-600">
            Each row stakes that market only when its own fair probability
            clears the floor. Rows are sorted by settled picks initially; click
            any header to change the sort.
          </p>
        </div>
        <DataTable
          columns={selectionCols}
          rows={data.selectionRows}
          rowKey={(row) => row.key}
          caption="Individual market selection performance at Match Slate fair-probability floors"
          minWidth="min-w-[1080px]"
        />
      </section>
    </section>
  );
}
