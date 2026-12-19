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
  const fx = await call('/fixtures', { date: '2026-12-19' });
  const r = fx.json?.response ?? [];
  console.log('count', r.length);
  console.log('first item:', JSON.stringify(r[0]).slice(0, 900));
}
main().catch(e => console.error(e));
