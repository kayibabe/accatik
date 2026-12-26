import type { AccaLeg, Fixture, MarketOption, MarketType } from '../types/fixtures.ts';
import type { MarketFrameworkAssessment } from '../framework/assessment.ts';

type TicketFixtureContext = Pick<Fixture, 'homeTeam' | 'awayTeam'> &
  Partial<Pick<Fixture, 'competition' | 'modelProbabilities'>>;
import {
  isHalfGoalSelectionKey,
  resolveMarketSelection,
} from './marketSelection.ts';

/**
 * Which selections are allowed onto a ticket.
 *
 * This is deliberately separate from what the board can display. A market can
 * still be priced, settled and charted while being barred from new tickets.
 * The goals lab (scripts/goals-lab.ts) found no tradeable Over 1.5 or Under 3.5
 * edge after calibration, so those two selections stay analytics-only until a
 * narrower rule survives fresh out-of-sample evidence.
 *
 * Longshot totals stay analytics-only above 4.5. The inception loss review
 * found Over 4.5+ and Under 0.5 among the largest loss concentrations, with
 * hit rates of roughly 3–18%. The operator re-enabled the 4.5 line on both
 * sides, so goal lines above 4.5 stay barred, and the leg review extended the
 * same rule to Under 1.5 and below (Under 1: 7.8% hit, -44.2% ROI; Under 1.5:
 * 22.6%, -12.0%). The raw ladder is always visible for research and settlement.
 *
 * `12`, `Over 0.5` and `Under 4.5` are now restricted too: they are only
 * admitted on tickets when a calibrated market × league whitelist entry shows
 * at least 100 legs and positive CLV, never at ultra-short odds, and `12` only
 * when the draw probability is genuinely low.
 */

/** Every auto/recommended ticket leg needs this de-vigged probability. */
export const MIN_TICKET_FAIR_PROBABILITY = 70;

/**
 * No pick surface may name a selection below this de-vigged probability.
 *
 * The inception leg review (109k settled legs) found legs under ~20% fair win
 * 2-3 points less often than the market says and lose 25-43% of stake: the
 * model's tail is its worst estimate, so the tail is not a pick.
 */
export const MIN_PICK_FAIR_PROBABILITY = 20;

/**
 * No pick surface may name a selection the framework rates below this chance.
 *
 * The settled-pick bucket review found the sub-30% Our-rating bucket carried
 * most of the longshot loss; even after the 20% fair floor it was still 18% of
 * admitted selections and 25% of the remaining P&L loss. `pModel` is a
 * fraction, like `MarketFrameworkAssessment.pModel`, so the floor is 0.30.
 */
export const MIN_PICK_MODEL_PROBABILITY = 0.3;

/**
 * Featured angle/cover admission. Every price band lost, but the loss per leg
 * fell monotonically with probability (70-80% fair: -5.6%; 7.00+ odds: -40%),
 * so the featured cards only show a high-fair, short-price selection.
 */
export const MIN_FEATURED_FAIR_PROBABILITY = 70;
export const MAX_FEATURED_ODDS = 1.6;

/** Odds below this make Over 0.5 / Under 4.5 ultra-short and always barred. */
export const ULTRA_SHORT_RESTRICTED_ODDS = 1.35;

/** `12` needs a correspondingly low draw probability to be considered. */
export const MAX_DC12_DRAW_PROBABILITY = 0.24;

/** Minimum settled sample before a market × league can be whitelisted. */
export const MIN_CALIBRATED_SEGMENT_SAMPLE = 100;

export interface CalibratedMarketLeagueEntry {
  marketKey: string;
  /** Empty string or '*' applies to every league. Case-insensitive. */
  league: string;
  sample: number;
  /** Positive closing-line value percentage over the sample. */
  clvPct: number;
  enabled: boolean;
}

/**
 * Default whitelist is deliberately empty: no restricted market has yet
 * earned a positive-CLV, 100+ leg calibration. Entries must come from a review
 * of measured segment results (see
 * `server/lib/marketCalibration.ts#deriveRestrictedMarketLeagueWhitelist`),
 * never from in-sample tuning.
 */
export const CALIBRATED_MARKET_LEAGUE_WHITELIST: readonly CalibratedMarketLeagueEntry[] =
  [];

export function hasTicketFairProbability(
  fairProbability: number | undefined
): fairProbability is number {
  return (
    typeof fairProbability === 'number' &&
    Number.isFinite(fairProbability) &&
    fairProbability >= MIN_TICKET_FAIR_PROBABILITY &&
    fairProbability <= 100
  );
}

export interface MarketTicketPolicy {
  allowInTicket: boolean;
  /** Why the selection is barred, shown in the board tooltip. */
  reason: string;
}

/** A priced selection as stored on a market or an accumulator leg. */
export interface SelectionIdentity {
  id: string;
  label: string;
  marketType: MarketType;
  /** Context used by the odds-dependent restricted-market policy. */
  odds?: number;
  league?: string;
  /** Draw probability as a fraction (0..1), when the model provides it. */
  drawProbability?: number;
  /**
   * De-vigged probability in percent. When supplied, the longshot floor is
   * enforced; a caller without a fair estimate keeps the metadata-only answer.
   */
  fairProbability?: number;
  /**
   * Framework assessment for the selection. When supplied, the model-rating
   * floor is enforced; a caller without framework context keeps the
   * metadata-only answer.
   */
  framework?: Pick<MarketFrameworkAssessment, 'pModel'> | null;
}

const ALLOWED: MarketTicketPolicy = { allowInTicket: true, reason: '' };

/** Keyed by the canonical selection key from `resolveMarketSelection`. */
const TICKET_POLICY: Record<string, MarketTicketPolicy> = {
  'GOALS-O1.5': {
    allowInTicket: false,
    reason:
      'Over 1.5 is excluded from tickets: calibrated picks lose to the price (goals lab).',
  },
  'GOALS-U3.5': {
    allowInTicket: false,
    reason:
      'Under 3.5 is excluded from tickets: the goals lab found no rule with a durable calibrated edge; analytics only.',
  },
};

/** Markets that require a calibrated positive-CLV market × league entry. */
export const RESTRICTED_TICKET_KEYS = [
  'DC-12',
  'GOALS-O0.5',
  'GOALS-U4.5',
] as const;

export function isMarketLeagueWhitelisted(
  key: string,
  league: string | undefined,
  whitelist: readonly CalibratedMarketLeagueEntry[] = CALIBRATED_MARKET_LEAGUE_WHITELIST
): boolean {
  const normalisedLeague = (league ?? '').trim().toLowerCase();
  return whitelist.some((entry) => {
    if (!entry.enabled) return false;
    if (entry.marketKey !== key) return false;
    if (entry.sample < MIN_CALIBRATED_SEGMENT_SAMPLE) return false;
    if (!(entry.clvPct > 0)) return false;
    const entryLeague = entry.league.trim().toLowerCase();
    return entryLeague === '*' || entryLeague === '' || entryLeague === normalisedLeague;
  });
}

/**
 * Policy for the three restricted markets. Without explicit pricing context
 * (for example a bare count of barred keys) we keep the historical metadata
 * answer and only enforce odds/draw restrictions when the caller supplies them.
 */
export function restrictedMarketPolicy(
  key: string,
  selection: Pick<SelectionIdentity, 'odds' | 'league' | 'drawProbability'>,
  whitelist: readonly CalibratedMarketLeagueEntry[] = CALIBRATED_MARKET_LEAGUE_WHITELIST
): MarketTicketPolicy | null {
  if (!(RESTRICTED_TICKET_KEYS as readonly string[]).includes(key)) return null;

  const hasOdds = typeof selection.odds === 'number' && Number.isFinite(selection.odds);
  const label =
    key === 'DC-12'
      ? '12 (Home or Away)'
      : key === 'GOALS-O0.5'
        ? 'Over 0.5 Goals'
        : 'Under 4.5 Goals';

  if (key === 'DC-12') {
    if (selection.drawProbability === undefined && !hasOdds) return null;
    if (
      typeof selection.drawProbability !== 'number' ||
      !Number.isFinite(selection.drawProbability) ||
      selection.drawProbability > MAX_DC12_DRAW_PROBABILITY
    ) {
      return {
        allowInTicket: false,
        reason: `${label} is barred unless the match has a low draw probability (≤${Math.round(
          MAX_DC12_DRAW_PROBABILITY * 100
        )}%).`,
      };
    }
    if (hasOdds && (selection.odds as number) < ULTRA_SHORT_RESTRICTED_ODDS) {
      return {
        allowInTicket: false,
        reason: `${label} is barred at ultra-short odds until calibrated with positive CLV.`,
      };
    }
    if (hasOdds && !isMarketLeagueWhitelisted(key, selection.league, whitelist)) {
      return {
        allowInTicket: false,
        reason: `${label} is awaiting a calibrated positive-CLV market × league whitelist entry (100+ legs).`,
      };
    }
    return ALLOWED;
  }

  if (!hasOdds) return null;
  if ((selection.odds as number) < ULTRA_SHORT_RESTRICTED_ODDS) {
    return {
      allowInTicket: false,
      reason: `${label} is barred at ultra-short odds (under ${ULTRA_SHORT_RESTRICTED_ODDS.toFixed(
        2
      )}) until calibrated with positive CLV.`,
    };
  }
  if (!isMarketLeagueWhitelisted(key, selection.league, whitelist)) {
    return {
      allowInTicket: false,
      reason: `${label} is awaiting a calibrated positive-CLV market × league whitelist entry (100+ legs).`,
    };
  }
  return ALLOWED;
}

/** Automatic (AI Desk) picks never auto-select `12` or `Over 0.5`. */
export function isAutoTicketSelectionKeyAllowed(
  key: string,
  context: Pick<SelectionIdentity, 'odds' | 'league' | 'drawProbability'> = {}
): boolean {
  if (key === 'DC-12' || key === 'GOALS-O0.5') return false;
  const restricted = restrictedMarketPolicy(key, context);
  if (restricted && !restricted.allowInTicket) return false;
  return isTicketSelectionKeyAllowed(key);
}

/**
 * The loss-review rule: goal lines above 4.5 on both sides, plus the
 * near-certain Under 0.5. Extracted because it bars *every* pick surface,
 * while the static `TICKET_POLICY` entries below are ticket-only rules.
 */
function longshotGoalPolicy(key: string): MarketTicketPolicy | null {
  const goal = /^GOALS-([OU])(\d+(?:\.\d+)?)$/.exec(key);
  if (!goal) return null;
  const line = Number(goal[2]);
  // Under 1.5 and below joins the tail bar: Under 1 settled at 7.8% hit
  // (-44.2% ROI) and Under 1.5 at 22.6% (-12.0%) across the archive.
  if (line > 4.5 || (goal[1] === 'U' && line <= 1.5)) {
    return {
      allowInTicket: false,
      reason: `${goal[1] === 'O' ? 'Over' : 'Under'} ${goal[2]} is excluded from picks and tickets: longshot goal lines dominated the loss review; analytics only.`,
    };
  }
  return null;
}

/**
 * Half-time goal ladders are visible, settled and charted, but analytics-only
 * until the archive has enough calibrated history to decide whether they belong
 * on tickets or pick surfaces.
 */
function halfGoalPolicy(key: string): MarketTicketPolicy | null {
  if (!isHalfGoalSelectionKey(key)) return null;
  const period = key.startsWith('GOALS-1H-') ? 'First-half' : 'Second-half';
  return {
    allowInTicket: false,
    reason: `${period} goal lines are analytics-only until they have a calibrated, settled history.`,
  };
}

function policyForKey(key: string): MarketTicketPolicy {
  return halfGoalPolicy(key) ?? longshotGoalPolicy(key) ?? TICKET_POLICY[key] ?? ALLOWED;
}

/**
 * The probability floors, applied only when the caller knows the relevant
 * estimate. Without that context the policy keeps its metadata-only answer.
 */
function lowProbabilityPolicy(
  selection: SelectionIdentity
): MarketTicketPolicy | null {
  const fair = selection.fairProbability;
  if (
    typeof fair === 'number' &&
    Number.isFinite(fair) &&
    fair < MIN_PICK_FAIR_PROBABILITY
  ) {
    return {
      allowInTicket: false,
      reason: `Below ${MIN_PICK_FAIR_PROBABILITY}% fair chance is a known longshot loser: analytics only.`,
    };
  }

  const pModel = selection.framework?.pModel;
  if (
    typeof pModel === 'number' &&
    Number.isFinite(pModel) &&
    pModel > 0 &&
    pModel < MIN_PICK_MODEL_PROBABILITY
  ) {
    return {
      allowInTicket: false,
      reason: `Below ${Math.round(MIN_PICK_MODEL_PROBABILITY * 100)}% model chance is a known longshot loser: analytics only.`,
    };
  }

  return null;
}

/**
 * Selection policy for any surface that presents a pick — tickets, covers,
 * and the research note alike. The longshot rule and the half-time analytics
 * bar apply everywhere; the older Over 1.5 / Under 3.5 bars came from the
 * goals lab and are scoped to tickets, so a note may still name a market it
 * can settle against.
 */
export function isPickSurfaceAllowed(
  selection: SelectionIdentity,
  fixture?: TicketFixtureContext
): boolean {
  const key = resolveMarketSelection(selection, fixture).key;
  if (halfGoalPolicy(key) !== null || longshotGoalPolicy(key) !== null) {
    return false;
  }
  const low = lowProbabilityPolicy(selection);
  return low === null || low.allowInTicket;
}

/**
 * Whether a selection may appear as the board's featured angle or cover.
 *
 * Stricter than the ticket gate: the featured cards are the product's actual
 * pick, so they take only high-fair, short-price legs. Missing fair context
 * (older archives) keeps the previous behaviour rather than erasing history.
 */
export function isFeaturedPickAllowed(
  selection: SelectionIdentity,
  fixture?: TicketFixtureContext
): boolean {
  if (!isPickSurfaceAllowed(selection, fixture)) return false;
  const fair = selection.fairProbability;
  if (typeof fair !== 'number' || !Number.isFinite(fair)) return true;
  if (fair < MIN_FEATURED_FAIR_PROBABILITY) return false;
  return !(
    typeof selection.odds === 'number' &&
    Number.isFinite(selection.odds) &&
    selection.odds > MAX_FEATURED_ODDS
  );
}


/** Canonical-key form used by AI/research picks that no longer hold a market. */
export function isTicketSelectionKeyAllowed(
  key: string,
  context: Pick<SelectionIdentity, 'odds' | 'league' | 'drawProbability'> = {}
): boolean {
  const base = policyForKey(key);
  if (!base.allowInTicket) return false;
  const restricted = restrictedMarketPolicy(key, context);
  return restricted ? restricted.allowInTicket : true;
}

export function ticketPolicyFor(
  selection: SelectionIdentity,
  fixture?: TicketFixtureContext
): MarketTicketPolicy {
  const key = resolveMarketSelection(selection, fixture).key;
  const base = policyForKey(key);
  if (!base.allowInTicket) return base;
  const low = lowProbabilityPolicy(selection);
  if (low) return low;
  return restrictedMarketPolicy(key, selection) ?? ALLOWED;
}

function drawProbabilityFor(
  fixture?: TicketFixtureContext
): number | undefined {
  const draw = fixture?.modelProbabilities?.draw;
  return typeof draw === 'number' && Number.isFinite(draw) ? draw / 100 : undefined;
}

/** Selection policy plus the mandatory probability floors for a ticket. */
export function isTicketMarketAllowed(
  market: MarketOption,
  fixture?: TicketFixtureContext
): boolean {
  return (
    isTicketAllowed(
      {
        id: market.id,
        label: market.label,
        marketType: market.marketType,
        odds: market.odds,
        fairProbability: market.fairProbability,
        framework: market.framework,
        league: fixture?.competition,
        drawProbability: drawProbabilityFor(fixture),
      },
      fixture
    ) && hasTicketFairProbability(market.fairProbability)
  );
}

/** True when a market may be added to an accumulator. */
export function isTicketAllowed(
  selection: SelectionIdentity,
  fixture?: TicketFixtureContext
): boolean {
  return ticketPolicyFor(
    {
      ...selection,
      league: selection.league ?? fixture?.competition,
      drawProbability: selection.drawProbability ?? drawProbabilityFor(fixture),
    },
    fixture
  ).allowInTicket;
}

/** Same check for an already-built leg, which stores `marketId`/`marketLabel`. */
export function isTicketAllowedLeg(leg: AccaLeg): boolean {
  return isTicketAllowed({
    id: leg.marketId,
    label: leg.marketLabel,
    marketType: leg.marketType,
    odds: leg.odds,
    fairProbability: leg.fairProbability,
    framework: leg.framework,
    league: leg.competition,
  });
}

/** Drops barred selections from a leg list without touching the rest. */
export function filterTicketLegs(legs: AccaLeg[]): AccaLeg[] {
  return legs.filter(isTicketAllowedLeg);
}

/** The canonical keys explicitly covered by policy tests and UI copy. */
export function barredTicketSelectionKeys(): string[] {
  const dynamic = [
    ...[0.5, 0.75, 1, 1.25, 1.5].map((line) => `GOALS-U${line}`),
    ...[4.75, 5, 5.25, 5.5, 5.75, 6, 6.25, 6.5].flatMap((line) => [
      `GOALS-O${line}`,
      `GOALS-U${line}`,
    ]),
    ...[0.5, 1.5, 2.5].flatMap((line) => [
      `GOALS-1H-O${line}`,
      `GOALS-1H-U${line}`,
      `GOALS-2H-O${line}`,
      `GOALS-2H-U${line}`,
    ]),
  ];
  return [
    ...Object.entries(TICKET_POLICY)
      .filter(([, policy]) => !policy.allowInTicket)
      .map(([key]) => key),
    ...dynamic,
  ];
}
