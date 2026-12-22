import { useMemo, useState } from 'react';
import { TrendingDown, TrendingUp } from 'lucide-react';
import type { FamilyRecord, ModelRecord } from '../../utils/slateDesk.ts';
import {
  fmtCount,
  fmtFixed,
  fmtPercent,
} from '../../utils/format.ts';
import {
  SORT_ASC,
  SORT_DESC,
  sortRows,
  type SortAccessors,
  type SortState,
} from '../../utils/tableSort.ts';
import {
  RecordField,
  RecordList,
  RecordRow,
  RecordSortControl,
  type RecordSortChoice,
} from '../ui/RecordList.tsx';
import { DeskPanel, RateValue, RoiValue } from '../slate/deskShared.tsx';

interface ModelPerformancePanelProps {
  familyRecords: FamilyRecord[];
  modelRecord: ModelRecord;
  loading?: boolean;
}

const MODEL_SORT_ACCESSORS: SortAccessors<FamilyRecord> = {
  label: (record) => record.label,
  hitRate: (record) => record.hitRate,
  implied: (record) => record.avgProbability,
  gap: (record) => record.calibrationGapPts,
  record: (record) => record.wins,
  roi: (record) => record.roi,
};

const MODEL_SORT_CHOICES: ReadonlyArray<RecordSortChoice> = [
  { key: 'default', label: 'Default order' },
  { key: 'roi', label: 'ROI', defaultDirection: SORT_DESC },
  { key: 'hitRate', label: 'Hit rate', defaultDirection: SORT_DESC },
  { key: 'implied', label: 'Implied probability', defaultDirection: SORT_DESC },
  { key: 'gap', label: 'Calibration gap', defaultDirection: SORT_DESC },
  { key: 'record', label: 'Won', defaultDirection: SORT_DESC },
  { key: 'label', label: 'Market name', defaultDirection: SORT_ASC },
];

/** Settled model record by market: hit rate, calibration gap and ROI. */
export function ModelPerformancePanel({
  familyRecords,
  modelRecord,
  loading = false,
}: ModelPerformancePanelProps) {
  const [sort, setSort] = useState<SortState>({
    key: null,
    direction: SORT_DESC,
  });
  const sortedRecords = useMemo(
    () => sortRows(familyRecords, sort, MODEL_SORT_ACCESSORS),
    [familyRecords, sort]
  );

  return (
    <DeskPanel
      title="Model performance"
      subtitle="Hit rate and ROI by market"
      actions={
        familyRecords.length > 1 ? (
          <RecordSortControl
            value={sort.key ?? 'default'}
            direction={sort.direction}
            choices={MODEL_SORT_CHOICES}
            onChange={(key, direction) =>
              setSort({
                key: key === 'default' ? null : key,
                direction,
              })
            }
          />
        ) : undefined
      }
    >
      {sortedRecords.length === 0 ? (
        <p className="rounded-xl border border-slate-200 bg-white px-4 py-5 text-sm text-slate-500">
          {loading
            ? 'Reading settled picks…'
            : 'No settled model picks yet.'}
        </p>
      ) : (
        <RecordList ariaLabel="Model performance by market: hit rate, record and ROI">
          {sortedRecords.map((record) => (
            <RecordRow key={record.marketType} data-family-row>
              <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                <p className="min-w-0 break-words font-semibold text-slate-800">
                  {record.label}
                </p>
                <span className="flex shrink-0 items-center gap-1 text-xs tabular-nums text-slate-500">
                  {record.netPnl >= 0 ? (
                    <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <TrendingDown className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <RoiValue value={record.roi} />
                  <span>ROI</span>
                </span>
              </div>
              <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
                <RecordField label="Hit rate">
                  <span className="flex items-center gap-2">
                    <span
                      className="h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-slate-100"
                      aria-hidden="true"
                    >
                      <span
                        className="block h-full rounded-full bg-emerald-600"
                        style={{
                          width: `${Math.max(
                            0,
                            Math.min(100, record.hitRate ?? 0)
                          )}%`,
                        }}
                      />
                    </span>
                    <span className="text-xs tabular-nums text-slate-700">
                      {fmtPercent(record.hitRate, 1)}
                    </span>
                  </span>
                </RecordField>
                <RecordField
                  label={
                    <span
                      title="Average implied probability of the prices taken, margin-adjusted where the book published a complete price group"
                    >
                      Implied
                    </span>
                  }
                >
                  <span className="text-xs tabular-nums text-slate-600">
                    {fmtPercent(record.avgProbability, 1)}
                  </span>
                </RecordField>
                <RecordField
                  label={
                    <span title="Hit rate minus implied probability, in percentage points: negative means the market won less often than its prices implied">
                      Gap
                    </span>
                  }
                >
                  <span
                    className={`text-xs font-semibold tabular-nums ${
                      record.calibrationGapPts === null
                        ? 'text-slate-500'
                        : record.calibrationGapPts < 0
                          ? 'text-red-600'
                          : 'text-emerald-700'
                    }`}
                  >
                    {fmtFixed(record.calibrationGapPts, 1, {
                      sign: true,
                      suffix: ' pp',
                    })}
                  </span>
                </RecordField>
                <RecordField label="Won">
                  <span className="text-xs tabular-nums text-slate-600">
                    {fmtCount(record.wins)}/
                    {fmtCount(record.wins + record.losses)}
                  </span>
                </RecordField>
              </dl>
            </RecordRow>
          ))}
        </RecordList>
      )}
      {familyRecords.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs">
          <span className="font-semibold uppercase tracking-wide text-slate-500">
            All markets
          </span>
          <span className="flex items-center gap-3">
            <span className="text-slate-600">
              <RateValue value={modelRecord.hitRate} /> hit
            </span>
            <span className="flex items-center gap-1 text-slate-600">
              <RoiValue value={modelRecord.roi} /> roi
            </span>
          </span>
        </div>
      )}
    </DeskPanel>
  );
}
