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
    modelAdviceOutcome: null,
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

test('the model advice is visible on the card without expanding the brief', async () => {
  const container = await render(
    model({
      fixture: makeFixture({
        id: 'f',
        status: 'Scheduled',
        markets: [],
        modelAdvice: 'Double Chance: Draw or Team B',
      }),
      analystNote: 'Provider read Solid line',
      noteBand: 'Solid',
      noteOutcome: 'Win',
    })
  );
  const text = container.textContent ?? '';

  assert.match(text, /Provider read/);
  assert.match(text, /1X2 model favours/);
  assert.match(text, /Double Chance: Draw or Team B/);
  assert.match(text, /Note: Won/);
  assert.ok(
    (text.indexOf('Provider read') ?? -1) < text.indexOf('1X2 model favours'),
    'the advice sits directly under the provider read line'
  );
});

test('a fixture without model advice shows no advice row', async () => {
  const container = await render(model());
  const text = container.textContent ?? '';

  assert.doesNotMatch(text, /1X2 model favours/);
});

function adviceFixture(status: 'Finished' | 'Void') {
  return makeFixture({
    id: 'f',
    status,
    markets: [makeMarket('f-1x2-h', 1.9, '1X2', 'Home FC Win')],
    modelAdvice: 'Home FC Win',
  });
}

test('a settled model advice is qualified as won, lost or void', async () => {
  const won = await render(
    model({ fixture: adviceFixture('Finished'), modelAdviceOutcome: 'Win' })
  );
  assert.match(won.textContent ?? '', /Advice: Won/);

  const lost = await render(
    model({ fixture: adviceFixture('Finished'), modelAdviceOutcome: 'Lost' })
  );
  assert.match(lost.textContent ?? '', /Advice: Lost/);

  const voided = await render(
    model({ fixture: adviceFixture('Void'), modelAdviceOutcome: 'Void' })
  );
  assert.match(voided.textContent ?? '', /Advice: Void/);
});

test('an unsettled match carries no result on the advice line', async () => {
  const container = await render(
    model({
      fixture: makeFixture({
        id: 'f',
        status: 'Live',
        markets: [],
        modelAdvice: 'Home FC Win',
      }),
      modelAdviceOutcome: null,
    })
  );
  const text = container.textContent ?? '';

  assert.match(text, /1X2 model favours/);
  assert.doesNotMatch(text, /Advice:/);
});

test('the advice line sits in a coloured box of its own', async () => {
  const container = await render(
    model({
      fixture: makeFixture({
        id: 'f',
        markets: [],
        modelAdvice: 'Home FC Win',
      }),
      modelAdviceOutcome: 'Win',
    })
  );

  const box = adviceBox(container, 'bg-emerald-50');
  assert.ok(box, 'a won advice line is boxed in green');
  assert.match(box?.textContent ?? '', /1X2 model favours/);
  assert.match(box?.textContent ?? '', /Advice: Won/);
});

function adviceBox(
  container: HTMLElement,
  tone: string
): HTMLElement | undefined {
  return [...container.querySelectorAll<HTMLElement>('div')].find(
    (el) =>
      el.classList.contains(tone) &&
      (el.textContent ?? '').includes('1X2 model favours')
  );
}

test('an unsettled advice line keeps the model colour', async () => {
  const container = await render(
    model({
      fixture: makeFixture({
        id: 'f',
        status: 'Scheduled',
        markets: [],
        modelAdvice: 'Home FC Win',
      }),
      modelAdviceOutcome: null,
    })
  );

  const box = adviceBox(container, 'bg-sky-50');
  assert.ok(box, 'before kickoff the advice line wears the sky box');
  assert.doesNotMatch(box?.textContent ?? '', /Advice:/);
});

test('a settled advice box takes the colour of its result', async () => {
  const won = await render(
    model({ fixture: adviceFixture('Finished'), modelAdviceOutcome: 'Win' })
  );
  assert.ok(adviceBox(won, 'bg-emerald-50'), 'a won advice line is green');

  const lost = await render(
    model({ fixture: adviceFixture('Finished'), modelAdviceOutcome: 'Lost' })
  );
  assert.ok(adviceBox(lost, 'bg-red-50'), 'a lost advice line is red');

  const voided = await render(
    model({ fixture: adviceFixture('Void'), modelAdviceOutcome: 'Void' })
  );
  assert.ok(adviceBox(voided, 'bg-amber-50'), 'a void advice line is amber');
});

test('a settled alternative outcome is shown with the alternative pick, not the main pick', async () => {
  const main = makeMarket('f-1x2-h', 1.5, '1X2', 'Home FC Win');
  const cover = makeMarket('f-ou-over', 1.22, 'Over/Under 2.5', 'Over 2.5 Goals');
  const container = await render(
    model({
      fixture: makeFixture({
        id: 'f',
        status: 'Finished',
        markets: [main, cover],
      }),
      angle: {
        market: main,
        probability: 55.4,
        confidence: 'Solid',
        note: 'Core selection.',
        cover,
        coverProbability: 72,
        shortestPrice: main,
        shortestPriceProbability: 55.4,
      },
      valueVerdict: verdict({ state: 'settled', market: main }),
      angleOutcome: 'Win',
      coverOutcome: 'Win',
    })
  );
  const text = container.textContent ?? '';

  assert.match(text, /Pick: Won/);
  assert.match(text, /Higher-probability alternative/);
  assert.match(text, /Alternative: Won/);

  const pickPos = text.indexOf('Pick: Won');
  const altHeadingPos = text.indexOf('Higher-probability alternative');
  const altOutcomePos = text.indexOf('Alternative: Won');
  assert.ok(pickPos < altHeadingPos, 'main pick outcome stays with the main decision');
  assert.ok(altHeadingPos < altOutcomePos, 'alternative outcome sits with the alternative pick');
});
