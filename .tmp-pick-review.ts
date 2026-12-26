import { promises as fs } from 'node:fs';
import path from 'node:path';
import { marketSettlementMetrics } from './src/utils/accaMath.ts';

interface Outcome {
  settlement: string;
  score: { home: number; away: number } | null;
}
interface Decision {
  fixtureId: string;
  homeTeam: string;
  awayTeam: string;
  competition: string;
  country: string;
  marketType: string;
  selectionKey: string;
  status: string;
  confidence: string;
  odds: number;
  staked: boolean;
  pModel: number | null;
  pFair: number | null;
  edge: number | null;
  ev: number | null;
  outcome?: Outcome | null;
}

const dates = ['2026-12-22', '2026-12-23', '2026-12-24'];
const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

for (const date of dates) {
  const raw = await fs.readFile(path.join('data/framework-decisions', `${date}.json`), 'utf8');
  const file = JSON.parse(raw) as { decisions: Decision[] };
  const picks = file.decisions.filter(
    (r) => r.staked || r.status === 'QUALIFIED' || r.status === 'CONDITIONAL_REVIEW'
  );
  let stake = 0;
  let returns = 0;
  const settlements: Record<string, number> = {};
  const byMarket = new Map<string, { n: number; w: number; l: number; v: number; stake: number; returns: number }>();
  const byStatus = new Map<string, { n: number; w: number; l: number; stake: number; returns: number }>();
  const byConfidence = new Map<string, { n: number; w: number; l: number; stake: number; returns: number }>();
  const losses: Decision[] = [];

  for (const p of picks) {
    const settlement = p.outcome?.settlement ?? 'PENDING';
    settlements[settlement] = (settlements[settlement] ?? 0) + 1;
    if (!p.outcome) continue;
    const m = marketSettlementMetrics(p.outcome.settlement as any, p.odds, 1);
    stake += m.stake;
    returns += m.returns;

    const bump = <T extends { n: number; w: number; l: number; stake: number; returns: number }>(
      map: Map<string, T>,
      key: string,
      make: () => T
    ) => {
      const row = map.get(key) ?? make();
      row.n += 1;
      row.w += m.wins;
      row.l += m.losses;
      row.stake += m.stake;
      row.returns += m.returns;
      map.set(key, row);
    };
    bump(byMarket, p.marketType, () => ({ n: 0, w: 0, l: 0, v: 0, stake: 0, returns: 0 }));
    bump(byStatus, p.status, () => ({ n: 0, w: 0, l: 0, stake: 0, returns: 0 }));
    bump(byConfidence, p.confidence, () => ({ n: 0, w: 0, l: 0, stake: 0, returns: 0 }));
    if (m.losses > 0 && p.outcome.settlement === 'Lost') losses.push(p);
  }

  const net = returns - stake;
  const decided = (settlements.Win ?? 0) + (settlements.Lost ?? 0) + (settlements['Half Win'] ?? 0) + (settlements['Half Loss'] ?? 0);
  const wins = (settlements.Win ?? 0) + (settlements['Half Win'] ?? 0);
  console.log(`\n================ ${date} ================`);
  console.log(`system picks: ${picks.length}; settlements: ${JSON.stringify(settlements)}`);
  console.log(`stake ${round(stake)}u, returns ${round(returns)}u, net ${round(net)}u, ROI ${stake > 0 ? round((net / stake) * 100, 1) : '-'}%`);
  console.log(`decided ${decided}, wins ${wins}, losses ${decided - wins}`);
  const printMap = (title: string, map: Map<string, { n: number; w: number; l: number; stake: number; returns: number }>) => {
    console.log(`-- ${title}`);
    for (const [k, r] of [...map.entries()].sort((a, b) => a[1].returns - a[1].stake - (b[1].returns - b[1].stake))) {
      console.log(`   ${k.padEnd(18)} n=${String(r.n).padStart(2)} W=${r.w} L=${r.l} stake=${round(r.stake)} net=${round(r.returns - r.stake)} ROI=${r.stake > 0 ? round(((r.returns - r.stake) / r.stake) * 100, 1) : '-'}%`);
    }
  };
  printMap('by market', byMarket);
  printMap('by status', byStatus);
  printMap('by confidence', byConfidence);
  if (losses.length > 0) {
    console.log('-- losing picks');
    for (const p of losses) {
      const s = p.outcome?.score;
      console.log(
        `   ${p.fixtureId} ${p.homeTeam} v ${p.awayTeam} (${p.competition}) | ${p.marketType} ${p.selectionKey} @ ${p.odds} | ${s ? `${s.home}-${s.away}` : '?'} | ${p.status} ${p.confidence} | pModel=${p.pModel !== null ? round(p.pModel * 100, 1) + '%' : '-'} pFair=${p.pFair !== null ? round(p.pFair * 100, 1) + '%' : '-'} edge=${p.edge !== null ? round(p.edge * 100, 2) + 'pp' : '-'} ev=${p.ev !== null ? round(p.ev * 100, 1) + '%' : '-'}`
      );
    }
  }
  if (settlements.PENDING) {
    console.log('-- pending picks');
    for (const p of picks.filter((r) => !r.outcome)) {
      console.log(
        `   ${p.fixtureId} ${p.homeTeam} v ${p.awayTeam} (${p.competition}) | ${p.marketType} ${p.selectionKey} @ ${p.odds} | ${p.status} ${p.confidence} | pModel=${p.pModel !== null ? round(p.pModel * 100, 1) + '%' : '-'} pFair=${p.pFair !== null ? round(p.pFair * 100, 1) + '%' : '-'} edge=${p.edge !== null ? round(p.edge * 100, 2) + 'pp' : '-'} ev=${p.ev !== null ? round(p.ev * 100, 1) + '%' : '-'}`
      );
    }
  }
}
