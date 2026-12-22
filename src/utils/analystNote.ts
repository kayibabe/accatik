import type {
  Fixture,
  MarketOption,
  SettlementStatus,
} from '../types/fixtures.ts';
import { isPriced } from './pickResolver.ts';
import { isPickSurfaceAllowed } from './marketPolicy.ts';
import { evaluateMarketSettlement } from './accaMath.ts';
import { marketProbability, mostLikelyMarket } from './probability.ts';

/**
 * API-Football's on-demand fallback is guidance, never a real pick. It must not
 * replace a note derived from the board's own data.
 */
const GENERIC_ADVICE = /\bto balance\b|\bvariance\b/i;

export interface NoteMarketResolutionOptions {
  /**
   * Let the captured `analystNoteMarketId` answer before the text is parsed.
   * True by default: the record was captured alongside the advice, so it is a
   * more reliable link than re-parsing the same words later. Pass false when
   * the text on hand is not the advice the record was captured with — a record
   * cannot speak for wording it never saw.
   */
  preferRecorded?: boolean;
}

/** What an advice line names: the selection itself, priced or not. */
export type AdviceSelection = Pick<MarketOption, 'id' | 'label' | 'marketType'>;

/** The single bet an advice line points at, before any price is looked up. */
type AdviceIntent =
  | { kind: 'goals'; over: boolean; line: string }
  | { kind: 'btts'; no: boolean }
  | { kind: 'dc'; side: '1x' | 'x2' | '12' }
  | { kind: 'dnb'; home: boolean }
  | { kind: '1x2'; side: 'h' | 'd' | 'a' };

function recordedNoteMarket(fixture: Fixture): MarketOption | undefined {
  return (fixture.allMarkets ?? fixture.markets).find(
    (market) => market.id === fixture.analystNoteMarketId
  );
}

/**
 * True when a line names two bets at once ("Maroons or draw and -3.5 goals").
 * Such a line is a combination: grading only its first half would claim a
 * result the wording never described.
 */
function namesCombination(note: string): boolean {
  const lower = note.toLowerCase();
  if (/\bcombo\b/.test(lower)) return true;
  const namesGoals =
    /\b(?:over|under)\s+\d/.test(lower) ||
    /[+-]\s?\d+(?:\.\d+)?\s*goals?\b/.test(lower);
  return namesGoals && /\band\b/.test(lower);
}

/**
 * Reads an advice line into the one bet it names. Generic guidance and advice
 * covering two different bets ("Use Double Chance or Over 1.5 Goals...") return
 * null: the note is text, not a bet, and a result is never invented for it.
 */
function parseAdviceIntent(
  fixture: Fixture,
  note: string
): AdviceIntent | null {
  // The server's generic fallback is guidance, never a pick.
  if (GENERIC_ADVICE.test(note)) return null;
  if (namesCombination(note)) return null;

  const lower = note.toLowerCase();
  const draw = /\bdraw\b/.test(lower);

  const over = lower.match(/over\s+(\d+(?:\.\d+)?)/);
  if (over) return { kind: 'goals', over: true, line: over[1] };

  const under = lower.match(/under\s+(\d+(?:\.\d+)?)/);
  if (under) return { kind: 'goals', over: false, line: under[1] };

  if (lower.includes('both teams') || lower.includes('btts')) {
    return { kind: 'btts', no: /\bno\b|\bnot\b|\bfail\b/.test(lower) };
  }

  const isDoubleChance =
    lower.includes('double chance') ||
    /\b1x\b|\bx2\b|\b12\b/.test(lower) ||
    /home\s*(?:\/|or|and)\s*draw|draw\s*(?:\/|or|and)\s*away/.test(lower);
  if (isDoubleChance) {
    // Provider wording names a side rather than the code: "draw or Riga" is
    // X2, "Borac or draw" is 1X, "Home or Away" is 12. Read each half of the
    // pairing separately so a team name is never mistaken for the side word
    // it merely contains ("draw or Home United" is the away pairing even
    // though the segment starts with "Home").
    type Side = 'home' | 'draw' | 'away';
    const homeName = fixture.homeTeam.toLowerCase();
    const awayName = fixture.awayTeam.toLowerCase();
    const wordsOf = (name: string) =>
      name.split(/\s+/).filter((part) => part.length > 2);
    // Reads one half of a pairing for the side it names.
    const readSide = (text: string): Side | null => {
      const part = text.toLowerCase();
      // Any distinctive word of a club name ("Banja Luka" for "Borac Banja
      // Luka"). A word both clubs share claims neither side, so the generic
      // home/away/draw words below still get their say.
      const homeHits = wordsOf(homeName).filter((word) => part.includes(word))
        .length;
      const awayHits = wordsOf(awayName).filter((word) => part.includes(word))
        .length;
      if (homeHits > awayHits) return 'home';
      if (awayHits > homeHits) return 'away';
      if (homeHits > 0) return null;
      if (/\bhome\b/.test(part)) return 'home';
      if (/\baway\b/.test(part)) return 'away';
      if (/\bdraw\b/.test(part)) return 'draw';
      return null;
    };
    const classify = (segment: string): Side | null => {
      const part = segment.toLowerCase();
      // Full names first: they are the names the provider itself used, and
      // they may contain a slash ("Bodo/Glimt") that must not be split.
      if (homeName.length > 2 && part.includes(homeName)) return 'home';
      if (awayName.length > 2 && part.includes(awayName)) return 'away';
      // Only then does a slash read as the market's own separator
      // ("Double chance : Home/Draw").
      if (part.includes('/')) {
        for (const half of part.split('/')) {
          const side = readSide(half);
          if (side) return side;
        }
        return null;
      }
      return readSide(part);
    };
    const sides = new Set(
      lower
        .split(/\s+or\s+/)
        .map(classify)
        .filter((side): side is Side => side !== null)
    );
    if (sides.has('home') && sides.has('away')) return { kind: 'dc', side: '12' };
    if (sides.has('away')) return { kind: 'dc', side: 'x2' };
    if (sides.has('home')) return { kind: 'dc', side: '1x' };
    // Nothing named a side — only the codes are left: "Double chance : 1X".
    if (/\bx2\b/.test(lower)) return { kind: 'dc', side: 'x2' };
    if (/\b12\b/.test(lower)) return { kind: 'dc', side: '12' };
    return { kind: 'dc', side: '1x' };
  }

  if (lower.includes('draw no bet') || lower.includes('dnb')) {
    const away =
      /\baway\b|dnb-a/.test(lower) ||
      lower.includes(fixture.awayTeam.toLowerCase());
    return { kind: 'dnb', home: !away };
  }

  const homeName = fixture.homeTeam.toLowerCase();
  const awayName = fixture.awayTeam.toLowerCase();
  if (/\bhome\b/.test(lower) || (homeName.length > 2 && lower.includes(homeName))) {
    return { kind: '1x2', side: 'h' };
  }
  if (/\baway\b/.test(lower) || (awayName.length > 2 && lower.includes(awayName))) {
    return { kind: '1x2', side: 'a' };
  }
  if (draw) return { kind: '1x2', side: 'd' };

  return null;
}

/** The priced market behind an intent, when the capture holds one. */
function findPricedMarket(
  fixture: Fixture,
  intent: AdviceIntent
): MarketOption | null {
  const pool = fixture.allMarkets ?? fixture.markets;
  const find = (predicate: (market: MarketOption) => boolean) =>
    pool.find(
      (market) => predicate(market) && isPickSurfaceAllowed(market, fixture)
    ) ?? null;

  switch (intent.kind) {
    case 'goals': {
      const target = `${intent.over ? 'over' : 'under'} ${intent.line}`;
      return find(
        (market) =>
          market.marketType === 'Goals' &&
          market.label.toLowerCase().startsWith(target)
      );
    }
    case 'btts':
      return find(
        (market) =>
          market.marketType === 'BTTS' &&
          market.label.toLowerCase().includes('no') === intent.no
      );
    case 'dc':
      return find((market) => market.id.endsWith(`-dc-${intent.side}`));
    case 'dnb':
      return find((market) =>
        market.id.endsWith(intent.home ? '-dnb-h' : '-dnb-a')
      );
    case '1x2':
      return find((market) => market.id.endsWith(`-1x2-${intent.side}`));
  }
}

/**
 * The selection an intent names, shaped exactly like the id the odds capture
 * would have written for it, so settlement and selection resolution read it
 * like any other market.
 */
function selectionFor(fixture: Fixture, intent: AdviceIntent): AdviceSelection {
  const id = (suffix: string) => `${fixture.id}-${suffix}`;
  switch (intent.kind) {
    case 'goals': {
      // Goal lines are stored compactly with the decimal removed: 2.5 -> 25,
      // and a bare "Over 2" -> 20 so the id cannot be read back as 0.2.
      const compact = intent.line.includes('.')
        ? intent.line.replace('.', '')
        : `${intent.line}0`;
      return {
        id: id(`ou-${intent.over ? '' : 'u'}${compact}`),
        label: `${intent.over ? 'Over' : 'Under'} ${intent.line} Goals`,
        marketType: 'Goals',
      };
    }
    case 'btts':
      return {
        id: id(intent.no ? 'btts-no' : 'btts-yes'),
        label: intent.no ? 'BTTS No' : 'BTTS Yes',
        marketType: 'BTTS',
      };
    case 'dc':
      return {
        id: id(`dc-${intent.side}`),
        label:
          intent.side === '1x'
            ? '1X (Home or Draw)'
            : intent.side === 'x2'
              ? 'X2 (Draw or Away)'
              : '12 (Home or Away)',
        marketType: 'Double Chance',
      };
    case 'dnb':
      return {
        id: id(intent.home ? 'dnb-h' : 'dnb-a'),
        label: `${intent.home ? fixture.homeTeam : fixture.awayTeam} DNB`,
        marketType: 'Draw No Bet',
      };
    case '1x2':
      return {
        id: id(`1x2-${intent.side}`),
        label:
          intent.side === 'd'
            ? 'Draw'
            : `${intent.side === 'h' ? fixture.homeTeam : fixture.awayTeam} Win`,
        marketType: '1X2',
      };
  }
}

/**
 * Turns API-Football's one-line `predictions.advice` into the priced market it
 * refers to, when that can be done unambiguously.
 *
 * The note is text, not a bet, so it cannot be settled on its own. Attaching a
 * concrete market is what lets the note carry the same Win/Lost qualifier as
 * the model angle and alternative cover. When the advice names two different
 * bets ("Use Double Chance or Over 1.5 Goals...") or nothing at all, we return
 * null rather than inventing a result. Callers that only need a price (the
 * confidence band, the note filter) use this; callers that grade the line use
 * `resolveGradedSelection`, which does not need the book to have priced it.
 */
export function resolveAnalystNoteMarket(
  fixture: Fixture,
  advice?: string | null,
  options: NoteMarketResolutionOptions = {}
): MarketOption | null {
  const note = advice?.trim();
  if (!note) return null;

  const { preferRecorded = true } = options;
  // Captured when the note was stored; always the most reliable link, but a
  // barred longshot must not reappear as a featured research pick. The
  // ticket-only Over 1.5 / Under 3.5 bars do not apply to a note: the note
  // is research text, not a ticket leg.
  const recorded = preferRecorded ? recordedNoteMarket(fixture) : undefined;
  if (recorded) return isPickSurfaceAllowed(recorded, fixture) ? recorded : null;

  const intent = parseAdviceIntent(fixture, note);
  if (!intent) return null;
  return findPricedMarket(fixture, intent);
}

/**
 * The selection a note or advice line is graded against — priced or not.
 *
 * A result does not need a book price: a final score settles "Atalanta or
 * draw" whether or not the capture ever held a Double Chance 1X price. When
 * the pool has no matching market we still return the selection the words
 * describe, so a settled match always qualifies the line. Wording that names
 * no single bet still returns null — a result is never invented.
 */
export function resolveGradedSelection(
  fixture: Fixture,
  text?: string | null
): AdviceSelection | null {
  const note = text?.trim();
  if (!note) return null;

  // The advice's own words decide what it is graded against. The captured
  // `analystNoteMarketId` was written by this same parser reading these same
  // words, so it can only ever repeat the parser's earlier answer — and stay
  // wrong forever once the parser is fixed (the archived "draw or Riga" card
  // graded as 1X because the capture recorded dc-1x). Grade from the text:
  // a stale link must never overrule the words the user is reading.
  const intent = parseAdviceIntent(fixture, note);
  if (!intent) return null;
  const priced = findPricedMarket(fixture, intent);
  if (priced) return priced;
  const selection = selectionFor(fixture, intent);
  return isPickSurfaceAllowed(selection, fixture) ? selection : null;
}

/**
 * The Won / Lost / Void qualifier for one card line — the Provider read or the
 * "1X2 model favours" box. Null while the match is still open, and null when
 * the wording names no single bet, so a result is only ever shown for a line
 * that can actually be settled.
 */
export function gradeNoteOutcome(
  fixture: Fixture,
  text?: string | null,
  isSettled = false
): SettlementStatus | null {
  if (!isSettled || !text?.trim()) return null;
  const selection = resolveGradedSelection(fixture, text);
  return selection ? evaluateMarketSettlement(fixture, selection) : null;
}

/**
 * The market a card's note is banded and graded against, resolved from the
 * note's own words. The captured `analystNoteMarketId` was recorded alongside
 * `modelAdvice`, so it only speaks for a note that *is* that advice; anything
 * else (a fresh on-demand angle) is graded by what it actually says, so the
 * Provider read line can never borrow the model advice line's result.
 */
export function resolveCardNoteMarket(
  fixture: Fixture,
  text?: string | null
): MarketOption | null {
  const note = text?.trim();
  if (!note) return null;
  return resolveAnalystNoteMarket(fixture, note, {
    preferRecorded: note === fixture.modelAdvice?.trim(),
  });
}

function formPoints(form?: string): number | null {
  if (!form) return null;
  const results = form.replace(/[^WDLwdl]/g, '').toUpperCase();
  if (!results) return null;
  return [...results].reduce(
    (points, result) => points + (result === 'W' ? 3 : result === 'D' ? 1 : 0),
    0
  );
}

function formSentence(fixture: Fixture): string | null {
  const home = formPoints(fixture.formHome);
  const away = formPoints(fixture.formAway);
  if (home === null || away === null) return null;
  if (home > away) {
    return `Recent form favours ${fixture.homeTeam} (${home} pts vs ${away})`;
  }
  if (away > home) {
    return `Recent form favours ${fixture.awayTeam} (${away} pts vs ${home})`;
  }
  return `Recent form is even (${home} pts each)`;
}

/**
 * A note built entirely from data already on the fixture. Slate prediction
 * enrichment is quota-bound and archived matchdays skip it, so without this
 * fallback most games only showed a note after a user opened the brief and
 * loaded the on-demand API result. Every fixture now has something to say on
 * first render; the API result, when it arrives, is still the fresher override.
 */
export function deriveAnalystNote(fixture: Fixture): string {
  const parts: string[] = [];
  const probabilities = fixture.modelProbabilities;
  const modelLean = probabilities
    ? ([
        { label: 'Home', value: probabilities.home },
        { label: 'Draw', value: probabilities.draw },
        { label: 'Away', value: probabilities.away },
      ]
        .filter((side) => side.value !== null)
        .sort((a, b) => (b.value ?? 0) - (a.value ?? 0))[0] ?? null)
    : null;

  if (modelLean && modelLean.value !== null && modelLean.value !== undefined) {
    parts.push(`Model leans ${modelLean.label} at ${modelLean.value.toFixed(0)}%`);
  } else {
    const priced = fixture.markets.filter(isPriced);
    const strongest = mostLikelyMarket({ ...fixture, markets: priced });
    parts.push(
      strongest
        ? `Price board's clearest line is ${strongest.label} at ${marketProbability(
            strongest
          ).toFixed(0)}% fair`
        : 'No priced line is available for this fixture yet'
    );
  }

  const form = formSentence(fixture);
  if (form) parts.push(form);

  const sentence = parts.join('; ');
  return sentence.endsWith('.') ? sentence : `${sentence}.`;
}

/** Where the card's note came from, so callers know whether it is a bet. */
export type AnalystNoteSource = 'persisted' | 'fresh' | 'derived';

export function getAnalystNoteSource(
  fixture: Fixture,
  freshBestAngle?: string | null
): AnalystNoteSource {
  if (fixture.modelAdvice?.trim()) return 'persisted';
  const fresh = freshBestAngle?.trim();
  if (fresh && !GENERIC_ADVICE.test(fresh)) return 'fresh';
  return 'derived';
}

/**
 * The note shown on the card. Persisted provider advice wins, then a fresh
 * on-demand API result, then the board-derived note that lets every fixture
 * render without user interaction.
 *
 * Only provider advice can name a bet. The derived fallback is a research
 * read, never a selection, so it must not carry a Win/Lost chip.
 */
export function getAnalystNote(
  fixture: Fixture,
  freshBestAngle?: string | null
): string | null {
  const source = getAnalystNoteSource(fixture, freshBestAngle);
  if (source === 'persisted') return fixture.modelAdvice?.trim() ?? null;
  if (source === 'fresh') return freshBestAngle?.trim() ?? null;
  return deriveAnalystNote(fixture);
}
