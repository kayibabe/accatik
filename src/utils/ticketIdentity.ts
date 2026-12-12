import type { AccaLeg, SavedTicket } from '../types/fixtures.ts';

/** The parts of a ticket that decide whether two saves are the same bet. */
export interface TicketIdentity {
  legs: AccaLeg[];
  stake: number;
  /** Display date of the matchday the ticket belongs to. */
  date: string;
  /** ISO match date; preferred over the display date when it is present. */
  dateIso?: string;
}

/**
 * The matchday two tickets belong to.
 *
 * Slips saved today carry an ISO date, which survives a change to the display
 * format. A slip archived before that field existed only has its display date,
 * so it can still be recognised — but only against the same display date.
 */
function sameMatchday(a: TicketIdentity, b: TicketIdentity): boolean {
  if (a.dateIso && b.dateIso) return a.dateIso === b.dateIso;
  return a.date === b.date;
}

/** Selections are compared as a set: ticket order is presentation, not identity. */
function sameSelections(a: TicketIdentity, b: TicketIdentity): boolean {
  if (a.legs.length !== b.legs.length) return false;
  const key = (ticket: TicketIdentity) =>
    ticket.legs
      .map((leg) => `${leg.fixtureId}:${leg.marketId}`)
      .sort()
      .join(',');
  return key(a) === key(b);
}

/** Stakes are money to two places, so compare them the way they are entered. */
function sameStake(a: TicketIdentity, b: TicketIdentity): boolean {
  const render = (stake: number) =>
    Number.isFinite(stake) ? stake.toFixed(2) : String(stake);
  return render(a.stake) === render(b.stake);
}

/**
 * Content identity of a ticket: the selections it carries, the matchday it
 * belongs to and the stake it is placed at.
 *
 * Two tickets that agree on all three are one bet record, so archiving the
 * second would only duplicate the slip and double-count it in the slip
 * analytics. Ticket name and origin are left out on purpose: they change how a
 * slip is presented, not what it is. Odds are left out too — a price that
 * moved between two saves does not create a new bet. An empty ticket has no
 * identity to match.
 */
export function isSameBetRecord(a: TicketIdentity, b: TicketIdentity): boolean {
  if (a.legs.length === 0 || b.legs.length === 0) return false;
  return (
    sameMatchday(a, b) && sameStake(a, b) && sameSelections(a, b)
  );
}

/** The archived slip that already holds this content, if any. */
export function findDuplicateTicket(
  saved: readonly SavedTicket[],
  candidate: TicketIdentity
): SavedTicket | undefined {
  if (candidate.legs.length === 0) return undefined;
  return saved.find((ticket) => isSameBetRecord(ticket, candidate));
}
