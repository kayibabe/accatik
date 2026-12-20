import { useState } from 'react';
import { Check, TrendingUp } from 'lucide-react';
import type { MarketOption } from '../../types/fixtures.ts';
import { evaluateMarketSettlement } from '../../utils/accaMath.ts';
import {
  groupMarketsByPeriod,
  MARKET_PERIOD_LABELS,
  type GoalSelectionPeriod,
} from '../../utils/marketSelection.ts';
import { marketProbability } from '../../utils/probability.ts';
import { fmtOdds, fmtPercent } from '../../utils/format.ts';
import { frameworkDecisionCopy, frameworkStatusLabel } from '../../utils/frameworkCopy.ts';
import {
  hasTicketFairProbability,
  MIN_TICKET_FAIR_PROBABILITY,
  ticketPolicyFor,
} from '../../utils/marketPolicy.ts';
import { frameworkDot } from '../../utils/uiTone.ts';
import { SettlementLabel } from '../SettlementLabel.tsx';
import { MarketLabelText } from '../ui/MarketLabel.tsx';
import { marketTextTone } from '../../utils/marketLabelTone.ts';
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

/** Probability-ranked market tiles, with framework and settlement cues. */
export function MarketTileGrid({
  model,
  pickLabel,
  marketChipsActive,
  onToggleMarket,
}: MarketTileGridProps) {
  const [preferredPeriod, setPreferredPeriod] =
    useState<GoalSelectionPeriod>('FT');
  const {
    fixture,
    displayMarkets,
    marketPoolSize,
    activeLeg,
    pickMarket,
    angle,
    shortestPrice,
    isPreMatch,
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

  return (
    <div className="space-y-2 pt-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="text-xs font-medium uppercase tracking-wide text-slate-600">
          {marketChipsActive
            ? `Markets · ${displayMarkets.length} of ${marketPoolSize} meeting your filters`
            : 'Markets · ranked by win probability'}
        </p>
        {!marketChipsActive &&
          shortestPrice &&
          shortestPrice.id !== pickMarket?.id &&
          shortestPrice.id !== angle?.cover?.id && (
            <p
              className="inline-flex items-center gap-1 text-xs text-slate-600"
              title="Highest margin-adjusted win probability on this fixture — market context, not a recommendation"
            >
              <TrendingUp className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>Shortest price</span>
              <MarketLabelText
                label={shortestPrice.label}
                marketType={shortestPrice.marketType}
              />
              <span className="font-mono font-semibold tabular-nums text-slate-500">
                {fmtPercent(marketProbability(shortestPrice), 0)}
              </span>
            </p>
          )}
      </div>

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
                    : 'Half-time markets are analytics-only until calibrated'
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

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {visibleMarkets.map((market) => {
          const isSelected = activeLeg?.marketId === market.id;
          const isPick = market.id === pickMarket?.id;
          // The tile may only use the pick label when the same value gate that
          // powers the Pick Guide clears this exact market. Otherwise the card
          // would call a rejected price "Recommended".
          const isRecommended =
            isPick &&
            model.valueVerdict.state === 'value' &&
            model.valueVerdict.market?.id === market.id;
          const policy = ticketPolicyFor(market, fixture);
          const ticketBlocked = !policy.allowInTicket;
          const fairFloorBlocked = !hasTicketFairProbability(
            market.fairProbability
          );
          // Both the framework decision and the fair-probability floor are
          // guidance on a manual pick, never a click gate: the auto-builder is
          // the surface that requires QUALIFIED and the 70% floor.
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

          const fairFloorGuidance =
            fairFloorBlocked && !ticketBlocked
              ? `Below the ${MIN_TICKET_FAIR_PROBABILITY}% de-vigged probability floor — auto-build and the Recommended badge skip it, but you can still pick it.`
              : null;
          return (
            <button
              key={market.id}
              type="button"
              onClick={disabled ? undefined : () => onToggleMarket(market)}
              disabled={disabled}
              aria-pressed={isSelected}
              title={[
                !isPreMatch
                  ? 'Kickoff has passed — this price is no longer available for a new bet.'
                  : ticketBlocked
                  ? policy.reason
                  : null,
                fairFloorGuidance,
                market.rationale,
                modelPct !== null
                  ? `API-Football model: ${fmtPercent(modelPct)}`
                  : null,
                market.bookmaker,
                frameworkCopy,
              ]
                .filter(Boolean)
                .join(' — ')}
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
                        Framework status:{' '}
                        {frameworkStatusLabel(market.framework.status)}
                      </span>
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${frameworkDot(
                          market.framework.status
                        )}`}
                        title={frameworkStatusLabel(market.framework.status)}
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
                    title="Margin-adjusted win probability"
                  >
                    {fmtPercent(probability, 0)}
                  </span>
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
