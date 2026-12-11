/**
 * Shared team identity for point-in-time history matching.
 *
 * Both sides of the join — archived result rows and the fixture being
 * assessed — must derive their key from the same transformation, so this
 * helper lives in the pure framework core and is re-exported by the server
 * history loader. Normalisation is deliberately conservative:
 *
 *  - case, diacritics, punctuation and whitespace differences fold together
 *    ("1. FC Köln" vs "FC Koln"),
 *  - leading club prefixes are dropped only while a name remains, so
 *    "FC Basel" and "Basel" match while "Home FC" keeps its trailing suffix,
 *  - a leading year/number is dropped only when a club prefix follows it
 *    ("1. FC Köln" → "köln"), so "1860 München" keeps its identity.
 *
 * Identity only: no result is filtered or synthesised here.
 */

const CLUB_PREFIXES = new Set([
  'fc',
  'afc',
  'cf',
  'sc',
  'bk',
  'if',
  'sk',
  'sv',
  'vfl',
  'tsg',
  'tsv',
  'ac',
  'cfc',
  'sfc',
]);

export function normalizeTeamName(team: string): string {
  const words = team
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);

  while (
    words.length > 1 &&
    (CLUB_PREFIXES.has(words[0]) ||
      (/^\d{1,2}$/.test(words[0]) && CLUB_PREFIXES.has(words[1] ?? '')))
  ) {
    words.shift();
  }
  return words.join(' ');
}

/** Canonical history key for a team: `country::normalised-name`. */
export function teamHistoryKey(country: string, team: string): string {
  return `${country}::${normalizeTeamName(team)}`;
}
