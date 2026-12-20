import type { ReactNode } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CircleSlash,
  Clock3,
  MinusCircle,
} from 'lucide-react';
import { fmtFixed, fmtOdds, fmtPercent, fmtSignedPercent } from '../../utils/format.ts';
import {
  marketTypeFromLabel,
  splitLeadingMarketLabel,
} from '../../utils/marketLabelTone.ts';
import { angleTone, modelAdviceBoxTone } from '../../utils/uiTone.ts';
import type { TicketImpact, ValueVerdict } from '../../utils/valueVerdict.ts';
import { valueGateSummary } from '../../utils/valueVerdict.ts';
import { MarketLabelChip } from '../ui/MarketLabel.tsx';
import { SettlementLabel } from '../SettlementLabel.tsx';
import type { FixtureCardModel } from './fixtureShared.ts';

interface ValueDecisionProps {
  model: FixtureCardModel;
  compact: boolean;
  action?: ReactNode;
}

const THEME: Record<
  ValueVerdict['state'],
  {
    surface: string;
    badge: string;
    label: string;
    icon: typeof CheckCircle2;
    iconColor: string;
  }
> = {
  value: {
    surface: 'border-emerald-200 border-l-emerald-500 bg-emerald-50/60',
    badge: 'border-emerald-300 bg-emerald-100 text-emerald-900',
    label: 'Value pick',
    icon: CheckCircle2,
    iconColor: 'text-emerald-600',
  },
  'no-value': {
    surface: 'border-amber-200 border-l-amber-500 bg-amber-50/60',
    badge: 'border-amber-300 bg-amber-100 text-amber-900',
    label: 'No bet',
    icon: AlertTriangle,
    iconColor: 'text-amber-600',
  },
  'no-model': {
    surface: 'border-slate-200 border-l-slate-400 bg-slate-50',
    badge: 'border-slate-300 bg-slate-100 text-slate-800',
    label: 'No model',
    icon: MinusCircle,
    iconColor: 'text-slate-500',
  },
  'no-pick': {
    surface: 'border-slate-200 border-l-slate-400 bg-slate-50',
    badge: 'border-slate-300 bg-slate-100 text-slate-800',
    label: 'No pick',
    icon: CircleSlash,
    iconColor: 'text-slate-500',
  },
  settled: {
    surface: 'border-slate-200 border-l-slate-400 bg-slate-50',
    badge: 'border-slate-300 bg-slate-100 text-slate-800',
    label: 'Archived decision',
    icon: Clock3,
    iconColor: 'text-slate-500',
  },
};

function ageLabel(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return 'Price age unknown';
  if (seconds < 60) return 'Priced <1m ago';
  if (seconds < 3600) return `Priced ${Math.round(seconds / 60)}m ago`;
  if (seconds < 86_400) return `Priced ${Math.round(seconds / 3600)}h ago`;
  return `Priced ${Math.round(seconds / 86_400)}d ago`;
}

function priceQualityLabel(quality: ValueVerdict['priceQuality']): string {
  switch (quality) {
    case 'prematch':
      return 'Pre-match price';
    case 'live':
      return 'Live capture';
    default:
      return 'Price age unverified';
  }
}

function TicketImpactLine({ impact }: { impact: TicketImpact }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-600">
      <span className="font-semibold text-slate-700">
        {impact.inTicket ? 'This ticket' : 'If added to the ticket'}
      </span>
      <span className="font-mono tabular-nums">
        {impact.legCount} legs
      </span>
      {impact.combinedEv !== null ? (
        <>
          <span className="text-slate-300">·</span>
          <span
            className="font-mono tabular-nums text-slate-700"
            title="Independent-leg estimate; correlated legs are flagged separately."
          >
            Combined EV {fmtSignedPercent(impact.combinedEv * 100, 1)}
          </span>
          <span className="text-slate-300">·</span>
          <span className="font-mono tabular-nums text-slate-700">
            Stress{' '}
            {fmtSignedPercent(
              impact.combinedEvStress === null
                ? null
                : impact.combinedEvStress * 100,
              1
            )}
          </span>
        </>
      ) : (
        <span>
          Combined EV needs model numbers on every leg
          {impact.missingModelLegs > 0
            ? ` (${impact.missingModelLegs} missing)`
            : ''}
        </span>
      )}
      {impact.correlations.map((warning) => (
        <span
          key={warning}
          className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-amber-800"
          title="Correlated legs do not multiply cleanly, so the combined EV overstates certainty."
        >
          {warning}
        </span>
      ))}
    </div>
  );
}

function KeyReadText({ note }: { note: string }) {
  const { label, rest, marketType } = splitLeadingMarketLabel(note);
  if (!marketType) return <span className="min-w-0 break-words">{note}</span>;
  return (
    <>
      <MarketLabelChip label={label} marketType={marketType} />
      {rest && <span className="min-w-0 break-words">{rest}</span>}
    </>
  );
}

/**
 * One decision surface per card: verdict, model vs book numbers, evidence and
 * any archived read. The old angle/cover/note cards repeated the same fixture
 * three times and coloured each one differently.
 */
export function ValueDecision({ model, compact, action }: ValueDecisionProps) {
  const {
    fixture,
    valueVerdict,
    angle,
    angleOutcome,
    coverOutcome,
    analystNote,
    noteBand,
    noteOutcome,
    modelAdviceOutcome,
    isExpanded,
    weeklyExposure,
    ticketImpact,
  } = model;
  const { numbers } = valueVerdict;
  const theme = THEME[valueVerdict.state];
  const Icon = theme.icon;
  const market = valueVerdict.market;
  const adviceTone = modelAdviceBoxTone(modelAdviceOutcome);
  const showSecondary = !compact || isExpanded;
  const hasModel = numbers.pModel !== null && numbers.pFair !== null;

  return (
    <section
      aria-label={`Decision for ${fixture.homeTeam} versus ${fixture.awayTeam}`}
      className={`rounded-lg border border-l-2 px-3 py-2.5 text-xs leading-snug ${theme.surface}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <span
              className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-xs font-bold uppercase leading-none tracking-wide ${theme.badge}`}
            >
              <Icon className={`h-3 w-3 ${theme.iconColor}`} aria-hidden="true" />
              {theme.label}
            </span>
            {market && (
              <>
                <MarketLabelChip
                  label={market.label}
                  marketType={market.marketType}
                  className="min-w-0 break-words"
                />
                <span className="font-mono font-semibold tabular-nums text-slate-800">
                  @ {fmtOdds(market.odds)}
                </span>
              </>
            )}
            {angleOutcome && <SettlementLabel status={angleOutcome} prefix="Pick" past />}
          </div>

          {hasModel ? (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono tabular-nums text-slate-700">
              <span>
                <span className="font-semibold text-slate-900">
                  {fmtPercent(numbers.pModel, 1)}
                </span>{' '}
                model
              </span>
              <span className="text-slate-300">vs</span>
              <span>
                <span className="font-semibold text-slate-900">
                  {fmtPercent(numbers.pFair, 1)}
                </span>{' '}
                fair
              </span>
              <span className="text-slate-300">·</span>
              <span>
                Edge {fmtFixed(numbers.edgePts, 1, { sign: true, suffix: ' pp' })}
              </span>
              <span className="text-slate-300">·</span>
              <span
                title="Expected value on the gate probability: pUsed = (1 − λ)·fair + λ·model, where λ is modelBlendLambda; large model–market gaps are held for review."
              >
                EV{' '}
                {fmtSignedPercent(numbers.ev === null ? null : numbers.ev * 100, 1)}
              </span>
              <span className="text-slate-300">·</span>
              <span>
                Stress{' '}
                {fmtSignedPercent(
                  numbers.evStress === null ? null : numbers.evStress * 100,
                  1
                )}
              </span>
            </div>
          ) : (
            <p className="text-slate-600">
              {valueVerdict.state === 'no-pick'
                ? 'No priced market is available, so there is nothing to model.'
                : 'The book price is shown for context; no model probability is attached to this selection.'}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-600">
            {numbers.confidence && (
              <span
                className="rounded border border-slate-200 bg-white/80 px-1.5 py-0.5 font-semibold text-slate-700"
                title="Evidence confidence from the framework, not the win probability."
              >
                Evidence {numbers.confidence}
              </span>
            )}
            {(numbers.sampleHome !== null || numbers.sampleAway !== null) && (
              <span title="Completed matches behind each team's rating.">
                Sample {numbers.sampleHome ?? '—'}/{numbers.sampleAway ?? '—'} team
                matches
                {numbers.leagueMatches !== null
                  ? ` · ${numbers.leagueMatches} league`
                  : ''}
              </span>
            )}
            <span>{ageLabel(numbers.oddsAgeSeconds)}</span>
            <span>{priceQualityLabel(valueVerdict.priceQuality)}</span>
            {numbers.staked ? (
              <span className="rounded border border-slate-200 bg-white/80 px-1.5 py-0.5 font-semibold text-slate-700">
                Stake {fmtFixed(numbers.stakeUnits, 2)}u
                {weeklyExposure
                  ? ` · ${weeklyExposure.remainingUnits}/${weeklyExposure.maxUnits}u left this week`
                  : ''}
              </span>
            ) : valueVerdict.state === 'value' ? (
              <span className="rounded border border-slate-200 bg-white/80 px-1.5 py-0.5 font-medium text-slate-600">
                No stake assigned
              </span>
            ) : null}
            {numbers.fairOdds !== null && (
              <span
                className="font-mono tabular-nums"
                title="Price at which the model probability breaks even (1 ÷ model probability). This is the model's number, not the market's no-vig price."
              >
                Model break-even {fmtOdds(numbers.fairOdds)}
              </span>
            )}
            {numbers.clvPct !== null && (
              <span
                className="rounded border border-slate-200 bg-white/80 px-1.5 py-0.5 font-semibold text-slate-700"
                title={`Placed ${fmtOdds(market?.odds)} versus closing ${fmtOdds(
                  numbers.closingOdds
                )}`}
              >
                CLV {fmtSignedPercent(numbers.clvPct, 1)}
              </span>
            )}
          </div>

          {ticketImpact && <TicketImpactLine impact={ticketImpact} />}

          {valueVerdict.state === 'no-value' && valueVerdict.reason && (
            <p
              className="text-amber-900"
              title={`${valueGateSummary(valueVerdict)}${
                valueVerdict.reasons.length
                  ? ` · ${valueVerdict.reasons.join(' · ')}`
                  : ''
              }`}
            >
              <span className="font-semibold">No bet:</span> {valueVerdict.reason}
            </p>
          )}
          {valueVerdict.state === 'no-model' && valueVerdict.reason && (
            <p className="text-slate-600">{valueVerdict.reason}</p>
          )}
          {valueVerdict.state === 'settled' && (
            <p className="text-slate-600">
              Replayed from the decision log: the numbers are the ones the model
              used, not the de-vigged book price.
            </p>
          )}

          {showSecondary && angle?.cover && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-slate-200/70 pt-1.5 text-slate-600">
              <span className="font-semibold text-slate-700">
                Higher-probability alternative
              </span>
              <MarketLabelChip
                label={angle.cover.label}
                marketType={angle.cover.marketType}
                className="min-w-0 break-words"
              />
              <span className="font-mono tabular-nums">
                @ {fmtOdds(angle.cover.odds)}
              </span>
              {coverOutcome && (
                <SettlementLabel status={coverOutcome} prefix="Alternative" past />
              )}
              <span className="rounded border border-slate-200 bg-white/80 px-1.5 py-0.5 text-xs font-medium text-slate-600">
                Not a hedge — a different bet
              </span>
            </div>
          )}

          {showSecondary && analystNote && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-slate-200/70 pt-1.5 text-slate-600">
              <span className="font-semibold text-slate-700">
                {noteOutcome ? 'Provider read' : 'Key read'}
              </span>
              {noteBand && (
                <span
                  className={`rounded border px-1.5 py-0.5 text-xs font-semibold ${angleTone(
                    noteBand
                  )}`}
                  title="Probability band used by the research-note filter"
                >
                  {noteBand}
                </span>
              )}
              <KeyReadText note={analystNote} />
              {noteOutcome && (
                <SettlementLabel status={noteOutcome} prefix="Note" past />
              )}
            </div>
          )}

          {fixture.modelAdvice && (
            <div
              className={`flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border px-2 py-1.5 ${adviceTone.box}`}
              title="The 1X2 model's favoured selection. The full book-vs-model figures sit under Match Brief."
            >
              <span className={`font-semibold ${adviceTone.label}`}>
                1X2 model favours
              </span>
              <MarketLabelChip
                label={fixture.modelAdvice}
                marketType={marketTypeFromLabel(fixture.modelAdvice)}
                className="min-w-0 break-words"
              />
              {modelAdviceOutcome && (
                <SettlementLabel
                  status={modelAdviceOutcome}
                  prefix="Advice"
                  past
                />
              )}
            </div>
          )}
        </div>
        {action}
      </div>
    </section>
  );
}
