// POST /api/admin-sheets  {action: 'status' | 'sync' | 'import_dead_letter'} — hanya admin yang login (+MFA).
import { getDb as defaultGetDb } from './_lib/db.js';
import { audit, requireStaff } from './_lib/auth.js';
import { postSheets } from './_lib/sheet.js';
import { syncPending } from './_lib/sync.js';
import { clean, parseBody, send } from './_lib/util.js';

// kolom yang boleh diimpor dari dead-letter (whitelist; tidak pernah percaya field tak dikenal)
const IMPORT_COLS = ['id', 'schema_version', 'q1', 'q2', 'q3', 'q4', 'q5', 'entry_route', 'src', 'referrer_host', 'device_type', 'device_model',
  'os', 'os_ver', 'browser', 'browser_ver', 'screen_w', 'screen_h', 'viewport_w', 'viewport_h', 'dpr', 'language', 'tz', 'net_type', 'touch',
  'country', 'region', 'ua', 'duration_ms', 'step_ms', 'ip_hash', 'ua_hash', 'flag_reason', 'is_test'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function allIds(db) {
  const ids = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('submissions').select('id').order('created_at').order('id').range(from, from + 999);
    if (error) throw new Error(error.message);
    ids.push(...data.map((r) => r.id));
    if (data.length < 1000) break;
  }
  return ids;
}

export function createHandler(deps = {}) {
  const env = deps.env || process.env;
  const getDb = deps.getDb || defaultGetDb;
  const fetchImpl = deps.fetchImpl || fetch;

  return async function handler(req, res) {
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { ok: false }); }
    let db;
    try { db = getDb(); } catch { return send(res, 503, { ok: false, error: 'config' }); }
    const action = clean(parseBody(req)?.action, 40);
    const staff = await requireStaff(req, db, { needAdmin: action === 'import_dead_letter' });
    if (!staff) return send(res, 401, { ok: false, error: 'unauthorized' });

    try {
      if (action === 'sync') {
        return send(res, 200, { ok: true, ...(await syncPending({ db, env, fetchImpl, minGapSeconds: 0 })) });
      }

      if (action === 'status') {
        const dbIds = await allIds(db);
        const { count: pending } = await db.from('sheet_outbox').select('submission_id', { count: 'exact', head: true }).is('done_at', null);
        const { count: failing } = await db.from('sheet_outbox').select('submission_id', { count: 'exact', head: true }).is('done_at', null).gte('attempts', 5);
        const out = { ok: true, db_total: dbIds.length, outbox_pending: pending ?? 0, outbox_failing: failing ?? 0, configured: !!(env.SHEETS_WEBHOOK_URL && env.SHEETS_TOKEN) };
        if (!out.configured) return send(res, 200, { ...out, sheet: null });
        const r = await postSheets(env, { mode: 'ids' }, fetchImpl);
        if (!r.ok) return send(res, 200, { ...out, sheet: { reachable: false, error: r.error } });
        const sheetIds = new Set(r.data.ids || []);
        const dbSet = new Set(dbIds);
        const missing = dbIds.filter((id) => !sheetIds.has(id));
        const extra = [...sheetIds].filter((id) => !dbSet.has(id));
        return send(res, 200, {
          ...out,
          sheet: { reachable: true, rows: sheetIds.size, dead_letter_rows: r.data.dead_letter ?? 0, missing_in_sheet: missing.length, extra_in_sheet: extra.length, in_sync: missing.length === 0 },
          missing_sample: missing.slice(0, 5),
        });
      }

      if (action === 'import_dead_letter') {
        const r = await postSheets(env, { mode: 'dead_letters' }, fetchImpl);
        if (!r.ok) return send(res, 502, { ok: false, error: r.error });
        const items = Array.isArray(r.data.items) ? r.data.items : [];
        const ids = items.map((i) => i?.id).filter((id) => typeof id === 'string' && UUID.test(id));
        const existing = new Set();
        for (let i = 0; i < ids.length; i += 200) {
          const { data } = await db.from('submissions').select('id').in('id', ids.slice(i, i + 200));
          (data || []).forEach((x) => existing.add(x.id));
        }
        let imported = 0, skipped = 0, invalid = 0;
        for (const it of items) {
          if (!it || typeof it.id !== 'string' || !UUID.test(it.id) || typeof it.q1 !== 'string' || !it.q1) { invalid++; continue; }
          if (existing.has(it.id)) { skipped++; continue; }
          const row = {};
          for (const c of IMPORT_COLS) if (it[c] !== undefined) row[c] = it[c];
          row.flag_reason = [row.flag_reason, 'imported_from_dead_letter'].filter(Boolean).join(';');
          const { error } = await db.from('submissions').upsert(row, { onConflict: 'id', ignoreDuplicates: true });
          if (error) invalid++; else imported++;
        }
        await audit(db, staff.email, 'import_dead_letter', null, { imported, skipped, invalid });
        return send(res, 200, { ok: true, imported, skipped, invalid });
      }

      return send(res, 400, { ok: false, error: 'action' });
    } catch (e) {
      console.error(JSON.stringify({ level: 'error', msg: 'admin_sheets_failed', action, message: String(e?.message || e) }));
      return send(res, 500, { ok: false, error: 'server' });
    }
  };
}

export default createHandler();
