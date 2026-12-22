import test from 'node:test';
import assert from 'node:assert/strict';
import { installDomTestEnv } from '../../utils/domTestEnv.ts';
import { makeFixture, makeLeg, makeMarket } from '../../utils/testFactories.ts';

installDomTestEnv();

const { act, createElement: h } = await import('react');
const { createRoot } = await import('react-dom/client');
const { MatchdayMatchDetailDialog } = await import(
  './MatchdayMatchDetailDialog.tsx'
);

const markets = [
  makeMarket('m1', 1.8, '1X2', 'Home win'),
  makeMarket('m2', 3.2, '1X2', 'Draw'),
];

function scheduledFixture() {
  return makeFixture({
    id: 'f',
    status: 'Scheduled',
    statusShort: 'NS',
    awaitingResult: false,
    score: { home: null, away: null },
    markets,
    allMarkets: markets,
  });
}

async function mount(
  onToggleMarket?: (
    fixture: ReturnType<typeof scheduledFixture>,
    market: (typeof markets)[number]
  ) => void
) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      h(MatchdayMatchDetailDialog, {
        fixture: scheduledFixture(),
        archiveFixture: null,
        detail: null,
        isLoading: false,
        error: null,
        selectedLegs: [makeLeg('f', 'm1', 1.8)],
        onToggleMarket,
        onClose: () => {},
      })
    );
  });
  return { root, container };
}

test('the match pop-up offers a radio per market, one selected', async () => {
  const calls: string[] = [];
  const { root } = await mount((_fixture, market) => calls.push(market.id));

  // The dialog portals into document.body.
  const radios = [
    ...document.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
  ];
  assert.equal(radios.length, markets.length, 'one radio per market');
  assert.equal(document.querySelectorAll('select').length, 0, 'no dropdown');
  assert.equal(
    document.querySelectorAll('input[type="checkbox"]').length,
    0,
    'no per-market checkbox'
  );
  assert.equal(
    radios.filter((radio) => radio.checked).length,
    1,
    'exactly one market is selected'
  );
  assert.equal(radios[0].checked, true, 'the held leg is the selected radio');

  await act(async () => {
    radios[1].click();
  });
  assert.deepEqual(calls, ['m2'], 'choosing another market replaces the pick');

  await act(async () => {
    root.unmount();
  });
});

test('the selected market can be removed from the ticket', async () => {
  const calls: string[] = [];
  const { root } = await mount((_fixture, market) => calls.push(market.id));

  const remove = [...document.querySelectorAll('button')].find((button) =>
    button.textContent?.includes('Remove Home win from the ticket')
  );
  assert.ok(remove, 'expected a remove button for the selected market');

  await act(async () => {
    remove.click();
  });
  assert.deepEqual(calls, ['m1']);

  await act(async () => {
    root.unmount();
  });
});

test('a read-only match keeps the archived market list and no selector', async () => {
  const { root } = await mount(undefined);

  assert.equal(document.querySelectorAll('input[type="radio"]').length, 0);
  assert.equal(document.querySelectorAll('li').length, markets.length);

  await act(async () => {
    root.unmount();
  });
});
