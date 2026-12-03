// GET /api/admin-export?from=YYYY-MM-DD&to=YYYY-MM-DD&sep=comma|semicolon&include_test=1&include_deleted=1
// Ekspor CSV seluruh data (tanpa batas 1.000 baris), hanya admin yang login (+MFA). Tercatat di audit_log.
import { getDb as defaultGetDb } from './_lib/db.js';
import { audit, requireStaff } from './_lib/auth.js';
import { SHEET_COLUMNS } from './_lib/sheet.js';
import { toCsv } from './_lib/csv.js';
import { send } from './_lib/util.js';

const EXPORT_COLUMNS = [...SHEET_COLUMNS, 'q3_skipped', 'sheet_synced_at'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function createHandler(deps = {}) {
  const getDb = deps.getDb || defaultGetDb;
  const now = deps.now || (() => new Date());

  return async function handler(req, res) {
    if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return send(res, 405, { ok: false }); }
    let db;
    try { db = getDb(); } catch { return send(res, 503, { ok: false, error: 'config' }); }
    const staff = await requireStaff(req, db);
    if (!staff) return send(res, 401, { ok: false, error: 'unauthorized' });

    const q = req.query || {};
    const from = DATE.test(String(q.from || '')) ? `${q.from}T00:00:00+07:00` : null; // hari WIB
    const to = DATE.test(String(q.to || '')) ? new Date(new Date(`${q.to}T00:00:00+07:00`).getTime() + 86400000).toISOString() : null;
    const sep = q.sep === 'semicolon' ? ';' : ',';
    const includeTest = q.include_test === '1', includeDeleted = q.include_deleted === '1';

    try {
      const rows = [];
      for (let start = 0; ; start += 1000) {
        let qb = db.from('submissions').select(EXPORT_COLUMNS.join(',')).order('created_at', { ascending: true }).order('id', { ascending: true });
        if (from) qb = qb.gte('created_at', from);
        if (to) qb = qb.lt('created_at', to);
        if (!includeTest) qb = qb.eq('is_test', false);
        if (!includeDeleted) qb = qb.is('deleted_at', null);
        const { data, error } = await qb.range(start, start + 999);
        if (error) throw new Error(error.message);
        rows.push(...data);
        if (data.length < 1000) break;
      }
      await audit(db, staff.email, 'export_csv', null, { rows: rows.length, from: q.from || null, to: q.to || null, include_test: includeTest, include_deleted: includeDeleted });
      const stamp = now().toISOString().slice(0, 16).replace(/[-:T]/g, '');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="ruangaman-survei-${stamp}.csv"`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Row-Count', String(rows.length));
      return res.status(200).send(toCsv(EXPORT_COLUMNS, rows, sep));
    } catch (e) {
      console.error(JSON.stringify({ level: 'error', msg: 'export_failed', message: String(e?.message || e) }));
      return send(res, 500, { ok: false, error: 'server' });
    }
  };
}

export default createHandler();
