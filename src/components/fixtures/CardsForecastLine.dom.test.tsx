import test from 'node:test';
import assert from 'node:assert/strict';
import { installDomTestEnv } from '../../utils/domTestEnv.ts';
import type { CardsForecast } from '../../types/cards.ts';

installDomTestEnv();

const { act, createElement: h } = await import('react');
const { createRoot } = await import('react-dom/client');
const { CardsForecastLine } = await import('./CardsForecastLine.tsx');

function forecast(overrides: Partial<CardsForecast> = {}): CardsForecast {
  return {
    expectedCards: 3.4,
    source: 'teams',
    sampleSize: 30,
    dispersion: 0.15,
    rangeLow: 1,
    rangeHigh: 6,
    validated: true,
    lines: [
      { line: 2.5, over: 0.55, under: 0.45 },
      { line: 3.5, over: 0.36, under: 0.64 },
    ],
    note: 'Team card history from the archive.',
    ...overrides,
  };
}

async function render(
  data: CardsForecast,
  compact: boolean
): Promise<HTMLElement> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(h(CardsForecastLine, { forecast: data, compact }));
  });
  return container;
}

test('the compact line only appears for a validated, match-specific forecast', async () => {
  const global = await render(
    forecast({ source: 'global', sampleSize: 87 }),
    true
  );
  assert.equal(global.textContent, '', 'a shared average is not repeated on the card');

  const unvalidated = await render(forecast({ validated: false }), true);
  assert.equal(
    unvalidated.textContent,
    '',
    'an unvalidated model makes no match-specific claim'
  );
});

test('a validated compact line keeps the mean, the main line and its source', async () => {
  const container = await render(forecast(), true);
  const text = container.textContent ?? '';

  assert.match(text, /about 3\.4 expected/);
  assert.match(text, /3\+ cards: 55%/);
  assert.match(text, /Team history · 30 matches/);
  assert.doesNotMatch(text, /4\+ cards/, 'the full ladder stays in the brief');
});

test('the full matrix shows the range, the note and the validation state', async () => {
  const validated = await render(forecast(), false);
  const text = validated.textContent ?? '';
  assert.match(text, /usually 1–6/);
  assert.match(text, /Team card history from the archive\./);
  assert.doesNotMatch(text, /Not yet validated/);

  const unvalidated = await render(forecast({ validated: false }), false);
  assert.match(unvalidated.textContent ?? '', /Not yet validated/);
});
