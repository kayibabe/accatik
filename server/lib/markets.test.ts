import test from 'node:test';
import assert from 'node:assert/strict';
import type { RawApiOddsItem } from './apiFootball.ts';
import { buildMarketsFromOdds, toFixture } from './markets.ts';

function odds(
  values: Record<string, Array<[string, string]>>,
  betIds: Record<string, number> = {}
): RawApiOddsItem {
  return {
    fixture: { id: 77 },
    bookmakers: [
      {
        id: 8,
        name: 'Bet365',
        bets: Object.entries(values).map(([name, prices]) => ({
          id: betIds[name] ?? 0,
          name,
          values: prices.map(([value, odd]) => ({ value, odd })),
        })),
      },
    ],
  };
}

const fullBook = odds({
  'Match Winner': [
    ['Home', '2.10'],
    ['Draw', '3.30'],
    ['Away', '3.50'],
  ],
  'Double Chance': [
    ['Home/Draw', '1.30'],
    ['Home/Away', '1.35'],
    ['Draw/Away', '1.70'],
  ],
  'Goals Over/Under': [
    ['Over 1.5', '1.35'],
    ['Under 1.5', '3.10'],
    ['Over 2.5', '1.95'],
    ['Under 2.5', '1.85'],
    ['Over 3.5', '3.20'],
    ['Under 3.5', '1.35'],
    ['Over 4.5', '6.00'],
    ['Under 4.5', '1.13'],
  ],
  'Both Teams Score': [
    ['Yes', '1.80'],
    ['No', '2.00'],
  ],
  'Draw No Bet': [
    ['Home', '1.70'],
    ['Away', '2.20'],
  ],
});

test('every published selection is archived, including the extra lines', () => {
  const result = buildMarketsFromOdds('77', 'Alpha', 'Beta', fullBook);
  const ids = result.allMarkets.map((market) => market.id);

  for (const id of [
    '77-1x2-h',
    '77-1x2-d',
    '77-1x2-a',
    '77-dc-1x',
    '77-dc-12',
    '77-dc-x2',
    '77-ou-15',
    '77-ou-u15',
    '77-ou-25',
    '77-ou-u25',
    '77-ou-35',
    '77-ou-u35',
    '77-ou-45',
    '77-ou-u45',
    '77-btts-yes',
    '77-btts-no',
    '77-dnb-h',
    '77-dnb-a',
  ]) {
    assert.ok(ids.includes(id), `${id} should be priced`);
  }
  assert.equal(result.allMarkets.length, 18);
  assert.ok(
    result.allMarkets.every(
      (market) => market.fairProbability !== undefined
    ),
    'all selections must carry a de-vigged probability'
  );
  assert.equal(
    result.allMarkets.find((market) => market.id === '77-ou-u45')?.label,
    'Under 4.5 Goals'
  );
});

test('every selection takes the longest price across bookmakers', () => {
  const feed: RawApiOddsItem = {
    fixture: { id: 77 },
    bookmakers: [
      {
        id: 8,
        name: 'Bet365',
        bets: [
          {
            id: 1,
            name: 'Match Winner',
            values: [
              { value: 'Home', odd: '2.00' },
              { value: 'Draw', odd: '3.20' },
              { value: 'Away', odd: '3.40' },
            ],
          },
        ],
      },
      {
        id: 2,
        name: 'Marathonbet',
        bets: [
          {
            id: 1,
            name: 'Match Winner',
            values: [
              { value: 'Home', odd: '2.15' },
              { value: 'Draw', odd: '3.10' },
              { value: 'Away', odd: '3.60' },
            ],
          },
        ],
      },
    ],
  };

  const result = buildMarketsFromOdds('77', 'Alpha', 'Beta', feed);
  const byId = (id: string) => result.allMarkets.find((market) => market.id === id);

  assert.equal(byId('77-1x2-h')?.odds, 2.15);
  assert.equal(byId('77-1x2-h')?.bookmaker, 'Marathonbet');
  assert.equal(byId('77-1x2-d')?.odds, 3.2);
  assert.equal(byId('77-1x2-d')?.bookmaker, 'Bet365');
  assert.equal(byId('77-1x2-a')?.odds, 3.6);
  assert.equal(byId('77-1x2-a')?.bookmaker, 'Marathonbet');
});

test('the goal ladder merges lines across bookmakers instead of stopping at one book', () => {
  const feed: RawApiOddsItem = {
    fixture: { id: 77 },
    bookmakers: [
      {
        id: 8,
        name: 'Bet365',
        bets: [
          {
            id: 5,
            name: 'Goals Over/Under',
            values: [
              { value: 'Over 2.5', odd: '2.10' },
              { value: 'Under 2.5', odd: '1.70' },
            ],
          },
        ],
      },
      {
        id: 2,
        name: 'Marathonbet',
        bets: [
          {
            id: 5,
            name: 'Goals Over/Under',
            values: [
              { value: 'Over 1.5', odd: '1.37' },
              { value: 'Under 1.5', odd: '2.66' },
              { value: 'Over 3.5', odd: '4.00' },
              { value: 'Under 3.5', odd: '1.17' },
            ],
          },
        ],
      },
    ],
  };

  const result = buildMarketsFromOdds('77', 'Alpha', 'Beta', feed);
  const over35 = result.allMarkets.find((market) => market.id === '77-ou-35');
  const under35 = result.allMarkets.find(
    (market) => market.id === '77-ou-u35'
  );

  assert.equal(over35?.odds, 4);
  assert.equal(over35?.bookmaker, 'Marathonbet');
  assert.equal(under35?.odds, 1.17);
  assert.equal(under35?.bookmaker, 'Marathonbet');
  assert.equal(
    result.allMarkets.find((market) => market.id === '77-ou-25')?.bookmaker,
    'Bet365',
    'the preferred book still supplies the lines it quotes'
  );
});

test('first-half goal ladders get their own period markets, never full-time ids', () => {
  const feed: RawApiOddsItem = {
    fixture: { id: 77 },
    bookmakers: [
      {
        id: 8,
        name: 'Bet365',
        bets: [
          {
            id: 6,
            name: 'Goals Over/Under First Half',
            values: [
              { value: 'Over 3.5', odd: '9.00' },
              { value: 'Under 3.5', odd: '1.05' },
            ],
          },
        ],
      },
    ],
  };

  const result = buildMarketsFromOdds('77', 'Alpha', 'Beta', feed);
  assert.equal(
    result.allMarkets.some((market) => market.id === '77-ou-35'),
    false,
    'the 90-minute ladder must stay untouched'
  );
  const over = result.allMarkets.find(
    (market) => market.id === '77-ou-1h-35'
  );
  const under = result.allMarkets.find(
    (market) => market.id === '77-ou-u1h-35'
  );
  assert.equal(over?.label, 'Over 3.5 Goals (1st Half)');
  assert.equal(under?.label, 'Under 3.5 Goals (1st Half)');
  assert.equal(over?.odds, 9);
  assert.equal(over?.bookmaker, 'Bet365');
  assert.equal(
    result.markets.some((market) => market.id.includes('1h')),
    false,
    'half markets stay out of the headline shortlist'
  );
});

test('first and second half ladders merge across books and keep period attribution', () => {
  const feed: RawApiOddsItem = {
    fixture: { id: 77 },
    bookmakers: [
      {
        id: 8,
        name: 'Bet365',
        bets: [
          {
            id: 5,
            name: 'Goals Over/Under',
            values: [
              { value: 'Over 2.5', odd: '2.10' },
              { value: 'Under 2.5', odd: '1.70' },
            ],
          },
          {
            id: 6,
            name: 'Goals Over/Under First Half',
            values: [
              { value: 'Over 1.5', odd: '2.40' },
              { value: 'Under 1.5', odd: '1.55' },
            ],
          },
        ],
      },
      {
        id: 2,
        name: 'Marathonbet',
        bets: [
          {
            id: 6,
            name: 'Goals Over/Under First Half',
            values: [
              { value: 'Over 1.5', odd: '2.50' },
              { value: 'Over 2.5', odd: '4.20' },
              { value: 'Under 2.5', odd: '1.22' },
              { value: 'Over 0.75', odd: '1.70' },
              { value: 'Under 0.75', odd: '2.05' },
            ],
          },
          {
            id: 26,
            name: 'Goals Over/Under - Second Half',
            values: [
              { value: 'Over 1.5', odd: '2.10' },
              { value: 'Under 1.5', odd: '1.72' },
            ],
          },
        ],
      },
    ],
  };

  const result = buildMarketsFromOdds('77', 'Alpha', 'Beta', feed);
  const byId = (id: string) => result.allMarkets.find((m) => m.id === id);

  assert.equal(
    byId('77-ou-1h-15')?.bookmaker,
    'Marathonbet',
    'the longest price wins across books'
  );
  assert.equal(byId('77-ou-1h-15')?.odds, 2.5);
  assert.equal(byId('77-ou-1h-25')?.bookmaker, 'Marathonbet');
  assert.equal(byId('77-ou-1h-25')?.odds, 4.2);
  assert.equal(byId('77-ou-u1h-25')?.odds, 1.22);
  assert.equal(byId('77-ou-1h-075')?.odds, 1.7);
  assert.equal(byId('77-ou-2h-15')?.label, 'Over 1.5 Goals (2nd Half)');
  assert.equal(byId('77-ou-u2h-15')?.odds, 1.72);
  assert.ok(
    result.allMarkets
      .filter((market) => market.id.includes('1h') || market.id.includes('2h'))
      .every((market) => market.fairProbability !== undefined),
    'period ladders are de-vigged in their own groups'
  );
});

test('the board keeps the five headline markets only', () => {
  const result = buildMarketsFromOdds('77', 'Alpha', 'Beta', fullBook);
  assert.deepEqual(
    result.markets.map((market) => market.id),
    [
      '77-1x2-h',
      '77-1x2-a',
      '77-ou-15',
      '77-ou-25',
      '77-btts-yes',
    ]
  );
  assert.ok(!result.markets.some((market) => market.id.endsWith('btts-no')));
  assert.ok(!result.markets.some((market) => market.id.endsWith('dc-12')));
});

test('fixtures carry both the board shortlist and the full priced ladder', () => {
  const raw = {
    fixture: {
      id: 77,
      timestamp: 1763300400,
      date: '2026-11-16T18:00:00+02:00',
      status: { short: 'NS' },
      venue: { name: 'Ground', city: 'Cape Town' },
    },
    league: { name: 'League', country: 'South Africa', round: 'Round 1' },
    teams: {
      home: { name: 'Alpha' },
      away: { name: 'Beta' },
    },
    score: {},
  } as Parameters<typeof toFixture>[0];

  const fixture = toFixture(raw, fullBook, '2026-11-16', 1763296800000);
  assert.equal(fixture.markets.length, 5);
  assert.equal(fixture.allMarkets?.length, 18);
});

test('books without the extra values still build cleanly', () => {
  const legacy = odds({
    'Match Winner': [
      ['Home', '2.10'],
      ['Draw', '3.30'],
      ['Away', '3.50'],
    ],
    'Goals Over/Under': [
      ['Over 1.5', '1.35'],
      ['Over 2.5', '1.95'],
    ],
  });
  const result = buildMarketsFromOdds('77', 'Alpha', 'Beta', legacy);
  assert.deepEqual(
    result.allMarkets.map((market) => market.id),
    ['77-1x2-h', '77-1x2-a', '77-ou-15', '77-ou-25', '77-1x2-d']
  );
  assert.deepEqual(
    result.markets.map((market) => market.id),
    ['77-1x2-h', '77-1x2-a', '77-ou-15', '77-ou-25']
  );
});

test('a mismatched bet id cannot publish First Half Winner prices as DNB', () => {
  const feed = odds(
    {
      'Match Winner': [
        ['Home', '1.50'],
        ['Draw', '4.00'],
        ['Away', '6.00'],
      ],
      'First Half Winner': [
        ['Home', '2.40'],
        ['Draw', '2.00'],
        ['Away', '5.00'],
      ],
    },
    { 'Match Winner': 1, 'First Half Winner': 13 }
  );

  const result = buildMarketsFromOdds('77', 'Alpha', 'Beta', feed);
  assert.ok(
    !result.allMarkets.some((market) => market.marketType === 'Draw No Bet'),
    'id 13 First Half Winner must not be mislabeled as DNB'
  );
});

test('DNB prices use the full-time Home/Away market, not First Half Winner', () => {
  const feed = odds(
    {
      'Match Winner': [
        ['Home', '1.50'],
        ['Draw', '4.00'],
        ['Away', '6.00'],
      ],
      'First Half Winner': [
        ['Home', '2.40'],
        ['Draw', '2.00'],
        ['Away', '5.00'],
      ],
      'Home/Away': [
        ['Home', '1.25'],
        ['Away', '4.20'],
      ],
    },
    {
      'Match Winner': 1,
      'First Half Winner': 13,
      'Home/Away': 2,
    }
  );

  const result = buildMarketsFromOdds('77', 'Alpha', 'Beta', feed);
  assert.equal(
    result.allMarkets.find((market) => market.id === '77-dnb-h')?.odds,
    1.25
  );
  assert.equal(
    result.allMarkets.find((market) => market.id === '77-dnb-a')?.odds,
    4.2
  );
});
