import type { Fixture } from '../types/fixtures.ts';
import { marketProbability } from './probability.ts';
import { bestModelEdge } from './slateFilters.ts';
import {
  SORT_ASC,
  SORT_DESC,
  sortRows,
  type SortAccessors,
  type SortDirection,
} from './tableSort.ts';

/**
 * The ordering every fixture list shares.
 *
 * Filtering narrows which matches survive; this decides how they read once
 * they do. Kick-off ascending is the default because it is the only order a
 * matchday naturally has: what starts next is what you act on next.
 */
export type FixtureSortKey = 'kickoff' | 'league' | 'probability' | 'edge';

export interface FixtureSort {
  key: FixtureSortKey;
  direction: SortDirection;
}

export const FIXTURE_SORT_KEYS: readonly FixtureSortKey[] = [
  'kickoff',
  'league',
  'probability',
  'edge',
];

export const DEFAULT_FIXTURE_SORT: FixtureSort = {
  key: 'kickoff',
  direction: SORT_ASC,
};

/** Dropdown metadata, shared by the board control and URL/saved state. */
export const FIXTURE_SORT_CHOICES: ReadonlyArray<{
  key: FixtureSortKey;
  label: string;
  defaultDirection: SortDirection;
}> = [
  { key: 'kickoff', label: 'Kick-off', defaultDirection: SORT_ASC },
  { key: 'league', label: 'League', defaultDirection: SORT_ASC },
  { key: 'probability', label: 'Best price chance', defaultDirection: SORT_DESC },
  { key: 'edge', label: 'Model edge', defaultDirection: SORT_DESC },
];

function bestPriceProbability(fixture: Fixture): number | null {
  let best: number | null = null;
  for (const market of fixture.markets) {
    const value = marketProbability(market);
    if (!Number.isFinite(value)) continue;
    if (best === null || value > best) best = value;
  }
  return best;
}

const FIXTURE_SORT_ACCESSORS: SortAccessors<Fixture> = {
  kickoff: (fixture) => fixture.kickoffTimestamp ?? null,
  // Country first so two divisions with the same name cannot interleave.
  league: (fixture) => `${fixture.country} ${fixture.competition}`,
  probability: bestPriceProbability,
  edge: (fixture) => bestModelEdge(fixture)?.points ?? null,
};

/** Stable sort: equal rows keep the caller's order, missing values sink. */
export function sortFixtures(
  fixtures: readonly Fixture[],
  sort: FixtureSort
): Fixture[] {
  return sortRows(
    [...fixtures],
    { key: sort.key, direction: sort.direction },
    FIXTURE_SORT_ACCESSORS
  );
}
