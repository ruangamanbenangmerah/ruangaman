// GET /api/admin-export?f={json filter}&sep=comma|semicolon   (juga menerima from/to/include_test/include_deleted polos)
// Ekspor CSV seluruh data (tanpa batas 1.000 baris), hanya admin yang login (+MFA). Tercatat di audit_log.
import { getDb as defaultGetDb } from './_lib/db.js';
import { audit, requireStaff } from './_lib/auth.js';
import { flattenRow, sheetColumns } from './_lib/sheet.js';
import { allAnswerKeys } from './_lib/survey.js';
import { toCsv } from './_lib/csv.js';
import { send } from './_lib/util.js';
import { sanitizeFilters } from './_lib/filters.js';

// Ekspor sesi pengisian (selesai / tidak selesai) — TANPA jawaban.
const SESSION_COLUMNS = ['session_id', 'first_seen', 'last_seen', 'status', 'max_step', 'last_step', 'completed_at', 'left_flag', 'elapsed_ms', 'entry_route', 'src', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'click_id_type', 'device_type', 'os', 'browser', 'country', 'region', 'language'];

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
    let raw = q;
    if (typeof q.f === 'string' && q.f) { try { raw = JSON.parse(q.f); } catch { return send(res, 400, { ok: false, error: 'filter' }); } }
    const f = sanitizeFilters(raw);
    const sep = q.sep === 'semicolon' ? ';' : ',';
    const sessions = q.kind === 'sessions';

    try {
      const rows = [];
      for (let offset = 0; ; offset += 1000) {
        const { data, error } = sessions
          ? await db.rpc('admin_session_list_core', { p_f: f, p_sort: 'first_seen', p_dir: 'asc', p_limit: 1000, p_offset: offset })
          : await db.rpc('admin_list_core', { p_f: f, p_sort: 'created_at', p_dir: 'asc', p_limit: 1000, p_offset: offset });
        if (error) throw new Error(error.message);
        const page = data?.rows || [];
        rows.push(...page);
        if (page.length < 1000) break;
      }
      await audit(db, staff.email, sessions ? 'export_sessions_csv' : 'export_csv', null, { rows: rows.length, filters: f });
      const stamp = now().toISOString().slice(0, 16).replace(/[-:T]/g, '');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="ruangaman-${sessions ? 'sesi' : 'survei'}-${stamp}.csv"`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Row-Count', String(rows.length));
      const cols = sessions ? SESSION_COLUMNS : [...sheetColumns(await allAnswerKeys(db)), 'q3_skipped', 'sheet_synced_at'];
      const flat = sessions ? rows : rows.map(flattenRow);
      return res.status(200).send(toCsv(cols, flat, sep));
    } catch (e) {
      console.error(JSON.stringify({ level: 'error', msg: 'export_failed', message: String(e?.message || e) }));
      return send(res, 500, { ok: false, error: 'server' });
    }
  };
}

export default createHandler();
