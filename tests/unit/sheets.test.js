// Uji Google Sheets: sinkron, Apps Script (kode asli dijalankan di sandbox), CSV, otorisasi, ekspor, rekonsiliasi.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { syncPending } from '../../api/_lib/sync.js';
import { SHEET_COLUMNS, toSheetRow } from '../../api/_lib/sheet.js';
import { safeCell, toCsv } from '../../api/_lib/csv.js';
import { requireStaff } from '../../api/_lib/auth.js';
import { createHandler as syncHandler } from '../../api/sync-sheets.js';
import { createHandler as exportHandler } from '../../api/admin-export.js';
import { createHandler as adminSheets } from '../../api/admin-sheets.js';
import { makeDb, mkToken, mkRes, mkReq, subRow, ADMINS, CFG_MFA } from './helpers.js';

const ENV = { SHEETS_WEBHOOK_URL: 'https://script.example/exec', SHEETS_TOKEN: 'tok' };
const seedPending = (n, db) => {
  for (let i = 1; i <= n; i++) { const r = subRow(i); db.tables.submissions.push(r); db.tables.sheet_outbox.push({ submission_id: r.id, attempts: 0, done_at: null, next_attempt_at: '2026-01-01T00:00:00Z', created_at: r.created_at }); }
};
const okFetch = (log) => async (url, init) => { const b = JSON.parse(init.body); log.push(b); return { ok: true, json: async () => ({ ok: true, appended: (b.rows || []).length }) }; };

// ─────────────────────────── sinkron ───────────────────────────
test('sinkron: tidak terkonfigurasi → dilewati tanpa error', async () => {
  const db = makeDb();
  assert.deepEqual(await syncPending({ db, env: {} }), { skipped: 'not_configured' });
});

test('sinkron sukses: baris terkirim, outbox & sheet_synced_at terisi, tanpa hash/ua, lease dilepas', async () => {
  const db = makeDb(); seedPending(3, db);
  const log = [];
  const r = await syncPending({ db, env: ENV, fetchImpl: okFetch(log), now: () => new Date('2026-12-03T10:00:00Z') });
  assert.deepEqual(r, { sent: 3, failed: 0 });
  assert.equal(log.length, 1); assert.equal(log[0].mode, 'append'); assert.deepEqual(log[0].columns, SHEET_COLUMNS); assert.equal(log[0].token, 'tok');
  assert.ok(!JSON.stringify(log[0]).match(/SECRETHASH|SECRETUA|SECRET-UA/), 'hash/UA mentah bocor ke Sheets');
  assert.ok(db.tables.sheet_outbox.every((o) => o.done_at)); assert.ok(db.tables.submissions.every((s) => s.sheet_synced_at));
  assert.deepEqual(db.calls.rpc.map((c) => c[0]), ['sheet_sync_claim', 'sheet_sync_release']);
});

test('sinkron gagal (Apps Script error / jaringan putus): data TIDAK hilang, backoff, lalu berhasil saat pulih', async () => {
  const db = makeDb(); seedPending(2, db);
  let t = new Date('2026-12-03T10:00:00Z');
  const now = () => t;
  const bad = async () => ({ ok: true, json: async () => ({ ok: false, error: 'quota' }) });
  const r1 = await syncPending({ db, env: ENV, fetchImpl: bad, now });
  assert.equal(r1.failed, 2); assert.equal(r1.error, 'quota');
  assert.ok(db.tables.sheet_outbox.every((o) => !o.done_at && o.attempts === 1 && o.last_error === 'quota' && o.next_attempt_at > t.toISOString()));
  // langsung dicoba lagi → belum waktunya (backoff), tidak ada yang terkirim
  const log = [];
  assert.deepEqual(await syncPending({ db, env: ENV, fetchImpl: okFetch(log), now }), { sent: 0, failed: 0 });
  assert.equal(log.length, 0);
  // jaringan putus (fetch melempar)
  t = new Date(t.getTime() + 3600e3);
  const boom = async () => { throw new TypeError('fetch failed'); };
  assert.equal((await syncPending({ db, env: ENV, fetchImpl: boom, now })).failed, 2);
  // pulih
  t = new Date(t.getTime() + 3 * 3600e3);
  assert.equal((await syncPending({ db, env: ENV, fetchImpl: okFetch(log), now })).sent, 2);
  assert.ok(db.tables.sheet_outbox.every((o) => o.done_at));
});

test('sinkron: sibuk/dibatasi → dilewati; 250 baris → 3 batch', async () => {
  const busy = makeDb({}, { rpc: { sheet_sync_claim: () => false } });
  const log = [];
  assert.deepEqual(await syncPending({ db: busy, env: ENV, fetchImpl: okFetch(log) }), { skipped: 'busy_or_throttled' });
  assert.equal(log.length, 0);
  const big = makeDb(); seedPending(250, big);
  assert.equal((await syncPending({ db: big, env: ENV, fetchImpl: okFetch(log), now: () => new Date('2026-12-03T10:00:00Z') })).sent, 250);
  assert.deepEqual(log.map((b) => b.rows.length), [100, 100, 50]);
});

test('/api/sync-sheets: tanpa login hanya {ok:true} dan dibatasi 30 dtk; admin melihat rincian', async () => {
  const users = {};
  const db = makeDb({ admin_users: ADMINS, app_config: CFG_MFA }, { users }); seedPending(2, db);
  const h = syncHandler({ env: ENV, getDb: () => db, fetchImpl: okFetch([]) });
  const anon = mkRes(); await h(mkReq('GET'), anon);
  assert.deepEqual(anon.body, { ok: true });
  assert.equal(db.calls.rpc[0][1].p_min_gap_seconds, 30, 'pemicu publik harus dibatasi frekuensinya');
  const adm = mkRes(); await h(mkReq('GET', { authorization: 'Bearer ' + mkToken(users, 'admin@x.id') }), adm);
  assert.equal(adm.body.ok, true); assert.equal(db.calls.rpc.find((c) => c[0] === 'sheet_sync_claim' && c[1].p_min_gap_seconds === 0) !== undefined, true);
  const bad = mkRes(); await h(mkReq('DELETE'), bad); assert.equal(bad.code, 405);
});

// ─────────────────────────── Apps Script (kode asli) ───────────────────────────
function loadAppsScript(token = 'rahasia') {
  const store = new Map(); // nama → {rows: [][], fmt: Set<"r,c">}
  const mkSheet = (name) => {
    const s = { name, rows: [], fmt: new Set(), frozen: 0, maxR: 1000, maxC: 26 }; // ukuran default sheet baru di Google Sheets
    const api = {
      getLastRow: () => s.rows.length,
      getLastColumn: () => s.rows.reduce((m, r) => Math.max(m, r.length), 0),
      setFrozenRows: (n) => { s.frozen = n; },
      getMaxRows: () => s.maxR, getMaxColumns: () => s.maxC,
      insertRowsAfter: (_p, n) => { s.maxR += n; }, insertColumnsAfter: (_p, n) => { s.maxC += n; },
      getRange: (r, c, nr = 1, nc = 1) => (r < 1 || c < 1 || r - 1 + nr > s.maxR || c - 1 + nc > s.maxC
        ? (() => { throw new Error('The coordinates of the range are outside the dimensions of the sheet.'); })()
        : {
        getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => (s.rows[r - 1 + i]?.[c - 1 + j] ?? ''))),
        setValues: (v) => { v.forEach((row, i) => row.forEach((val, j) => { (s.rows[r - 1 + i] ||= [])[c - 1 + j] = val; })); },
        setNumberFormat: (f) => { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) f === '@' ? s.fmt.add(`${r + i},${c + j}`) : s.fmt.delete(`${r + i},${c + j}`); },
      }),
    };
    s.api = api; return s;
  };
  const ss = { getSheetByName: (n) => store.get(n)?.api || null, insertSheet: (n) => { const s = mkSheet(n); store.set(n, s); return s.api; } };
  const ctx = {
    SpreadsheetApp: { getActive: () => ss },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k === 'TOKEN' ? token : null) }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (t) => ({ t, setMimeType() { return this; }, getContent() { return this.t; } }) },
    JSON, Date, Object, Array, String, Math,
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(new URL('../../apps-script/Code.gs', import.meta.url), 'utf8'), ctx);
  const post = (body) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).getContent());
  return { post, store, ctx };
}

test('Apps Script: token salah/kosong ditolak, tidak membuat sheet', () => {
  const { post, store } = loadAppsScript();
  assert.deepEqual(post({ token: 'salah', mode: 'append', columns: ['id'], rows: [['1']] }), { ok: false, error: 'unauthorized' });
  assert.deepEqual(post({ mode: 'ids' }), { ok: false, error: 'unauthorized' });
  assert.equal(store.size, 0);
  const noProp = loadAppsScript('');
  assert.equal(noProp.post({ token: '', mode: 'ids' }).ok, false);
});

test('Apps Script: append idempoten, header dibuat, semua sel berformat TEKS (anti-rumus)', () => {
  const { post, store } = loadAppsScript();
  const cols = ['id', 'created_at', 'q3'];
  const rows = [['id-1', '2026-12-03', '=HYPERLINK("http://jahat","klik")'], ['id-2', '2026-12-03', '+1 2 3']];
  assert.deepEqual(post({ token: 'rahasia', mode: 'append', columns: cols, rows }), { ok: true, appended: 2, duplicates: 0 });
  const s = store.get('submissions');
  assert.deepEqual(s.rows[0], cols); assert.equal(s.rows[1][2], '=HYPERLINK("http://jahat","klik")');
  for (const [r, c] of [[2, 1], [2, 3], [3, 3]]) assert.ok(s.fmt.has(`${r},${c}`), `sel ${r},${c} harus berformat teks`);
  assert.deepEqual(post({ token: 'rahasia', mode: 'append', columns: cols, rows }), { ok: true, appended: 0, duplicates: 2 });
  assert.equal(s.rows.length, 3);
});

test('Apps Script: kolom baru ditambah di kanan tanpa menggeser data lama; urutan kolom selain id bebas', () => {
  const { post, store } = loadAppsScript();
  post({ token: 'rahasia', mode: 'append', columns: ['id', 'q1'], rows: [['a', 'Ada']] });
  post({ token: 'rahasia', mode: 'append', columns: ['id', 'q1', 'region'], rows: [['b', 'Tidak', 'JK']] });
  const s = store.get('submissions');
  assert.deepEqual(s.rows[0], ['id', 'q1', 'region']);
  assert.deepEqual(s.rows[1], ['a', 'Ada']); assert.deepEqual(s.rows[2], ['b', 'Tidak', 'JK']);
  post({ token: 'rahasia', mode: 'append', columns: ['id', 'region', 'q1'], rows: [['c', 'BT', 'Ada']] });
  assert.deepEqual(s.rows[3], ['c', 'Ada', 'BT']);
  // kontrak: kolom pertama HARUS id (permintaan lain ditolak, tidak merusak sheet)
  assert.deepEqual(post({ token: 'rahasia', mode: 'append', columns: ['region', 'id'], rows: [['BT', 'd']] }), { ok: false, error: 'bad_request' });
  assert.equal(s.rows.length, 4);
});

test('Apps Script: 33 kolom & >1000 baris melewati ukuran default sheet (1000×26) tanpa error', () => {
  const { post, store } = loadAppsScript();
  const cols = SHEET_COLUMNS; // 33 kolom > 26
  assert.ok(cols.length > 26);
  const mk = (a, b) => Array.from({ length: b - a }, (_, i) => [`id-${a + i}`, ...cols.slice(1).map((c) => c + (a + i))]);
  assert.equal(post({ token: 'rahasia', mode: 'append', columns: cols, rows: mk(0, 100) }).appended, 100);
  const r2 = post({ token: 'rahasia', mode: 'append', columns: cols, rows: mk(100, 1100) });
  assert.deepEqual(r2, { ok: true, appended: 1000, duplicates: 0 }, JSON.stringify(r2));
  const s = store.get('submissions');
  assert.equal(s.rows.length, 1101); assert.equal(s.rows[1100][0], 'id-1099'); assert.equal(s.rows[0].length, cols.length);
  assert.equal(post({ token: 'rahasia', mode: 'ids' }).ids.length, 1100);
});

test('Apps Script: dead_letter disimpan & dedupe, ids & dead_letters untuk rekonsiliasi', () => {
  const { post } = loadAppsScript();
  assert.deepEqual(post({ token: 'rahasia', mode: 'dead_letter', payload: { id: 'x1', q1: 'Ada' }, received_at: '2026-12-03T00:00:00Z' }), { ok: true, stored: true });
  assert.deepEqual(post({ token: 'rahasia', mode: 'dead_letter', payload: { id: 'x1', q1: 'Ada' } }), { ok: true, duplicate: true });
  assert.equal(post({ token: 'rahasia', mode: 'dead_letter', payload: { q1: 'tanpa id' } }).ok, false);
  post({ token: 'rahasia', mode: 'append', columns: ['id'], rows: [['s1'], ['s2']] });
  assert.deepEqual(post({ token: 'rahasia', mode: 'ids' }), { ok: true, ids: ['s1', 's2'], dead_letter: 1 });
  assert.deepEqual(post({ token: 'rahasia', mode: 'dead_letters' }), { ok: true, items: [{ id: 'x1', q1: 'Ada' }] });
  assert.equal(post({ token: 'rahasia', mode: 'aneh' }).error, 'mode');
});

// ─────────────────────────── CSV ───────────────────────────
test('CSV: kutip, netralkan formula-injection, BOM, titik-koma', () => {
  assert.equal(safeCell('=1+1'), `"'=1+1"`); assert.equal(safeCell('-2'), `"'-2"`); assert.equal(safeCell('@x'), `"'@x"`);
  assert.equal(safeCell('a "b"\nc'), '"a ""b""\nc"'); assert.equal(safeCell(null), ''); assert.equal(safeCell(true), '"TRUE"'); assert.equal(safeCell(['A', 'B']), '"A | B"');
  const csv = toCsv(['a', 'b'], [{ a: 'x', b: '=cmd' }], ';');
  assert.ok(csv.startsWith('﻿"a";"b"\r\n')); assert.ok(csv.includes(`"x";"'=cmd"`));
  assert.deepEqual(toSheetRow({ id: 'i', q4: ['A', 'B'], touch: true, q2: null }).slice(0, 8), ['i', '', '', '', '', '', 'A | B', '']);
});

// ─────────────────────────── otorisasi admin ───────────────────────────
test('otorisasi: token palsu, non-admin, tanpa MFA, viewer vs admin, require_mfa=false', async () => {
  const users = {};
  const db = makeDb({ admin_users: [...ADMINS], app_config: [...CFG_MFA] }, { users });
  const req = (t) => mkReq('GET', t ? { authorization: 'Bearer ' + t } : {});
  assert.equal(await requireStaff(req(null), db), null);
  assert.equal(await requireStaff(req('sampah'), db), null);
  assert.equal(await requireStaff(req(mkToken(users, 'orang@lain.id')), db), null, 'bukan admin terdaftar');
  assert.equal(await requireStaff(req(mkToken(users, 'admin@x.id', 'aal1')), db), null, 'tanpa MFA harus ditolak');
  assert.deepEqual(await requireStaff(req(mkToken(users, 'Admin@X.id')), db), { email: 'admin@x.id', role: 'admin' });
  const viewer = mkToken(users, 'view@x.id');
  assert.equal((await requireStaff(req(viewer), db)).role, 'viewer');
  assert.equal(await requireStaff(req(viewer), db, { needAdmin: true }), null);
  db.tables.app_config[0].value = false;
  assert.equal((await requireStaff(req(mkToken(users, 'admin@x.id', 'aal1')), db)).role, 'admin');
});

// ─────────────────────────── ekspor CSV ───────────────────────────
test('ekspor CSV: wajib admin, tanpa hash/UA, 1.500 baris (paging), filter tanggal WIB, tes/terhapus dikecualikan, tercatat di audit', async () => {
  const users = {};
  // tiruan sederhana admin_list_core (semantik filter sebenarnya diuji di SQL): urut created_at, id, halaman offset/limit
  const core = ({ p_f, p_limit, p_offset }) => {
    const rows = db.tables.submissions
      .filter((s) => (p_f.include_deleted || !s.deleted_at) && (p_f.include_test || !s.is_test) && (!p_f.from || s.created_at >= p_f.from) && (!p_f.to || s.created_at < p_f.to) && (!p_f.device_type || s.device_type === p_f.device_type))
      .sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id < b.id ? -1 : 1));
    return { total: rows.length, rows: rows.slice(p_offset, p_offset + p_limit) };
  };
  const db = makeDb({ admin_users: ADMINS, app_config: CFG_MFA }, { users, rpc: { admin_list_core: (a) => core(a) } });
  for (let i = 1; i <= 1500; i++) db.tables.submissions.push(subRow(i));
  db.tables.submissions.push(subRow(1501, { is_test: true }), subRow(1502, { deleted_at: '2026-12-03T05:00:00Z' }), subRow(1503, { q3: '=SUM(A1)' }));
  const h = exportHandler({ getDb: () => db, now: () => new Date('2026-12-03T10:05:00Z') });
  const anon = mkRes(); await h(mkReq('GET', {}, { query: {} }), anon); assert.equal(anon.code, 401);
  const auth = { authorization: 'Bearer ' + mkToken(users, 'view@x.id') };
  const res = mkRes(); await h(mkReq('GET', auth, { query: { sep: 'semicolon' } }), res);
  assert.equal(res.code, 200); assert.equal(res.headers['X-Row-Count'], '1501'); // 1500 + 1503 (tes & terhapus tidak ikut)
  assert.match(res.headers['Content-Disposition'], /ruangaman-survei-202612031005\.csv/);
  assert.ok(!/SECRETHASH|SECRETUA|SECRET-UA/.test(res.body), 'hash/UA bocor ke CSV');
  assert.ok(res.body.includes(`"'=SUM(A1)"`), 'formula-injection tidak dinetralkan');
  assert.equal(res.body.split('\r\n').length - 1, 1502); // header + 1501 baris
  assert.ok(res.body.startsWith('﻿"id";"created_at"'));
  assert.deepEqual(db.tables.audit_log.map((a) => [a.actor_email, a.action, a.meta.rows]), [['view@x.id', 'export_csv', 1501]]);
  // filter WIB: 2026-12-03 00:00 UTC = 07:00 WIB tgl 3 → from=2026-12-04 (WIB) tidak ada baris
  const none = mkRes(); await h(mkReq('GET', auth, { query: { from: '2026-12-04' } }), none); assert.equal(none.headers['X-Row-Count'], '0');
  // filter JSON (f): kunci asing dibuang, JSON rusak → 400, filter tercatat di audit
  const bad = mkRes(); await h(mkReq('GET', auth, { query: { f: '{oops' } }), bad); assert.equal(bad.code, 400);
  const fj = mkRes(); await h(mkReq('GET', auth, { query: { f: JSON.stringify({ include_test: true, evil: 'x', ';drop': 1 }) } }), fj); assert.equal(fj.headers['X-Row-Count'], '1502');
  const lastRpc = db.calls.rpc.filter((c) => c[0] === 'admin_list_core').pop();
  assert.deepEqual(Object.keys(lastRpc[1].p_f), ['include_test']);
  const incl = mkRes(); await h(mkReq('GET', auth, { query: { include_test: '1', include_deleted: '1' } }), incl); assert.equal(incl.headers['X-Row-Count'], '1503');
});

// ─────────────────────────── rekonsiliasi & impor dead-letter ───────────────────────────
test('admin-sheets: status mendeteksi baris yang belum ada di Sheet; sinkron sekarang; viewer tidak boleh impor', async () => {
  const users = {};
  const db = makeDb({ admin_users: ADMINS, app_config: CFG_MFA }, { users }); seedPending(3, db);
  const sheetIds = [db.tables.submissions[0].id, db.tables.submissions[1].id];
  const fetchImpl = async (u, init) => { const b = JSON.parse(init.body); return { ok: true, json: async () => (b.mode === 'ids' ? { ok: true, ids: sheetIds, dead_letter: 2 } : { ok: true }) }; };
  const h = adminSheets({ env: ENV, getDb: () => db, fetchImpl });
  const admin = { authorization: 'Bearer ' + mkToken(users, 'admin@x.id') };
  const st = mkRes(); await h(mkReq('POST', admin, { body: { action: 'status' } }), st);
  assert.equal(st.body.db_total, 3); assert.equal(st.body.outbox_pending, 3);
  assert.deepEqual(st.body.sheet, { reachable: true, rows: 2, dead_letter_rows: 2, missing_in_sheet: 1, extra_in_sheet: 0, in_sync: false });
  const sy = mkRes(); await h(mkReq('POST', admin, { body: { action: 'sync' } }), sy); assert.equal(sy.body.sent, 3);
  const viewer = { authorization: 'Bearer ' + mkToken(users, 'view@x.id') };
  const imp = mkRes(); await h(mkReq('POST', viewer, { body: { action: 'import_dead_letter' } }), imp); assert.equal(imp.code, 401);
  const noauth = mkRes(); await h(mkReq('POST', {}, { body: { action: 'status' } }), noauth); assert.equal(noauth.code, 401);
});

test('admin-sheets: impor dead-letter hanya yang baru & valid, field asing dibuang, tercatat di audit', async () => {
  const users = {};
  const db = makeDb({ admin_users: ADMINS, app_config: CFG_MFA }, { users });
  const existing = subRow(1); db.tables.submissions.push(existing);
  const newId = '99999999-0000-4000-8000-000000000000';
  const items = [
    { id: existing.id, q1: 'Ada' },
    { id: newId, q1: 'Tidak ada', q4: ['A'], country: 'ID', is_admin: true, deleted_at: 'x', sheet_synced_at: 'x' },
    { id: 'bukan-uuid', q1: 'Ada' },
    { id: '88888888-0000-4000-8000-000000000000' },
  ];
  const fetchImpl = async () => ({ ok: true, json: async () => ({ ok: true, items }) });
  const h = adminSheets({ env: ENV, getDb: () => db, fetchImpl });
  const res = mkRes(); await h(mkReq('POST', { authorization: 'Bearer ' + mkToken(users, 'admin@x.id') }, { body: { action: 'import_dead_letter' } }), res);
  assert.deepEqual(res.body, { ok: true, imported: 1, skipped: 1, invalid: 2 });
  const added = db.tables.submissions.find((s) => s.id === newId);
  assert.equal(added.q1, 'Tidak ada'); assert.equal(added.flag_reason, 'imported_from_dead_letter');
  assert.ok(!('is_admin' in added) && !('deleted_at' in added) && !('sheet_synced_at' in added), 'field di luar whitelist ikut masuk');
  assert.equal(db.tables.audit_log[0].action, 'import_dead_letter');
});
