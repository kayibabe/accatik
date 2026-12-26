import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installDomTestEnv } from '../../utils/domTestEnv.ts';
import { makeFixture, makeMarket } from '../../utils/testFactories.ts';
import type { Fixture } from '../../types/fixtures.ts';

installDomTestEnv();

const { act, createElement: h } = await import('react');
const { createRoot } = await import('react-dom/client');
const { FixtureBoard } = await import('../FixtureBoard.tsx');

type Root = ReturnType<typeof createRoot>;

const DATE = '2026-11-16';
const NEXT_DATE = '2026-11-17';

const originalFetch = globalThis.fetch;
let mounted: { container: HTMLElement; root: Root } | null = null;

function jsonResponse(data: unknown): Response {
  return {
    ok: true,
    status: 200,
    headers: {
      get: (name: string) =>
        name.toLowerCase() === 'content-type'
          ? 'application/json; charset=utf-8'
          : null,
    },
    json: async () => data,
  } as unknown as Response;
}

/** An empty pick record: the board must render without a history panel. */
const EMPTY_PICK_RECORDS = {
  strategy: 'balanced',
  sampleDates: 0,
  sampleFixtures: 0,
  records: [],
  generatedAt: '2026-12-11T00:00:00.000Z',
};

function boardFixture(id: string, homeTeam: string, awayTeam: string): Fixture {
  return makeFixture({
    id,
    homeTeam,
    awayTeam,
    status: 'Scheduled',
    statusShort: 'NS',
    matchDateIso: DATE,
    // Far enough out that nothing reads it as a live match.
    kickoffTimestamp: Date.now() + 6 * 60 * 60 * 1000,
    markets: [makeMarket(`${id}-1x2`, 1.9, '1X2', `${homeTeam} to win`)],
  });
}

function boardProps(fixtures: Fixture[], selectedDate: string) {
  return {
    fixtures,
    selectedDate,
    todayDate: DATE,
    dataProvider: 'Test Feed',
    isFetchingDate: false,
    selectedLegs: [],
    strategy: 'balanced' as const,
    onToggleMarket: () => {},
    deepAnalyses: {},
    analyzingIds: {},
    analysisErrors: {},
    onRequestDeepAnalysis: () => {},
  };
}

async function renderBoard(
  fixtures: Fixture[],
  selectedDate = DATE
): Promise<HTMLElement> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { container, root };
  await act(async () => {
    root.render(h(FixtureBoard, boardProps(fixtures, selectedDate)));
  });
  return container;
}

async function rerenderBoard(
  fixtures: Fixture[],
  selectedDate: string
): Promise<void> {
  assert.ok(mounted, 'expected a mounted board');
  await act(async () => {
    mounted!.root.render(h(FixtureBoard, boardProps(fixtures, selectedDate)));
  });
}

/** Set a controlled input through the prototype so React sees the change. */
async function type(input: HTMLInputElement, value: string): Promise<void> {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value'
    )?.set;
    setter?.call(input, value);
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => {
    element.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  });
}

function buttonByText(container: HTMLElement, text: string): HTMLButtonElement | null {
  return (
    [...container.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === text
    ) ?? null
  );
}

beforeEach(() => {
  globalThis.fetch = (async () =>
    jsonResponse(EMPTY_PICK_RECORDS)) as unknown as typeof fetch;
});

afterEach(async () => {
  globalThis.fetch = originalFetch;
  if (mounted) {
    const { container, root } = mounted;
    mounted = null;
    await act(async () => {
      root.unmount();
    });
    container.remove();
  }
});

test('searching narrows the cards and the chip restores them', async () => {
  const container = await renderBoard([
    boardFixture('f-alpha', 'Alpha Rovers', 'Beta Town'),
    boardFixture('f-gamma', 'Gamma United', 'Delta City'),
  ]);

  assert.match(container.textContent ?? '', /Alpha Rovers/);
  assert.match(container.textContent ?? '', /Gamma United/);

  const search = container.querySelector<HTMLInputElement>(
    'input[aria-label="Search this matchday"]'
  );
  assert.ok(search, 'expected the matchday search input');
  await type(search, 'alpha');

  const narrowed = container.textContent ?? '';
  assert.match(narrowed, /Alpha Rovers/);
  assert.doesNotMatch(narrowed, /Gamma United/);
  assert.match(narrowed, /Search: alpha/);

  const chip = buttonByText(container, 'Search: alpha');
  assert.ok(chip, 'expected the active search chip');
  await click(chip);

  assert.equal(search.value, '', 'clearing the chip clears the input');
  assert.match(container.textContent ?? '', /Gamma United/);
});

test('Goals fair band chips narrow the board and leave a removable chip', async () => {
  const fixture = makeFixture({
    id: 'f-band',
    homeTeam: 'Alpha Rovers',
    awayTeam: 'Beta Town',
    status: 'Scheduled',
    statusShort: 'NS',
    matchDateIso: DATE,
    kickoffTimestamp: Date.now() + 6 * 60 * 60 * 1000,
    markets: [
      makeMarket('f-band-1x2-h', 1.9, '1X2', 'Home Win'),
      {
        ...makeMarket('f-band-ou-15', 1.25, 'Goals', 'Over 1.5 Goals'),
        fairProbability: 85,
      },
      {
        ...makeMarket('f-band-ou-25', 1.9, 'Goals', 'Over 2.5 Goals'),
        fairProbability: 55,
      },
    ],
  });
  const container = await renderBoard([fixture]);

  const advanced = buttonByText(container, 'Advanced filters');
  assert.ok(advanced, 'expected the advanced filters toggle');
  await click(advanced);

  const bandGroup = container.querySelector(
    '[aria-label="Filter Goals selections by market fair probability band"]'
  );
  assert.ok(bandGroup, 'expected the Goals fair band chip group');
  const bandChip = [...bandGroup.querySelectorAll('button')].find((button) =>
    button.textContent?.includes('80–89.9%')
  );
  assert.ok(bandChip, 'expected an 80–89.9% band chip');
  await click(bandChip);

  const activeChip = buttonByText(container, 'Goals fair: 80–89.9%');
  assert.ok(activeChip, 'expected the active fair band chip');
  assert.match(container.textContent ?? '', /Alpha Rovers/);

  await click(activeChip);
  assert.equal(buttonByText(container, 'Goals fair: 80–89.9%'), null);
});

test('a new matchday collapses the brief opened on the old one', async () => {
  const fixtures = [boardFixture('f-alpha', 'Alpha Rovers', 'Beta Town')];
  const container = await renderBoard(fixtures);

  const brief = buttonByText(container, 'Match Brief');
  assert.ok(brief, 'expected a collapsed brief toggle');
  await click(brief);
  assert.ok(buttonByText(container, 'Hide Brief'), 'the brief opens on click');

  await rerenderBoard(fixtures, NEXT_DATE);

  assert.ok(
    buttonByText(container, 'Match Brief'),
    'the new matchday starts collapsed'
  );
  assert.equal(buttonByText(container, 'Hide Brief'), null);
});
