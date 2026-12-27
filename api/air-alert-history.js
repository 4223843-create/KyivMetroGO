// ══ ПРОКСІ ІСТОРІЇ ПОВІТРЯНИХ ТРИВОГ (Vercel Function) ══
// Як api/air-alert.js, але для GET /air-alert/history «Київ Цифровий»: усі зміни
// стану тривоги в Києві з 2022 року. Потрібна для середньої тривалості й
// «найдовша тривога за …» у розгорнутій плашці. Причини відкидаємо (не потрібні,
// а відповідь меншає вдвічі). CDN кешує на 5 хв: у API ліміт 5 запитів на хвилину.

const UPSTREAM = 'https://kyiv.digital/open-api/air-alert/history';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  try {
    const r = await fetch(UPSTREAM, {
      headers: { Accept: 'application/json', 'User-Agent': 'KyivMetroGO/1.0 (+https://github.com/4223843-create/KyivMetroGO)' },
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw new Error(`upstream ${r.status}`);
    const items = (await r.json())?.items;
    if (!Array.isArray(items) || !items.length) throw new Error('bad payload');
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=300, stale-while-revalidate=600');
    res.status(200).json({ items: items.map(it => ({ state: it?.state, created_at: it?.created_at })) });
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(502).json({ error: String(e?.message || e) });
  }
}
