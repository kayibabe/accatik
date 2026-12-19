const KEY = '090c2c7a88fef5fcaf1749cbd1d63f59';
const BASE = 'https://v3.football.api-sports.io';
async function call(path, params) {
  const qs = new URLSearchParams(params).toString();
  const res = await fetch(`${BASE}${path}?${qs}`, { headers: { 'x-api-key': KEY } });
  const text = await res.text();
  try { return { status: res.status, json: JSON.parse(text) }; }
  catch { return { status: res.status, text }; }
}
async function main() {
  const fx = await call('/fixtures', { date: '2026-12-19' });
  console.log('status', fx.status);
  console.log('body', JSON.stringify(fx).slice(0, 800));
}
main().catch(e => console.error(e));
