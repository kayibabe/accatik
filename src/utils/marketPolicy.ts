import type { AccaLeg, MarketType } from '../types/fixtures.ts';
import { resolveMarketSelection } from './marketSelection.ts';

/**
 * Which selections are allowed onto a ticket.
 *
 * This is deliberately separate from what the board can display. A market can
 * still be priced, settled and charted while being barred from new tickets.
 * The goals lab (scripts/goals-lab.ts) found no tradeable Over 1.5 or Under 3.5
 * edge after calibration, so those two selections stay analytics-only until a
 * narrower rule survives fresh out-of-sample evidence.
 */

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
      'Under 3.5 is excluded from tickets: the market is unlogged and uncalibrated; analytics only.',
  },
};

export function ticketPolicyFor(
  selection: SelectionIdentity,
  fixture?: Parameters<typeof resolveMarketSelection>[1]
): MarketTicketPolicy {
  const key = resolveMarketSelection(selection, fixture).key;
  return TICKET_POLICY[key] ?? ALLOWED;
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

/** The canonical keys currently barred from tickets (for tests and copy). */
export function barredTicketSelectionKeys(): string[] {
  return Object.entries(TICKET_POLICY)
    .filter(([, policy]) => !policy.allowInTicket)
    .map(([key]) => key);
}
