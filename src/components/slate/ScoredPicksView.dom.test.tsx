import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import type { MarketOption } from '../../types/fixtures.ts';
import type { ScoredPickRow } from '../../utils/slateDesk.ts';
import { DEFAULT_SLATE_FILTER_STATE } from '../../utils/slateFilterState.ts';
import type { SlateFilterState } from '../../utils/slateFilterState.ts';
import { makeFixture, makeMarket } from '../../utils/testFactories.ts';
import { installDomTestEnv } from '../../utils/domTestEnv.ts';

installDomTestEnv();

const { act, createElement: h } = await import('react');
const { createRoot } = await import('react-dom/client');
const { ScoredPicksView } = await import('./ScoredPicksView.tsx');

type Root = ReturnType<typeof createRoot>;
let mounted: { container: HTMLElement; root: Root } | null = null;

/** One scored row with a known market identity and probability pair. */
function makeRow(
  market: MarketOption,
  overrides: Partial<ScoredPickRow> = {}
): ScoredPickRow {
  const fixture = makeFixture({ id: `f-${market.id}` });
  return {
    key: `${fixture.id}:${market.id}`,
    fixtureId: fixture.id,
    fixture,
    market,
    marketType: market.marketType,
    family: 'Both Teams to Score',
    selectionKey: 'BTTS-YES',
    selectionLabel: 'BTTS Yes',
    kickoffTime: fixture.kickoffTime,
    kickoffTimestamp: fixture.kickoffTimestamp ?? null,
    score: null,
    state: 'Scheduled',
    result: 'Pending',
    frameworkStatus: 'QUALIFIED',
    qualified: true,
    confidence: 'Medium',
    modelProbability: 66,
    bookProbability: 60,
    edgePts: 6,
    odds: market.odds,
    ...overrides,
  };
}

function buttonByText(container: HTMLElement, text: string): HTMLButtonElement {
  const button = [...container.querySelectorAll('button')].find((item) =>
    item.textContent?.includes(text)
  );
  assert.ok(button, `expected a "${text}" button`);
  return button as HTMLButtonElement;
}

/** One family chip from the top row, matched on its leading label. */
function familyChip(container: HTMLElement, label: string): HTMLButtonElement {
  const group = container.querySelector('[aria-label="Filter by market"]');
  assert.ok(group, 'family chips should be a named group');
  const button = [...group.querySelectorAll('button')].find((item) =>
    item.textContent?.startsWith(label)
  );
  assert.ok(button, `expected a "${label}" family chip`);
  return button as HTMLButtonElement;
}

/** The market chips currently on screen, by visible text. */
function marketChipLabels(container: HTMLElement): string[] {
  const group = container.querySelector('[aria-label="Filter by market selection"]');
  if (!group) return [];
  return [...group.querySelectorAll('button')].map(
    (button) => button.textContent ?? ''
  );
}

async function renderView(
  initial: Partial<SlateFilterState> = {},
  rowOverrides?: ScoredPickRow[]
): Promise<{
  container: HTMLElement;
  calls: SlateFilterState[];
  rerender: () => Promise<void>;
}> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { container, root };
  const calls: SlateFilterState[] = [];
  let filters: SlateFilterState = { ...DEFAULT_SLATE_FILTER_STATE, ...initial };

  const props = () => ({
    rows: rowOverrides ?? [
      makeRow(makeMarket('1001-btts-yes', 1.8, 'BTTS', 'BTTS Yes')),
      makeRow(makeMarket('1001-btts-no', 2.4, 'BTTS', 'BTTS No'), {
        selectionKey: 'BTTS-NO',
        selectionLabel: 'BTTS No',
        modelProbability: 45,
        bookProbability: 42,
        edgePts: -3,
        qualified: false,
        frameworkStatus: 'REJECTED',
      }),
      makeRow(makeMarket('1001-ou-25', 2.0, 'Goals', 'Over 2.5 Goals'), {
        family: 'Goals',
        selectionKey: 'GOALS-O2.5',
        selectionLabel: 'Over 2.5 Goals',
        modelProbability: 50,
        bookProbability: 48,
        edgePts: 2,
      }),
    ],
    familyRecords: [],
    filters,
    onFiltersChange: (next: SlateFilterState) => calls.push(next),
    selectedLegs: [],
    maxLegs: 4,
    onToggleMarket: () => {},
    onOpenTicket: () => {},
  });

  await act(async () => {
    root.render(h(ScoredPicksView, props()));
  });

  // The app is the state owner: fold the last emitted state back in the way
  // App does before the next click.
  const rerender = async () => {
    filters = calls.at(-1) ?? filters;
    await act(async () => {
      root.render(h(ScoredPicksView, props()));
    });
  };

  return { container, calls, rerender };
}

afterEach(async () => {
  if (!mounted) return;
  const { container, root } = mounted;
  await act(async () => root.unmount());
  container.remove();
  mounted = null;
});

test('the probability chips and basis write the shared filter state', async () => {
  const { container, calls, rerender } = await renderView();

  await act(async () => {
    buttonByText(container, '≥70%').click();
  });
  assert.equal(calls.at(-1)?.minProbability, 70);

  await rerender();
  await act(async () => {
    buttonByText(container, 'Model %').click();
  });
  assert.equal(calls.at(-1)?.probabilityBasis, 'model');
  // The patch preserves everything else in the shared state.
  assert.equal(calls.at(-1)?.minProbability, 70);
});

test('advanced market chips toggle the shared market selection', async () => {
  const { container, calls } = await renderView({ marketType: 'BTTS' });

  await act(async () => {
    buttonByText(container, 'Advanced filters').click();
  });
  await act(async () => {
    buttonByText(container, 'BTTS No').click();
  });

  assert.deepEqual(calls.at(-1)?.marketSelections, ['BTTS-NO']);
  assert.equal(
    calls.at(-1)?.marketType,
    'BTTS',
    'the drill-down stays open while picking inside it'
  );
});

test('a family chip scopes the market chips to its family', async () => {
  const { container } = await renderView({ marketType: 'BTTS' });
  await act(async () => {
    buttonByText(container, 'Advanced filters').click();
  });

  const labels = marketChipLabels(container);
  assert.ok(labels.some((text) => text.includes('BTTS Yes')));
  assert.ok(labels.some((text) => text.includes('BTTS No')));
  assert.ok(!labels.some((text) => text.includes('Over 2.5 Goals')));
  assert.match(container.textContent ?? '', /Both Teams to Score chips/);
});

test('switching family drops market chips it no longer shows', async () => {
  const { container, calls } = await renderView({
    marketType: 'BTTS',
    marketSelections: ['BTTS-NO'],
  });

  await act(async () => {
    familyChip(container, 'Goals').click();
  });

  assert.equal(calls.at(-1)?.marketType, 'Goals');
  assert.deepEqual(
    calls.at(-1)?.marketSelections,
    [],
    'a chip hidden by the new family must not keep filtering'
  );
});

test('a saved floor narrows the pick list on first render', async () => {
  const { container } = await renderView({ minProbability: 60 });
  const rows = container.querySelectorAll('[data-pick-row]');
  // 60% floor: the 66/60 row passes, the 45/42 row does not.
  assert.equal(rows.length, 1);
});

test('a saved Goals fair band narrows Goal rows only', async () => {
  const rows = [
    makeRow(makeMarket('1001-btts-yes', 1.8, 'BTTS', 'BTTS Yes')),
    makeRow(makeMarket('1001-ou-25', 2.0, 'Goals', 'Over 2.5 Goals'), {
      family: 'Goals',
      selectionKey: 'GOALS-O2.5',
      selectionLabel: 'Over 2.5 Goals',
      modelProbability: 50,
      bookProbability: 48,
      edgePts: 2,
    }),
    makeRow(makeMarket('1001-ou-35', 1.7, 'Goals', 'Over 3.5 Goals'), {
      family: 'Goals',
      selectionKey: 'GOALS-O3.5',
      selectionLabel: 'Over 3.5 Goals',
      modelProbability: 58,
      bookProbability: 55,
      edgePts: 3,
    }),
  ];
  const { container } = await renderView(
    { marketFairBands: ['50-59.9'] },
    rows
  );
  // BTTS Yes stays; Over 3.5 Goals is in band; Over 2.5 Goals (48) is outside.
  assert.equal(container.querySelectorAll('[data-pick-row]').length, 2);
});

test('Goals fair band chips write canonical bands to shared state', async () => {
  const { container, calls, rerender } = await renderView({
    marketType: 'Goals',
  });

  await act(async () => {
    buttonByText(container, 'Advanced filters').click();
  });
  await act(async () => {
    buttonByText(container, '50–59.9%').click();
  });
  assert.deepEqual(calls.at(-1)?.marketFairBands, ['50-59.9']);

  await rerender();
  await act(async () => {
    buttonByText(container, '90–99.9%').click();
  });
  assert.deepEqual(calls.at(-1)?.marketFairBands, ['50-59.9', '90-99.9']);
});

test('leaving Goals clears and hides the Goals fair band chips', async () => {
  const { container, calls, rerender } = await renderView({
    marketType: 'Goals',
    marketFairBands: ['80-89.9'],
  });
  assert.ok(
    container.querySelector(
      '[aria-label="Filter Goals picks by market fair probability band"]'
    )
  );

  await act(async () => {
    familyChip(container, 'Both Teams to Score').click();
  });
  assert.equal(calls.at(-1)?.marketType, 'BTTS');
  assert.deepEqual(calls.at(-1)?.marketFairBands, []);

  await rerender();
  assert.equal(
    container.querySelector(
      '[aria-label="Filter Goals picks by market fair probability band"]'
    ),
    null
  );
});

test('markets of one match fold into a single expandable group', async () => {
  const fixture = makeFixture({ id: 'f-shared' });
  const rows = [
    makeRow(makeMarket('shared-btts', 1.8, 'BTTS', 'BTTS Yes'), {
      fixture,
      fixtureId: fixture.id,
      key: 'f-shared:btts',
      edgePts: 4,
    }),
    makeRow(makeMarket('shared-ou', 2.0, 'Goals', 'Over 2.5 Goals'), {
      fixture,
      fixtureId: fixture.id,
      key: 'f-shared:ou',
      selectionLabel: 'Over 2.5 Goals',
      edgePts: 9,
    }),
  ];

  const { container } = await renderView({}, rows);
  const groups = container.querySelectorAll(
    'section[aria-label="Home FC v Away FC"]'
  );
  assert.equal(groups.length, 1, 'one group per match');
  assert.equal(
    container.querySelectorAll('[data-pick-row]').length,
    0,
    'a multi-market group starts collapsed'
  );
  assert.match(container.textContent ?? '', /2 markets/);
  assert.match(container.textContent ?? '', /Over 2\.5 Goals \(\+9\.0\)/);

  await act(async () => {
    buttonByText(container, 'Show 2').click();
  });
  const marketRows = container.querySelectorAll('[data-pick-row]');
  assert.equal(marketRows.length, 2);
  assert.match(
    marketRows[0].textContent ?? '',
    /Over 2\.5 Goals/
  );
  assert.doesNotMatch(
    marketRows[0].textContent ?? '',
    /Preferred/,
    'the desk ranks a pick but never calls it the only choice'
  );
});
