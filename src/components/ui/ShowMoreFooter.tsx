import { fmtCount } from '../../utils/format.ts';

/** How many rows a desk list shows before the footer grows the visible slice. */
export const LIST_PAGE_SIZE = 50;

interface ShowMoreFooterProps {
  shown: number;
  total: number;
  /** Plural noun for the row kind: "matches", "fixtures", "picks". */
  noun: string;
  onShowMore: () => void;
  onShowAll: () => void;
}

/**
 * Shared pagination footer for the matchday desk lists.
 *
 * The board, the fixture register and the picks table were each carrying a
 * copy of this markup with their own page size. One component keeps the
 * counts, the labels and the "nothing left to show" behaviour identical; it
 * renders nothing once every row is visible, so a short list never grows a
 * dead bar.
 */
export function ShowMoreFooter({
  shown,
  total,
  noun,
  onShowMore,
  onShowAll,
}: ShowMoreFooterProps) {
  if (total <= shown) return null;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm">
      <span className="font-mono tabular-nums text-slate-600">
        Showing {fmtCount(shown)} of {fmtCount(total)} {noun}
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onShowMore}
          className="rounded-lg bg-emerald-700 px-3.5 py-1.5 font-semibold text-white hover:bg-emerald-800 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
        >
          Show {LIST_PAGE_SIZE} More
        </button>
        <button
          type="button"
          onClick={onShowAll}
          className="rounded-lg bg-slate-100 px-3.5 py-1.5 font-semibold text-slate-700 hover:bg-slate-200 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
        >
          Show All ({fmtCount(total)})
        </button>
      </div>
    </div>
  );
}
