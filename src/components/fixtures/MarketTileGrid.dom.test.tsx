import test from 'node:test';
import assert from 'node:assert/strict';
import { installDomTestEnv } from '../../utils/domTestEnv.ts';
import { makeFixture, makeMarket } from '../../utils/testFactories.ts';
import type { FixtureCardModel } from './fixtureShared.ts';
import type { ValueVerdict } from '../../utils/valueVerdict.ts';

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

  await act(async () => root.unmount());
  container.remove();
});
