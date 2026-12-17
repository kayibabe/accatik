import test from 'node:test';
import assert from 'node:assert/strict';
import { installDomTestEnv } from '../../utils/domTestEnv.ts';
import { makeFixture, makeMarket } from '../../utils/testFactories.ts';
import type { ValueVerdict } from '../../utils/valueVerdict.ts';
import type { FixtureCardModel } from './fixtureShared.ts';

installDomTestEnv();

const { act, createElement: h } = await import('react');
const { createRoot } = await import('react-dom/client');
const { ValueDecision } = await import('./ValueDecision.tsx');

function verdict(overrides: Partial<ValueVerdict> = {}): ValueVerdict {
  const market = makeMarket('f-1x2-h', 1.95, '1X2', 'Home FC Win');
  return {
    state: 'value',
    market,
    framework: null,
    frameworkStatus: 'QUALIFIED',
    numbers: {
      pModel: 58,
      pFair: 52,
      edgePts: 6,
      ev: 0.131,
      evStress: 0.1018,
      fairOdds: 1.9231,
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
    ...overrides,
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
    marketChipsActive: false,
    ...overrides,
  };
}

async function render(card: FixtureCardModel): Promise<HTMLElement> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(h(ValueDecision, { model: card, compact: false }));
  });
  return container;
}

test('a value verdict shows the model and the fair book, never one as the other', async () => {
  const container = await render(model());
  const text = container.textContent ?? '';

  assert.match(text, /Value pick/);
  assert.match(text, /58\.0% model/);
  assert.match(text, /52\.0% fair/);
  assert.match(text, /Edge \+6\.0 pp/);
  assert.match(text, /EV \+13\.1%/);
});

test('a rejected market is a no-bet with its reason, not a recommendation', async () => {
  const container = await render(
    model({
      valueVerdict: verdict({
        state: 'no-value',
        eligible: false,
        reason: 'Model edge below the required margin',
      }),
    })
  );
  const text = container.textContent ?? '';

  assert.match(text, /No bet/);
  assert.match(text, /Model edge below the required margin/);
  assert.doesNotMatch(text, /Value pick/);
});

test('a market without a model probability is context only', async () => {
  const container = await render(
    model({
      valueVerdict: verdict({
        state: 'no-model',
        frameworkStatus: null,
        eligible: false,
        numbers: {
          ...verdict().numbers,
          pModel: null,
          pFair: null,
          edgePts: null,
          ev: null,
          evStress: null,
          fairOdds: null,
          confidence: null,
        },
      }),
    })
  );
  const text = container.textContent ?? '';

  assert.match(text, /No model/);
  assert.match(text, /book price is shown for context/i);
  assert.doesNotMatch(text, /% model/);
});

test('an archived decision is labelled as replayed, not as a fresh bet', async () => {
  const container = await render(
    model({
      fixture: makeFixture({ id: 'f', status: 'Finished' }),
      valueVerdict: verdict({ state: 'settled' }),
    })
  );
  const text = container.textContent ?? '';

  assert.match(text, /Archived decision/);
  assert.match(text, /Replayed from the decision log/);
});

test('a derived research note has no settlement chip', async () => {
  const container = await render(
    model({
      analystNote: 'Home form favours the favourite, but the price is short.',
      noteBand: 'Solid',
      // Derived notes deliberately carry no outcome.
      noteOutcome: null,
    })
  );
  const text = container.textContent ?? '';

  assert.match(text, /Key read/);
  assert.doesNotMatch(text, /Note:/);
});
