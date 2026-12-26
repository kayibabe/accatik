import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SLATE_FILTER_STATE,
  SLATE_FILTER_STORAGE_KEY,
  loadSlateFilterState,
  parseSlateFilterState,
  saveSlateFilterState,
} from './slateFilterState.ts';
import type { SlateFilterState } from './slateFilterState.ts';

class MemoryStorage {
  private map = new Map<string, string>();

  get length(): number {
    return this.map.size;
  }

  clear(): void {
    this.map.clear();
  }

  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }

  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

const asStorage = (storage: MemoryStorage) => storage as unknown as Storage;

const activeState: SlateFilterState = {
  angle: 'High',
  cover: 'Solid',
  note: 'Moderate',
  marketType: '1X2',
  marketSelections: ['GOALS-U2.5', 'BTTS-NO'],
  marketFairBands: ['80-89.9'],
  minProbability: 70,
  probabilityBasis: 'model',
  minModelEdge: 5,
  kickoffWindowHours: 6,
  minOddsInput: '1.5',
  maxOddsInput: '2,4',
  leagueIds: ['Premier League'],
  search: 'rovers',
  status: 'upcoming',
  sortKey: 'edge',
  sortDirection: 'desc',
  fixtureView: 'register',
  compactCards: true,
  pickGrouping: 'flat',
};

test('a missing or malformed save falls back to no filters', () => {
  assert.deepEqual(parseSlateFilterState(null), DEFAULT_SLATE_FILTER_STATE);
  assert.deepEqual(parseSlateFilterState('nope'), DEFAULT_SLATE_FILTER_STATE);
  assert.deepEqual(parseSlateFilterState([]), DEFAULT_SLATE_FILTER_STATE);
  assert.deepEqual(loadSlateFilterState(null), DEFAULT_SLATE_FILTER_STATE);

  const storage = new MemoryStorage();
  storage.setItem(SLATE_FILTER_STORAGE_KEY, '{not json');
  assert.deepEqual(loadSlateFilterState(asStorage(storage)), DEFAULT_SLATE_FILTER_STATE);
});

test('a saved filter set round-trips', () => {
  const storage = new MemoryStorage();
  saveSlateFilterState(activeState, asStorage(storage));

  assert.equal(storage.getItem(SLATE_FILTER_STORAGE_KEY) !== null, true);
  assert.deepEqual(loadSlateFilterState(asStorage(storage)), activeState);
});

test('saved sets from before the insight filters gain them as off', () => {
  const parsed = parseSlateFilterState({ angle: 'High', minOddsInput: '1.5' });

  assert.equal(parsed.cover, 'all');
  assert.equal(parsed.note, 'all');
  assert.equal(parsed.angle, 'High');
});

test('half-time goal keys never survive as a saved market filter', () => {
  const parsed = parseSlateFilterState({
    marketSelections: [
      'GOALS-U2.5',
      'GOALS-1H-O1.5',
      'GOALS-2H-U2.5',
      'BTTS-NO',
    ],
  });
  assert.deepEqual(parsed.marketSelections, ['GOALS-U2.5', 'BTTS-NO']);
});

test('fair bands are validated, deduped and restored in band order', () => {
  const parsed = parseSlateFilterState({
    marketFairBands: ['90-99.9', 'bogus', '50-59.9', '50-59.9', 7],
  });
  assert.deepEqual(parsed.marketFairBands, ['50-59.9', '90-99.9']);
  assert.deepEqual(parseSlateFilterState({ marketFairBands: '80-89.9' }).marketFairBands, []);
});

test('unknown chip values are ignored one by one', () => {
  const parsed = parseSlateFilterState({
    angle: 'Superb',
    cover: 'Bulletproof',
    note: 'Interesting',
    marketType: 'Corners',
    minProbability: 55,
    minModelEdge: 7,
    kickoffWindowHours: 3,
    minOddsInput: 'lots',
    maxOddsInput: '12.3456',
  });

  assert.deepEqual(parsed, DEFAULT_SLATE_FILTER_STATE);
});

test('valid values survive beside invalid ones', () => {
  const parsed = parseSlateFilterState({
    angle: 'Moderate',
    cover: 'High',
    note: 'Speculative',
    marketType: 'all',
    minProbability: 80,
    minModelEdge: 3,
    kickoffWindowHours: 12,
    minOddsInput: '1.85',
    maxOddsInput: '',
  });

  assert.deepEqual(parsed, {
    ...DEFAULT_SLATE_FILTER_STATE,
    angle: 'Moderate',
    cover: 'High',
    note: 'Speculative',
    minProbability: 80,
    minModelEdge: 3,
    kickoffWindowHours: 12,
    minOddsInput: '1.85',
  });
});

test('league, status and sort validate like every other chip', () => {
  const parsed = parseSlateFilterState({
    leagueIds: ['Premier League', 7, '', 'Premier League'],
    status: 'later',
    sortKey: 'vibes',
    sortDirection: 'sideways',
    fixtureView: 'split',
    compactCards: 'yes',
    pickGrouping: 'mosaic',
  });

  assert.deepEqual(parsed.leagueIds, ['Premier League']);
  assert.equal(parsed.status, 'all');
  assert.equal(parsed.sortKey, 'kickoff');
  assert.equal(parsed.sortDirection, 'asc');
  assert.equal(parsed.fixtureView, 'board');
  assert.equal(parsed.compactCards, false);
  assert.equal(parsed.pickGrouping, 'match');
});

test('search is kept as typed but bounded, and never invents text', () => {
  assert.equal(
    parseSlateFilterState({ search: '  Alpha Rovers ' }).search,
    '  Alpha Rovers '
  );
  assert.equal(parseSlateFilterState({ search: 42 }).search, '');
  assert.equal(parseSlateFilterState({ search: null }).search, '');
  assert.equal(
    parseSlateFilterState({ search: 'x'.repeat(500) }).search.length,
    120
  );
});

test('the probability basis falls back to both when it is unknown', () => {
  assert.equal(
    parseSlateFilterState({ probabilityBasis: 'vibes' }).probabilityBasis,
    'both'
  );
  assert.equal(
    parseSlateFilterState({ probabilityBasis: 'book' }).probabilityBasis,
    'book'
  );
  assert.equal(
    parseSlateFilterState({ probabilityBasis: 'model' }).probabilityBasis,
    'model'
  );
});

test('storage failures never break the board', () => {
  const brokenStorage = {
    getItem() {
      throw new Error('blocked');
    },
    setItem() {
      throw new Error('blocked');
    },
  } as unknown as Storage;

  assert.deepEqual(loadSlateFilterState(brokenStorage), DEFAULT_SLATE_FILTER_STATE);
  assert.doesNotThrow(() => saveSlateFilterState(activeState, brokenStorage));
});
