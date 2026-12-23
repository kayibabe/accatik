import type {
  AccaLeg,
  AccaStrategy,
  Fixture,
  MarketOption,
} from '../types/fixtures.ts';
import { calculateImpliedProbability } from './accaMath.ts';
import { getLeaguePriority } from './leaguePriority.ts';
import {
  filterTicketLegs,
  hasTicketFairProbability,
  isTicketMarketAllowed,
} from './marketPolicy.ts';
import { resolvePick, scoreMarket } from './pickResolver.ts';
import {
  checkTicketExposure,
  HIGH_ODDS_REQUEST_MAX_LEGS,
  HIGH_ODDS_REQUEST_THRESHOLD,
  legEv,
  passesLegEvGate,
} from './ticketPolicy.ts';

export function legFromMarket(fixture: Fixture, market: MarketOption): AccaLeg {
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
    impliedProbability:
      market.impliedProbability || calculateImpliedProbability(market.odds),
    fairProbability: market.fairProbability,
    rationale: market.rationale,
    bookmaker: market.bookmaker,
    locked: false,
    framework: market.framework,
  };
}

/**
 * Open-ended default: the builder continues in fixture ranking order until the
 * target is reached, the qualified pool runs out, or the structural policy cap
 * (five legs, or six at 85%+ average probability) is hit.
 */
export const OPEN_ENDED_LEGS = Number.POSITIVE_INFINITY;

function hasFrameworkDecision(fixture: Fixture): boolean {
  return Boolean(
    fixture.framework ||
      fixture.markets.some((market) => market.framework) ||
      fixture.allMarkets?.some((market) => market.framework)
  );
}

/** Model probability used by the hard leg-EV gate. */
export function marketModelProbability(market: MarketOption): number | null {
  const framework = market.framework;
  if (
    framework &&
    typeof framework.pModel === 'number' &&
    Number.isFinite(framework.pModel)
  ) {
    return framework.pModel;
  }
  if (
    typeof market.fairProbability === 'number' &&
    Number.isFinite(market.fairProbability)
  ) {
    return market.fairProbability / 100;
  }
  return null;
}

export function marketPassesEvGate(market: MarketOption): boolean {
  const probability = marketModelProbability(market);
  if (probability === null) return false;
  return passesLegEvGate(market.odds, probability);
}

export function marketEv(market: MarketOption): number {
  const probability = marketModelProbability(market);
  return probability === null ? -1 : legEv(market.odds, probability);
}

function legProbability(leg: AccaLeg): number {
  const framework = leg.framework;
  if (
    framework &&
    typeof framework.pModel === 'number' &&
    Number.isFinite(framework.pModel)
  ) {
    return framework.pModel;
  }
  if (
    typeof leg.fairProbability === 'number' &&
    Number.isFinite(leg.fairProbability)
  ) {
    return leg.fairProbability / 100;
  }
  return leg.odds > 1 ? 1 / leg.odds : 0;
}

function legsAllowedByPolicy(
  existing: AccaLeg[],
  candidate: AccaLeg
): boolean {
  const prospective = [...existing, candidate];
  if (prospective.length > 6) return false;
  if (prospective.length > 5) {
    const firstSix = prospective.slice(0, 6).map(legProbability);
    const average =
      firstSix.reduce((sum, probability) => sum + probability, 0) /
      firstSix.length;
    if (average < 0.85) return false;
  }
  return checkTicketExposure(
    prospective.map((leg) => ({
      fixtureId: leg.fixtureId,
      competition: leg.competition,
      marketType: leg.marketType,
      marketLabel: leg.marketLabel,
      label: leg.marketLabel,
    }))
  ).ok;
}

export interface BuildOptions {
  /**
   * Offline historical replay only. Archives predate framework decisions, so
   * backtests may explicitly replay the legacy resolver path. Live picks,
   * browser tickets and new shadow-ledger tickets never set this: they require
   * a framework-QUALIFIED assessment on every added leg.
   */
  allowUnassessedReplay?: boolean;
  /**
   * Explicit research override: once the qualified pool is exhausted, admit
   * markets that were assessed but did not clear the framework gate. Never
   * set by the default builder; the ticket labels the result as research.
   */
  allowUnqualified?: boolean;
}

function bestMarketFor(
  fixture: Fixture,
  strategy: AccaStrategy,
  options: BuildOptions = {}
): { market: MarketOption; score: number } | null {
  // Apply selection policy, the fair-probability floor and the hard leg-EV
  // gate before either the board resolver or the framework fallback can
  // nominate a market.
  const eligible = (fixture.allMarkets ?? fixture.markets).filter(
    (market) =>
      isTicketMarketAllowed(market, fixture) && marketPassesEvGate(market)
  );
  const resolved = resolvePick(fixture, strategy, eligible);

  // Only an explicitly offline replay may use an unassessed archived fixture.
  if (!hasFrameworkDecision(fixture)) {
    if (!options.allowUnassessedReplay || !resolved) return null;
    return { market: resolved, score: scoreMarket(fixture, resolved, strategy) };
  }

  const qualified = eligible.filter(
    (market) => market.framework?.status === 'QUALIFIED'
  );
  // Product, replay and measurement tickets all stop here. An unqualified leg
  // can remain visible as research, but it cannot enter a recorded ticket
  // unless the caller explicitly asked for a research boost.
  if (qualified.length === 0 && !options.allowUnqualified) return null;

  const pool =
    qualified.length > 0
      ? qualified
      : options.allowUnqualified
        ? eligible
        : [];
  if (pool.length === 0) return null;

  const byStrategy = (market: MarketOption): number =>
    scoreMarket(fixture, market, strategy);

  let chosen: MarketOption | null = null;
  if (resolved && pool.some((market) => market.id === resolved.id)) {
    chosen = resolved;
  } else {
    let bestScore = -Infinity;
    for (const market of pool) {
      const score = byStrategy(market);
      if (score > bestScore) {
        bestScore = score;
        chosen = market;
      }
    }
  }
  if (!chosen) return null;

  // Same-match alternative comparison: when several eligible sides of the same
  // market type are available on this fixture, take the higher model-EV side
  // instead of blindly taking the higher-probability side.
  const sameType = pool.filter(
    (market) => market.marketType === chosen!.marketType
  );
  if (sameType.length > 1) {
    const higherEv = sameType.reduce((best, market) =>
      marketEv(market) > marketEv(best) ? market : best
    );
    if (marketEv(higherEv) > marketEv(chosen) + 1e-9) {
      chosen = higherEv;
    }
  }

  return { market: chosen, score: byStrategy(chosen) };
}

/**
 * Builds the candidate pool for a pre-match accumulator.
 *
 * Only genuinely upcoming fixtures are eligible. Live and finished matches
 * used to top up short tickets, which quietly turned a pre-match slip into a
 * bet on a game that had already started (and whose archived price was often
 * captured after kickoff). The builder now leaves the ticket short instead.
 */
function selectPools(fixtures: Fixture[], usedFixtureIds: Set<string>): Fixture[][] {
  const upcoming = fixtures.filter(
    (f) =>
      !usedFixtureIds.has(f.id) &&
      f.status === 'Scheduled' &&
      !f.awaitingResult &&
      f.markets.length > 0
  );

  return upcoming.length > 0 ? [upcoming] : [];
}

/**
 * "Most Likely" mode reads as a ranking, so the final slip is ordered from the
 * highest margin-adjusted probability to the lowest (stable for exact ties).
 */
function rankForDisplay(legs: AccaLeg[], strategy: AccaStrategy): AccaLeg[] {
  if (strategy !== 'probability') return legs;
  return [...legs].sort(
    (a, b) => (b.fairProbability ?? 0) - (a.fairProbability ?? 0)
  );
}

/** Outcome of one tops-up attempt, including why it stopped short. */
export interface AccaBuild {
  legs: AccaLeg[];
  targetOdds: number;
  reached: boolean;
  /** The leg budget stopped the build before the target. */
  cappedAtLegs: boolean;
  /**
   * The qualified pool ran out before the target. No shape or Boost can add
   * another leg automatically; only a manual pick can.
   */
  poolExhausted: boolean;
  /** Qualified fixture candidates the build could draw from. */
  candidateCount: number;
  /** True when no qualifying leg survived the EV/probability/exposure gates. */
  noValue?: boolean;
  /** Empty-ticket copy when the gates leave nothing to build. */
  noValueReason?: string;
}

/**
 * Tops an accumulator up to `targetOdds` using the same ranking rules the
 * server uses for its curated ticket, so the recommended slip and the
 * auto-completed slip never disagree on quality.
 */
export function completeAccaToTargetOdds(
  fixtures: Fixture[],
  existingLegs: AccaLeg[],
  targetOdds: number,
  strategy: AccaStrategy,
  maxLegs = OPEN_ENDED_LEGS,
  options: BuildOptions = {}
): AccaLeg[] {
  return buildAccaToTargetOdds(
    fixtures,
    existingLegs,
    targetOdds,
    strategy,
    maxLegs,
    options
  ).legs;
}

/**
 * The full build with diagnostics. `completeAccaToTargetOdds` is the legs-only
 * wrapper; callers that need to explain a shortfall read this instead.
 */
export function buildAccaToTargetOdds(
  fixtures: Fixture[],
  existingLegs: AccaLeg[],
  targetOdds: number,
  strategy: AccaStrategy,
  maxLegs = OPEN_ENDED_LEGS,
  options: BuildOptions = {}
): AccaBuild {
  // Existing legs can come from a cached slate, a saved slip or a manual click.
  // Re-check selection and fair probability before the early target return can
  // preserve them. A manual pick is an explicit user choice, so it survives a
  // rebuild even when the framework would not have chosen it or it sits below
  // the floor; auto-built legs must still clear both gates.
  const legCap = Number.isFinite(maxLegs)
    ? Math.max(1, Math.round(maxLegs))
    : OPEN_ENDED_LEGS;
  // A high-odds request is a short-ticket lottery request, not a licence to
  // keep adding legs until the headline price is reached.
  const effectiveLegCap =
    Number.isFinite(targetOdds) && targetOdds >= HIGH_ODDS_REQUEST_THRESHOLD
      ? Math.min(legCap, HIGH_ODDS_REQUEST_MAX_LEGS)
      : legCap;
  const legs: AccaLeg[] = filterTicketLegs(existingLegs)
    .filter(
      (leg) =>
        leg.manual === true || hasTicketFairProbability(leg.fairProbability)
    )
    .filter(
      (leg) =>
        options.allowUnassessedReplay === true ||
        options.allowUnqualified === true ||
        leg.manual === true ||
        leg.framework?.status === 'QUALIFIED'
    )
    .slice(0, effectiveLegCap);
  const usedFixtureIds = new Set(legs.map((leg) => leg.fixtureId));

  let currentProduct = legs.reduce((acc, leg) => acc * leg.odds, 1);
  if (legs.length > 0 && currentProduct >= targetOdds) {
    return {
      legs: rankForDisplay(legs, strategy),
      targetOdds,
      reached: true,
      cappedAtLegs: false,
      poolExhausted: false,
      candidateCount: 0,
      noValue: false,
    };
  }

  const candidates = selectPools(fixtures, usedFixtureIds)
    .flatMap((pool) =>
      pool
        .map((fixture) => {
          const best = bestMarketFor(fixture, strategy, options);
          if (!best) return null;
          return {
            fixture,
            market: best.market,
            // Band the fit so league prestige breaks ties between similar picks
            // instead of letting a 0.01 odds difference override a bigger league.
            band: Math.round(best.score * 20),
            leagueRank: getLeaguePriority(fixture.competition, fixture.country),
          };
        })
        .filter(
          (candidate): candidate is NonNullable<typeof candidate> =>
            candidate !== null
        )
        .sort((a, b) => {
          if (b.band !== a.band) return b.band - a.band;
          if (a.leagueRank !== b.leagueRank) return a.leagueRank - b.leagueRank;
          return (
            (a.fixture.kickoffTimestamp ?? 0) -
            (b.fixture.kickoffTimestamp ?? 0)
          );
        })
    );

  for (const candidate of candidates) {
    if (legs.length >= effectiveLegCap) break;
    if (legs.length > 0 && currentProduct >= targetOdds) break;

    const nextLeg = legFromMarket(candidate.fixture, candidate.market);
    if (!legsAllowedByPolicy(legs, nextLeg)) continue;

    legs.push(nextLeg);
    usedFixtureIds.add(candidate.fixture.id);
    currentProduct *= candidate.market.odds;
  }

  // Deliberately no "upgrade unlocked legs" pass here. Swapping a
  // recommended 1.25 pick for a 3.00 longshot to reach a headline target is
  // how a high-probability slip became a negative-EV lottery ticket.
  const reached = currentProduct >= targetOdds;
  const cappedAtLegs = !reached && legs.length >= effectiveLegCap;
  const noValue = legs.length === 0;
  return {
    legs: rankForDisplay(legs, strategy),
    targetOdds,
    reached,
    cappedAtLegs,
    // The loop only ends without the target when the pool ran out or the
    // budget stopped it, so an uncapped shortfall means nothing is left.
    poolExhausted: !reached && !cappedAtLegs,
    candidateCount: candidates.length,
    noValue,
    noValueReason: noValue
      ? 'No value today: no qualifying selection cleared the hard leg-EV, joint-probability and exposure gates.'
      : undefined,
  };
}

/** The curated slip shown on load: the engine run with no pre-existing legs. */
export function buildRecommendedAcca(
  fixtures: Fixture[],
  targetOdds: number,
  strategy: AccaStrategy,
  maxLegs = OPEN_ENDED_LEGS,
  options: BuildOptions = {}
): AccaLeg[] {
  return completeAccaToTargetOdds(fixtures, [], targetOdds, strategy, maxLegs, options);
}
