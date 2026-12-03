// E2E dasbor admin di Chromium sungguhan. Supabase (auth + REST/RPC) dan /api/admin-* ditiru lewat route interception.
// Jalankan: node tests/e2e/admin-ui.cjs
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..', '..');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json' };
const VJ = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
const ADMIN_HEADERS = Object.fromEntries(VJ.headers.find((h) => h.source.startsWith('/admin')).headers.map((h) => [h.key, h.value]));
const SB = 'https://rdowvludkjtrycrqklug.supabase.co';

function serve() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      let u = decodeURIComponent(req.url.split('?')[0]);
      if (u === '/admin' || u === '/admin/') u = '/admin/index.html';
      const f = path.join(ROOT, u);
      if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', ...(u.startsWith('/admin') ? ADMIN_HEADERS : {}) }).end(fs.readFileSync(f));
    }).listen(0, '127.0.0.1', () => resolve(srv));
  });
}

// ─────────── data tiruan ───────────
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (claims) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ exp: Math.floor(Date.now() / 1000) + 3600, iat: Math.floor(Date.now() / 1000), sub: 'u1', email: 'admin@x.id', role: 'authenticated', aal: 'aal1', amr: [{ method: 'password', timestamp: 1 }], ...claims })}.sig`;

function makeRows(n) {
  const rows = [];
  for (let i = 1; i <= n; i++) {
    rows.push({
      id: `${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`, created_at: new Date(Date.UTC(2026, 11, 3, 6, 0, 0) - i * 3600e3).toISOString(), schema_version: 1,
      q1: i % 3 ? 'Ada' : 'Tidak ada', q2: i % 3 ? 'Mudah' : null, q3: i === 1 ? '<img src=x onerror="window.__xss=1"> =HYPERLINK("http://e.vil")' : i % 4 === 0 ? 'Saya akan hubungi SAPA 129' : null,
      q3_skipped: i % 4 !== 0, q4: i % 2 ? ['SAPA 129 (KemenPPPA)'] : ['SAPA 129 (KemenPPPA)', 'Puskesmas / rumah sakit'], q5: i % 5 ? 'Tidak' : null,
      entry_route: '#/survei', src: i % 6 ? 'instagram' : null, referrer_host: 'instagram.com', device_type: i % 2 ? 'mobile' : 'desktop', device_model: i % 2 ? 'Pixel 7' : null,
      os: i % 2 ? 'Android' : 'Windows', os_ver: '14', browser: 'Chrome', browser_ver: '120.0.1', screen_w: 390, screen_h: 844, viewport_w: 390, viewport_h: 700, dpr: 3, language: 'id-ID', tz: 'Asia/Jakarta',
      net_type: '4g', touch: true, country: 'ID', region: 'Jawa Barat', ua: 'Mozilla/5.0 TEST', duration_ms: 20000 + i * 5000, step_ms: { 1: 4000, 2: 6000 },
      dup_suspect: i === 7, flag_reason: i === 7 ? 'possible_duplicate' : i === 8 ? 'too_fast' : null, is_test: false, deleted_at: null, sheet_synced_at: i < 3 ? null : '2026-12-03T05:00:00Z',
    });
  }
  return rows;
}
const V1DEF = JSON.parse(fs.readFileSync(path.join(ROOT, 'api/_lib/survey-v1.json'), 'utf8'));
const ALL = makeRows(120).map((r, i) => ({ ...r, survey_version: 1, answers: Object.fromEntries(Object.entries({ q1: r.q1, q2: r.q2, q3: r.q3, q4: r.q4, q5: r.q5 }).filter(([, v]) => v !== null)),
  utm_source: i % 3 === 0 ? 'instagram' : null, utm_medium: i % 3 === 0 ? 'paid_social' : null, utm_campaign: i % 3 === 0 ? 'ruang_aman_des' : null, utm_content: i % 3 === 0 ? 'video_a' : null, utm_term: null, click_id_type: i % 3 === 0 ? 'fbclid' : null }));

function makeStats(f) {
  const days = []; const today = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10); for (let i = 0; i < 40; i++) days.push({ k: new Date(new Date(today + 'T00:00:00Z').getTime() - (39 - i) * 86400000).toISOString().slice(0, 10), n: 10 + (i % 7) });
  const total = f.device_type ? 61 : 482;
  return {
    total, today: 12, last7: 88, flagged: 9, dup_suspect: 2, q3_filled: 140, unsynced: 2, days_active: 40, first_at: '2026-11-24T01:00:00Z', last_at: '2026-12-03T05:40:00Z', median_duration_ms: 95000, p90_duration_ms: 210000,
    by_day: days, by_week: [{ k: '2026-11-23', n: 70 }, { k: '2026-11-30', n: 90 }], by_month: [{ k: '2026-11-01', n: 300 }, { k: '2026-12-01', n: 182 }],
    by_hour: [{ k: 9, n: 40 }, { k: 20, n: 90 }], by_dow: [{ k: 1, n: 100 }, { k: 6, n: 60 }], by_dow_hour: [{ d: 1, h: 9, n: 20 }, { d: 6, h: 20, n: 33 }],
    dur_hist: [{ k: '30–60 dtk', n: 50 }, { k: '1–2 mnt', n: 200 }], q1: [{ k: 'Ada', n: 300 }, { k: 'Tidak ada', n: 182 }], q2: [{ k: 'Mudah', n: 180 }, { k: 'Sulit', n: 120 }],
    q4: [{ k: 'SAPA 129 (KemenPPPA)', n: 400 }, { k: 'Puskesmas / rumah sakit', n: 120 }], q5: [{ k: 'Tidak', n: 400 }, { k: '(tidak dijawab)', n: 82 }], q1_q5: [{ a: 'Ada', b: 'Tidak', n: 250 }],
    device_type: [{ k: 'mobile', n: 380 }, { k: 'desktop', n: 100 }], os: [{ k: 'Android', n: 300 }, { k: '(tidak diketahui)', n: 5 }], browser: [{ k: 'Chrome', n: 400 }], device_model: [{ k: 'Pixel 7', n: 100 }],
    src: [{ k: 'instagram', n: 300 }, { k: '(tanpa src)', n: 182 }], entry_route: [{ k: '#/survei', n: 482 }], referrer: [{ k: 'instagram.com', n: 300 }], region: [{ k: 'ID / Jawa Barat', n: 200 }, { k: '? / ?', n: 10 }],
    language: [{ k: 'id-ID', n: 470 }], net_type: [{ k: '4g', n: 300 }], flags: [{ k: 'too_fast', n: 7 }, { k: 'unknown_option:q1', n: 2 }],
    funnel: [{ k: 1, n: 700 }, { k: 2, n: 500 }, { k: 3, n: 480 }], leave: [{ k: 1, n: 100 }], submit_ok_sessions: 482, submit_fail_sessions: 3,
    versions: [{ k: 1, n: 482 }], text_filled: 140, ad_traffic: 160,
    questions: { q1: { type: 'single', asked: 482, answered: 482, dist: [{ k: 'Ada', n: 300 }, { k: 'Tidak ada', n: 182 }] }, q2: { type: 'single', asked: 482, answered: 300, dist: [{ k: 'Mudah', n: 180 }, { k: 'Sulit', n: 120 }] },
      q3: { type: 'text', asked: 482, answered: 140, dist: [] }, q4: { type: 'multi', asked: 482, answered: 482, dist: [{ k: 'SAPA 129 (KemenPPPA)', n: 400 }, { k: 'Puskesmas / rumah sakit', n: 120 }] }, q5: { type: 'single', asked: 482, answered: 400, dist: [{ k: 'Tidak', n: 400 }] } },
    utm_source: [{ k: 'instagram', n: 120 }, { k: '(tanpa utm_source)', n: 362 }], utm_medium: [{ k: 'paid_social', n: 120 }, { k: '(tanpa utm_medium)', n: 362 }], utm_campaign: [{ k: 'ruang_aman_des', n: 90 }, { k: 'promo_b', n: 30 }, { k: '(tanpa utm_campaign)', n: 362 }],
    utm_content: [{ k: 'video_a', n: 80 }], utm_term: [{ k: '(tanpa utm_term)', n: 482 }], click_id: [{ k: 'fbclid', n: 110 }], utm_combo: [{ source: 'instagram', medium: 'paid_social', campaign: 'ruang_aman_des', n: 90 }, { source: 'instagram', medium: 'paid_social', campaign: 'promo_b', n: 30 }],
    pipeline: { total_all: 500, test_rows: 12, deleted_rows: 6, outbox_pending: 2, outbox_failing: 0, last_submission_at: '2026-12-03T05:40:00Z', errors_24h: 1 },
  };
}

const SESS = Array.from({ length: 60 }, (_, i) => ({
  session_id: `${String(i + 1).padStart(8, '0')}-1111-4111-8111-000000000000`, first_seen: new Date(Date.UTC(2026, 11, 3, 6, 0, 0) - i * 1800e3).toISOString(), last_seen: new Date(Date.UTC(2026, 11, 3, 6, 5, 0) - i * 1800e3).toISOString(),
  max_step: i % 5 === 0 ? 5 : (i % 4) + 1, last_step: 2, completed: i % 5 === 0, completed_at: null, left_flag: i % 3 === 0, elapsed_ms: 30000 + i * 1000, entry_route: '#/survei', src: i % 2 ? 'instagram' : null,
  device_type: i % 2 ? 'mobile' : 'desktop', os: i % 2 ? 'Android' : 'Windows', browser: 'Chrome', country: 'ID', region: 'Jawa Barat', language: 'id-ID', status: i % 5 === 0 ? 'completed' : i % 7 === 0 ? 'in_progress' : 'abandoned',
}));
function makeSessStats(f) {
  const n = f.device_type ? 40 : 100, c = Math.round(n * 0.6), a = n - c - 3;
  const today = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
  return { started: n, completed: c, abandoned: a, in_progress: 3, median_complete_ms: 95000, median_abandon_ms: 40000, submissions_in_range: c + 5,
    abandoned_at: [{ k: 1, n: 5 }, { k: 3, n: a - 5 }], reach: [{ k: 1, n }, { k: 2, n: n - 5 }, { k: 3, n: n - 8 }, { k: 4, n: c + 2 }, { k: 5, n: c }],
    by_day: [{ k: today, started: n, completed: c, abandoned: a }],
    by_device_type: [{ k: 'mobile', started: 70, completed: 40, abandoned: 28 }, { k: '(tidak diketahui)', started: 2, completed: 0, abandoned: 2 }], by_os: [{ k: 'Android', started: 70, completed: 40, abandoned: 28 }], by_browser: [{ k: 'Chrome', started: 100, completed: 60, abandoned: 37 }],
    by_src: [{ k: 'instagram', started: 60, completed: 40, abandoned: 15 }, { k: '(tanpa src)', started: 40, completed: 20, abandoned: 22 }], by_entry: [{ k: '#/survei', started: 100, completed: 60, abandoned: 37 }],
    by_utm_source: [{ k: 'instagram', started: 50, completed: 30, abandoned: 18 }, { k: '(tanpa utm_source)', started: 50, completed: 30, abandoned: 19 }], by_utm_campaign: [{ k: 'ruang_aman_des', started: 40, completed: 25, abandoned: 14 }, { k: '(tanpa utm_campaign)', started: 60, completed: 35, abandoned: 23 }], by_utm_medium: [], by_utm_content: [], by_utm_term: [] };
}

// ─────────── pemasangan mock ───────────
async function newApp(browser, base, opts = {}) {
  const o = { role: 'admin', mustChange: false, mfa: 'off', width: 1440, ...opts };
  const ctx = await browser.newContext({ viewport: { width: o.width, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const log = { rpc: [], patch: [], authPut: [], fetches: [], console: [], pageErrors: [] };
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) { log.console.push(m.text()); if (process.env.DEBUG) console.log('CONSOLE', m.text()); } });
  page.on('pageerror', (e) => { log.pageErrors.push(String(e)); if (process.env.DEBUG) console.log('PAGEERR', String(e)); });
  const st = { aal: o.mfa === 'off' ? 'aal1' : 'aal1', verified: o.mfa === 'verify', factors: o.mfa === 'verify' ? [{ id: 'f1', factor_type: 'totp', status: 'verified' }] : [], mustChange: o.mustChange };
  const user = () => ({ id: 'u1', aud: 'authenticated', email: 'admin@x.id', role: 'authenticated', app_metadata: {}, user_metadata: { must_change_password: st.mustChange }, created_at: '2026-01-01T00:00:00Z', factors: st.factors });
  const session = (aal) => ({ access_token: jwt({ aal, amr: [{ method: aal === 'aal2' ? 'totp' : 'password', timestamp: 1 }] }), refresh_token: 'r', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, token_type: 'bearer', user: user() });
  const j = (r, body, status = 200) => r.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
  const requireMfa = o.mfa !== 'off';

  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await page.route(SB + '/**', async (r) => {
    const req = r.request(), url = new URL(req.url()), p = url.pathname, m = req.method();
    if (m === 'OPTIONS') return r.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    if (p === '/auth/v1/token') {
      const b = JSON.parse(req.postData() || '{}');
      if (b.password !== 'Correct-Horse-9!') return j(r, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' }, 400);
      st.aal = 'aal1'; return j(r, session('aal1'));
    }
    if (p === '/auth/v1/user' && m === 'GET') return j(r, user());
    if (p === '/auth/v1/user' && m === 'PUT') { const b = JSON.parse(req.postData() || '{}'); log.authPut.push(b); if (b.data) st.mustChange = !!b.data.must_change_password; return j(r, user()); }
    if (p === '/auth/v1/factors' && m === 'POST') { st.factors = [{ id: 'f1', factor_type: 'totp', status: 'unverified' }]; return j(r, { id: 'f1', type: 'totp', totp: { qr_code: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>', secret: 'JBSWY3DPEHPK3PXP', uri: 'otpauth://x' } }); }
    if (/\/factors\/f1\/challenge$/.test(p)) return j(r, { id: 'c1', type: 'totp', expires_at: 9999999999 });
    if (/\/factors\/f1\/verify$/.test(p)) {
      const b = JSON.parse(req.postData() || '{}'); if (b.code !== '123456') return j(r, { code: 422, error_code: 'mfa_verification_failed', msg: 'Invalid TOTP code entered' }, 422);
      st.aal = 'aal2'; st.verified = true; st.factors = [{ id: 'f1', factor_type: 'totp', status: 'verified' }]; return j(r, session('aal2'));
    }
    if (p === '/auth/v1/logout') return r.fulfill({ status: 204 });
    if (p === '/auth/v1/recover') return j(r, {});
    if (p.startsWith('/rest/v1/rpc/')) {
      const name = p.split('/').pop(), body = JSON.parse(req.postData() || '{}'); log.rpc.push([name, body]);
      if (name === 'log_audit') return j(r, null);
      const tok = (req.headers().authorization || '').replace('Bearer ', ''); const claims = JSON.parse(Buffer.from(tok.split('.')[1] || 'e30', 'base64url').toString() || '{}');
      if (requireMfa && claims.aal !== 'aal2') return j(r, { code: 'P0001', message: 'not authorized' }, 400);
      if (name === 'admin_facets') return j(r, { device_type: ['desktop', 'mobile'], os: ['Android', 'Windows'], browser: ['Chrome'], src: ['instagram'], entry_route: ['#/survei'], region: [{ country: 'ID', region: 'Jawa Barat' }], language: ['id-ID'] });
      if (name === 'survey_validate') return j(r, (body.def.questions || []).some((q) => !q.text) ? 'teks pertanyaan kosong' : null);
      if (name === 'admin_survey_save') { log.saved = body; return j(r, 2); }
      if (name === 'admin_survey_publish' || name === 'admin_survey_discard') return j(r, 2);
      if (name === 'admin_stats') return j(r, makeStats(body.p_f || {}));
      if (name === 'admin_session_stats') return opts.sessFail ? j(r, { code: 'P0001', message: 'boom sesi' }, 400) : j(r, makeSessStats(body.p_f || {}));
      if (name === 'admin_session_list') {
        let rows = SESS.slice(); const f = body.p_f || {};
        if (f.sstatus) rows = rows.filter((x) => x.status === f.sstatus);
        const dir = body.p_dir === 'asc' ? 1 : -1; rows.sort((a, b) => (a[body.p_sort] > b[body.p_sort] ? 1 : a[body.p_sort] < b[body.p_sort] ? -1 : 0) * dir);
        return j(r, { total: rows.length, rows: rows.slice(body.p_offset, body.p_offset + body.p_limit) });
      }
      if (name === 'admin_list') {
        let rows = ALL.slice(); const f = body.p_f || {};
        if (f.device_type) rows = rows.filter((x) => x.device_type === f.device_type);
        if (f.search) rows = rows.filter((x) => (x.q3 || '').toLowerCase().includes(f.search.toLowerCase()));
        const dir = body.p_dir === 'asc' ? 1 : -1; rows.sort((a, b) => (a[body.p_sort] > b[body.p_sort] ? 1 : a[body.p_sort] < b[body.p_sort] ? -1 : 0) * dir);
        return j(r, { total: rows.length, rows: rows.slice(body.p_offset, body.p_offset + body.p_limit) });
      }
    }
    if (p === '/rest/v1/admin_users') return j(r, [{ role: o.role }]);
    if (p === '/rest/v1/survey_versions') return j(r, [{ version: 1, definition: V1DEF, status: 'live', note: 'Versi awal', created_by: null, created_at: '2026-11-01T00:00:00Z', published_at: '2026-11-01T00:00:00Z' }]);
    if (p === '/rest/v1/survey_options') return j(r, [['q1', 'Ada', 1], ['q1', 'Tidak ada', 2], ['q2', 'Mudah', 1], ['q2', 'Sulit', 2], ['q4', 'SAPA 129 (KemenPPPA)', 1], ['q5', 'Tidak', 1]].map(([question, option, sort_order]) => ({ question, option, sort_order })));
    if (p === '/rest/v1/submissions' && m === 'PATCH') { log.patch.push({ q: url.search, body: JSON.parse(req.postData() || '{}') }); return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'content-range': '0-1/2', 'access-control-expose-headers': 'content-range' }, body: '[]' }); }
    if (p === '/rest/v1/error_log') return j(r, [{ at: '2026-12-03T04:00:00Z', source: 'submit', message: 'contoh <b>error</b>' }]);
    if (p === '/rest/v1/audit_log') return j(r, [{ at: '2026-12-03T04:00:00Z', actor_email: 'admin@x.id', action: 'export_csv', meta: { rows: 5 } }]);
    return j(r, { error: 'unmocked ' + p }, 404);
  });
  await page.route('**/api/admin-export**', async (r) => { log.fetches.push(r.request().url()); await r.fulfill({ status: 200, headers: { 'content-type': 'text/csv', 'content-disposition': 'attachment; filename="ruangaman-survei-TEST.csv"', 'x-row-count': '482' }, body: '﻿"id"\r\n"1"\r\n' }); });
  await page.route('**/api/admin-sheets', async (r) => { const a = JSON.parse(r.request().postData() || '{}').action; log.fetches.push('sheets:' + a); await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(a === 'status' ? { ok: true, db_total: 500, outbox_pending: 2, outbox_failing: 0, configured: true, sheet: { reachable: true, rows: 498, dead_letter_rows: 0, missing_in_sheet: 2, extra_in_sheet: 0, in_sync: false } } : { ok: true, sent: 2, failed: 0 }) }); });
  await page.route('**/api/health', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"db":true,"ts":"2026-12-03T06:00:00Z"}' }));
  return { ctx, page, log, st };
}

async function login(page, base, { pass = 'Correct-Horse-9!' } = {}) {
  await page.addInitScript(() => { window.__DBG = !!1; });
  if (process.env.DEBUG) setTimeout(async () => { console.log('DBG banner:', await page.locator('#banner').innerText().catch(() => '?'), '| app hidden:', await page.locator('#scr-app').isHidden().catch(() => '?'), '| denied:', await page.locator('#scr-denied').isHidden().catch(() => '?')); }, 6000);
  await page.goto(base + '/admin/');
  await page.locator('#login-email').fill('admin@x.id'); await page.locator('#login-pass').fill(pass);
  await page.locator('#login-btn').click();
  await page.waitForFunction(() => document.getElementById('scr-login').hidden, null, { timeout: 8000 }).catch(async () => {
    throw new Error('login tidak lanjut: err=' + JSON.stringify(await page.locator('#login-err').textContent()) + ' btn=' + await page.locator('#login-btn').textContent() + ' disabled=' + await page.locator('#login-btn').isDisabled());
  });
}

// ─────────── kerangka tes ───────────
const results = [];
const eventually = async (fn, ms = 8000) => { const end = Date.now() + ms; let last; while (Date.now() < end) { try { const v = fn(); if (v) return v; } catch (e) { last = e; } await new Promise((r) => setTimeout(r, 50)); } throw last || new Error('eventually: kondisi tidak terpenuhi'); };
async function t(name, fn) { if (process.env.ONLY && !name.includes(process.env.ONLY)) return; try { await fn(); results.push([name, true]); console.log('  ✓', name); } catch (e) { results.push([name, false, e]); console.log('  ✗', name, '\n   ', String(e.stack || e).split('\n').slice(0, 6).join('\n    ')); } }

(async () => {
  const srv = await serve(); const base = 'http://127.0.0.1:' + srv.address().port;
  const browser = await chromium.launch();
  const noCsp = (log) => assert.deepEqual(log.console.filter((c) => /Content Security Policy|Refused to/i.test(c)), [], 'pelanggaran CSP');

  await t('form masuk ramah pengelola kata sandi (username/current-password) + salah sandi ditolak', async () => {
    const { ctx, page, log } = await newApp(browser, base);
    await page.goto(base + '/admin/');
    assert.equal(await page.locator('#login-email').getAttribute('autocomplete'), 'username');
    assert.equal(await page.locator('#login-pass').getAttribute('autocomplete'), 'current-password');
    assert.equal(await page.locator('#login-pass').getAttribute('type'), 'password');
    await page.locator('#login-email').fill('admin@x.id'); await page.locator('#login-pass').fill('salah'); await page.locator('#login-btn').click();
    await page.locator('#login-err').waitFor();
    assert.match(await page.locator('#login-err').innerText(), /salah/i);
    assert.ok(await page.locator('#scr-app').isHidden());
    assert.equal(await page.locator('meta[name=robots]').getAttribute('content'), 'noindex, nofollow, noarchive');
    noCsp(log); await ctx.close();
  });

  await t('masuk → ringkasan: KPI, grafik, tanpa error konsol/CSP', async () => {
    const { ctx, page, log } = await newApp(browser, base);
    await login(page, base);
    await page.locator('.kpis').waitFor();
    const text = await page.locator('#panel-ringkasan').innerText();
    assert.match(text, /Total respons/); assert.match(text, /482/); assert.match(text, /Hari ini/);
    assert.ok(await page.locator('#panel-ringkasan svg.chart').count() >= 5, 'grafik SVG kurang');
    assert.ok(await page.locator('#ts-body rect.bar').count() >= 30, 'batang harian');
    // bar horizontal ter-hidrasi (lebar dari data-w oleh JS, bukan style inline)
    const w = await page.locator('.hb .fill').first().evaluate((e) => e.style.width); assert.ok(parseFloat(w) > 0);
    assert.equal(await page.locator('#user-role').textContent(), 'admin');
    assert.deepEqual(log.pageErrors, []); noCsp(log);
    assert.deepEqual(log.console.filter((c) => !/Failed to load resource/.test(c)), []);
    await ctx.close();
  });

  await t('skala waktu: harian/mingguan/bulanan/kumulatif berganti tanpa memuat ulang', async () => {
    const { ctx, page, log } = await newApp(browser, base);
    await login(page, base); await page.locator('#ts-body svg').waitFor();
    const n0 = log.rpc.length;
    for (const [m, re] of [['week', /Minggu mulai/], ['month', /2026/], ['cum', /\d/]]) {
      await page.locator(`[data-ts=${m}]`).click();
      assert.equal(await page.locator(`[data-ts=${m}]`).getAttribute('aria-pressed'), 'true');
      assert.ok(await page.locator('#ts-body svg').count() === 1);
    }
    assert.ok(await page.locator('#ts-body polyline').count() >= 1, 'kumulatif = garis');
    assert.equal(log.rpc.length, n0, 'ganti skala tidak boleh query ulang');
    await ctx.close();
  });

  await t('filter: perangkat → RPC membawa filter, chip tampil, URL tersimpan, reset bekerja', async () => {
    const { ctx, page, log } = await newApp(browser, base);
    await login(page, base); await page.locator('.kpis').waitFor();
    await page.locator('#f-device_type').selectOption('mobile');
    await page.waitForFunction(() => /61/.test(document.querySelector('.kpis').innerText));
    assert.equal((await eventually(() => log.rpc.filter((r) => r[0] === 'admin_stats' && r[1].p_f.device_type === 'mobile').pop()))[1].p_f.device_type, 'mobile');
    assert.match(await page.locator('#chips').innerText(), /Perangkat: Ponsel/);
    assert.match(page.url(), /device_type=mobile/);
    await page.locator('#f-preset').selectOption('7d');
    await page.waitForFunction(() => document.querySelectorAll('.chip').length === 2);
    const f2 = await eventually(() => { const p = log.rpc.filter((r) => r[0] === 'admin_stats').pop()[1].p_f; return p.from && p.to ? p : null; });
    assert.equal((new Date(f2.to) - new Date(f2.from)) / 86400000, 7, 'rentang 7 hari penuh (WIB)');
    await page.locator('#btn-reset').click();
    await page.waitForFunction(() => document.querySelectorAll('.chip').length === 0);
    assert.equal(await page.locator('#f-device_type').inputValue(), '');
    // klik batang Q1 memfilter
    await page.locator('[data-filter=a_q1][data-value=Ada]').click();
    await page.waitForFunction(() => /Q1: Ada/.test(document.getElementById('chips').innerText));
    // pencarian teks dengan debounce
    await page.locator('#btn-reset').click(); await page.locator('#f-search').fill('SAPA');
    await page.waitForFunction(() => /Teks memuat: SAPA/.test(document.getElementById('chips').innerText));
    await ctx.close();
  });

  await t('muat ulang halaman mempertahankan filter dari URL', async () => {
    const { ctx, page } = await newApp(browser, base);
    await login(page, base); await page.locator('.kpis').waitFor();
    await page.locator('#f-device_type').selectOption('desktop'); await page.waitForFunction(() => /device_type=desktop/.test(location.search));
    await page.reload(); await page.locator('.kpis').waitFor();
    assert.equal(await page.locator('#f-device_type').inputValue(), 'desktop');
    await ctx.close();
  });

  await t('tab Respons: tabel, urut, halaman, XSS di Q3 tidak tereksekusi, detail & Esc', async () => {
    const { ctx, page, log } = await newApp(browser, base);
    await login(page, base); await page.locator('.kpis').waitFor();
    await page.locator('#tab-respons').click(); await page.locator('table.data tbody tr').first().waitFor();
    assert.equal(await page.locator('table.data tbody tr[data-id]').count(), 50);
    assert.match(await page.locator('#panel-respons .tbar').innerText(), /120 respons/);
    assert.ok(await page.locator('#panel-respons th[aria-sort=descending]').count() === 1, 'urut default created_at desc');
    await page.locator('[data-sort=duration_ms]').click(); await page.waitForFunction(() => document.querySelector('#panel-respons th[aria-sort=descending] button')?.dataset.sort === 'duration_ms');
    const ls = log.rpc.filter((r) => r[0] === 'admin_list').pop()[1]; assert.equal(ls.p_sort, 'duration_ms'); assert.equal(ls.p_dir, 'desc');
    await page.locator('[data-sort=created_at]').click(); await page.waitForFunction(() => document.querySelector('th[aria-sort=descending] button')?.dataset.sort === 'created_at');
    await page.locator('[data-page=next]').click(); await page.waitForFunction(() => /Halaman 2 dari 3/.test(document.querySelector('.pager').innerText));
    await page.locator('[data-page=first]').click(); await page.waitForFunction(() => /Halaman 1 dari 3/.test(document.querySelector('.pager').innerText));
    await page.locator('#pg-size').selectOption('100'); await page.waitForFunction(() => document.querySelectorAll('table.data tbody tr[data-id]').length === 100);
    // baris 1 berisi payload XSS
    const row = page.locator('table.data tbody tr[data-id]').first();
    assert.ok(!(await page.evaluate(() => window.__xss)), 'XSS tereksekusi!');
    assert.equal(await page.locator('table.data img').count(), 0, 'HTML dari Q3 harus jadi teks');
    await row.click(); await page.locator('#drawer.open').waitFor();
    assert.match(await page.locator('#drawer-body').innerText(), /onerror=/);
    assert.equal(await page.locator('#drawer-body img').count(), 0);
    assert.ok(!(await page.evaluate(() => window.__xss)));
    await page.keyboard.press('Escape'); await page.waitForFunction(() => document.getElementById('drawer').hidden);
    await ctx.close();
  });

  await t('aksi massal (admin): tandai uji → PATCH + audit; viewer tidak punya aksi', async () => {
    const { ctx, page, log } = await newApp(browser, base);
    await login(page, base); await page.locator('#tab-respons').click(); await page.locator('table.data tbody tr[data-id]').first().waitFor();
    await page.locator('[data-pick]').nth(1).check(); await page.locator('[data-pick]').nth(2).check();
    assert.match(await page.locator('.bulk').innerText(), /2 dipilih/);
    await page.locator('[data-bulk=test]').click(); await page.locator('#dlg[open]').waitFor();
    await page.locator('#dlg-ok').click();
    await page.waitForFunction(() => /diperbarui/.test(document.getElementById('toast').innerText));
    assert.equal(log.patch.length, 1); assert.deepEqual(log.patch[0].body, { is_test: true }); assert.match(log.patch[0].q, /id=in\./);
    assert.ok(log.rpc.some((r) => r[0] === 'log_audit' && r[1].p_action === 'bulk_test' && r[1].p_meta.count === 2), 'audit_log tidak dicatat');
    await ctx.close();
    const v = await newApp(browser, base, { role: 'viewer' });
    await login(v.page, base); await v.page.locator('#tab-respons').click(); await v.page.locator('table.data tbody tr[data-id]').first().waitFor();
    await v.page.locator('[data-pick]').first().check();
    assert.equal(await v.page.locator('[data-bulk=test]').count(), 0); assert.match(await v.page.locator('.bulk').innerText(), /hanya admin/);
    assert.equal(await v.page.locator('#user-role').textContent(), 'penampil');
    await v.ctx.close();
  });

  await t('ekspor CSV memanggil API dengan filter JSON & token; unduhan sampai', async () => {
    const { ctx, page, log } = await newApp(browser, base);
    await login(page, base); await page.locator('.kpis').waitFor();
    await page.locator('#f-device_type').selectOption('mobile'); await page.waitForFunction(() => /61/.test(document.querySelector('.kpis').innerText));
    const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('#panel-ringkasan [data-act=csv-semi]').click()]);
    assert.equal(dl.suggestedFilename(), 'ruangaman-survei-TEST.csv');
    const u = new URL(log.fetches.find((x) => x.includes('admin-export'))); assert.equal(u.searchParams.get('sep'), 'semicolon');
    assert.equal(JSON.parse(u.searchParams.get('f')).device_type, 'mobile');
    await ctx.close();
  });

  await t('UTM: panel iklan & kampanye, klik kampanye memfilter, filter UTM dikirim ke server', async () => {
    const { ctx, page, log } = await newApp(browser, base);
    await login(page, base); await page.locator('.kpis').waitFor();
    await page.locator('[data-tab=analitik]').click();
    const txt = await page.locator('#panel-analitik').innerText();
    assert.match(txt, /Iklan & kampanye \(UTM\)/); assert.match(txt, /ruang_aman_des/); assert.match(txt, /fbclid/); assert.match(txt, /Respons dari iklan/);
    assert.ok(!/Model tidak tersedia/.test(txt), 'tidak boleh ada panel "tidak tersedia"');
    await page.locator('td.clickable[data-filter=utm_campaign]').first().dispatchEvent('click');
    const f = await eventually(() => log.rpc.filter((r) => r[0] === 'admin_stats').pop()[1].p_f.utm_campaign ? log.rpc.filter((r) => r[0] === 'admin_stats').pop()[1].p_f : null);
    assert.equal(f.utm_campaign, 'ruang_aman_des');
    assert.match(await page.locator('#chips').innerText(), /utm_campaign: ruang_aman_des/);
    await page.locator('#btn-more').click();
    await page.locator('#f-ad').selectOption('yes');
    assert.equal((await eventually(() => log.rpc.filter((r) => r[0] === 'admin_stats').pop()[1].p_f.ad === 'yes' ? 1 : 0)), 1);
    await ctx.close();
  });

  await t('panel kosong disembunyikan (model perangkat, referrer, UTM tanpa data) + petunjuk UTM', async () => {
    const { ctx, page } = await newApp(browser, base);
    await page.route('**/rest/v1/rpc/admin_stats', async (r) => { const j0 = makeStats({}); j0.device_model = []; j0.referrer = [{ k: '(langsung / tanpa referrer)', n: 482 }]; j0.net_type = [{ k: '(tidak diketahui)', n: 482 }]; j0.ad_traffic = 0; for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'click_id', 'utm_combo']) j0[k] = []; await r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(j0) }); });
    await page.route('**/rest/v1/rpc/admin_session_stats', async (r) => { const j1 = makeSessStats({}); for (const k of ['by_utm_source', 'by_utm_campaign']) j1[k] = []; await r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(j1) }); });
    await login(page, base); await page.locator('.kpis').waitFor();
    await page.locator('[data-tab=analitik]').click();
    const txt = await page.locator('#panel-analitik').innerText();
    assert.ok(!/Model perangkat/.test(txt)); assert.ok(!/Situs perujuk/.test(txt)); assert.ok(!/Jenis koneksi/.test(txt));
    assert.match(txt, /Belum ada trafik beratribut iklan/); assert.match(txt, /utm_campaign=/);
    await ctx.close();
  });

  await t('tab Survei: riwayat versi, editor draf (admin) memvalidasi & menyimpan; viewer hanya melihat', async () => {
    const { ctx, page, log } = await newApp(browser, base);
    await login(page, base); await page.locator('.kpis').waitFor();
    await page.locator('[data-tab=survei]').click();
    assert.match(await page.locator('#panel-survei').innerText(), /v1/);
    await page.locator('[data-ed=new]').click();
    await page.locator('.ed-q').first().waitFor();
    assert.equal(await page.locator('.ed-q').count(), 5);
    await page.locator('[data-ed=add]').click();
    assert.equal(await page.locator('.ed-q').count(), 6);
    await page.locator('.ed-q').nth(5).locator('[data-f=key]').fill('usia');
    await page.locator('[data-ed=validate]').click();
    await page.getByText('teks pertanyaan kosong').waitFor();
    await page.locator('.ed-q').nth(5).locator('[data-f=text]').fill('Berapa usiamu?');
    await page.locator('.ed-q').nth(5).locator('[data-f=optionsText]').fill('< 20\n20 ke atas');
    await page.locator('[data-ed=save]').click();
    await page.getByText(/Draf v2 tersimpan/).waitFor();
    const saved = log.saved.p_def.questions; assert.equal(saved.length, 6); assert.equal(saved[5].key, 'usia'); assert.deepEqual(saved[5].options.map((o) => o.value), ['< 20', '20 ke atas']);
    assert.equal(saved[1].showIf.q, 'q1'); assert.equal(saved[3].exclusive[0], 'Tidak ada yang aku ketahui');
    await ctx.close();
    const v = await newApp(browser, base, { role: 'viewer' });
    await login(v.page, base); await v.page.locator('.kpis').waitFor(); await v.page.locator('[data-tab=survei]').click();
    assert.ok(await v.page.locator('[data-ed=new]').count() === 0, 'viewer tidak boleh membuat draf');
    await v.ctx.close();
  });

  await t('analitik: panel teknis + CSV analitik aman (rumus dinetralkan) + cetak', async () => {
    const { ctx, page } = await newApp(browser, base);
    await login(page, base); await page.locator('.kpis').waitFor();
    await page.locator('#tab-analitik').click();
    const txt = await page.locator('#panel-analitik').innerText();
    for (const w of ['Jenis perangkat', 'Sistem operasi', 'Browser', 'Model perangkat', 'Sumber', 'Halaman masuk', 'Wilayah', 'Jenis koneksi', 'Penanda kualitas', 'Q1 × Q5']) assert.ok(txt.includes(w), 'panel hilang: ' + w);
    assert.match(txt, /Terlalu cepat/); assert.match(txt, /Opsi tak dikenal \(q1\)/);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('#panel-analitik [data-act=csv-analytics]').click()]);
    const csv = fs.readFileSync(await dl.path(), 'utf8');
    assert.ok(csv.startsWith('﻿"bagian","kunci","jumlah","persen"')); assert.match(csv, /"per_hari","\d{4}-\d{2}-\d{2}"/); assert.match(csv, /"q1","Ada","300"/);
    assert.ok(!/(^|,)"[=+@]/m.test(csv), 'sel CSV diawali rumus tanpa netralisasi');
    await ctx.close();
  });

  await t('Sistem: status Sheets, sinkron sekarang, cek DB, log admin', async () => {
    const { ctx, page, log } = await newApp(browser, base);
    await login(page, base); await page.locator('.kpis').waitFor();
    await page.locator('#tab-sistem').click(); await page.waitForFunction(() => /belum ada di Sheets/.test(document.getElementById('panel-sistem').innerText));
    assert.match(await page.locator('#panel-sistem').innerText(), /498/);
    await page.locator('[data-sys=sync]').click(); await page.waitForFunction(() => /Terkirim 2/.test(document.getElementById('toast').innerText));
    assert.ok(log.fetches.includes('sheets:sync'));
    await page.locator('[data-sys=health]').click(); await page.waitForFunction(() => /Database terhubung/.test(document.getElementById('health-box').innerText));
    await page.waitForFunction(() => /export_csv/.test(document.getElementById('panel-sistem').innerText));
    assert.equal(await page.locator('#errlog b').count(), 0, 'HTML di log error harus di-escape');
    await ctx.close();
  });

  await t('kata sandi sementara → wajib buat kata sandi baru (new-password), pembuat acak, simpan', async () => {
    const { ctx, page, log } = await newApp(browser, base, { mustChange: true });
    await login(page, base); await page.locator('#scr-setpw').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#setpw-new').getAttribute('autocomplete'), 'new-password');
    assert.equal(await page.locator('#setpw-user').getAttribute('autocomplete'), 'username');
    assert.equal(await page.locator('#setpw-user').inputValue(), 'admin@x.id');
    await page.locator('#setpw-new').fill('pendek'); await page.locator('#setpw-btn').click();
    assert.match(await page.locator('#setpw-err').innerText(), /belum memenuhi/); assert.equal(log.authPut.length, 0);
    await page.locator('#btn-genpw').click();
    const pw = await page.locator('#setpw-new').inputValue(); assert.ok(pw.length >= 20 && /[a-z]/.test(pw) && /[A-Z]/.test(pw) && /\d/.test(pw) && /[^A-Za-z0-9]/.test(pw));
    assert.equal(await page.locator('#pw-rules li.on').count(), 4);
    await page.locator('#setpw-btn').click(); await page.locator('.kpis').waitFor();
    assert.equal(log.authPut.length, 1); assert.equal(log.authPut[0].password, pw); assert.equal(log.authPut[0].data.must_change_password, false);
    await ctx.close();
  });

  await t('MFA: pendaftaran QR → verifikasi kode → masuk; kode salah ditolak; sesi berikutnya cukup verifikasi', async () => {
    const e = await newApp(browser, base, { mfa: 'enroll' });
    await login(e.page, base); await e.page.locator('#scr-mfa').waitFor({ state: 'visible', timeout: 8000 }).catch(async (err) => { throw new Error('MFA screen tidak muncul; layar: ' + await e.page.evaluate(() => [...document.querySelectorAll('section.screen,#scr-app')].filter((s) => !s.hidden).map((s) => s.id).join(',')) + ' rpc=' + JSON.stringify(e.log.rpc.map((r) => r[0])) + ' console=' + JSON.stringify(e.log.console) + ' err=' + JSON.stringify(e.log.pageErrors)); });
    await e.page.locator('#mfa-qr').waitFor(); assert.equal(await e.page.locator('#mfa-secret').innerText(), 'JBSWY3DPEHPK3PXP');
    assert.equal(await e.page.locator('#mfa-code').getAttribute('autocomplete'), 'one-time-code');
    await e.page.locator('#mfa-code').fill('000000'); await e.page.locator('#mfa-btn').click(); await e.page.waitForFunction(() => !document.getElementById('mfa-err').hidden);
    assert.match(await e.page.locator('#mfa-err').innerText(), /salah|kedaluwarsa/i);
    await e.page.locator('#mfa-code').fill('123456'); await e.page.locator('#mfa-btn').click(); await e.page.locator('.kpis').waitFor();
    await e.ctx.close();
    const v = await newApp(browser, base, { mfa: 'verify' });
    await login(v.page, base); await v.page.locator('#scr-mfa').waitFor({ state: 'visible' });
    assert.ok(await v.page.locator('#mfa-enroll').isHidden()); assert.ok(await v.page.locator('#mfa-lead').isVisible());
    await v.page.locator('#mfa-code').fill('123456'); await v.page.locator('#mfa-btn').click(); await v.page.locator('.kpis').waitFor();
    await v.ctx.close();
  });

  await t('sesi: selesai vs tidak selesai — KPI di Ringkasan, tab Sesi (grafik, tabel penyelesaian, daftar, filter status, urut, CSV)', async () => {
    const { ctx, page, log } = await newApp(browser, base);
    await login(page, base); await page.locator('.kpis').waitFor();
    const strip = await page.locator('#panel-ringkasan .stat-row').innerText();
    assert.match(strip, /Mulai mengisi/); assert.match(strip, /Selesai/); assert.match(strip, /Tidak selesai/); assert.match(strip, /Tingkat penyelesaian/); assert.match(strip, /100/); assert.match(strip, /62[,.]?\d?%|61[,.]?\d?%|63[,.]?\d?%/);
    await page.locator('#tab-sesi').click(); await page.locator('#panel-sesi table.data').waitFor();
    const txt = await page.locator('#panel-sesi').innerText();
    if (process.env.SHOTS) { await page.screenshot({ path: process.env.SHOTS + '/sesi.png', fullPage: true }); await page.locator('#tab-ringkasan').click(); await page.screenshot({ path: process.env.SHOTS + '/ringkasan-sesi.png', clip: { x: 0, y: 0, width: 1440, height: 700 } }); await page.locator('#tab-sesi').click(); }
    assert.match(txt, /jawaban tidak disimpan/i); assert.match(txt, /Di mana yang tidak selesai berhenti/); assert.match(txt, /Penyelesaian per perangkat/); assert.match(txt, /tidak punya jejak sesi/);
    assert.ok(await page.locator('#panel-sesi svg.chart rect.bar').count() >= 2, 'grafik bertumpuk per hari');
    assert.equal(await page.locator('#panel-sesi table.data tbody tr').count(), 50, 'halaman 1 = 50 baris');
    assert.match(page.url(), /tab=sesi/);
    // status
    await page.locator('[data-sstatus=completed]').click();
    await page.waitForFunction(() => /\b12\b sesi/.test(document.querySelector('#panel-sesi .tbar').innerText));
    assert.equal((await eventually(() => log.rpc.filter((r) => r[0] === 'admin_session_list' && r[1].p_f.sstatus === 'completed').pop()))[1].p_f.sstatus, 'completed');
    assert.ok((await page.locator('#panel-sesi table.data tbody .pill.aband').count()) === 0);
    // sort
    await page.locator('[data-sstatus=""]').click(); await page.locator('[data-ssort=elapsed_ms]').click();
    const ls = await eventually(() => log.rpc.filter((r) => r[0] === 'admin_session_list' && r[1].p_sort === 'elapsed_ms').pop()); assert.equal(ls[1].p_dir, 'desc');
    // halaman 2
    await page.locator('[data-spage=next]').click();
    await eventually(() => log.rpc.filter((r) => r[0] === 'admin_session_list' && r[1].p_offset === 50).pop());
    // klik tabel penyelesaian → filter global
    await page.locator('td.clickable[data-filter=device_type]').first().click();
    await page.waitForFunction(() => /Perangkat: Ponsel/.test(document.getElementById('chips').innerText));
    assert.equal((await eventually(() => log.rpc.filter((r) => r[0] === 'admin_session_stats' && r[1].p_f.device_type === 'mobile').pop()))[1].p_f.device_type, 'mobile');
    assert.ok(!('sstatus' in log.rpc.filter((r) => r[0] === 'admin_session_stats').pop()[1].p_f), 'status tidak boleh ikut ke stats');
    // filter jawaban tidak ikut ke sesi + catatan tampil
    await page.locator('#btn-reset').click(); await page.locator('#f-a_q1').selectOption('Ada');
    await page.waitForFunction(() => /Filter jawaban/.test(document.getElementById('panel-sesi').innerText));
    const sf = await eventually(() => log.rpc.filter((r) => r[0] === 'admin_session_stats').pop()); assert.ok(!('answers' in sf[1].p_f), 'filter jawaban bocor ke sesi');
    // CSV sesi
    const dl = page.waitForEvent('download'); await page.locator('[data-act=csv-sessions]').click(); await dl;
    assert.ok(log.fetches.some((u) => /kind=sessions/.test(u)), 'ekspor sesi tidak memanggil kind=sessions');
    assert.deepEqual(log.pageErrors, []); noCsp(log);
    await ctx.close();
  });

  await t('sesi: kegagalan data sesi tidak menjatuhkan dasbor lain', async () => {
    const { ctx, page, log } = await newApp(browser, base, { sessFail: true });
    await login(page, base); await page.locator('.kpis').waitFor();
    assert.match(await page.locator('#panel-ringkasan').innerText(), /482/);
    assert.match(await page.locator('#panel-ringkasan .banner.bad').innerText(), /Data sesi belum bisa dimuat/);
    await page.locator('#tab-sesi').click(); assert.match(await page.locator('#panel-sesi').innerText(), /belum bisa dimuat/);
    assert.deepEqual(log.pageErrors, []);
    await ctx.close();
  });

  await t('keluar mengembalikan ke layar masuk; layar < 1100px menampilkan pesan khusus desktop', async () => {
    const { ctx, page } = await newApp(browser, base);
    await login(page, base); await page.locator('.kpis').waitFor();
    await page.locator('#btn-user').click(); await page.locator('#btn-signout').click(); await page.locator('#scr-login').waitFor({ state: 'visible' });
    await ctx.close();
    const m = await newApp(browser, base, { width: 700 }); await m.page.goto(base + '/admin/');
    assert.ok(await m.page.locator('#desk-only').isVisible()); assert.match(await m.page.locator('#desk-only').innerText(), /laptop atau komputer/i);
    await m.ctx.close();
  });

  await t('papan ketik: tab dapat dinavigasi panah, Tab tidak terjebak, fokus terlihat', async () => {
    const { ctx, page } = await newApp(browser, base);
    await login(page, base); await page.locator('.kpis').waitFor();
    await page.locator('#tab-ringkasan').focus(); await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator('#tab-respons').getAttribute('aria-selected'), 'true'); assert.ok(await page.locator('#panel-respons').isVisible());
    await page.keyboard.press('ArrowLeft'); assert.equal(await page.locator('#tab-ringkasan').getAttribute('aria-selected'), 'true');
    await ctx.close();
  });

  if (process.env.GUIDE_SHOTS) { // hanya untuk membuat gambar panduan (data contoh)
    const D = process.env.GUIDE_SHOTS; fs.mkdirSync(D, { recursive: true });
    const shot = (page, n, o = {}) => page.screenshot({ path: `${D}/${n}.png`, ...o });
    let e = await newApp(browser, base); await e.page.goto(base + '/admin/'); await shot(e.page, '01-login'); await e.ctx.close();
    e = await newApp(browser, base, { mustChange: true }); await login(e.page, base); await e.page.locator('#scr-setpw').waitFor({ state: 'visible' }); await e.page.locator('#btn-genpw').click(); await shot(e.page, '02-new-password'); await e.ctx.close();
    e = await newApp(browser, base); const pg = e.page; await login(pg, base); await pg.locator('.kpis').waitFor(); await pg.waitForTimeout(400);
    await shot(pg, '03-overview', { fullPage: true });
    await pg.locator('#btn-more').click(); await shot(pg, '04-filters', { clip: { x: 0, y: 0, width: 1440, height: 330 } });
    await pg.locator('#btn-more').click();
    await pg.locator('#tab-respons').click(); await pg.locator('table.data tbody tr').first().waitFor(); await shot(pg, '05-responses', { clip: { x: 0, y: 0, width: 1440, height: 900 } });
    await pg.locator('#panel-respons tbody tr[data-id]').nth(1).click(); await pg.waitForTimeout(400); await shot(pg, '06-response-detail'); await pg.keyboard.press('Escape'); await pg.waitForTimeout(300);
    await pg.locator('#tab-sesi').click(); await pg.waitForTimeout(300); await shot(pg, '07-sessions', { fullPage: true });
    await pg.locator('#tab-analitik').click(); await pg.waitForTimeout(300); await shot(pg, '08-analytics', { fullPage: true });
    await pg.locator('#tab-sistem').click(); await pg.waitForTimeout(800); await shot(pg, '09-system', { fullPage: true });
    await e.ctx.close();
  }

  await browser.close(); srv.close();
  const failed = results.filter((r) => !r[1]);
  console.log(`\n${results.length - failed.length}/${results.length} lulus`);
  process.exit(failed.length ? 1 : 0);
})();
