import type { AccaLeg, MarketType } from '../types/fixtures.ts';

/**
 * Central accumulator-construction policy shared by the slate builder and the
 * AI Desk. Keeping the gates here means a ticket can never look different
 * depending on which surface generated it.
 *
 * Every threshold in this file is deliberately evidence-led and conservative:
 * the product only shows a ticket when its legs clear a hard model-EV gate,
 * the combined chance is plausible, and the structure does not compound
 * correlated or margin-heavy exposure.
 */

/** Hard per-leg EV gate: p × odds − 1 must be at least this. */
export const MIN_LEG_EV = 0.04;

/** Odds below this get a stricter leg-EV bar because margin compounds fastest. */
export const SHORT_LEG_ODDS_THRESHOLD = 1.25;
export const SHORT_LEG_MIN_EV = 0.07;

/** Standard tickets carry 2–5 legs; six only when every leg is very likely. */
export const MAX_STANDARD_LEGS = 5;
export const MAX_HIGH_PROBABILITY_LEGS = 6;
export const HIGH_PROBABILITY_AVG = 0.85;

/** Normal tickets must clear this joint model probability to earn a normal stake. */
export const MIN_TICKET_JOINT_PROBABILITY = 0.2;

/**
 * High-odds requests are treated as short-ticket lottery requests. The builder
 * never pads a slip with extra legs just to chase a headline price; anything
 * that still falls short stays short and is labelled a small lottery ticket
 * when its joint probability is below the normal-stake minimum.
 */
export const HIGH_ODDS_REQUEST_THRESHOLD = 6;
export const HIGH_ODDS_REQUEST_MAX_LEGS = 3;

/** Positive ticket EV is mandatory; the builder targets at least this edge. */
export const MIN_TICKET_EV = 0.05;

/** Exposure controls. */
export const MAX_LEGS_PER_LEAGUE = 2;
export const MAX_MARKET_FAMILY_SHARE = 0.4;

/** Fractional Kelly and bankroll caps. */
export const KELLY_FRACTION = 0.25;
export const MAX_TICKET_STAKE_PCT = 0.01;
export const MAX_DAILY_STAKE_PCT = 0.03;
export const MAX_LOTTERY_STAKE_PCT = 0.0025;

export function legEv(odds: number, probability: number): number {
  if (!Number.isFinite(odds) || !Number.isFinite(probability)) return -1;
  return probability * odds - 1;
}

export function legEvThreshold(odds: number): number {
  return Number.isFinite(odds) && odds < SHORT_LEG_ODDS_THRESHOLD
    ? SHORT_LEG_MIN_EV
    : MIN_LEG_EV;
}

export function passesLegEvGate(odds: number, probability: number): boolean {
  if (!(odds > 1) || !(probability > 0) || !(probability <= 1)) return false;
  return legEv(odds, probability) >= legEvThreshold(odds);
}

/** Model probability of an accumulator leg, preferring the framework pModel. */
export function accaLegProbability(leg: AccaLeg): number | null {
  const fw = leg.framework;
  if (fw && typeof fw.pModel === 'number' && Number.isFinite(fw.pModel)) {
    return fw.pModel;
  }
  if (
    typeof leg.fairProbability === 'number' &&
    Number.isFinite(leg.fairProbability)
  ) {
    return leg.fairProbability / 100;
  }
  return null;
}

export function accaLegEv(leg: AccaLeg): number | null {
  const probability = accaLegProbability(leg);
  if (probability === null) return null;
  return legEv(leg.odds, probability);
}

export function passesAccaLegEvGate(leg: AccaLeg): boolean {
  const probability = accaLegProbability(leg);
  if (probability === null) return false;
  return passesLegEvGate(leg.odds, probability);
}

export function jointProbability(probabilities: number[]): number {
  if (probabilities.length === 0) return 0;
  return probabilities.reduce((product, p) => product * p, 1);
}

export function fairOddsFor(probability: number): number | null {
  if (!(probability > 0) || !Number.isFinite(probability)) return null;
  return 1 / probability;
}

export interface TicketPolicyEconomics {
  jointProbability: number;
  fairOdds: number | null;
  breakEvenProbability: number;
  totalOdds: number;
  ev: number;
}

export function evaluateTicketPolicy(
  legs: Array<{ odds: number; probability: number }>
): TicketPolicyEconomics {
  const totalOdds = legs.reduce((product, leg) => product * leg.odds, 1);
  const probability = jointProbability(legs.map((leg) => leg.probability));
  return {
    jointProbability: probability,
    fairOdds: fairOddsFor(probability),
    breakEvenProbability: totalOdds > 1 ? 1 / totalOdds : 0,
    totalOdds,
    ev: probability * totalOdds - 1,
  };
}

export function fractionalKellyStakePct(
  probability: number,
  odds: number,
  fraction = KELLY_FRACTION
): number {
  if (!(odds > 1) || !(probability > 0) || !(probability <= 1)) return 0;
  const b = odds - 1;
  if (!(b > 0)) return 0;
  const fullKelly = (probability * b - (1 - probability)) / b;
  if (!(fullKelly > 0)) return 0;
  return fullKelly * fraction;
}

export interface StakeSuggestion {
  /** Final suggested stake as a fraction of bankroll. */
  stakePct: number;
  /** Uncapped quarter-Kelly fraction, for disclosure. */
  kellyPct: number;
  /** True when the ticket is treated as a small lottery ticket. */
  lottery: boolean;
  /** True when a cap reduced the raw Kelly fraction. */
  capped: boolean;
  ev: number;
}

export function suggestTicketStake(input: {
  probability: number;
  odds: number;
  /** Stake already committed today, as a fraction of bankroll. */
  dailyStakeUsedPct?: number;
  fraction?: number;
}): StakeSuggestion {
  const ev = legEv(input.odds, input.probability);
  if (!(ev > 0)) {
    return { stakePct: 0, kellyPct: 0, lottery: false, capped: false, ev };
  }
  const lottery = input.probability < MIN_TICKET_JOINT_PROBABILITY;
  const kellyPct = fractionalKellyStakePct(
    input.probability,
    input.odds,
    input.fraction ?? KELLY_FRACTION
  );
  const ticketCap = lottery ? MAX_LOTTERY_STAKE_PCT : MAX_TICKET_STAKE_PCT;
  const remainingDaily = Math.max(
    0,
    MAX_DAILY_STAKE_PCT - Math.max(0, input.dailyStakeUsedPct ?? 0)
  );
  const cap = Math.min(ticketCap, remainingDaily);
  const stakePct = Math.min(kellyPct, cap);
  return {
    stakePct,
    kellyPct,
    lottery,
    capped: stakePct < kellyPct,
    ev,
  };
}

/** Market family used for concentration and correlation limits. */
export function marketFamily(market: {
  marketType: MarketType;
  label?: string;
  marketLabel?: string;
  selectionKey?: string;
}): string {
  const key = market.selectionKey ?? '';
  const label = (market.label ?? market.marketLabel ?? '').toLowerCase();
  if (key === 'DC-12' || /^12\b/.test(label)) return 'result-12';
  switch (market.marketType) {
    case '1X2':
      return '1x2';
    case 'Double Chance':
      return 'double-chance';
    case 'Draw No Bet':
      return 'dnb';
    case 'BTTS':
      return 'btts';
    case 'Goals':
      if (/under\s*4\.5|under\s*3\.5|under\s*2\.5|under\s*1\.5|under\s*0\.5/.test(label)) {
        return 'goals-under';
      }
      if (/over\s*0\.5/.test(label)) return 'goals-over-0.5';
      return 'goals';
    default:
      return String(market.marketType);
  }
}

/** Maximum legs allowed from any one market family for a ticket of `size`. */
export function maxFamilyLegs(size: number): number {
  if (size <= 1) return 1;
  return Math.max(1, Math.floor(size * MAX_MARKET_FAMILY_SHARE));
}

export interface ExposureLeg {
  fixtureId: string;
  competition: string;
  marketType: MarketType;
  label?: string;
  marketLabel?: string;
  selectionKey?: string;
}

export interface ExposureCheck {
  ok: boolean;
  violations: string[];
}

/**
 * Structural exposure check for one ticket: one leg per match, at most two
 * legs per league, and no single market family above 40% of the legs.
 */
export function checkTicketExposure(legs: ExposureLeg[]): ExposureCheck {
  const violations: string[] = [];
  if (legs.length === 0) return { ok: true, violations };

  const fixtures = new Map<string, number>();
  for (const leg of legs) {
    fixtures.set(leg.fixtureId, (fixtures.get(leg.fixtureId) ?? 0) + 1);
  }
  if ([...fixtures.values()].some((count) => count > 1)) {
    violations.push('More than one leg from the same match.');
  }

  const leagues = new Map<string, number>();
  for (const leg of legs) {
    const key = leg.competition.trim().toLowerCase() || 'unknown';
    leagues.set(key, (leagues.get(key) ?? 0) + 1);
  }
  for (const [league, count] of leagues) {
    if (count > MAX_LEGS_PER_LEAGUE) {
      violations.push(
        `${count} legs from ${league} (max ${MAX_LEGS_PER_LEAGUE} per league).`
      );
    }
  }

  const families = new Map<string, number>();
  for (const leg of legs) {
    const family = marketFamily(leg);
    families.set(family, (families.get(family) ?? 0) + 1);
  }
  const familyCap = maxFamilyLegs(legs.length);
  for (const [family, count] of families) {
    if (count > familyCap) {
      violations.push(
        `${count} legs from the ${family} market family exceeds the ${Math.round(
          MAX_MARKET_FAMILY_SHARE * 100
        )}% concentration limit.`
      );
    }
  }

  return { ok: violations.length === 0, violations };
}

export function checkAccaLegExposure(legs: AccaLeg[]): ExposureCheck {
  return checkTicketExposure(
    legs.map((leg) => ({
      fixtureId: leg.fixtureId,
      competition: leg.competition,
      marketType: leg.marketType,
      marketLabel: leg.marketLabel,
      label: leg.marketLabel,
    }))
  );
}

/** Detect legs already present on another ticket for the same matchday. */
export function findTicketOverlap(
  legs: Array<{ fixtureId: string; marketId: string }>,
  existing: Array<{ fixtureId: string; marketId: string }>
): string[] {
  const existingFixtures = new Set(existing.map((leg) => leg.fixtureId));
  const existingMarkets = new Set(existing.map((leg) => `${leg.fixtureId}:${leg.marketId}`));
  const overlaps: string[] = [];
  for (const leg of legs) {
    if (existingMarkets.has(`${leg.fixtureId}:${leg.marketId}`)) {
      overlaps.push(`${leg.fixtureId}:${leg.marketId}`);
    } else if (existingFixtures.has(leg.fixtureId)) {
      overlaps.push(leg.fixtureId);
    }
  }
  return [...new Set(overlaps)];
}

/** Cap for a ticket: 5 legs normally, 6 only when the average leg chance ≥85%. */
export function maxLegsForProbabilities(probabilities: number[]): number {
  if (probabilities.length < MAX_HIGH_PROBABILITY_LEGS) return MAX_STANDARD_LEGS;
  const firstSix = probabilities.slice(0, MAX_HIGH_PROBABILITY_LEGS);
  const average = firstSix.reduce((sum, p) => sum + p, 0) / firstSix.length;
  return average >= HIGH_PROBABILITY_AVG
    ? MAX_HIGH_PROBABILITY_LEGS
    : MAX_STANDARD_LEGS;
}
