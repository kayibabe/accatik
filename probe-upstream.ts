import 'dotenv/config';
import { fetchApiFootball } from './server/lib/apiFootball.ts';

async function main() {
  // Follow all pages of the date-based odds feed
  const all: any[] = [];
  let page = 1;
  let total = Infinity;
  // first page
  const first = await fetchApiFootball<any[]>('/odds', { date: '2026-12-19', page: 1 });
  const items = (first as any).response ?? [];
  all.push(...items);
  total = (first as any).paging?.total ?? items.length;
  console.log('total pages worth:', total, 'first page items:', items.length);
  for (let p = 2; p <= Math.min(total, 15); p++) {
    const r = await fetchApiFootball<any[]>('/odds', { date: '2026-12-19', page: p });
    const its = (r as any).response ?? [];
    if (its.length === 0) break;
    all.push(...its);
  }
  const ids = new Set<number>();
  for (const it of all) if (it.fixture?.id) ids.add(it.fixture.id);
  console.log('unique fixture ids with odds:', ids.size);
  console.log('mainz (1575265) present:', ids.has(1575265));
  console.log('top-league ids sample:', [...ids].filter((id) => id > 1570000).slice(0, 30).join(','));

  // Full targeted entry for Mainz
  const t = await fetchApiFootball<any[]>('/odds', { fixture: '1575265' });
  const entry = (t as any).response?.[0];
  if (entry) {
    console.log('mainz bookmakers:', (entry.bookmakers || []).map((b: any) => b.name));
    for (const b of entry.bookmakers || []) {
      for (const bet of b.bets || []) {
        console.log('  bet:', bet.id, bet.name, JSON.stringify(bet.values || []));
      }
    }
  }
}
main();
