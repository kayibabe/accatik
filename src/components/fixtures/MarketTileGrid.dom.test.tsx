import test from 'node:test';
import assert from 'node:assert/strict';
import { installDomTestEnv } from '../../utils/domTestEnv.ts';
import { makeFixture, makeMarket } from '../../utils/testFactories.ts';
import type { FixtureCardModel } from './fixtureShared.ts';
import type { ValueVerdict } from '../../utils/valueVerdict.ts';
import type { MarketFrameworkAssessment } from '../../framework/assessment.ts';

installDomTestEnv();

const { act, createElement: h } = await import('react');
const { createRoot } = await import('react-dom/client');
const { MarketTileGrid } = await import('./MarketTileGrid.tsx');

function verdict(): ValueVerdict {
  return {
    state: 'value',
    market: makeMarket('m1', 1.5, '1X2', 'Home FC Win'),
    framework: null,
    frameworkStatus: 'QUALIFIED',
    numbers: {
      pModel: 58,
      pFair: 52,
      edgePts: 6,
      ev: 0.13,
      evStress: 0.1,
      fairOdds: 1.92,
      impliedPct: 66.7,
      edgeVsPricePts: -8.7,
      fairBookOdds: 1.9231,
      priceVsBreakEvenPct: -21.9,
      confidence: 'High',
      oddsAgeSeconds: 120,
      marketComplete: true,
      staked: false,
      stakeUnits: null,
      sampleHome: 20,
      sampleAway: 18,
      leagueMatches: 380,
      closingOdds: null,
      clvPct: null,
    },
    priceQuality: 'prematch',
    eligible: true,
    reason: null,
    reasons: [],
  };
}

function model(overrides: Partial<FixtureCardModel> = {}): FixtureCardModel {
  return {
    fixture: makeFixture({ id: 'f', status: 'Scheduled', markets: [] }),
    isExpanded: false,
    activeLeg: null,
    displayMarkets: [],
    marketPoolSize: 0,
    tableMarkets: [],
    deepAnalysis: undefined,
    isAnalyzing: false,
    analysisError: undefined,
    homeForm: 'W-W-D',
    awayForm: 'L-W-L',
    hasScore: false,
    hasHalftime: false,
    pickMarket: null,
    pickLabel: 'Recommended',
    matchState: null,
    angle: null,
    valueVerdict: verdict(),
    ticketImpact: null,
    angleOutcome: null,
    coverOutcome: null,
    analystNote: null,
    noteBand: null,
    noteOutcome: null,
    modelAdviceOutcome: null,
    weeklyExposure: null,
    shortestPrice: null,
    isPreMatch: true,
    isSettled: false,
    modelEdge: null,
    showModelEdge: false,
    marketChipsActive: true,
    ...overrides,
  };
}

test('the filtered-market count uses the full ladder, not the five-card shortlist', async () => {
  const markets = Array.from({ length: 5 }, (_, index) =>
    makeMarket(`f-m${index}`, 1.5 + index * 0.1, '1X2', `Outcome ${index}`)
  );
  const sixth = makeMarket('f-m5', 2.4, '1X2', 'Outcome 5');
  const fixture = makeFixture({
    id: 'f',
    status: 'Scheduled',
    statusShort: 'NS',
    score: { home: null, away: null },
    markets,
    allMarkets: [...markets, sixth],
  });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      h(MarketTileGrid, {
        model: model({
          fixture,
          displayMarkets: [markets[0], sixth],
          marketPoolSize: 6,
        }),
        pickLabel: 'Recommended',
        marketChipsActive: true,
        onToggleMarket: () => {},
      })
    );
  });

  assert.match(
    container.textContent ?? '',
    /Markets · 2 of 6 meeting your filters/
  );

  // The grid is folded until the reader expands it.
  const toggle = container.querySelector<HTMLButtonElement>(
    'button[aria-controls="markets-f"]'
  );
  assert.ok(toggle, 'expected the markets toggle');
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.match(toggle.textContent ?? '', /\(click to expand\)/);
  assert.equal(container.querySelectorAll('button[aria-pressed]').length, 0);

  await act(async () => {
    toggle.click();
  });

  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  assert.match(toggle.textContent ?? '', /\(click to collapse\)/);
  assert.equal(container.querySelectorAll('button[aria-pressed]').length, 2);

  await act(async () => root.unmount());
  container.remove();
});

test('half-time goal markets live behind period tabs and stay analytics-only', async () => {
  const fullTime = makeMarket(
    '100-ou-25',
    1.9,
    'Goals',
    'Over 2.5 Goals'
  );
  const firstHalf = makeMarket(
    '100-ou-1h-15',
    2.0,
    'Goals',
    'Over 1.5 Goals (1st Half)'
  );
  const fixture = makeFixture({
    id: '100',
    status: 'Scheduled',
    statusShort: 'NS',
    score: { home: null, away: null },
    markets: [fullTime],
    allMarkets: [fullTime, firstHalf],
  });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      h(MarketTileGrid, {
        model: model({
          fixture,
          displayMarkets: [fullTime, firstHalf],
          marketPoolSize: 2,
        }),
        pickLabel: 'Recommended',
        marketChipsActive: true,
        onToggleMarket: () => {},
      })
    );
  });

  const toggle = container.querySelector<HTMLButtonElement>(
    'button[aria-controls="markets-100"]'
  );
  assert.ok(toggle, 'expected the markets toggle');
  await act(async () => {
    toggle.click();
  });

  const tabs = [
    ...container.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
  ];
  assert.deepEqual(
    tabs.map((tab) => tab.textContent),
    ['Full time (1)', '1st half (1)']
  );
  assert.match(container.textContent ?? '', /Over 2\.5 Goals/);
  assert.doesNotMatch(container.textContent ?? '', /Over 1\.5 Goals/);

  await act(async () => {
    tabs[1].click();
  });

  assert.equal(tabs[1].getAttribute('aria-selected'), 'true');
  assert.match(container.textContent ?? '', /Over 1\.5 Goals \(1st Half\)/);
  assert.doesNotMatch(container.textContent ?? '', /Over 2\.5 Goals/);
  const halfTile = container.querySelector<HTMLButtonElement>(
    'button[aria-pressed]'
  );
  assert.ok(halfTile);
  assert.equal(halfTile.disabled, true);
  assert.match(halfTile.title, /analytics-only/);

  await act(async () => root.unmount());
  container.remove();
});

test('the ladder defaults to the main line and expands to every line', async () => {
  const goal = (line: number, side: 'O' | 'U', odds: number) =>
    makeMarket(
      `f-ou-${side === 'U' ? 'u' : ''}${String(line).replace('.', '')}`,
      odds,
      'Goals',
      `${side === 'O' ? 'Over' : 'Under'} ${line} Goals`
    );
  const markets = [
    goal(1.5, 'O', 1.4),
    goal(1.5, 'U', 3.0),
    goal(2.25, 'O', 1.5),
    goal(2.25, 'U', 2.7),
    goal(2.5, 'O', 1.4),
    goal(2.5, 'U', 3.0),
    goal(3.5, 'O', 1.9),
    goal(3.5, 'U', 1.9),
    goal(4.5, 'O', 1.5),
    goal(4.5, 'U', 2.7),
    goal(5.5, 'O', 3.4),
    goal(5.5, 'U', 1.3),
  ];
  const fixture = makeFixture({
    id: 'f',
    status: 'Scheduled',
    statusShort: 'NS',
    score: { home: null, away: null },
    markets,
    allMarkets: markets,
  });

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      h(MarketTileGrid, {
        model: model({
          fixture,
          displayMarkets: markets,
          marketPoolSize: markets.length,
          marketChipsActive: false,
        }),
        pickLabel: 'Recommended',
        marketChipsActive: false,
        onToggleMarket: () => {},
      })
    );
  });

  const toggle = container.querySelector<HTMLButtonElement>(
    'button[aria-controls="markets-f"]'
  );
  assert.ok(toggle, 'expected the markets toggle');
  await act(async () => {
    toggle.click();
  });

  const text = container.textContent ?? '';
  assert.match(text, /main/);
  assert.match(text, /3\.5/);
  assert.match(text, /Under 2\.5 Goals/, 'standard half lines always show');
  assert.doesNotMatch(text, /Over 2\.25 Goals/);
  assert.doesNotMatch(text, /Over 5\.5 Goals/);

  const allButton = [
    ...container.querySelectorAll<HTMLButtonElement>('button'),
  ].find((button) => /All \d+ lines/.test(button.textContent ?? ''));
  assert.ok(allButton, 'expected the full-ladder toggle');
  await act(async () => {
    allButton.click();
  });

  const expandedText = container.textContent ?? '';
  assert.match(expandedText, /Over 2\.25 Goals/);
  assert.match(expandedText, /Over 5\.5 Goals/);
  assert.match(expandedText, /split stake/);

  await act(async () => root.unmount());
  container.remove();
});

test('a rejected-but-fair tile and a below-floor tile both stay clickable', async () => {
  const framework = (
    status: 'QUALIFIED' | 'REJECTED'
  ): MarketFrameworkAssessment => ({
    marketId: 'm',
    selectionKey: '1X2-H',
    status,
    reasonCodes: status === 'REJECTED' ? ['EDGE_BELOW_MIN'] : [],
    pModel: 0.6,
    pFair: 0.55,
    edge: 0.05,
    relativeEdge: 0.09,
    ev: 0.1,
    evStress: 0.07,
    pStress: 0.58,
    fairOdds: 1.67,
    confidence: 'Medium',
    confidenceDowngrades: [],
    flags: [],
    marketContext: null,
    oddsAgeSeconds: 60,
    marketComplete: true,
    benchmarkBook: 'Test Feed',
    executionBook: 'Test Feed',
    value: null,
  });
  const fair = {
    ...makeMarket('fair', 2.0, '1X2', 'Fair FC Win'),
    fairProbability: 75,
    framework: framework('REJECTED'),
  };
  const floor = {
    ...makeMarket('floor', 2.0, '1X2', 'Floor FC Win'),
    fairProbability: 40,
    framework: framework('QUALIFIED'),
  };
  const fixture = makeFixture({
    id: 'f',
    status: 'Scheduled',
    statusShort: 'NS',
    score: { home: null, away: null },
    markets: [fair, floor],
  });

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      h(MarketTileGrid, {
        model: model({ fixture, displayMarkets: [fair, floor], marketPoolSize: 2 }),
        pickLabel: 'Recommended',
        marketChipsActive: true,
        onToggleMarket: () => {},
      })
    );
  });

  const toggle = container.querySelector<HTMLButtonElement>(
    'button[aria-controls="markets-f"]'
  );
  assert.ok(toggle, 'expected the markets toggle');
  await act(async () => {
    toggle.click();
  });

  const tiles = [
    ...container.querySelectorAll<HTMLButtonElement>('button[aria-pressed]'),
  ];
  const fairTile = tiles.find((tile) => tile.textContent?.includes('Fair FC Win'));
  const floorTile = tiles.find((tile) => tile.textContent?.includes('Floor FC Win'));

  assert.ok(fairTile && floorTile, 'expected both market tiles');
  assert.equal(
    fairTile.disabled,
    false,
    'the framework decision is guidance, not a click gate'
  );
  assert.match(fairTile.title ?? '', /Not recommended/);
  assert.equal(
    floorTile.disabled,
    false,
    'the floor is guidance on a manual pick, not a click gate'
  );
  assert.match(floorTile.title ?? '', /probability floor/);
  assert.match(
    floorTile.title ?? '',
    /auto-build/,
    'the tooltip says who the floor still applies to'
  );

  await act(async () => root.unmount());
  container.remove();
});
