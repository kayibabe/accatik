const KEY = '090c2c7a88fef5fcaf1749cbd1d63f59';
const BASE = 'https://v3.football.api-sports.io';

async function call(path, params) {
  const qs = new URLSearchParams(params).toString();
  const res = await fetch(`${BASE}${path}?${qs}`, {
    headers: { 'x-apisports-key': KEY },
  });
  const text = await res.text();
  try { return { status: res.status, json: JSON.parse(text) }; }
  catch { return { status: res.status, text }; }
}

async function main() {
  // 1. fixtures for the date
  const fx = await call('/fixtures', { date: '2026-12-19' });
  const fixtures = fx.json?.response ?? [];
  console.log('fixtures count:', fixtures.length);
  const ids = fixtures.map((f) => f.fixture.id);
  console.log('fixture ids:', ids.join(','));
  const mz = fixtures.find((f) => f.fixture.id === 1575265);
  console.log('mainz raw:', JSON.stringify(mz).slice(0, 500));

  // 2. odds by date (paginated)
  const oddsByDate = new Map();
  let page = 1;
  let total = null;
  while (true) {
    const o = await call('/odds', { date: '2026-12-19', page: String(page) });
    const resp = o.json?.response ?? [];
    for (const it of resp) if (it.fixture?.id) oddsByDate.set(it.fixture.id, it);
    total = o.json?.paging?.total;
    if (resp.length === 0 || page >= Math.min(total ?? 1, 10)) break;
    page++;
  }
  console.log('date odds total:', total, 'unique fixture ids:', oddsByDate.size);
  console.log('date odds ids:', [...oddsByDate.keys()].join(','));

  // 3. targeted odds for Mainz
  const t = await call('/odds', { fixture: '1575265' });
  const mzResp = t.json?.response ?? [];
  console.log('mainz targeted odds items:', mzResp.length);
  if (mzResp.length) {
    console.log('mainz bookmakers:', [...new Set(mzResp.map((i) => i.book?.name).filter(Boolean))].join(','));
  }

  // 4. missing scheduled fixtures (not in date odds) and whether targeted works
  const missing = ids.filter((id) => !oddsByDate.has(id));
  console.log('missing (no date odds):', missing.join(','));
  for (const id of missing.slice(0, 5)) {
    const r = await call('/odds', { fixture: String(id) });
    const tr = r.json?.response ?? [];
    console.log(`targeted ${id}: items=${tr.length}`);
  }
}

main().catch(e => console.error(e));
