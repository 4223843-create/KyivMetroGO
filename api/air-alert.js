// ══ ПРОКСІ ПОВІТРЯНОЇ ТРИВОГИ (Vercel Function) ══
// Відкритий API «Київ Цифровий» (https://kyiv.digital/open-api/docs/air-alert.html)
// не віддає заголовок CORS, тож PWA з GitHub Pages не може читати його напряму.
// Ця функція бере стан тривоги в Києві і віддає його з Access-Control-Allow-Origin.
// CDN Vercel кешує відповідь на 15 с: скільки б людей не відкрило застосунок,
// до kyiv.digital іде не більше кількох запитів на хвилину (там ліміт 15/хв).

const UPSTREAM = 'https://kyiv.digital/open-api/air-alert/state';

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
    const cur = (await r.json())?.current;
    if (!cur || (cur.state !== 0 && cur.state !== 1) || !Array.isArray(cur.causes)) throw new Error('bad payload');
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=15, stale-while-revalidate=15');
    res.status(200).json({ current: { state: cur.state, causes: cur.causes, created_at: cur.created_at ?? null } });
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(502).json({ error: String(e?.message || e) });
  }
}
