import { useState, type ReactNode } from 'react';
import { Check, ChevronDown, TrendingUp } from 'lucide-react';
import type { Fixture, MarketOption } from '../../types/fixtures.ts';
import { evaluateMarketSettlement } from '../../utils/accaMath.ts';
import {
  groupMarketsByPeriod,
  MARKET_PERIOD_LABELS,
  type GoalSelectionPeriod,
} from '../../utils/marketSelection.ts';
import {
  curateMarketLadder,
  groupGoalLines,
  type GoalLineRow,
} from '../../utils/marketLadder.ts';
import { marketProbability } from '../../utils/probability.ts';
import { fmtOdds, fmtPercent } from '../../utils/format.ts';
import {
  frameworkDecisionCopy,
  frameworkStatusLabel,
} from '../../utils/frameworkCopy.ts';
import {
  hasTicketFairProbability,
  MIN_TICKET_FAIR_PROBABILITY,
  ticketPolicyFor,
} from '../../utils/marketPolicy.ts';
import { frameworkDot } from '../../utils/uiTone.ts';
import { SettlementLabel } from '../SettlementLabel.tsx';
import { MarketLabelText } from '../ui/MarketLabel.tsx';
import { marketTextTone } from '../../utils/marketLabelTone.ts';
import type { ValueVerdict } from '../../utils/valueVerdict.ts';
import {
  modelPercentFor,
  marketTypeShortLabel,
  type FixtureCardModel,
} from './fixtureShared.ts';

interface MarketTileGridProps {
  model: FixtureCardModel;
  pickLabel: string;
  marketChipsActive: boolean;
  onToggleMarket: (market: MarketOption) => void;
}

interface MarketTileProps {
  market: MarketOption;
  fixture: Fixture;
  isPreMatch: boolean;
  isSelected: boolean;
  isPick: boolean;
  pickLabel: string;
  valueVerdict: ValueVerdict;
  onToggleMarket: (market: MarketOption) => void;
  compact?: boolean;
}

/** One priced outcome: the full tile, or a compact cell inside a line row. */
function MarketTile({
  market,
  fixture,
  isPreMatch,
  isSelected,
  isPick,
  pickLabel,
  valueVerdict,
  onToggleMarket,
  compact = false,
}: MarketTileProps) {
  // The tile may only use the pick label when the same value gate that powers
  // the Pick Guide clears this exact market. Otherwise the card would call a
  // rejected price "Recommended".
  const isRecommended =
    isPick &&
    valueVerdict.state === 'value' &&
    valueVerdict.market?.id === market.id;
  const policy = ticketPolicyFor(market, fixture);
  const ticketBlocked = !policy.allowInTicket;
  const fairFloorBlocked = !hasTicketFairProbability(market.fairProbability);
  // Both the framework decision and the fair-probability floor are guidance on
  // a manual pick, never a click gate: the auto-builder is the surface that
  // requires QUALIFIED and the 70% floor.
  const frameworkCopy = market.framework
    ? frameworkDecisionCopy(
        market.framework.status,
        market.framework.reasonCodes
      )
    : 'No framework decision attached yet.';
  const disabled = !isPreMatch || ticketBlocked;
  const probability = marketProbability(market);
  const modelPct = modelPercentFor(market, fixture.modelProbabilities);
  const marketOutcome =
    fixture.status === 'Finished' || fixture.status === 'Void'
      ? evaluateMarketSettlement(fixture, market)
      : null;
  const unselectedTone =
    marketOutcome === 'Win'
      ? 'border-emerald-200 bg-emerald-50/70 text-slate-900 hover:border-emerald-300 hover:bg-emerald-50'
      : marketOutcome === 'Lost'
        ? 'border-red-200/80 bg-red-50/45 text-slate-900 hover:border-red-300 hover:bg-red-50/70'
        : marketOutcome === 'Void'
          ? 'border-amber-200 bg-amber-50/60 text-slate-900 hover:bg-amber-50'
          : 'border-slate-200 bg-slate-50 text-slate-900 hover:border-slate-300 hover:bg-white';
  const compactTone = isSelected
    ? 'bg-emerald-700 text-white'
    : marketOutcome === 'Win'
      ? 'bg-emerald-50/70 text-slate-900 hover:bg-emerald-50'
      : marketOutcome === 'Lost'
        ? 'bg-red-50/45 text-slate-900 hover:bg-red-50/70'
        : marketOutcome === 'Void'
          ? 'bg-amber-50/60 text-slate-900 hover:bg-amber-50'
          : 'bg-white text-slate-900 hover:bg-slate-50';

  const fairFloorGuidance =
    fairFloorBlocked && !ticketBlocked
      ? `Below the ${MIN_TICKET_FAIR_PROBABILITY}% de-vigged probability floor — auto-build and the Recommended badge skip it, but you can still pick it.`
      : null;
  const title = [
    !isPreMatch
      ? 'Kickoff has passed — this price is no longer available for a new bet.'
      : ticketBlocked
        ? policy.reason
        : null,
    fairFloorGuidance,
    market.rationale,
    modelPct !== null ? `API-Football model: ${fmtPercent(modelPct)}` : null,
    market.bookmaker,
    frameworkCopy,
  ]
    .filter(Boolean)
    .join(' — ');

  if (compact) {
    return (
      <button
        type="button"
        onClick={disabled ? undefined : () => onToggleMarket(market)}
        disabled={disabled}
        aria-pressed={isSelected}
        title={title}
        className={`group flex h-full min-h-[48px] flex-col justify-center gap-0.5 px-2 py-1 text-left transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-emerald-700 ${compactTone}`}
      >
        <span className="sr-only">{market.label}</span>
        <span className="flex w-full items-center justify-between gap-1">
          <span className="font-mono text-sm font-semibold tabular-nums">
            {fmtOdds(market.odds)}
          </span>
          {market.framework && (
            <span className="inline-flex shrink-0 items-center">
              <span className="sr-only">
                Market rating: {frameworkStatusLabel(market.framework.status)}
              </span>
              <span
                className={`h-1.5 w-1.5 rounded-full ${frameworkDot(
                  market.framework.status
                )}`}
                aria-hidden="true"
              />
            </span>
          )}
        </span>
        <span
          className={`font-mono text-xs font-bold tabular-nums ${
            isSelected
              ? 'text-emerald-100'
              : probability >= 70
                ? 'text-emerald-800'
                : 'text-slate-700'
          }`}
          title="Chance with the bookmaker margin removed"
        >
          {fmtPercent(probability, 0)}
        </span>
        {marketOutcome && (
          <SettlementLabel status={marketOutcome} inverted={isSelected} />
        )}
        {isRecommended && (
          <span
            className={`text-[10px] font-semibold ${
              isSelected ? 'text-white' : 'text-emerald-700'
            }`}
          >
            {pickLabel}
          </span>
        )}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={disabled ? undefined : () => onToggleMarket(market)}
      disabled={disabled}
      aria-pressed={isSelected}
      title={title}
      className={`group flex min-h-[60px] flex-col justify-between rounded-lg border p-2.5 text-left transition-colors cursor-pointer disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-emerald-700 ${
        isSelected
          ? 'border-emerald-700 bg-emerald-700 text-white'
          : unselectedTone
      }`}
    >
      <div className="flex w-full items-center justify-between gap-1">
        <span
          className={`inline-flex min-w-0 items-center gap-1 text-xs font-medium ${
            isSelected
              ? 'text-emerald-100'
              : marketTextTone(market.marketType)
          }`}
        >
          {isSelected && (
            <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
          )}
          <span className="truncate">
            {marketTypeShortLabel(market.marketType)}
          </span>
          {market.framework && (
            <span className="inline-flex shrink-0 items-center">
              <span className="sr-only">
                Market rating: {frameworkStatusLabel(market.framework.status)}
              </span>
              <span
                className={`h-1.5 w-1.5 rounded-full ${frameworkDot(
                  market.framework.status
                )}`}
                title={`Market rating: ${frameworkStatusLabel(
                  market.framework.status
                )}`}
                aria-hidden="true"
              />
            </span>
          )}
        </span>
        {marketOutcome ? (
          <SettlementLabel status={marketOutcome} inverted={isSelected} />
        ) : (
          isRecommended && (
            <span
              className={`whitespace-nowrap text-xs font-semibold ${
                isSelected ? 'text-white' : 'text-emerald-700'
              }`}
            >
              {pickLabel}
            </span>
          )
        )}
      </div>
      <div className="mt-1 flex w-full items-end justify-between gap-1.5">
        <span
          className={`line-clamp-2 text-sm font-medium leading-snug ${
            isSelected ? '' : marketTextTone(market.marketType)
          }`}
        >
          {market.label}
        </span>
        <span className="shrink-0 text-right leading-tight">
          <span
            className={`block text-sm font-mono font-semibold tabular-nums ${
              isSelected ? 'text-white' : 'text-slate-900'
            }`}
          >
            {fmtOdds(market.odds)}
          </span>
          <span
            className={`block text-xs font-mono tabular-nums ${
              isSelected
                ? 'text-emerald-100'
                : probability >= 70
                  ? 'font-semibold text-emerald-700'
                  : 'text-slate-600'
            }`}
            title="Chance with the bookmaker margin removed"
          >
            {fmtPercent(probability, 0)}
          </span>
        </span>
      </div>
    </button>
  );
}

function lineText(line: number): string {
  return line.toFixed(2).replace(/0$/, '');
}

function lineHint(line: number): string {
  const hundredths = Math.round(line * 100);
  if (hundredths % 50 !== 0) return 'split stake';
  if (hundredths % 100 === 0) return 'stake back if exact';
  return '';
}

/** Over/Under paired by line, ascending, with the main line highlighted. */
function GoalLineMatrix({
  rows,
  renderMarket,
}: {
  rows: GoalLineRow[];
  renderMarket: (market: MarketOption, compact: boolean) => ReactNode;
}) {
  return (
    <div className="overflow-hidden rounded-lg border border-slate-200">
      <div className="grid grid-cols-[3.5rem_minmax(0,1fr)_minmax(0,1fr)] items-center bg-slate-100 text-[10px] font-semibold uppercase tracking-wide text-slate-500 sm:grid-cols-[3.5rem_minmax(0,1fr)_minmax(0,1fr)_3.5rem]">
        <span className="px-2 py-1">Line</span>
        <span className="px-2 py-1">Over</span>
        <span className="px-2 py-1">Under</span>
        <span
          className="hidden px-2 py-1 text-right sm:block"
          title="Bookmaker margin: how much the book builds into the over/under pair. Lower is better for the bettor."
        >
          Margin
        </span>
      </div>
      {rows.map((row) => (
        <div
          key={row.line}
          className={`grid grid-cols-[3.5rem_minmax(0,1fr)_minmax(0,1fr)] border-t border-slate-200 sm:grid-cols-[3.5rem_minmax(0,1fr)_minmax(0,1fr)_3.5rem] ${
            row.main ? 'bg-amber-50/60' : 'bg-white'
          }`}
        >
          <div className="flex flex-col justify-center px-2 py-1">
            <span className="font-mono text-xs font-semibold tabular-nums text-slate-900">
              {lineText(row.line)}
            </span>
            {lineHint(row.line) && (
              <span className="text-[9px] uppercase tracking-wide text-slate-500">
                {lineHint(row.line)}
              </span>
            )}
            {row.main && (
              <span className="text-[9px] font-semibold uppercase tracking-wide text-amber-700">
                main line
              </span>
            )}
          </div>
          {row.over ? (
            renderMarket(row.over, true)
          ) : (
            <span className="flex items-center px-2 text-xs text-slate-400">
              —
            </span>
          )}
          {row.under ? (
            renderMarket(row.under, true)
          ) : (
            <span className="flex items-center px-2 text-xs text-slate-400">
              —
            </span>
          )}
          <div className="hidden items-center justify-end px-2 font-mono text-[10px] tabular-nums text-slate-500 sm:flex">
            {row.marginPct === null ? '—' : `${row.marginPct.toFixed(1)}%`}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Probability-ranked market tiles, with framework and settlement cues. */
export function MarketTileGrid({
  model,
  pickLabel,
  marketChipsActive,
  onToggleMarket,
}: MarketTileGridProps) {
  const [preferredPeriod, setPreferredPeriod] =
    useState<GoalSelectionPeriod>('FT');
  // The full ladder can be dozens of tiles; the grid starts folded so one
  // fixture does not push the rest of the board off screen.
  const [isExpanded, setIsExpanded] = useState(false);
  const [showAllLines, setShowAllLines] = useState(false);
  const {
    fixture,
    displayMarkets,
    marketPoolSize,
    activeLeg,
    pickMarket,
    angle,
    shortestPrice,
    isPreMatch,
    valueVerdict,
  } = model;

  if (displayMarkets.length === 0) {
    return (
      <p className="pt-1 text-sm text-slate-600">
        {marketChipsActive
          ? 'No markets on this match meet the current market, probability and price filters.'
          : 'Pre-match bookmaker odds are not currently published for this fixture.'}
      </p>
    );
  }

  const periodGroups = groupMarketsByPeriod(displayMarkets);
  const hasHalfMarkets = periodGroups.some(
    (group) => group.period !== 'FT'
  );
  const activeGroup =
    periodGroups.find((group) => group.period === preferredPeriod) ??
    periodGroups[0];
  const activePeriod = activeGroup?.period ?? 'FT';
  const visibleMarkets = activeGroup?.markets ?? [];

  // The ladder is kept whole in `all`; the default view is the main line plus
  // its neighbours, pinned markets and anything with an actionable decision.
  const curated = curateMarketLadder(visibleMarkets, fixture, {
    selectedMarketId: activeLeg?.marketId,
    pickMarketId: pickMarket?.id,
    coverMarketId: angle?.cover?.id,
  });
  // An explicit market filter is already a choice; never second-guess it.
  const allLines = showAllLines || marketChipsActive;
  const shownMarkets = allLines ? curated.all : curated.primary;
  const goalRows = groupGoalLines(
    shownMarkets.filter((market) => market.marketType === 'Goals'),
    { isAllowed: (market) => ticketPolicyFor(market, fixture).allowInTicket }
  );
  const groupedGoalIds = new Set(
    goalRows
      .flatMap((row) => [row.over?.id, row.under?.id])
      .filter((id): id is string => typeof id === 'string')
  );
  const otherMarkets = shownMarkets.filter(
    (market) => market.marketType !== 'Goals' || !groupedGoalIds.has(market.id)
  );
  const canToggleLines =
    !marketChipsActive && curated.all.length > curated.primary.length;

  const renderMarket = (market: MarketOption, compact = false) => (
    <MarketTile
      key={market.id}
      market={market}
      fixture={fixture}
      isPreMatch={isPreMatch}
      isSelected={activeLeg?.marketId === market.id}
      isPick={market.id === pickMarket?.id}
      pickLabel={pickLabel}
      valueVerdict={valueVerdict}
      onToggleMarket={onToggleMarket}
      compact={compact}
    />
  );

  return (
    <div className="space-y-2 pt-1">
      <button
        type="button"
        onClick={() => setIsExpanded((expanded) => !expanded)}
        aria-expanded={isExpanded}
        aria-controls={`markets-${fixture.id}`}
        className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg border border-slate-200 bg-sky-50 px-2.5 py-1.5 text-left transition-colors hover:border-sky-300 hover:bg-sky-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
      >
        <span className="text-xs font-medium uppercase tracking-wide text-slate-600">
          {marketChipsActive
            ? `Markets · ${displayMarkets.length} of ${marketPoolSize} meeting your filters`
            : 'Markets · most likely first'}
          <span
            className="ml-1 normal-case tracking-normal text-slate-500"
            aria-hidden="true"
          >
            ({isExpanded ? 'click to collapse' : 'click to expand'})
          </span>
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-slate-500 transition-transform ${
            isExpanded ? 'rotate-180' : ''
          }`}
          aria-hidden="true"
        />
      </button>

      {isExpanded && (
        <div id={`markets-${fixture.id}`} className="space-y-2">
          <p className="text-[11px] leading-relaxed text-slate-500">
            A dot beside a market is our rating: green recommended, amber needs
            a look, grey info only, red not recommended. Percentages are the
            chance with the bookmaker margin removed.
          </p>
          {!marketChipsActive &&
            shortestPrice &&
            shortestPrice.id !== pickMarket?.id &&
            shortestPrice.id !== angle?.cover?.id && (
              <p
                className="inline-flex items-center gap-1 text-xs text-slate-600"
                title="The highest fair chance on this match. Context only, not a recommendation."
              >
                <TrendingUp className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>Most likely outcome</span>
                <MarketLabelText
                  label={shortestPrice.label}
                  marketType={shortestPrice.marketType}
                />
                <span className="font-mono font-semibold tabular-nums text-slate-500">
                  {fmtPercent(marketProbability(shortestPrice), 0)}
                </span>
              </p>
            )}

          {hasHalfMarkets && (
            <div
              role="tablist"
              aria-label="Market period"
              className="flex flex-wrap items-center gap-1"
            >
              {periodGroups.map((group) => {
                const selected = group.period === activePeriod;
                return (
                  <button
                    key={group.period}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setPreferredPeriod(group.period)}
                    title={
                      group.period === 'FT'
                        ? 'Full-time markets'
                        : 'Half-time markets are shown for analysis only'
                    }
                    className={`rounded-md border px-2 py-1 text-xs font-medium transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-emerald-700 ${
                      selected
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    {MARKET_PERIOD_LABELS[group.period]} ({group.markets.length})
                  </button>
                );
              })}
            </div>
          )}

          {canToggleLines && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
              <span>
                Lines · main{' '}
                <span className="font-mono font-semibold tabular-nums text-slate-800">
                  {curated.mainLines[activePeriod] ?? '—'}
                </span>{' '}
                (one either side)
              </span>
              <button
                type="button"
                onClick={() => setShowAllLines((value) => !value)}
                aria-pressed={showAllLines}
                className={`rounded-md border px-2 py-1 text-xs font-medium transition-colors cursor-pointer ${
                  showAllLines
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50'
                }`}
              >
                {showAllLines
                  ? `Main lines only (${curated.primary.length})`
                  : `All ${curated.all.length} lines`}
              </button>
            </div>
          )}

          {goalRows.length > 0 && (
            <GoalLineMatrix rows={goalRows} renderMarket={renderMarket} />
          )}

          {otherMarkets.length > 0 && (
            <div className="space-y-1">
              {goalRows.length > 0 && (
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                  Other markets
                </p>
              )}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                {otherMarkets.map((market) => renderMarket(market))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
