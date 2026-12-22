import type {
  AccaLeg,
  Fixture,
  MarketOption,
  PriceQuality,
} from '../types/fixtures.ts';
import type { MarketFrameworkAssessment } from '../framework/assessment.ts';
import type {
  ConfidenceClass,
  FrameworkStatus,
} from '../framework/config.ts';
import { DEFAULT_FRAMEWORK_CONFIG } from '../framework/config.ts';
import type { PickCandidate } from './pickSelection.ts';
import { frameworkDecisionCopy } from './frameworkCopy.ts';
import { inferPriceQuality } from './priceQuality.ts';

/**
 * The one honest verdict a match card may show.
 *
 * The card used to call the de-vigged book probability a "model" probability
 * and always rendered an angle, even when the framework rejected it. This
 * layer joins the framework's own numbers to the Pick Guide's value gate, so
 * the same decision powers the card and the ticket builder.
 */
export type ValueVerdictState =
  | 'value'
  | 'no-value'
  | 'no-model'
  | 'no-pick'
  | 'settled';

export interface ValueVerdictNumbers {
  /** Model and fair probabilities are percentages, not fractions. */
  pModel: number | null;
  pFair: number | null;
  /** Model minus fair book probability, in percentage points. */
  edgePts: number | null;
  ev: number | null;
  evStress: number | null;
  /** Model break-even price, 1 ÷ pModel (display only). */
  fairOdds: number | null;
  /** Book's implied probability at the quoted price, in percent. */
  impliedPct: number | null;
  /** Model minus price-implied probability, in percentage points. */
  edgeVsPricePts: number | null;
  /** No-vig fair price implied by the fair probability, 100 ÷ pFair. */
  fairBookOdds: number | null;
  /** Quoted price against the model break-even, in percent. Negative is short. */
  priceVsBreakEvenPct: number | null;
  confidence: ConfidenceClass | null;
  oddsAgeSeconds: number | null;
  marketComplete: boolean;
  staked: boolean;
  stakeUnits: number | null;
  sampleHome: number | null;
  sampleAway: number | null;
  leagueMatches: number | null;
  /** Latest pre-kickoff quote from the shadow ledger, when one was recorded. */
  closingOdds: number | null;
  /** Percent beat/miss versus the closing quote: (placed ÷ closing) − 1. */
  clvPct: number | null;
}

export interface ValueVerdict {
  state: ValueVerdictState;
  market: MarketOption | null;
  framework: MarketFrameworkAssessment | null;
  frameworkStatus: FrameworkStatus | null;
  numbers: ValueVerdictNumbers;
  priceQuality: PriceQuality;
  /** True only when the Pick Guide's value gate passes. */
  eligible: boolean;
  /** Why the gate failed, in user-facing language. */
  reason: string | null;
  /** Full gate checklist lines, useful in a tooltip. */
  reasons: string[];
}

const toPercent = (value: number | null | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.round(value * 1000) / 10
    : null;

const round1 = (value: number): number => Math.round(value * 10) / 10;

/**
 * Resolves the decision for the market the card would display.
 *
 * `candidate` is the Pick Guide's evaluation of the same market. When the
 * angle is not ticket-eligible the candidate is null, and the card must say
 * "no bet" rather than present the price as a model recommendation.
 */
export function buildValueVerdict(
  fixture: Fixture,
  market: MarketOption | null,
  candidate: PickCandidate | null
): ValueVerdict {
  const framework = market?.framework ?? null;
  const value = framework?.value ?? null;
  const model = fixture.framework?.model ?? null;
  const settled = fixture.status === 'Finished' || fixture.status === 'Void';
  const edgeFraction = value?.edge ?? framework?.edge ?? null;
  const pModel = toPercent(value?.pModel ?? framework?.pModel);
  const pFair = toPercent(value?.pFair ?? framework?.pFair);
  const price =
    market && Number.isFinite(market.odds) && market.odds > 1 ? market.odds : null;
  const impliedPct = price === null ? null : round1(100 / price);
  const breakEvenOdds =
    value?.fairOdds ??
    framework?.fairOdds ??
    (pModel !== null && pModel > 0 ? 100 / pModel : null);
  const fairBookOdds = pFair !== null && pFair > 0 ? 100 / pFair : null;

  const numbers: ValueVerdictNumbers = {
    pModel,
    pFair,
    edgePts:
      edgeFraction !== null ? toPercent(edgeFraction) : candidate?.edgePts ?? null,
    ev: value?.ev ?? framework?.ev ?? candidate?.ev ?? null,
    evStress:
      value?.evStress ?? framework?.evStress ?? candidate?.evStress ?? null,
    fairOdds: breakEvenOdds,
    impliedPct,
    edgeVsPricePts:
      pModel !== null && impliedPct !== null ? round1(pModel - impliedPct) : null,
    fairBookOdds,
    priceVsBreakEvenPct:
      price !== null && breakEvenOdds !== null && breakEvenOdds > 0
        ? round1((price / breakEvenOdds - 1) * 100)
        : null,
    confidence: framework?.confidence ?? candidate?.confidence ?? null,
    oddsAgeSeconds: framework?.oddsAgeSeconds ?? null,
    marketComplete: framework?.marketComplete ?? false,
    staked: framework?.staked === true,
    stakeUnits: framework?.staked
      ? DEFAULT_FRAMEWORK_CONFIG.standardStakeUnits
      : null,
    sampleHome: model && Number.isFinite(model.sampleHome) ? model.sampleHome : null,
    sampleAway: model && Number.isFinite(model.sampleAway) ? model.sampleAway : null,
    leagueMatches:
      model && Number.isFinite(model.leagueMatches) ? model.leagueMatches : null,
    closingOdds:
      market && typeof market.closingOdds === 'number' && market.closingOdds > 1
        ? market.closingOdds
        : null,
    clvPct:
      market &&
      typeof market.closingOdds === 'number' &&
      market.closingOdds > 1 &&
      Number.isFinite(market.odds)
        ? Math.round((market.odds / market.closingOdds - 1) * 1000) / 10
        : null,
  };

  const priceQuality = inferPriceQuality(fixture);

  if (!market) {
    return {
      state: 'no-pick',
      market: null,
      framework: null,
      frameworkStatus: null,
      numbers,
      priceQuality,
      eligible: false,
      reason: 'No priced market is available for this match.',
      reasons: [],
    };
  }

  if (settled) {
    return {
      state: 'settled',
      market,
      framework,
      frameworkStatus: framework?.status ?? null,
      numbers,
      priceQuality,
      eligible: candidate?.eligible ?? false,
      reason: null,
      reasons: [],
    };
  }

  if (numbers.pModel === null || numbers.pFair === null) {
    return {
      state: 'no-model',
      market,
      framework,
      frameworkStatus: framework?.status ?? null,
      numbers,
      priceQuality,
      eligible: false,
      reason:
        'We have no rating for this market, so the book price is shown for context only.',
      reasons: [],
    };
  }

  const eligible = candidate?.eligible ?? false;
  const reasons = candidate?.rejectionReasons ?? [
    'This market did not clear our checks.',
  ];
  const statusReason =
    framework && framework.status !== 'QUALIFIED'
      ? frameworkDecisionCopy(framework.status, framework.reasonCodes)
      : null;

  return {
    state: eligible ? 'value' : 'no-value',
    market,
    framework,
    frameworkStatus: framework?.status ?? null,
    numbers,
    priceQuality,
    eligible,
    reason: eligible
      ? null
      : statusReason ?? reasons[0] ?? 'This market did not clear our checks.',
    reasons,
  };
}

/** Shared display helper: does this verdict carry a model probability? */
export function hasModelNumbers(verdict: ValueVerdict): boolean {
  return verdict.numbers.pModel !== null && verdict.numbers.pFair !== null;
}

/** Compact gate summary for a tooltip: threshold plus measured edge and return. */
export function valueGateSummary(verdict: ValueVerdict): string {
  const { numbers } = verdict;
  const requiredEdge = round1(DEFAULT_FRAMEWORK_CONFIG.minEdge * 100);
  const edge = numbers.edgePts === null ? '—' : `${numbers.edgePts.toFixed(1)} points`;
  const ev =
    numbers.ev === null ? '—' : `${(numbers.ev * 100).toFixed(1)}%`;
  const stress =
    numbers.evStress === null
      ? '—'
      : `${(numbers.evStress * 100).toFixed(1)}%`;
  return `Required edge ${requiredEdge} points · measured ${edge} · expected return ${ev} · cautious ${stress}`;
}

/**
 * Ticket-level consequence of the market this card is showing.
 *
 * A single pick may look good and still make the ticket worse when its legs
 * share a competition or a team. The card shows the combined EV and the
 * dependence review instead of treating each leg as independent.
 */
export interface TicketImpact {
  /** True when this exact market is already one of the selected legs. */
  inTicket: boolean;
  legCount: number;
  /** Combined EV of the ticket before adding the candidate, as a fraction. */
  beforeEv: number | null;
  beforeEvStress: number | null;
  /** Combined EV as a fraction, or null when a leg has no model numbers. */
  combinedEv: number | null;
  combinedEvStress: number | null;
  /** Legs in the ticket that carry no framework probability. */
  missingModelLegs: number;
  correlations: string[];
}

interface LegNumbers {
  pModel: number;
  pStress: number;
  odds: number;
}

function numbersFor(leg: Pick<AccaLeg, 'framework' | 'odds'>): LegNumbers | null {
  const framework = leg.framework;
  const pModel = framework?.value?.pModel ?? framework?.pModel ?? null;
  const pStress = framework?.value?.pStress ?? framework?.pStress ?? pModel;
  if (pModel === null || pStress === null) return null;
  if (!Number.isFinite(pModel) || !Number.isFinite(pStress)) return null;
  if (pModel <= 0 || pStress <= 0 || !Number.isFinite(leg.odds) || leg.odds <= 1) {
    return null;
  }
  return { pModel, pStress, odds: leg.odds };
}

function combinedMetrics(legs: AccaLeg[]): {
  ev: number | null;
  evStress: number | null;
  missing: number;
} {
  let p = 1;
  let pStress = 1;
  let odds = 1;
  let missing = 0;
  for (const leg of legs) {
    const numbers = numbersFor(leg);
    if (!numbers) {
      missing += 1;
      continue;
    }
    p *= numbers.pModel;
    pStress *= numbers.pStress;
    odds *= numbers.odds;
  }
  if (missing > 0) return { ev: null, evStress: null, missing };
  return { ev: p * odds - 1, evStress: pStress * odds - 1, missing };
}

function candidateLeg(fixture: Fixture, market: MarketOption): AccaLeg {
  return {
    fixtureId: fixture.id,
    homeTeam: fixture.homeTeam,
    awayTeam: fixture.awayTeam,
    competition: fixture.competition,
    matchDate: fixture.matchDate,
    kickoffTime: fixture.kickoffTime,
    marketId: market.id,
    marketLabel: market.label,
    marketType: market.marketType,
    odds: market.odds,
    impliedProbability: market.impliedProbability,
    fairProbability: market.fairProbability,
    rationale: market.rationale,
    bookmaker: market.bookmaker,
    framework: market.framework,
  };
}

function sharesTeam(leg: AccaLeg, fixture: Fixture): boolean {
  const teams = new Set([fixture.homeTeam, fixture.awayTeam]);
  return teams.has(leg.homeTeam) || teams.has(leg.awayTeam);
}

function correlationWarnings(
  fixture: Fixture,
  others: AccaLeg[],
  sameFixtureLegs: number
): string[] {
  const warnings: string[] = [];
  if (sameFixtureLegs > 0) {
    warnings.push('Another selection from this match is already in the ticket');
  }
  const sameCompetition = others.filter(
    (leg) => leg.competition === fixture.competition
  ).length;
  if (sameCompetition > 0) {
    warnings.push(
      `Shares ${fixture.competition} with ${sameCompetition} other leg${
        sameCompetition === 1 ? '' : 's'
      }`
    );
  }
  const sharedTeam = others.filter((leg) => sharesTeam(leg, fixture)).length;
  if (sharedTeam > 0) {
    warnings.push(
      `Shares a team with ${sharedTeam} other leg${sharedTeam === 1 ? '' : 's'}`
    );
  }
  return warnings;
}

/**
 * Builds the ticket impact for a card. When the market is already in the
 * ticket the whole ticket is measured; otherwise the candidate is treated as
 * an addition so the user can see what taking it would do.
 */
export function buildTicketImpact(
  fixture: Fixture,
  market: MarketOption | null,
  selectedLegs: AccaLeg[]
): TicketImpact | null {
  if (selectedLegs.length === 0) return null;
  const inTicket = selectedLegs.some(
    (leg) =>
      leg.fixtureId === fixture.id && (!market || leg.marketId === market.id)
  );
  if (!inTicket && !market) return null;
  if (!inTicket && market && numbersFor(market) === null) return null;

  const sameFixtureLegs = selectedLegs.filter(
    (leg) => leg.fixtureId === fixture.id && leg.marketId !== market?.id
  ).length;
  const others = selectedLegs.filter((leg) => leg.fixtureId !== fixture.id);
  if (others.length === 0 && !inTicket) return null;

  const evaluation = inTicket
    ? selectedLegs
    : [...selectedLegs, candidateLeg(fixture, market as MarketOption)];
  const metrics = combinedMetrics(evaluation);
  // Only meaningful when the candidate is an addition: the delta between the
  // ticket as it stands and the ticket with this leg is what the user decides on.
  const before = inTicket ? null : combinedMetrics(selectedLegs);

  return {
    inTicket,
    legCount: evaluation.length,
    beforeEv: before?.ev ?? null,
    beforeEvStress: before?.evStress ?? null,
    combinedEv: metrics.ev,
    combinedEvStress: metrics.evStress,
    missingModelLegs: metrics.missing,
    correlations: correlationWarnings(fixture, others, sameFixtureLegs),
  };
}
