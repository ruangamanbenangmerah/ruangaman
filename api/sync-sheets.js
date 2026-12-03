// GET|POST /api/sync-sheets — menguras antrean outbox ke Google Sheets.
// Dipanggil: Vercel Cron harian (penyapu), tombol "Sinkron sekarang" admin, dan otomatis setelah tiap kiriman.
// Tanpa autentikasi: diizinkan tetapi DIBATASI (maks. 1 proses per 30 dtk) & tidak mengembalikan data apa pun.
import { getDb as defaultGetDb } from './_lib/db.js';
import { requireStaff } from './_lib/auth.js';
import { syncPending } from './_lib/sync.js';
import { send } from './_lib/util.js';

export function createHandler(deps = {}) {
  const env = deps.env || process.env;
  const getDb = deps.getDb || defaultGetDb;
  const fetchImpl = deps.fetchImpl || fetch;
  return async function handler(req, res) {
    if (req.method !== 'GET' && req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return send(res, 405, { ok: false }); }
    let db;
    try { db = getDb(); } catch { return send(res, 503, { ok: false, error: 'config' }); }
    const staff = await requireStaff(req, db);
    try {
      const r = await syncPending({ db, env, fetchImpl, minGapSeconds: staff ? 0 : 30 });
      if (staff) return send(res, 200, { ok: !r.error, ...r });
      return send(res, 200, { ok: true });
    } catch (e) {
      console.error(JSON.stringify({ level: 'error', msg: 'sync_failed', message: String(e?.message || e) }));
      return send(res, 500, { ok: false });
    }
  };
}

export default createHandler();
