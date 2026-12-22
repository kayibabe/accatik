import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installDomTestEnv } from '../utils/domTestEnv.ts';

installDomTestEnv();

const { act, createElement: h } = await import('react');
const { createRoot } = await import('react-dom/client');
const { O25QualifiersView } = await import('./O25QualifiersView.tsx');
const { MatchDetailProvider } = await import('./fixtures/MatchDetailProvider.tsx');

type Root = ReturnType<typeof createRoot>;

const originalFetch = globalThis.fetch;
let mounted: { container: HTMLElement; root: Root } | null = null;

function jsonResponse(data: unknown): Response {
  return {
    ok: true,
    status: 200,
    headers: {
      get: (name: string) =>
        name.toLowerCase() === 'content-type' ? 'application/json; charset=utf-8' : null,
    },
    json: async () => data,
  } as unknown as Response;
}

const qualifierRow = {
  dateIso: '2026-12-06',
  fixtureId: 'f-nac-vol',
  match: 'NAC Breda vs FC Volendam',
  competition: 'Eerste Divisie',
  country: 'Netherlands',
  kickoff: '17:45 CAT',
  odds: 1.28,
  bookmaker: 'Test Book',
  pModel: 0.863,
  pFair: 0.741,
  edge: 0.122,
  ev: -0.056,
  evStress: -0.061,
  fairOdds: 1.35,
  modelXgHome: 1.4,
  modelXgAway: 1.1,
  confidence: 'High',
  status: 'REJECTED',
  reasonCodes: ['EDGE_BELOW_MIN', 'INSUFFICIENT_CONFIDENCE'],
  flags: [],
  oddsAgeSeconds: 120,
  priceQuality: 'prematch',
  matchStatus: 'Finished',
  matchResult: '0-1',
  selectionResult: 'Lost',
};

/** The summary `summariseO25Backtest` produces: points, not fractions. */
const settledBacktest = {
  stakeUnit: 1,
  scope: 'prematch-priced qualifiers',
  picks: 7,
  settled: 4,
  wins: 4,
  losses: 0,
  voids: 0,
  pending: 3,
  live: 0,
  hitRate: 100,
  stake: 4,
  returns: 5.55,
  netPnl: 1.55,
  roi: 38.8,
  avgOdds: 1.39,
};

const unsettledBacktest = {
  ...settledBacktest,
  picks: 1,
  settled: 0,
  wins: 0,
  pending: 1,
  hitRate: null,
  stake: 0,
  returns: 0,
  netPnl: 0,
  roi: null,
  avgOdds: null,
};

function scansResponse(backtest: unknown) {
  return {
    available: [
      {
        label: 'backfill',
        dateFrom: '2026-09-30',
        dateTo: '2026-12-12',
        generatedAt: '2026-12-11T10:55:24.216Z',
        qualifying: 1,
        minOdds: 1.24,
        minPModel: 0.862,
        isBackfill: true,
      },
    ],
    selectedLabel: 'backfill',
    selected: {
      generatedAt: '2026-12-11T10:55:24.216Z',
      criteria: {
        selectionKey: 'GOALS-O2.5',
        minOdds: 1.24,
        minPModel: 0.862,
        frameworkQualifiedOnly: false,
        prematchOnly: true,
      },
      dates: ['2026-12-06'],
      summary: {
        slates: 44,
        fixturesChecked: 20586,
        o25MarketsChecked: 3283,
        qualifying: 1,
        nearMisses: 10,
      },
      rows: [qualifierRow],
      nearMisses: [],
      backtest,
    },
  };
}

let currentResponse: unknown = scansResponse(settledBacktest);

async function renderView(onOpenDate: (dateIso: string) => void = () => {}) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { container, root };
  await act(async () => {
    root.render(
      h(
        MatchDetailProvider,
        {
          onLoadMatchDetails: async (dateIso: string) => ({
            dateIso,
            capturedAt: null,
            fixtures: [],
            packages: [],
          }),
          fallbackDateIso: '2026-12-06',
          selectedLegs: [],
          canTicketFixture: () => false,
          children: h(O25QualifiersView, {
            fixtures: [],
            selectedLegs: [],
            onToggleMarket: () => {},
            onOpenDate,
            onGoToSlate: () => {},
          }),
        }
      )
    );
  });
  return container;
}

beforeEach(() => {
  currentResponse = scansResponse(settledBacktest);
  globalThis.fetch = async () => jsonResponse(currentResponse) as Response;
});

afterEach(async () => {
  if (mounted) {
    const { container, root } = mounted;
    await act(async () => root.unmount());
    container.remove();
    mounted = null;
  }
  globalThis.fetch = originalFetch;
});

test('the backtest prints percentage points, not doubled values', async () => {
  const container = await renderView();
  const text = container.textContent ?? '';

  assert.match(text, /Hit 100\.0%/);
  assert.match(text, /ROI 38\.8%/);
  assert.match(text, /Net \+1\.55u/);
  // The old formatter scaled these again: 100 -> 10000.0%.
  assert.doesNotMatch(text, /10000\.0%|3880\.0%/);
  // Row fractions (pModel, EV) still scale to points.
  assert.match(text, /86\.3%/);
  assert.match(text, /-5\.6%/);
});

test('an unsettled backtest shows em dashes rather than NaN', async () => {
  currentResponse = scansResponse(unsettledBacktest);
  const container = await renderView();
  const text = container.textContent ?? '';

  assert.match(text, /Hit —/);
  assert.match(text, /ROI —/);
  assert.doesNotMatch(text, /NaN/);
});

test('a scanner match opens read-only match detail', async () => {
  const container = await renderView();
  const button = [...container.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === 'NAC Breda vs FC Volendam'
  );
  assert.ok(button, 'expected the match name to be clickable');

  await act(async () => {
    button.click();
  });
  await act(async () => {
    await Promise.resolve();
  });

  const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
  assert.ok(dialog, 'expected the match detail dialog');
  assert.match(dialog.textContent ?? '', /Archived markets/);
  assert.equal(
    dialog.querySelector('input[type="checkbox"]'),
    null,
    'a fixture outside the slate cannot join the ticket'
  );

  const close = [...dialog.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === 'Close'
  );
  await act(async () => {
    close?.click();
  });
});

test('a qualifier on another matchday offers to open that date', async () => {
  const opened: string[] = [];
  const container = await renderView((dateIso) => {
    opened.push(dateIso);
  });

  const button = [...container.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === 'Open date'
  );
  assert.ok(button, 'expected an "Open date" action for an unloaded matchday');

  await act(async () => {
    button.click();
  });
  assert.deepEqual(opened, ['2026-12-06']);
});
