import test from 'node:test';
import assert from 'node:assert/strict';
import {
  originFromTicketName,
  renameLegacyTicketName,
  ticketName,
} from './ticketNaming.ts';

test('new ticket names lead with their origin', () => {
  assert.equal(
    ticketName({
      origin: 'positive-reads',
      legCount: 17,
      strategy: 'balanced',
      totalOdds: 1112.03,
    }),
    'Positive Reads and Analytics · 17-Leg Balanced Acca (1112.03 Odds)'
  );
  assert.equal(
    ticketName({
      origin: 'ai-desk',
      legCount: 5,
      strategy: 'balanced',
      totalOdds: 41.9,
    }),
    'AI Desk · 5-Leg Balanced Acca (41.90 Odds)'
  );
  assert.equal(
    ticketName({
      origin: 'slate',
      legCount: 2,
      strategy: 'high-yield',
      totalOdds: 7.17,
    }),
    'Slate · 2-Leg High-yield Acca (7.17 Odds)'
  );
});

test('an AI Desk suggested name is saved unchanged and still reads as AI Desk', () => {
  const suggestedName = 'AI Desk · BTTS · All competitions · Balanced · Score ≥80';
  assert.equal(
    ticketName({
      origin: 'ai-desk',
      legCount: 4,
      strategy: 'balanced',
      totalOdds: 5.2,
      suggestedName,
    }),
    suggestedName
  );
  assert.equal(originFromTicketName(suggestedName), 'ai-desk');
  // A name without the origin prefix cannot mislabel another slip's origin.
  assert.equal(
    ticketName({
      origin: 'ai-desk',
      legCount: 4,
      strategy: 'balanced',
      totalOdds: 5.2,
      suggestedName: 'BTTS · Balanced',
    }),
    'AI Desk · 4-Leg Balanced Acca (5.20 Odds)'
  );
  assert.equal(
    ticketName({
      origin: 'slate',
      legCount: 4,
      strategy: 'balanced',
      totalOdds: 5.2,
      suggestedName,
    }),
    'Slate · 4-Leg Balanced Acca (5.20 Odds)'
  );
});

test('a Slate suggested name is saved unchanged and still reads as Slate', () => {
  const suggestedName = 'Slate · Custom · Most Likely · 3.50+';
  assert.equal(
    ticketName({
      origin: 'slate',
      legCount: 3,
      strategy: 'probability',
      totalOdds: 4.2,
      suggestedName,
    }),
    suggestedName
  );
  assert.equal(originFromTicketName(suggestedName), 'slate');
  assert.equal(
    ticketName({
      origin: 'slate',
      legCount: 3,
      strategy: 'probability',
      totalOdds: 4.2,
      suggestedName: 'Custom · Most Likely · 3.50+',
    }),
    'Slate · 3-Leg Probability Acca (4.20 Odds)'
  );
});

test('origin is read back from an origin-prefixed ticket name', () => {
  assert.equal(
    originFromTicketName('Positive Reads and Analytics · 17-Leg Balanced Acca (1112.03 Odds)'),
    'positive-reads'
  );
  assert.equal(
    originFromTicketName('Positive Reads · 17-Leg Balanced Acca (1112.03 Odds)'),
    'positive-reads'
  );
  assert.equal(
    originFromTicketName('AI Desk · 5-Leg Balanced Acca (41.90 Odds)'),
    'ai-desk'
  );
  assert.equal(
    originFromTicketName('2-Leg High-yield Acca (7.17 Odds)'),
    null
  );
});

test('the five legacy tickets are renamed from their known origins', () => {
  assert.equal(
    renameLegacyTicketName('2-Leg High-yield Acca (7.17 Odds)'),
    'Slate · 2-Leg High-yield Acca (7.17 Odds)'
  );
  assert.equal(
    renameLegacyTicketName('3-Leg Goals Acca (4.41 Odds)'),
    'Slate · 3-Leg Goals Acca (4.41 Odds)'
  );
  assert.equal(
    renameLegacyTicketName('3-Leg Balanced Acca (3.68 Odds)'),
    'Slate · 3-Leg Balanced Acca (3.68 Odds)'
  );
  assert.equal(
    renameLegacyTicketName('5-Leg Balanced Acca (41.90 Odds)'),
    'AI Desk · 5-Leg Balanced Acca (41.90 Odds)'
  );
  assert.equal(
    renameLegacyTicketName('17-Leg Balanced Acca (1112.03 Odds)'),
    'Positive Reads and Analytics · 17-Leg Balanced Acca (1112.03 Odds)'
  );
  assert.equal(renameLegacyTicketName('Some other ticket'), null);
});
