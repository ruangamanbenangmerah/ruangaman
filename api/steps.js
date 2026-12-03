// POST /api/steps — corong/drop-off per langkah. TANPA isi jawaban. Selalu balas 204 (jangan ganggu pengguna).
import { getDb as defaultGetDb, logError } from './_lib/db.js';
import { clean, cleanUtm, clientIp, dayHash, hashSecret, isUuid, num, parseBody, sameOrigin, send } from './_lib/util.js';
import { sessionPayload, trackSession } from './_lib/session.js';

const TYPES = new Set(['view', 'leave', 'submit_ok', 'submit_fail']);

export function normalizeEvents(body) {
  if (!body || typeof body !== 'object' || !isUuid(body.sid) || !Array.isArray(body.ev)) return null;
  const entry = clean(body.entry_route, 100);
  const rows = [];
  for (const e of body.ev.slice(0, 10)) {
    if (!e || typeof e !== 'object' || !TYPES.has(e.type)) continue;
    const step = num(e.step, 0, 60);
    if (step === null) continue;
    rows.push({ session_id: body.sid.toLowerCase(), step, type: e.type, entry_route: entry, t_ms: num(e.t_ms, 0, 86400000) });
  }
  return rows;
}

/** Ringkas beacon → satu pembaruan sesi: langkah terjauh/terakhir, sempat pergi, selesai, waktu. */
export function summarizeSession(body, rows) {
  const views = rows.filter((r) => r.type === 'view');
  const last = rows[rows.length - 1];
  return {
    step: views.length ? Math.max(...views.map((r) => r.step)) : (last ? last.step : null),
    leave: rows.some((r) => r.type === 'leave'),
    completed: rows.some((r) => r.type === 'submit_ok'),
    t_ms: Math.max(0, ...rows.map((r) => r.t_ms || 0)) || null,
    entry_route: clean(body?.entry_route, 100), src: body?.src, language: body?.lang,
    ...cleanUtm(body),
  };
}

export function createHandler(deps = {}) {
  const env = deps.env || process.env;
  const getDb = deps.getDb || defaultGetDb;
  const now = deps.now || (() => new Date());

  return async function handler(req, res) {
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { ok: false }); }
    if (!sameOrigin(req, env.ALLOWED_ORIGINS)) return send(res, 204);
    const rows = normalizeEvents(parseBody(req));
    if (!rows || !rows.length) return send(res, 204);
    try {
      const db = getDb();
      const ipHash = dayHash(hashSecret(env), clientIp(req), now());
      if (ipHash) {
        const { data, error } = await db.rpc('rate_limit_hit', { p_key: 'steps:' + ipHash, p_window_seconds: 600, p_max: 300 });
        if (!error && data === false) return send(res, 204);
      }
      const body = parseBody(req);
      const { error } = await db.from('events').insert(rows);
      if (error) await logError(db, 'api/steps', error.message, { code: error.code || null });
      await trackSession(db, sessionPayload(body.sid, req, summarizeSession(body, rows)));
    } catch (e) {
      console.error(JSON.stringify({ level: 'warn', msg: 'steps_failed', message: String(e?.message || e) }));
    }
    return send(res, 204);
  };
}

export default createHandler();
