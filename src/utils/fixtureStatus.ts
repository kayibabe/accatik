import type { Fixture } from '../types/fixtures.ts';

/**
 * The match-state vocabulary shared by every match list.
 *
 * It lives in utils (not a component) because it is part of the persisted slate
 * query: the board, the register and the picks table all narrow on the same
 * value, so "Upcoming" can never mean one thing on one page and something else
 * on another.
 */
export type StatusFilter = 'all' | 'odds' | 'upcoming' | 'played' | 'void';

export const STATUS_FILTER_IDS: readonly StatusFilter[] = [
  'all',
  'odds',
  'upcoming',
  'played',
  'void',
];

export const STATUS_FILTER_LABELS: Record<StatusFilter, string> = {
  all: 'All today',
  odds: 'With odds',
  upcoming: 'Upcoming',
  played: 'Live / finished',
  void: 'Void',
};

/**
 * "With odds" is about a price being captured, not match state. "Upcoming"
 * means scheduled and not waiting on a result; "Live / finished" covers the
 * matches that have started.
 */
export function matchesStatusFilter(
  fixture: Fixture,
  status: StatusFilter
): boolean {
  switch (status) {
    case 'odds':
      return fixture.hasLiveOdds;
    case 'upcoming':
      return fixture.status === 'Scheduled' && !fixture.awaitingResult;
    case 'played':
      return fixture.status === 'Live' || fixture.status === 'Finished';
    case 'void':
      return fixture.status === 'Void';
    default:
      return true;
  }
}
