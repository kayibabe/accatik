import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type {
  GoalDistributionBin,
  MatchDetailPackage,
  MatchDetailRow,
  QualifiedPick,
  RefereeIntelligence,
} from '../../types/matchDetail.ts';
import {
  makeSortHandler,
  sortRows,
  SORT_DESC,
  type SortState,
} from '../../utils/tableSort.ts';
import { isHiddenGoalSelectionKey } from '../../utils/marketSelection.ts';
import {
  isDecidedSettlement,
  tallySettlements,
} from '../../utils/accaMath.ts';
import { SettlementLabel } from '../SettlementLabel.tsx';
import { RefereeDrilldown } from './RefereeDrilldown.tsx';
import { CardsForecastLine } from './CardsForecastLine.tsx';
import { FormGuide } from './FormGuide.tsx';
import { SortableTh } from '../SortableTh.tsx';
import { InfoHint } from '../ui/DataCard.tsx';
import type { CardsForecast } from '../../types/cards.ts';

/**
 * Read-only sections for one packaged match. Every figure here comes from
 * `MatchDetailPackage`; this file only formats it.
 */

function pct(value: number | null, digits = 1): string {
  return value === null || !Number.isFinite(value)
    ? '—'
    : `${(value * 100).toFixed(digits)}%`;
}

function points(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return `${value > 0 ? '+' : ''}${value.toFixed(1)}`;
}

function price(value: number): string {
  return value.toFixed(2);
}

function formatTimestamp(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="space-y-2 border-t border-slate-200 pt-4 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
        {hint && <span className="text-xs text-slate-500">{hint}</span>}
      </div>
      {children}
    </section>
  );
}

/** One probability bar, scaled to a 0-100% track. */
function ProbabilityBar({
  value,
  tone,
  label,
}: {
  value: number | null;
  tone: 'model' | 'book';
  label: string;
}) {
  const width =
    value === null || !Number.isFinite(value)
      ? 0
      : Math.min(100, Math.max(0, value * 100));
  return (
    <span
      className="block h-1.5 overflow-hidden rounded-full bg-slate-200"
      role="img"
      aria-label={`${label} ${pct(value)}`}
    >
      <span
        className={`block h-full rounded-full ${
          tone === 'model' ? 'bg-emerald-600' : 'bg-slate-400'
        }`}
        style={{ width: `${width}%` }}
      />
    </span>
  );
}

function EdgeCell({ value }: { value: number | null }) {
  const tone =
    value === null
      ? 'text-slate-400'
      : value > 0
        ? 'text-emerald-700'
        : value < 0
          ? 'text-amber-700'
          : 'text-slate-600';
  return (
    <span className={`font-mono font-semibold tabular-nums ${tone}`}>
      {points(value)}
    </span>
  );
}

function ReadTable({
  rows,
  caption,
  showBook = false,
}: {
  rows: MatchDetailRow[];
  caption: string;
  showBook?: boolean;
}) {
  const [sort, setSort] = useState<SortState>({ key: null, direction: 'asc' });
  const onSort = makeSortHandler(setSort);
  // Quarter and integer goal lines stay archived and settled but are not
  // listed (see isListedGoalLine).
  const listedRows = useMemo(
    () => rows.filter((row) => !isHiddenGoalSelectionKey(row.selectionKey)),
    [rows]
  );
  // Only a played match has anything to score; a scheduled card stays clean.
  const showResult = listedRows.some((row) =>
    isDecidedSettlement(row.settlement)
  );
  const sortedRows = useMemo(
    () =>
      sortRows([...listedRows], sort, {
        label: (row) => row.label,
        odds: (row) => row.odds,
        model: (row) => row.pModel,
        book: (row) => row.pFair,
        edge: (row) => row.edgePts,
        bookmaker: (row) => row.bookmaker,
        result: (row) => row.settlement,
      }),
    [listedRows, sort]
  );

  if (listedRows.length === 0) return null;
  return (
    <div className="max-h-72 overflow-auto rounded-lg border border-slate-200">
      <table className="w-full table-fixed border-collapse text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <colgroup>
          <col />
          <col className="w-24" />
          <col className="w-32" />
          <col className="w-32" />
          <col className="w-24" />
          {showBook && <col className="w-28" />}
          {showResult && <col className="w-24" />}
        </colgroup>
        <thead className="sticky top-0 z-10 bg-slate-50">
          <tr className="border-b border-slate-200 text-slate-500">
            <SortableTh
              label="Selection"
              columnKey="label"
              sort={sort}
              onSort={onSort}
              className="px-3 py-2 font-medium"
            />
            <SortableTh
              label="Price"
              columnKey="odds"
              sort={sort}
              onSort={onSort}
              defaultDirection="desc"
              align="right"
              className="px-3 py-2 font-medium whitespace-nowrap"
            />
            <SortableTh
              label="Our rating"
              columnKey="model"
              sort={sort}
              onSort={onSort}
              defaultDirection="desc"
              align="right"
              className="px-3 py-2 font-medium whitespace-nowrap"
            />
            <SortableTh
              label="Market fair"
              columnKey="book"
              sort={sort}
              onSort={onSort}
              defaultDirection="desc"
              align="right"
              className="px-3 py-2 font-medium whitespace-nowrap"
            />
            <SortableTh
              label="Edge (pts)"
              columnKey="edge"
              sort={sort}
              onSort={onSort}
              defaultDirection="desc"
              align="right"
              className="px-3 py-2 font-medium whitespace-nowrap"
            />
            {showBook && (
              <SortableTh
                label="Bookmaker"
                columnKey="bookmaker"
                sort={sort}
                onSort={onSort}
                className="px-3 py-2 font-medium"
              />
            )}
            {showResult && (
              <SortableTh
                label="Result"
                columnKey="result"
                sort={sort}
                onSort={onSort}
                className="px-3 py-2 font-medium"
              />
            )}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200/80">
          {sortedRows.map((row) => (
            <tr key={row.marketId}>
              <td className="px-3 py-1.5 text-slate-800">{row.label}</td>
              <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                {price(row.odds)}
              </td>
              <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                {pct(row.pModel)}
              </td>
              <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                {pct(row.pFair)}
              </td>
              <td className="px-3 py-1.5 text-right">
                <EdgeCell value={row.edgePts} />
              </td>
              {showBook && (
                <td className="px-3 py-1.5 text-slate-600">
                  {row.bookmaker ?? '—'}
                </td>
              )}
              {showResult && (
                <td className="px-3 py-1.5">
                  <SettlementLabel status={row.settlement} past />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Total-goals pmf with the cumulative over/under read underneath.
 *
 * The bars answer "exactly how many goals?", the line answers the question a
 * bettor actually asks: "more than k.5?". They sit on separate rows because
 * they need separate scales: sharing one 0–100% axis would shrink every bar to
 * a sliver, while normalising the bars and drawing an absolute-probability line
 * over them would compare two different units in one picture.
 */
function GoalBars({ bins }: { bins: GoalDistributionBin[] }) {
  if (bins.length === 0) return null;
  const shown = bins.slice(0, 8);
  const max = Math.max(...shown.map((bin) => bin.probability), 0.01);
  const columns = `repeat(${shown.length}, minmax(0, 1fr))`;

  // Over k.5 = P(X > k) = 1 - P(X <= k). `bins` is the full pmf, so the last
  // point keeps the tail beyond the displayed bars instead of assuming zero.
  const overAt = (k: number): number => {
    const cumulative = bins[k]?.cumulative;
    if (cumulative === undefined) return 0;
    return Math.min(1, Math.max(0, 1 - cumulative));
  };

  // Over -0.5 is certain, which anchors the curves at the left edge; each
  // later point sits on the boundary between two bars.
  const overPoints = [
    '0,0',
    ...shown.map((bin, index) => {
      const x = ((index + 1) / shown.length) * 100;
      return `${x.toFixed(2)},${((1 - overAt(bin.goals)) * 100).toFixed(2)}`;
    }),
  ].join(' ');
  const underPoints = overPoints
    .split(' ')
    .map((point) => {
      const [x, y] = point.split(',');
      return `${x},${(100 - Number(y)).toFixed(2)}`;
    })
    .join(' ');

  // The line closest to a coin flip is the fair line: it is where over and
  // under would both be priced near even, so its lean is the model's read.
  const balanced = shown.reduce(
    (best, bin) =>
      Math.abs(overAt(bin.goals) - 0.5) < Math.abs(overAt(best.goals) - 0.5)
        ? bin
        : best,
    shown[0]
  );
  const balancedLine = balanced.goals + 0.5;
  const balancedOver = overAt(balanced.goals);
  const leansOver = balancedOver >= 0.5;
  const leanProbability = leansOver ? balancedOver : 1 - balancedOver;
  // The mode is taken over the whole pmf, not only the displayed bars.
  const likeliest = bins.reduce(
    (best, bin) => (bin.probability > best.probability ? bin : best),
    bins[0]
  );

  return (
    <div
      className="rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-3"
      role="group"
      aria-label="Total goals distribution with cumulative over and under lines"
    >
      <div className="grid items-end" style={{ gridTemplateColumns: columns }}>
        {shown.map((bin) => {
          const over = overAt(bin.goals);
          return (
            <div
              key={bin.goals}
              className="flex h-12 items-end px-[3px]"
              title={`${bin.goals} goals: ${pct(bin.probability)} · Over ${
                bin.goals + 0.5
              }: ${pct(over)} · Under ${bin.goals + 0.5}: ${pct(1 - over)}`}
            >
              <div
                className="w-full rounded-t bg-emerald-500/70"
                style={{
                  height: `${Math.max(2, (bin.probability / max) * 100)}%`,
                }}
              />
            </div>
          );
        })}
      </div>
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="mt-1 h-12 w-full"
        role="img"
        aria-label="Cumulative chance of over and under each goal line"
      >
        <line
          x1="0"
          y1="50"
          x2="100"
          y2="50"
          className="stroke-slate-300"
          strokeDasharray="3 3"
          vectorEffect="non-scaling-stroke"
        />
        <polyline
          points={underPoints}
          fill="none"
          className="stroke-slate-400"
          strokeWidth="1.5"
          strokeDasharray="4 3"
          vectorEffect="non-scaling-stroke"
        />
        <polyline
          points={overPoints}
          fill="none"
          stroke="#059669"
          strokeWidth="2"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <div className="grid" style={{ gridTemplateColumns: columns }}>
        {shown.map((bin) => (
          <span
            key={bin.goals}
            className="text-center font-mono text-[10px] text-slate-500"
          >
            {bin.goals}
          </span>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600">
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-2.5 w-2.5 rounded-sm bg-emerald-500/70"
            aria-hidden="true"
          />
          Exact goals
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-0.5 w-4 rounded bg-emerald-600"
            aria-hidden="true"
          />
          Over
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            className="w-4 border-t border-dashed border-slate-400"
            aria-hidden="true"
          />
          Under
        </span>
      </div>
      <p className="mt-2 rounded-md border border-emerald-100 bg-emerald-50/50 px-2.5 py-1.5 text-[11px] leading-relaxed text-slate-700">
        <span className="font-semibold uppercase tracking-wide text-emerald-800">
          Our read
        </span>{' '}
        leans{' '}
        <strong className="font-semibold text-slate-900">
          {leansOver ? 'Over' : 'Under'} {balancedLine} goals
        </strong>{' '}
        at {pct(leanProbability)} ({leansOver ? 'Under' : 'Over'}{' '}
        {pct(1 - leanProbability)}). Most likely total:{' '}
        <strong className="font-semibold text-slate-900">
          {likeliest.goals} goals
        </strong>{' '}
        ({pct(likeliest.probability)}).
      </p>
      <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
        The line reads between bars: after 2, Over 2.5 is the chance of 3 or
        more goals and Under 2.5 the chance of 2 or fewer. The curves cross at
        50%, around the median total.
      </p>
    </div>
  );
}

function IntelligenceSection({
  detail,
}: {
  detail: MatchDetailPackage;
}) {
  const intelligence = detail.intelligence;
  if (!intelligence) return null;

  return (
    <Section
      title="Match intelligence"
      hint={
        intelligence.lambdaTotal !== null
          ? `Ratings, form and goals · ${intelligence.lambdaTotal.toFixed(
              2
            )} expected goals in total`
          : 'Ratings, form and goals'
      }
    >
      <div className="grid gap-2 sm:grid-cols-2">
        {[intelligence.home, intelligence.away].map((side) => (
          <div
            key={side.team}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="min-w-0 truncate text-sm font-semibold text-slate-900">
                {side.team}
              </p>
              {side.rating !== null && (
                <span className="flex shrink-0 items-center">
                  <span className="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-sm font-bold tabular-nums text-emerald-800">
                    {side.rating}
                  </span>
                  <InfoHint
                    label="Form rating (0–100)"
                    definition="Points won in recent matches as a share of the maximum possible (win 3, draw 1, loss 0). Each team is rated independently; it is not a win probability."
                  />
                </span>
              )}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
              <span className="font-semibold uppercase tracking-wide">Form</span>
              <FormGuide value={side.form} />
            </div>
            <dl className="mt-2 grid grid-cols-3 gap-2 border-t border-slate-100 pt-2 text-xs">
              <div>
                <dt className="text-slate-500">Goals for</dt>
                <dd className="font-mono font-semibold tabular-nums text-slate-800">
                  {side.lambdaFor !== null ? side.lambdaFor.toFixed(2) : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Goals against</dt>
                <dd className="font-mono font-semibold tabular-nums text-slate-800">
                  {side.opponentLambda !== null
                    ? side.opponentLambda.toFixed(2)
                    : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Position</dt>
                <dd className="font-mono font-semibold tabular-nums text-slate-800">
                  {side.leaguePosition !== null
                    ? `#${side.leaguePosition}`
                    : '—'}
                </dd>
              </div>
            </dl>
          </div>
        ))}
      </div>
      <p className="text-xs text-slate-500">
        {detail.context.venue} · {detail.context.competition}
        {detail.context.season !== null ? ` · ${detail.context.season}` : ''}
      </p>
      <p className="text-xs leading-relaxed text-slate-500">
        {intelligence.note}
      </p>
    </Section>
  );
}

function GoalsSection({ detail }: { detail: MatchDetailPackage }) {
  const goals = detail.goals;
  // Say why the card is missing instead of dropping it silently: a match with
  // no stored projection and no priced goal markets simply has nothing to
  // chart, and that reason is otherwise buried in the provenance footer.
  if (!goals) {
    return (
      <Section title="Goals intelligence">
        <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-500">
          {detail.provenance.sections.goals.reason ??
            'No goal markets or model projection are stored for this fixture.'}
        </p>
      </Section>
    );
  }
  return (
    <Section
      title="Goals intelligence"
      hint={
        // λ without a distribution is the market-implied estimate, already
        // shown with its own caveat under Match intelligence; repeating it
        // here next to an empty chart would read as a model number.
        goals.lambdaTotal !== null && goals.distribution.length > 0 ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800">
            <span className="font-mono tabular-nums">
              {goals.lambdaTotal.toFixed(2)}
            </span>
            <span className="font-normal text-emerald-700">expected goals</span>
            <InfoHint
              label="Expected total goals (λ)"
              definition="The Poisson rate behind the goal distribution: the model's expected total goals for this match, built from both teams' scoring and conceding rates."
            />
          </span>
        ) : undefined
      }
    >
      <p className="text-xs font-medium text-slate-500">
        Total goals distribution
      </p>
      {goals.distribution.length === 0 && (
        <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-500">
          No model projection is stored for this fixture, so there is no goal
          distribution to chart.
          {goals.rows.length > 0
            ? ' Its priced goal markets are listed below.'
            : ''}
        </p>
      )}
      <GoalBars bins={goals.distribution} />
      <ReadTable
        rows={goals.rows}
        caption={`Goal selections for ${detail.context.homeTeam} versus ${detail.context.awayTeam}`}
      />
    </Section>
  );
}

function RefereeSection({
  referee,
  cards,
}: {
  referee: RefereeIntelligence | null;
  cards: CardsForecast | null;
}) {
  if (!referee && !cards) return null;
  return (
    <Section
      title="Referee & cards"
      hint={referee ? `${referee.name} · ${referee.coverage === 'history' ? 'archived record' : 'name only'}` : undefined}
    >
      {referee ? (
        <div className="space-y-2">
          <RefereeDrilldown
            name={referee.name}
            matches={referee.matches}
            cardsPerMatch={referee.cardsPerMatch}
            expectedCards={referee.expectedCards}
            note={referee.note}
          />
          <ReadTable
            rows={referee.rows}
            caption={`Card-market prices for ${referee.name}`}
          />
          <p className="text-xs leading-relaxed text-slate-500">
            Tap the referee&apos;s name for every match he has taken this season:
            cards shown, goals and results.
          </p>
        </div>
      ) : (
        <p className="text-xs text-slate-500">
          The feed has not named a referee for this fixture. Card probabilities
          below use the competition and team archive instead.
        </p>
      )}
      {cards && <CardsForecastLine forecast={cards} />}
    </Section>
  );
}

/**
 * The de-vigged book table: each selection's price beside the model and fair
 * probabilities as paired bars, ordered by edge so the biggest disagreements
 * read first. Same row shape as the other detail tables, richer presentation.
 */
function OddsTable({
  rows,
  caption,
  showBook,
}: {
  rows: MatchDetailRow[];
  caption: string;
  showBook?: boolean;
}) {
  const [sort, setSort] = useState<SortState>({
    key: 'edge',
    direction: SORT_DESC,
  });
  const onSort = makeSortHandler(setSort, SORT_DESC);
  const listedRows = useMemo(
    () => rows.filter((row) => !isHiddenGoalSelectionKey(row.selectionKey)),
    [rows]
  );
  // Only a played match has anything to score; a scheduled card stays clean.
  const showResult = listedRows.some((row) =>
    isDecidedSettlement(row.settlement)
  );
  const sortedRows = useMemo(
    () =>
      sortRows([...listedRows], sort, {
        label: (row) => row.label,
        odds: (row) => row.odds,
        model: (row) => row.pModel,
        book: (row) => row.pFair,
        edge: (row) => row.edgePts,
        bookmaker: (row) => row.bookmaker,
        result: (row) => row.settlement,
      }),
    [listedRows, sort]
  );

  if (listedRows.length === 0) return null;
  return (
    <div className="max-h-80 overflow-auto rounded-lg border border-slate-200">
      <table className="w-full table-fixed border-collapse text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <colgroup>
          <col />
          <col className="w-24" />
          <col className="w-48" />
          <col className="w-24" />
          {showBook && <col className="w-28" />}
        </colgroup>
        <thead className="sticky top-0 z-10 bg-slate-50">
          <tr className="border-b border-slate-200 text-slate-500">
            <SortableTh
              label="Selection"
              columnKey="label"
              sort={sort}
              onSort={onSort}
              className="px-3 py-2 font-medium"
            />
            <SortableTh
              label="Price"
              columnKey="odds"
              sort={sort}
              onSort={onSort}
              defaultDirection={SORT_DESC}
              align="right"
              className="px-3 py-2 font-medium whitespace-nowrap"
            />
            <SortableTh
              label="Model / Book"
              columnKey="model"
              sort={sort}
              onSort={onSort}
              defaultDirection={SORT_DESC}
              className="px-3 py-2 font-medium"
            />
            <SortableTh
              label="Edge (pts)"
              columnKey="edge"
              sort={sort}
              onSort={onSort}
              defaultDirection={SORT_DESC}
              align="right"
              className="px-3 py-2 font-medium whitespace-nowrap"
            />
            {showBook && (
              <SortableTh
                label="Bookmaker"
                columnKey="bookmaker"
                sort={sort}
                onSort={onSort}
                className="px-3 py-2 font-medium"
              />
            )}
            {showResult && (
              <SortableTh
                label="Result"
                columnKey="result"
                sort={sort}
                onSort={onSort}
                className="px-3 py-2 font-medium"
              />
            )}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200/80">
          {sortedRows.map((row) => (
            <tr key={row.marketId}>
              <td className="px-3 py-1.5 text-slate-800">{row.label}</td>
              <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                {price(row.odds)}
              </td>
              <td className="px-3 py-1.5">
                <div className="flex items-center gap-2.5">
                  <div className="w-16 space-y-0.5">
                    <ProbabilityBar
                      value={row.pModel}
                      tone="model"
                      label="Our rating"
                    />
                    <ProbabilityBar
                      value={row.pFair}
                      tone="book"
                      label="Market fair"
                    />
                  </div>
                  <span className="whitespace-nowrap font-mono text-xs tabular-nums text-slate-700">
                    {pct(row.pModel)}
                    <span className="text-slate-400">/</span>
                    <span className="text-slate-500">{pct(row.pFair)}</span>
                  </span>
                </div>
              </td>
              <td className="px-3 py-1.5">
                <EdgeCell value={row.edgePts} />
              </td>
              {showBook && (
                <td className="px-3 py-1.5 text-slate-600">
                  {row.bookmaker ?? '—'}
                </td>
              )}
              {showResult && (
                <td className="px-3 py-1.5">
                  <SettlementLabel status={row.settlement} past />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function OddsSection({ detail }: { detail: MatchDetailPackage }) {
  const odds = detail.odds;
  if (!odds) return null;
  return (
    <Section
      title="Odds intelligence"
      hint={
        odds.marginPct !== null ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-slate-700">
            <span className="text-slate-500">Margin</span>
            <span className="font-mono tabular-nums">
              {odds.marginPct.toFixed(2)}%
            </span>
            {odds.benchmarkBook && (
              <span className="font-normal normal-case tracking-normal text-slate-500">
                · {odds.benchmarkBook}
              </span>
            )}
          </span>
        ) : undefined
      }
    >
      <p className="text-xs font-medium text-slate-500">De-vigged book prices</p>
      <OddsTable
        rows={odds.rows}
        caption={`De-vigged prices for ${detail.context.homeTeam} versus ${detail.context.awayTeam}`}
        showBook
      />
      <p className="text-xs leading-relaxed text-slate-500">
        The bookmaker margin is removed from each market so its probability can
        be compared with the model on equal terms. A positive edge means the
        model disagrees with the price.
      </p>
    </Section>
  );
}

function PicksSection({ picks }: { picks: QualifiedPick[] }) {
  const [sort, setSort] = useState<SortState>({ key: null, direction: 'asc' });
  const onSort = makeSortHandler(setSort);
  const listedPicks = useMemo(
    () => picks.filter((pick) => !isHiddenGoalSelectionKey(pick.selectionKey)),
    [picks]
  );
  const sortedPicks = useMemo(
    () =>
      sortRows([...listedPicks], sort, {
        pick: (pick) => pick.label,
        market: (pick) => pick.marketType,
        odds: (pick) => pick.odds,
        edge: (pick) => pick.edgePts,
        confidence: (pick) => pick.confidence,
        result: (pick) => pick.settlement,
      }),
    [listedPicks, sort]
  );

  if (listedPicks.length === 0) return null;
  return (
    <Section title="Qualified picks" hint="framework decisions for this fixture">
      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="w-full border-collapse text-left text-sm">
          <caption className="sr-only">
            Qualified picks with odds, edge, confidence and result
          </caption>
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
              <SortableTh
                label="Pick"
                columnKey="pick"
                sort={sort}
                onSort={onSort}
                className="px-3 py-2 font-medium"
              />
              <SortableTh
                label="Market"
                columnKey="market"
                sort={sort}
                onSort={onSort}
                className="px-3 py-2 font-medium"
              />
              <SortableTh
                label="Odds"
                columnKey="odds"
                sort={sort}
                onSort={onSort}
                defaultDirection="desc"
                className="px-3 py-2 font-medium"
              />
              <SortableTh
                label="Edge"
                columnKey="edge"
                sort={sort}
                onSort={onSort}
                defaultDirection="desc"
                className="px-3 py-2 font-medium"
              />
              <SortableTh
                label="Confidence"
                columnKey="confidence"
                sort={sort}
                onSort={onSort}
                className="px-3 py-2 font-medium"
              />
              <SortableTh
                label="Result"
                columnKey="result"
                sort={sort}
                onSort={onSort}
                className="px-3 py-2 font-medium"
              />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200/80">
            {sortedPicks.map((pick) => (
              <tr key={pick.marketId}>
                <td className="px-3 py-1.5">
                  <span className="text-slate-800">{pick.label}</span>
                  {pick.featuredSource && (
                    <span className="ml-2 rounded border border-emerald-200 bg-emerald-50 px-1 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-800">
                      {pick.featuredSource}
                    </span>
                  )}
                </td>
                <td className="px-3 py-1.5 text-slate-600">{pick.marketType}</td>
                <td className="px-3 py-1.5 font-mono tabular-nums text-slate-900">
                  {price(pick.odds)}
                </td>
                <td className="px-3 py-1.5">
                  <EdgeCell value={pick.edgePts} />
                </td>
                <td className="px-3 py-1.5 text-slate-600">
                  {pick.confidence ?? '—'}
                </td>
                <td className="px-3 py-1.5">
                  <SettlementLabel status={pick.settlement} past />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function ProvenanceFooter({ detail }: { detail: MatchDetailPackage }) {
  const { provenance } = detail;
  const pricedAt = formatTimestamp(provenance.pricedAt);
  const capturedAt = formatTimestamp(provenance.capturedAt);
  const missing = Object.entries(provenance.sections)
    .filter(([, value]) => !value.available)
    .map(([key, value]) => `${key}: ${value.reason ?? 'not available'}`);

  return (
    <details className="border-t border-slate-200 pt-3 text-xs text-slate-500">
      <summary className="cursor-pointer select-none font-medium text-slate-600">
        Where these numbers come from
      </summary>
      <div className="mt-2 space-y-1">
        <p>
          Strategy {provenance.strategy}
          {provenance.modelVersion ? ` · model ${provenance.modelVersion}` : ''}
          {provenance.frameworkVersion ? ` · framework ${provenance.frameworkVersion}` : ''}
          {provenance.priceQuality ? ` · price ${provenance.priceQuality}` : ''}
        </p>
        {pricedAt && <p>Prices captured {pricedAt}.</p>}
        {capturedAt && <p>Matchday archived {capturedAt}.</p>}
        {missing.length > 0 && (
          <ul className="list-disc space-y-0.5 pl-4">
            {missing.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}

const TALLY_TONES = {
  won: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  lost: 'border-red-200 bg-red-50 text-red-700',
  voided: 'border-amber-200 bg-amber-50 text-amber-800',
  live: 'border-sky-200 bg-sky-50 text-sky-700',
  pending: 'border-slate-200 bg-slate-50 text-slate-600',
} as const;

/**
 * One-line scorecard for the picks the system made on this match. It only
 * renders once there is something to score (a decided, live or held pick), so
 * a scheduled fixture keeps its clean header.
 */
function PicksTally({ picks }: { picks: QualifiedPick[] }) {
  const tally = tallySettlements(picks.map((pick) => pick.settlement));
  if (tally.decided === 0 && tally.live === 0) return null;

  const chips = (
    [
      ['won', tally.won],
      ['lost', tally.lost],
      ['voided', tally.voided],
      ['live', tally.live],
      ['pending', tally.pending],
    ] as const
  ).filter(([, count]) => count > 0);

  return (
    <div
      role="group"
      aria-label="System picks scored against the match result"
      className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2"
    >
      <span className="mr-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
        System picks
      </span>
      {chips.map(([key, count]) => (
        <span
          key={key}
          className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-semibold tabular-nums ${TALLY_TONES[key]}`}
        >
          {count} {key === 'voided' ? 'void' : key}
        </span>
      ))}
    </div>
  );
}

export function MatchDetailSections({ detail }: { detail: MatchDetailPackage }) {
  const { context } = detail;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
        {context.round && <span>{context.round}</span>}
        {context.season !== null && <span>Season {context.season}</span>}
        {context.referee && <span>Referee {context.referee}</span>}
        {context.elapsed !== null && (
          <span className="font-mono tabular-nums">{context.elapsed}&apos;</span>
        )}
      </div>
      <PicksTally picks={detail.picks} />
      <IntelligenceSection detail={detail} />
      <GoalsSection detail={detail} />
      <RefereeSection referee={detail.referee} cards={detail.cards ?? null} />
      <OddsSection detail={detail} />
      <PicksSection picks={detail.picks} />
      <ProvenanceFooter detail={detail} />
    </div>
  );
}
