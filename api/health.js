// GET /api/health — dipanggil Vercel Cron harian: menjaga project Supabase Free tetap aktif (anti-pause)
// sekaligus memeriksa koneksi DB. Sengaja tidak membocorkan angka/isi data.
import { getDb as defaultGetDb } from './_lib/db.js';
import { send } from './_lib/util.js';

export function createHandler(deps = {}) {
  const getDb = deps.getDb || defaultGetDb;
  return async function handler(req, res) {
    try {
      const db = getDb();
      const { error } = await db.from('submissions').select('id', { count: 'exact', head: true });
      if (error) throw error;
      return send(res, 200, { ok: true, db: true, ts: new Date().toISOString() });
    } catch (e) {
      const config = String(e?.message) === 'missing_env';
      console.error(JSON.stringify({ level: 'error', msg: 'health_failed', message: String(e?.message || e) }));
      return send(res, 503, { ok: false, db: false, ...(config ? { config: false } : {}) });
    }
  };
}

export default createHandler();
