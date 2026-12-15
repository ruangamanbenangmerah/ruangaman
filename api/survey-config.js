// GET /api/survey-config — definisi survei yang sedang LIVE (publik; isinya memang tampil di halaman survei).
import { getDb as defaultGetDb } from './_lib/db.js';
import { getSurvey } from './_lib/survey.js';

export function createHandler(deps = {}) {
  const getDb = deps.getDb || defaultGetDb;
  return async function handler(req, res) {
    if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ ok: false }); }
    try {
      const live = await getSurvey(getDb(), null);
      if (!live) return res.status(503).json({ ok: false, error: 'unavailable' });
      res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
      return res.status(200).json({ ok: true, version: live.version, definition: live.definition });
    } catch {
      return res.status(503).json({ ok: false, error: 'unavailable' });
    }
  };
}
export default createHandler();
