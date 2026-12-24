import test from 'node:test';
import assert from 'node:assert/strict';
import { aiDeskFilterTokens, aiDeskSlipName } from './aiDeskNaming.ts';

test('AI Desk slip names record the active market, competition, risk and score', () => {
  assert.equal(
    aiDeskSlipName({
      market: 'BTTS',
      competition: 'all',
      riskMode: 'balanced',
      minScore: 80,
    }),
    'AI Desk · BTTS · All competitions · Balanced · Score ≥80'
  );
  assert.equal(
    aiDeskSlipName({
      market: '1X2',
      competition: 'Premier League',
      riskMode: 'conservative',
      minScore: 65,
    }),
    'AI Desk · 1X2 · Premier League · Conservative · Score ≥65'
  );
  assert.equal(
    aiDeskSlipName({
      market: 'all',
      competition: 'all',
      riskMode: 'aggressive',
      minScore: 55.6,
    }),
    'AI Desk · All markets · All competitions · Wide · Score ≥56'
  );
});

test('AI Desk filter tokens stay short and never empty', () => {
  assert.deepEqual(
    aiDeskFilterTokens({
      market: 'Double Chance',
      competition: '  ',
      riskMode: 'balanced',
      minScore: Number.NaN,
    }),
    ['Double chance', 'All competitions', 'Balanced', 'Score ≥0']
  );
});
