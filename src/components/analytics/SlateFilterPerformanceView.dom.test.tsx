import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import type { SlateFilterPerformanceResponse } from '../../types/analytics.ts';
import { installDomTestEnv } from '../../utils/domTestEnv.ts';

installDomTestEnv();

const { act, createElement: h } = await import('react');
const { createRoot } = await import('react-dom/client');
const { SlateFilterPerformanceView } = await import('./SlateFilterPerformanceView.tsx');

type Root = ReturnType<typeof createRoot>;
let mounted: { container: HTMLElement; root: Root } | null = null;
let originalFetch: typeof fetch;

const payload: SlateFilterPerformanceResponse = {
  generatedAt: '2026-01-03T00:00:00.000Z',
  firstDateIso: '2026-01-01',
  lastDateIso: '2026-01-02',
  sampleDates: 2,
  sampleFixtures: 2,
  thresholds: [70, 80],
  excludedDnbFixtures: 1,
  angleRows: [
    {
      key: '70:balanced',
      threshold: 70,
      strategy: 'balanced',
      fixtures: 2,
      settled: 2,
      wins: 1,
      losses: 1,
      hitRate: 50,
      stake: 2,
      returns: 1.8,
      netPnl: -0.2,
      roi: -10,
      avgOdds: 1.9,
      avgAngleProbability: 61,
      anglePicksAtThreshold: 0,
    },
    {
      key: '70:favorites',
      threshold: 70,
      strategy: 'favorites',
      fixtures: 2,
      settled: 2,
      wins: 1,
      losses: 1,
      hitRate: 50,
      stake: 2,
      returns: 1.96,
      netPnl: -0.04,
      roi: -2,
      avgOdds: 1.98,
      avgAngleProbability: 73,
      anglePicksAtThreshold: 1,
    },
  ],
  selectionRows: [],
  caveats: [],
};

async function renderView() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { container, root };
  originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });

  await act(async () => {
    root.render(h(SlateFilterPerformanceView, { refreshKey: 0 }));
  });
  return container;
}

afterEach(async () => {
  globalThis.fetch = originalFetch;
  if (!mounted) return;
  const { container, root } = mounted;
  await act(async () => root.unmount());
  container.remove();
  mounted = null;
});

test('filter performance tables sort by their column headers', async () => {
  const container = await renderView();
  const table = container.querySelector('table');
  assert.ok(table);

  const roiHeader = [...table.querySelectorAll<HTMLButtonElement>('thead button')].find(
    (button) => button.textContent?.includes('ROI')
  );
  assert.ok(roiHeader, 'strategy ROI header should be sortable');

  await act(async () => {
    roiHeader.click();
  });

  const firstStrategy = table.querySelector('tbody tr:first-child td:nth-child(2)');
  assert.equal(firstStrategy?.textContent?.trim(), 'Favorites');
  assert.equal(
    table.querySelector('thead th[aria-sort="descending"]')?.textContent?.includes('ROI'),
    true
  );
});
