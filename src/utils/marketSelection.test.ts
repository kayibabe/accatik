import test from 'node:test';
import assert from 'node:assert/strict';
import { makeFixture, makeMarket } from './testFactories.ts';
import {
  compareSelections,
  groupMarketsByPeriod,
  isHiddenGoalMarket,
  isHiddenGoalSelectionKey,
  isListedGoalLine,
  MARKET_PERIOD_LABELS,
  MARKET_SELECTION_CATALOG,
  resolveMarketSelection,
} from './marketSelection.ts';

const fixture = makeFixture({
  id: 'f1',
  homeTeam: 'Alpha FC',
  awayTeam: 'Beta FC',
});

test('team-specific winner labels collapse into one Home Win selection', () => {
  const alpha = resolveMarketSelection(
    makeMarket('f1-1x2-h', 2.1, '1X2', 'Alpha FC Win'),
    fixture
  );
  const other = resolveMarketSelection(
    makeMarket('f2-1x2-h', 1.8, '1X2', 'Gamma FC Win'),
    makeFixture({ id: 'f2', homeTeam: 'Gamma FC', awayTeam: 'Delta FC' })
  );

  assert.deepEqual(alpha, {
    key: '1X2-H',
    label: 'Home Win',
    shortLabel: '1',
    marketType: '1X2',
  });
  assert.equal(other.key, alpha.key);
  assert.equal(
    resolveMarketSelection(makeMarket('f1-1x2-a', 3.2, '1X2', 'Beta FC Win'), fixture).key,
    '1X2-A'
  );
  assert.equal(
    resolveMarketSelection(makeMarket('f1-1x2-d', 3.4, '1X2', 'Draw'), fixture).key,
    '1X2-D'
  );
});

test('goal lines resolve from both the id suffix and the label', () => {
  assert.deepEqual(
    resolveMarketSelection(
      makeMarket('f1-ou-35', 2.2, 'Goals', 'Over 3.5 Goals'),
      fixture
    ),
    {
      key: 'GOALS-O3.5',
      label: 'Over 3.5 Goals',
      shortLabel: 'O3.5',
      marketType: 'Goals',
    }
  );
  assert.deepEqual(
    resolveMarketSelection(
      makeMarket('f1-ou-u45', 1.35, 'Goals', 'Under 4.5 Goals'),
      fixture
    ),
    {
      key: 'GOALS-U4.5',
      label: 'Under 4.5 Goals',
      shortLabel: 'U4.5',
      marketType: 'Goals',
    }
  );
  assert.equal(
    resolveMarketSelection(
      makeMarket('legacy-1', 1.5, 'Goals', 'Over 1.5 Goals'),
      fixture
    ).key,
    'GOALS-O1.5'
  );
});

test('numeric fixture ids resolve market suffixes and quarter goal lines', () => {
  const numericFixture = makeFixture({
    id: '77',
    homeTeam: 'Alpha',
    awayTeam: 'Alpha SC',
  });

  assert.equal(
    resolveMarketSelection(
      makeMarket('77-ou-275', 2.1, 'Goals', 'Over 2.75 Goals'),
      numericFixture
    ).key,
    'GOALS-O2.75'
  );
  assert.equal(
    resolveMarketSelection(
      makeMarket('77-ou-u075', 1.9, 'Goals', 'Under 0.75 Goals'),
      numericFixture
    ).key,
    'GOALS-U0.75'
  );
  assert.equal(
    resolveMarketSelection(
      makeMarket('77-1x2-a', 3.2, '1X2', 'Alpha SC Win'),
      numericFixture
    ).key,
    '1X2-A',
    'the id must win over an overlapping home-team substring in the label'
  );
  assert.equal(
    resolveMarketSelection(
      makeMarket('77-dc-x2', 1.6, 'Double Chance', 'legacy label'),
      numericFixture
    ).key,
    'DC-X2'
  );
  assert.equal(
    resolveMarketSelection(
      makeMarket('77-btts-no', 2.1, 'BTTS', 'legacy label'),
      numericFixture
    ).key,
    'BTTS-NO'
  );
});

test('BTTS, double chance and DNB sides get their own stable keys', () => {
  const keyOf = (market: ReturnType<typeof makeMarket>) =>
    resolveMarketSelection(market, fixture).key;

  assert.equal(keyOf(makeMarket('f1-btts-yes', 1.8, 'BTTS', 'BTTS Yes')), 'BTTS-YES');
  assert.equal(keyOf(makeMarket('f1-btts-no', 2.1, 'BTTS', 'BTTS No')), 'BTTS-NO');
  assert.equal(keyOf(makeMarket('f1-dc-1x', 1.4, 'Double Chance', '1X (Home or Draw)')), 'DC-1X');
  assert.equal(keyOf(makeMarket('f1-dc-12', 1.5, 'Double Chance', '12 (Home or Away)')), 'DC-12');
  assert.equal(keyOf(makeMarket('f1-dc-x2', 1.6, 'Double Chance', 'X2 (Draw or Away)')), 'DC-X2');

  const dnb = resolveMarketSelection(
    makeMarket('f1-dnb-h', 1.9, 'Draw No Bet', 'Alpha FC DNB'),
    fixture
  );
  assert.deepEqual(dnb, {
    key: 'DNB-1',
    label: '1 (DNB)',
    shortLabel: '1 (DNB)',
    marketType: 'Draw No Bet',
  });
  assert.equal(
    resolveMarketSelection(
      makeMarket('f1-dnb-a', 2.3, 'Draw No Bet', 'Beta FC DNB'),
      fixture
    ).key,
    'DNB-2'
  );
  // Legacy labels that contain "draw no bet" must still resolve to a side.
  assert.equal(
    resolveMarketSelection(
      makeMarket('v1-dnb-h', 2, 'Draw No Bet', 'Draw No Bet - Home'),
      fixture
    ).key,
    'DNB-1'
  );
});

test('unknown bets keep a distinct row instead of being discarded', () => {
  const unknown = resolveMarketSelection(
    makeMarket('f1-x', 2, 'Goals', 'OddsSpread Moneyline'),
    fixture
  );
  assert.equal(unknown.key, 'Goals|OddsSpread Moneyline');
  assert.equal(unknown.label, 'OddsSpread Moneyline');
});

test('the catalogue lists every line the collector can publish', () => {
  const keys = MARKET_SELECTION_CATALOG.map((selection) => selection.key);
  for (const key of [
    '1X2-H',
    '1X2-D',
    '1X2-A',
    'GOALS-O1.5',
    'GOALS-O2.5',
    'GOALS-O3.5',
    'GOALS-O4.5',
    'GOALS-U1.5',
    'GOALS-U2.5',
    'GOALS-U3.5',
    'GOALS-U4.5',
    'BTTS-YES',
    'BTTS-NO',
    'DC-1X',
    'DC-12',
    'DC-X2',
    'DNB-1',
    'DNB-2',
  ]) {
    assert.ok(keys.includes(key), `${key} must be in the catalogue`);
  }
});

test('half-time goal ladders keep period keys and labels apart from full time', () => {
  const cases = [
    [
      makeMarket('f1-ou-1h-15', 2.4, 'Goals', 'Over 1.5 Goals (1st Half)'),
      'GOALS-1H-O1.5',
      'Over 1.5 Goals (1st Half)',
      '1H O1.5',
    ],
    [
      makeMarket('f1-ou-u1h-25', 1.6, 'Goals', 'Under 2.5 Goals (1st Half)'),
      'GOALS-1H-U2.5',
      'Under 2.5 Goals (1st Half)',
      '1H U2.5',
    ],
    [
      makeMarket('f1-ou-2h-05', 1.7, 'Goals', 'Over 0.5 Goals (2nd Half)'),
      'GOALS-2H-O0.5',
      'Over 0.5 Goals (2nd Half)',
      '2H O0.5',
    ],
    [
      makeMarket('legacy-half', 1.8, 'Goals', 'Under 1.5 Goals (2nd Half)'),
      'GOALS-2H-U1.5',
      'Under 1.5 Goals (2nd Half)',
      '2H U1.5',
    ],
  ] as const;

  for (const [market, key, label, shortLabel] of cases) {
    assert.deepEqual(resolveMarketSelection(market, fixture), {
      key,
      label,
      shortLabel,
      marketType: 'Goals',
    });
  }
  assert.notEqual(
    resolveMarketSelection(
      makeMarket('f1-ou-25', 1.9, 'Goals', 'Over 2.5 Goals'),
      fixture
    ).key,
    resolveMarketSelection(
      makeMarket('f1-ou-1h-25', 2.6, 'Goals', 'Over 2.5 Goals (1st Half)'),
      fixture
    ).key
  );
});

test('the catalogue carries half-time ladders and grouped labels', () => {
  const catalogue = new Map(
    MARKET_SELECTION_CATALOG.map((selection) => [selection.key, selection])
  );
  assert.deepEqual(catalogue.get('GOALS-1H-O2.5'), {
    key: 'GOALS-1H-O2.5',
    label: 'Over 2.5 Goals (1st Half)',
    shortLabel: '1H O2.5',
    marketType: 'Goals',
  });
  assert.equal(
    catalogue.get('GOALS-2H-U2.5')?.label,
    'Under 2.5 Goals (2nd Half)'
  );
});

test('period grouping keeps half ladders in their own tabs', () => {
  const groups = groupMarketsByPeriod([
    makeMarket('f1-1x2-h', 2, '1X2', 'Home Win'),
    makeMarket('f1-ou-1h-15', 2.4, 'Goals', 'Over 1.5 Goals (1st Half)'),
    makeMarket('f1-ou-2h-25', 2.1, 'Goals', 'Over 2.5 Goals (2nd Half)'),
    makeMarket('f1-ou-25', 1.9, 'Goals', 'Over 2.5 Goals'),
  ]);
  assert.deepEqual(
    groups.map((group) => [
      MARKET_PERIOD_LABELS[group.period],
      group.markets.map((market) => market.id),
    ]),
    [
      ['Full time', ['f1-1x2-h', 'f1-ou-25']],
      ['1st half', ['f1-ou-1h-15']],
      ['2nd half', ['f1-ou-2h-25']],
    ]
  );
});

test('selections sort by market then by betting order', () => {
  const rows = [
    resolveMarketSelection(makeMarket('f1-dnb-a', 2, 'Draw No Bet', 'Beta FC DNB'), fixture),
    resolveMarketSelection(makeMarket('f1-ou-25', 2, 'Goals', 'Over 2.5 Goals'), fixture),
    resolveMarketSelection(makeMarket('f1-1x2-a', 2, '1X2', 'Beta FC Win'), fixture),
    resolveMarketSelection(makeMarket('f1-ou-u15', 2, 'Goals', 'Under 1.5 Goals'), fixture),
    resolveMarketSelection(makeMarket('f1-btts-no', 2, 'BTTS', 'BTTS No'), fixture),
    resolveMarketSelection(makeMarket('f1-1x2-h', 2, '1X2', 'Alpha FC Win'), fixture),
  ];
  assert.deepEqual(
    rows.sort(compareSelections).map((row) => row.key),
    [
      '1X2-H',
      '1X2-A',
      'GOALS-O2.5',
      'GOALS-U1.5',
      'BTTS-NO',
      'DNB-2',
    ]
  );
});

test('only the half-ball goal ladder is listed', () => {
  for (const line of [0.5, 1.5, 2.5, 3.5, 4.5]) {
    assert.equal(isListedGoalLine(line), true, `${line} is a listed line`);
  }
  for (const line of [0.75, 1, 1.25, 1.75, 2, 2.25, 2.75, 3, 3.25, 4]) {
    assert.equal(isListedGoalLine(line), false, `${line} is hidden`);
  }
});

test('hidden goal lines are recognised from their canonical key', () => {
  assert.equal(isHiddenGoalSelectionKey('GOALS-O2.5'), false);
  assert.equal(isHiddenGoalSelectionKey('GOALS-U1.5'), false);
  assert.equal(isHiddenGoalSelectionKey('GOALS-O0.75'), true);
  assert.equal(isHiddenGoalSelectionKey('GOALS-U1'), true);
  assert.equal(isHiddenGoalSelectionKey('GOALS-O1.25'), true);
  assert.equal(isHiddenGoalSelectionKey('GOALS-O4'), true);
  assert.equal(isHiddenGoalSelectionKey('GOALS-1H-U0.5'), false);
  assert.equal(isHiddenGoalSelectionKey('GOALS-2H-O2.25'), true);
  assert.equal(isHiddenGoalSelectionKey('BTTS-YES'), false);
});

test('hidden goal markets are found by id or label, never for other families', () => {
  assert.equal(
    isHiddenGoalMarket(makeMarket('1001-ou-075', 1.9, 'Goals', 'Over 0.75 Goals')),
    true
  );
  assert.equal(
    isHiddenGoalMarket(makeMarket('1001-ou-u25', 1.8, 'Goals', 'Under 2.5 Goals')),
    false
  );
  assert.equal(
    isHiddenGoalMarket(makeMarket('1001-btts-yes', 1.8, 'BTTS', 'Both teams to score')),
    false
  );
});
