// POST /api/submit — satu-satunya pintu penulisan jawaban survei.
// Jaminan: balas 200 HANYA setelah data ter-commit di Postgres (atau 202 bila terjamin di jalur darurat).
import { getDb as defaultGetDb, logError } from './_lib/db.js';
import { deadLetter as defaultDeadLetter } from './_lib/deadletter.js';
import { syncPending } from './_lib/sync.js';
import { waitUntil } from '@vercel/functions';
import { parseUA } from './_lib/ua.js';
import { sessionPayload, trackSession } from './_lib/session.js';
import { V1_DEFINITION, getSurvey, legacyColumns, normalizeAnswers } from './_lib/survey.js';
import { bool, clean, cleanUtm, clientIp, dayHash, hashSecret, isUuid, num, parseBody, sameOrigin, send, sleep as defaultSleep } from './_lib/util.js';

const MAX_BODY = 32 * 1024;
const RETRY_DELAYS = [0, 400, 1200];

/** Normalisasi payload → baris `submissions`. Longgar (memotong/membersihkan), tidak menolak karena teks. */
export function normalize(body, req, env = process.env, now = new Date(), def = V1_DEFINITION, version = 1) {
  if (!body || typeof body !== 'object') return { error: 'body' };
  if (!isUuid(body.id)) return { error: 'id' };
  const a = body.answers && typeof body.answers === 'object' ? body.answers : null;
  if (!a) return { error: 'answers' };

  const { answers, flags: answerFlags } = normalizeAnswers(def, a);
  if (!Object.keys(answers).length) return { error: 'answers' };
  const legacy = legacyColumns(answers);

  const m = body.meta && typeof body.meta === 'object' ? body.meta : {};
  const ch = m.ch && typeof m.ch === 'object' ? m.ch : {};
  const headers = req.headers || {};
  const ua = clean(headers['user-agent'], 400);
  const parsed = parseUA(ua || '', {
    platform: clean(ch.platform, 40),
    platform_version: clean(ch.platform_version, 40),
    model: clean(ch.model, 80),
    mobile: bool(ch.mobile),
    touch: bool(m.touch),
  });

  const stepMs = {};
  if (m.step_ms && typeof m.step_ms === 'object') {
    for (let i = 1; i <= 60; i++) {
      const k = String(i);
      const v = num(m.step_ms[k], 0, 3600000);
      if (v !== null) stepMs[k] = v;
    }
  }

  const duration_ms = num(m.duration_ms, 0, 86400000);
  const flags = [...answerFlags];
  if (duration_ms !== null && duration_ms < 3000) flags.push('too_fast');

  const ip = clientIp(req);
  const src = clean(m.src, 100);
  const refHost = clean(m.referrer_host, 255);

  const row = {
    id: body.id.toLowerCase(),
    schema_version: num(body.v, 1, 32767) ?? 1,
    survey_version: version,
    answers,
    ...legacy,
    ...cleanUtm(m),

    entry_route: clean(m.entry_route, 100),
    src: src && /^[\w.\-]+$/.test(src) ? src : null,
    referrer_host: refHost ? refHost.toLowerCase() : null,
    device_type: parsed.device_type,
    device_model: clean(parsed.device_model, 80),
    os: clean(parsed.os, 60),
    os_ver: clean(parsed.os_ver, 40),
    browser: clean(parsed.browser, 60),
    browser_ver: clean(parsed.browser_ver, 40),
    screen_w: num(m.screen_w, 0, 20000),
    screen_h: num(m.screen_h, 0, 20000),
    viewport_w: num(m.viewport_w, 0, 20000),
    viewport_h: num(m.viewport_h, 0, 20000),
    dpr: num(m.dpr, 0, 20, 2),
    language: clean(m.language, 35),
    tz: clean(m.tz, 64),
    net_type: clean(m.net_type, 20),
    touch: bool(m.touch),
    // lokasi KASAR dari header edge Vercel (bukan izin perangkat); IP mentah tidak disimpan
    country: clean(headers['x-vercel-ip-country'], 8),
    region: clean(headers['x-vercel-ip-country-region'], 100),
    ua,
    duration_ms,
    step_ms: Object.keys(stepMs).length ? stepMs : null,

    ip_hash: dayHash(hashSecret(env), ip, now),
    ua_hash: dayHash(hashSecret(env), ua, now),
    flag_reason: flags.length ? flags.join(';') : null,
    is_test: !!(env.TEST_KEY && headers['x-test-key'] === env.TEST_KEY),
  };
  return { row, sid: isUuid(m.sid) ? String(m.sid).toLowerCase() : null, meta: m };
}

const isPermanent = (err) => {
  const code = String(err?.code || '');
  return /^(22|23|42)/.test(code) || (/^PGRST/.test(code) && !/^PGRST00[0-3]$/.test(code));
};

export function createHandler(deps = {}) {
  const env = deps.env || process.env;
  const getDb = deps.getDb || defaultGetDb;
  const deadLetter = deps.deadLetter || defaultDeadLetter;
  const now = deps.now || (() => new Date());
  const sleep = deps.sleep || defaultSleep;
  // Setelah tersimpan: sinkron ke Sheets di BELAKANG layar (responden tidak menunggu). Punya retry & penyapu sendiri.
  const afterInsert = deps.afterInsert || ((_row, db) => syncPending({ db, env, minGapSeconds: 0 }));
  const schedule = deps.schedule || ((p) => { try { waitUntil(p); } catch { /* di luar Vercel: lepas saja */ } });

  return async function handler(req, res) {
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { ok: false, error: 'method' }); }
    if (!sameOrigin(req, env.ALLOWED_ORIGINS)) return send(res, 403, { ok: false, error: 'origin' });
    if (Number(req.headers['content-length'] || 0) > MAX_BODY) return send(res, 413, { ok: false, error: 'too_large' });

    const body = parseBody(req);
    let db;
    try { db = getDb(); } catch (e) { db = null; }

    // versi survei yang dilihat responden (klien lama tanpa `sv` = versi 1). Versi tak dikenal → pakai versi live, diberi flag.
    let def = V1_DEFINITION, version = 1, vFlag = null;
    const sv = Number.isInteger(Number(body?.sv)) && Number(body?.sv) > 0 ? Number(body.sv) : 1;
    if (db) {
      const got = (await getSurvey(db, sv)) || null;
      if (got) { def = got.definition; version = got.version; }
      else {
        const live = await getSurvey(db, null);
        if (live) { def = live.definition; version = live.version; vFlag = 'unknown_version'; }
        else if (sv !== 1) vFlag = 'unknown_version';
      }
    }
    const { row, sid, meta, error } = normalize(body, req, env, now(), def, version);
    if (error) return send(res, 400, { ok: false, error: 'invalid', field: error });
    if (vFlag) row.flag_reason = [row.flag_reason, vFlag].filter(Boolean).join(';');

    // rate-limit (fail-open: jika DB bermasalah, jangan sampai menolak responden asli)
    if (db && row.ip_hash) {
      try {
        const { data, error: rlErr } = await db.rpc('rate_limit_hit', { p_key: 'submit:' + row.ip_hash, p_window_seconds: 600, p_max: 30 });
        if (!rlErr && data === false) { res.setHeader('Retry-After', '60'); return send(res, 429, { ok: false, error: 'rate_limited' }); }
      } catch { /* fail-open */ }
    }

    let lastErr = null;
    if (db) {
      for (let i = 0; i < RETRY_DELAYS.length; i++) {
        if (RETRY_DELAYS[i]) await sleep(RETRY_DELAYS[i]);
        try {
          // ON CONFLICT DO NOTHING → kirim ulang dengan id sama aman (idempoten)
          const { error: insErr } = await db.from('submissions').upsert(row, { onConflict: 'id', ignoreDuplicates: true });
          if (!insErr) {
            try {
              const p = afterInsert(row, db);
              if (p && typeof p.then === 'function') schedule(p.catch(() => {}));
            } catch { /* sinkron Sheets punya retry sendiri */ }
            // tandai sesi pengisian ini SELESAI (best-effort; beacon "submit_ok" bisa saja diblokir pemblokir iklan)
            if (sid) schedule(trackSession(db, sessionPayload(sid, req, { completed: true, t_ms: row.duration_ms, entry_route: row.entry_route, src: row.src, language: row.language, mobile: meta.ch?.mobile, touch: meta.touch })));
            return send(res, 200, { ok: true });
          }
          lastErr = insErr;
          if (isPermanent(insErr)) break;
        } catch (e) {
          lastErr = e;
        }
      }
    } else {
      lastErr = new Error('missing_env');
    }

    // gagal menyimpan → catat & coba jalur darurat agar jawaban tidak hilang
    console.error(JSON.stringify({ level: 'error', msg: 'submit_db_failed', code: lastErr?.code || null, message: String(lastErr?.message || lastErr) }));
    if (db) await logError(db, 'api/submit', lastErr?.message || 'db_failed', { code: lastErr?.code || null, id: row.id });
    const saved = await deadLetter({ ...row, step_ms: row.step_ms }, env);
    if (saved) return send(res, 202, { ok: true, queued: true });
    return send(res, 503, { ok: false, error: 'unavailable', retry: true });
  };
}

export default createHandler();
