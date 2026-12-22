import type {
  AccaLeg,
  MarketTicketTierId,
  TicketEconomicsSummary,
  TicketGuardSummary,
} from '../types/fixtures.ts';
import {
  calculateCombinedImpliedProbability,
  calculateTotalOdds,
} from './accaMath.ts';
import { combinedFairProbability } from './probability.ts';
import {
  hasTicketFairProbability,
  MIN_TICKET_FAIR_PROBABILITY,
} from './marketPolicy.ts';

/**
 * Structural guard for accumulator recommendations.
 *
 * Every leg is bought at a price that already contains the bookmaker's margin.
 * Those margins multiply: with a 10.9% book, a 3-leg ticket starts ~27% behind
 * and an 8-leg ticket ~56% behind, no matter how good the individual picks
 * look. The guard does two things:
 *
 *   1. It caps the headline ticket at three legs (two when the average price is
 *      so short that the margin compounds fastest). Historical flat-stake
 *      evidence: 1–3 leg tickets were positive while 4+ leg tickets lost
 *      ~49% ROI over hundreds of settled shadow tickets.
 *   2. It withholds the "recommended" label when the de-vigged chance is far
 *      below the break-even rate the quoted price needs.
 *
 * It does not pretend a ticket is positive-EV. It only stops the product from
 * presenting a structurally losing ticket as a recommendation.
 *
 * Wide research slips use a separate mode: every leg is retained for review,
 * with the recommendation label withheld and full-ticket economics shown.
 */
export const MAX_RECOMMENDED_LEGS = 3;

/**
 * A ticket must beat fair, not merely sit close to it. Because the fair
 * probability is de-vigged from the same bookmaker prices, this threshold is
 * effectively unreachable without an independent model — which is the honest
 * state of the product today. The gate still caps the shape and explains the
 * negative EV instead of pretending the ticket is a recommendation.
 */
export const MIN_RECOMMENDED_EDGE_PTS = 0;

/** Average leg price below this is capped at two legs. */
const SHORT_PRICE_THRESHOLD = 1.2;

export type TicketEconomics = TicketEconomicsSummary;

export interface TicketGuardOptions {
  /** Absolute ceiling, regardless of price. Defaults to the recommended cap. */
  maxLegs?: number;
  /** Edge (in points) required to keep the recommended label. */
  minEdgePts?: number;
  /** Keep locked selections even when they push past the cap. */
  preserveLocked?: boolean;
  /**
   * Research/shadow tickets only. Skips the short-price cap and never grants
   * the "recommended" label. The 2–5 leg framework cap still applies, so a
   * large target is left short rather than padded with extra legs.
   */
  researchMode?: boolean;
  /**
   * Positive Reads wide slips. Keeps every leg for review, never grants the
   * "recommended" label and grades economics on the full slip. Unlike
   * `researchMode`, this deliberately has no 2–5 leg cap.
   */
  wideResearchSlip?: boolean;
  /**
   * Grade the whole slip without trimming it. Used by the open-ended ticket
   * builder: the target decides the leg count, while the guard still reports
   * the compounding margin and withholds the recommended label past three.
   */
  keepAllLegs?: boolean;
  /**
   * Market-priced tier mode. The ticket is disclosed as a likely-winners pick
   * built from de-vigged prices, not as a positive-edge recommendation: the
   * structural trim and fair-probability floor are skipped (the tier builder
   * already fixed the shape), and the verdict reports honest negative EV and
   * the bookmaker margin instead of withholding the ticket.
   */
  marketTier?: MarketTicketTierId;
}

export interface TicketGuardResult extends TicketGuardSummary {
  legs: AccaLeg[];
}

const round1 = (value: number): number => Math.round(value * 10) / 10;

const round2 = (value: number): number => Math.round(value * 100) / 100;

export function ticketEconomics(legs: AccaLeg[]): TicketEconomics {
  if (legs.length === 0) {
    return {
      legCount: 0,
      totalOdds: 0,
      fairChance: 0,
      breakEvenChance: 0,
      edgePts: 0,
      expectedRoi: 0,
      combinedOverround: 1,
      basis: 'fair',
    };
  }

  const rawProduct = legs.reduce((product, leg) => product * leg.odds, 1);
  // `combinedFairProbability` silently falls back to the implied probability
  // per leg, so the basis has to be decided from the legs themselves.
  const basis: 'fair' | 'implied' = legs.every((leg) =>
    Number.isFinite(leg.fairProbability)
  )
    ? 'fair'
    : 'implied';
  const fairChance =
    combinedFairProbability(legs) ??
    calculateCombinedImpliedProbability(legs);
  const breakEvenChance = rawProduct > 1 ? 100 / rawProduct : 0;
  const edgePts = fairChance - breakEvenChance;
  const expectedRoi = fairChance * rawProduct - 100;
  const combinedOverround =
    fairChance > 0 ? breakEvenChance / fairChance : 1;

  return {
    legCount: legs.length,
    totalOdds: calculateTotalOdds(legs),
    fairChance: round1(fairChance),
    breakEvenChance: round1(breakEvenChance),
    edgePts: round1(edgePts),
    expectedRoi: round1(expectedRoi),
    combinedOverround: round2(combinedOverround),
    basis,
  };
}

/**
 * Price-aware ceiling. Short legs compound the same percentage margin into a
 * much larger absolute loss, so an ultra-short ticket is held to two legs even
 * though three is the normal maximum. The average is taken over the legs that
 * would actually be kept, not the whole candidate pool: a single long price
 * must not disguise three ultra-short legs.
 */
export function recommendedLegCap(legs: AccaLeg[]): number {
  if (legs.length <= 1) return legs.length;
  const ceiling = Math.min(MAX_RECOMMENDED_LEGS, legs.length);
  return priceAwareCap(legs.slice(0, ceiling));
}

function averageOdds(legs: AccaLeg[]): number {
  const product = legs.reduce((total, leg) => total * leg.odds, 1);
  return product ** (1 / legs.length);
}

function priceAwareCap(shortlist: AccaLeg[]): number {
  if (shortlist.length < 2) return shortlist.length;
  return averageOdds(shortlist) < SHORT_PRICE_THRESHOLD
    ? Math.min(2, shortlist.length)
    : shortlist.length;
}

/**
 * Trim a ticket to the recommended shape and grade it. Selection order is
 * preserved, so the legs the engine ranked highest survive the trim.
 */
export function guardTicket(
  legs: AccaLeg[],
  options: TicketGuardOptions = {}
): TicketGuardResult {
  if (legs.length === 0) {
    return {
      legs: [],
      economics: ticketEconomics([]),
      recommended: false,
      reason: 'No selections yet.',
      originalLegCount: 0,
      trimmedCount: 0,
    };
  }

  const minEdge = options.minEdgePts ?? MIN_RECOMMENDED_EDGE_PTS;

  // A market-priced tier is a fixed three-leg shape. If a manual edit pushes
  // the slip past that shape, the wide-research verdict takes over rather than
  // continuing to call it a tier pick.
  if (options.wideResearchSlip) {
    const economics = ticketEconomics(legs);
    const legNoun = legs.length === 1 ? 'leg' : 'legs';
    const reasons = [
      `Wide research slip: all ${legs.length} ${legNoun} are retained for review. This ticket is not a recommendation because bookmaker margin compounds with each added leg.`,
    ];
    if (economics.basis === 'implied') {
      reasons.push(
        'No de-vigged price is available for every leg, so the chance shown still includes the bookmaker margin.'
      );
    } else if (economics.edgePts <= minEdge) {
      reasons.push(
        `Fair chance ${economics.fairChance.toFixed(1)}% is ${Math.abs(
          economics.edgePts
        ).toFixed(1)} points below the ${economics.breakEvenChance.toFixed(
          1
        )}% this price needs, so the ticket is negative-EV.`
      );
    } else {
      reasons.push(
        'A positive leg-level edge does not grant the recommended label to a wide slip.'
      );
    }
    return {
      legs,
      economics,
      recommended: false,
      reason: reasons.join(' '),
      originalLegCount: legs.length,
      trimmedCount: 0,
    };
  }

  if (options.marketTier) {
    const economics = ticketEconomics(legs);
    const tierLabel =
      options.marketTier === 'conservative' ? 'Conservative' : 'Balanced';
    const averageMargin =
      legs.length === 0
        ? 0
        : round2(
            legs.reduce((sum, leg) => {
              const fair = Number.isFinite(leg.fairProbability)
                ? (leg.fairProbability as number) / 100
                : 1 / leg.odds;
              return sum + (1 - fair * leg.odds) * 100;
            }, 0) / legs.length
          );
    const reasons = [
      `Market-priced ${tierLabel} ticket: picks the most likely combination in the tier's odds band from de-vigged prices. This is a disclosed likely-winners pick, not a positive-edge recommendation.`,
    ];
    if (economics.basis === 'fair') {
      reasons.push(
        `Fair chance ${economics.fairChance.toFixed(1)}% vs ${economics.breakEvenChance.toFixed(1)}% break-even (${economics.edgePts >= 0 ? '+' : ''}${economics.edgePts.toFixed(1)} pts); expected return ${economics.expectedRoi.toFixed(1)}%.`
      );
      reasons.push(
        `Average bookmaker margin paid per leg: ${averageMargin.toFixed(1)}%. The margin is disclosed rather than hidden.`
      );
    } else {
      reasons.push(
        'No de-vigged price is available for every leg, so the chance shown still includes the bookmaker margin.'
      );
    }
    return {
      legs,
      economics,
      recommended: economics.basis === 'fair' && legs.length >= 2,
      reason: reasons.join(' '),
      originalLegCount: legs.length,
      trimmedCount: 0,
      marketPriced: true,
      marketTier: options.marketTier,
      marketLabel: tierLabel,
      averageMargin,
    };
  }

  // Locks choose *which* legs survive the trim, never whether the cap applies.
  const ordered = options.preserveLocked
    ? [...legs.filter((leg) => leg.locked), ...legs.filter((leg) => !leg.locked)]
    : legs;

  const research = options.researchMode === true;
  const cap = MAX_RECOMMENDED_LEGS;
  const ceiling = Math.max(
    1,
    Math.min(options.maxLegs ?? cap, cap, legs.length)
  );
  const shortlist = ordered.slice(0, ceiling);
  const keptSet = new Set(
    research ? shortlist : shortlist.slice(0, priceAwareCap(shortlist))
  );
  // Open-ended slips are graded whole: the builder has already stopped at the
  // target, so trimming here would silently undo the user's target.
  const kept = options.keepAllLegs
    ? legs
    : legs.filter((leg) => keptSet.has(leg));

  const economics = ticketEconomics(kept);
  const fairFloor =
    kept.length > 0 &&
    kept.every((leg) => hasTicketFairProbability(leg.fairProbability));
  const trimmedCount = legs.length - kept.length;
  const overRecommended = kept.length > MAX_RECOMMENDED_LEGS;
  // A ticket priced from implied probabilities can never clear the gate: the
  // margin is already baked into those numbers, so an "edge" there is just a
  // rounding artifact.
  const recommended =
    !research &&
    !overRecommended &&
    kept.length >= 2 &&
    fairFloor &&
    economics.basis === 'fair' &&
    economics.edgePts > minEdge;

  const reasons: string[] = [];
  if (research) {
    reasons.push(
      'Research ticket: short-price legs are allowed, but the 2–5 leg framework cap still applies and this is not a recommendation.'
    );
  }
  if (overRecommended) {
    reasons.push(
      `${kept.length} legs is past the ${MAX_RECOMMENDED_LEGS}-leg recommendation: every extra leg multiplies the bookmaker margin, so this ticket is graded but not recommended.`
    );
  }
  if (trimmedCount > 0) {
    reasons.push(
      `Capped at ${kept.length} legs so the bookmaker margin cannot compound further.`
    );
  }
  if (kept.length < 2) {
    reasons.push('A single selection is not an accumulator.');
  } else {
    if (economics.basis === 'implied') {
      reasons.push(
        'No de-vigged price is available for every leg, so the chance shown still includes the bookmaker margin.'
      );
    }
    if (!fairFloor) {
      reasons.push(
        `Every leg needs a de-vigged probability of at least ${MIN_TICKET_FAIR_PROBABILITY}%; remove or replace below-floor legs before this can be recommended.`
      );
    }
    if (economics.edgePts <= minEdge) {
      reasons.push(
        `Fair chance ${economics.fairChance.toFixed(1)}% is ${Math.abs(
          economics.edgePts
        ).toFixed(1)} points below the ${economics.breakEvenChance.toFixed(
          1
        )}% this price needs, so the ticket is negative-EV.`
      );
    } else if (economics.basis === 'fair' && fairFloor) {
      reasons.push(
        `Price beats fair by ${economics.edgePts.toFixed(1)} points.`
      );
    }
  }

  return {
    legs: kept,
    economics,
    recommended,
    reason: reasons.join(' '),
    originalLegCount: legs.length,
    trimmedCount,
  };
}
