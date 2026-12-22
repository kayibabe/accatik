import type { AccaLeg, MarketOption, MarketType } from '../types/fixtures.ts';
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
 * sides, so only goal lines above 4.5 and Under 0.5 remain barred; the raw
 * ladder is always visible for research and settlement.
 */

/** Every auto/recommended ticket leg needs this de-vigged probability. */
export const MIN_TICKET_FAIR_PROBABILITY = 70;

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
interface SelectionIdentity {
  id: string;
  label: string;
  marketType: MarketType;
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

/**
 * The loss-review rule: goal lines above 4.5 on both sides, plus the
 * near-certain Under 0.5. Extracted because it bars *every* pick surface,
 * while the static `TICKET_POLICY` entries below are ticket-only rules.
 */
function longshotGoalPolicy(key: string): MarketTicketPolicy | null {
  const goal = /^GOALS-([OU])(\d+(?:\.\d+)?)$/.exec(key);
  if (!goal) return null;
  const line = Number(goal[2]);
  if (line > 4.5 || (goal[1] === 'U' && line <= 0.5)) {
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
 * Selection policy for any surface that presents a pick — tickets, covers,
 * and the research note alike. The longshot rule and the half-time analytics
 * bar apply everywhere; the older Over 1.5 / Under 3.5 bars came from the
 * goals lab and are scoped to tickets, so a note may still name a market it
 * can settle against.
 */
export function isPickSurfaceAllowed(
  selection: SelectionIdentity,
  fixture?: Parameters<typeof resolveMarketSelection>[1]
): boolean {
  const key = resolveMarketSelection(selection, fixture).key;
  return (
    halfGoalPolicy(key) === null &&
    longshotGoalPolicy(key) === null
  );
}

/** Canonical-key form used by AI/research picks that no longer hold a market. */
export function isTicketSelectionKeyAllowed(key: string): boolean {
  return policyForKey(key).allowInTicket;
}

export function ticketPolicyFor(
  selection: SelectionIdentity,
  fixture?: Parameters<typeof resolveMarketSelection>[1]
): MarketTicketPolicy {
  const key = resolveMarketSelection(selection, fixture).key;
  return policyForKey(key);
}

/** Selection policy plus the mandatory fair-probability floor for a ticket. */
export function isTicketMarketAllowed(
  market: MarketOption,
  fixture?: Parameters<typeof resolveMarketSelection>[1]
): boolean {
  return (
    isTicketAllowed(market, fixture) &&
    hasTicketFairProbability(market.fairProbability)
  );
}

/** True when a market may be added to an accumulator. */
export function isTicketAllowed(
  selection: SelectionIdentity,
  fixture?: Parameters<typeof resolveMarketSelection>[1]
): boolean {
  return ticketPolicyFor(selection, fixture).allowInTicket;
}

/** Same check for an already-built leg, which stores `marketId`/`marketLabel`. */
export function isTicketAllowedLeg(leg: AccaLeg): boolean {
  return isTicketAllowed({
    id: leg.marketId,
    label: leg.marketLabel,
    marketType: leg.marketType,
  });
}

/** Drops barred selections from a leg list without touching the rest. */
export function filterTicketLegs(legs: AccaLeg[]): AccaLeg[] {
  return legs.filter(isTicketAllowedLeg);
}

/** The canonical keys explicitly covered by policy tests and UI copy. */
export function barredTicketSelectionKeys(): string[] {
  const dynamic = [
    'GOALS-U0.5',
    ...[5, 5.5, 6, 6.5].flatMap((line) => [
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
