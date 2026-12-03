// Uji unit API dengan database tiruan. Jalankan: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler as submitHandler, normalize } from '../../api/submit.js';
import { createHandler as stepsHandler, normalizeEvents } from '../../api/steps.js';
import { createHandler as healthHandler } from '../../api/health.js';
import { parseUA } from '../../api/_lib/ua.js';
import { dayHash, clean, sameOrigin, hashSecret } from '../../api/_lib/util.js';

const ID = '3f2b8c1e-5a47-4d0b-9c1e-0a1b2c3d4e5f';
const ENV = { HASH_SECRET: 'rahasia-uji', TEST_KEY: 'kunci-uji' };
const UA_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';

const payload = (over = {}) => ({
  id: ID, v: 1,
  answers: { q1: 'Ada', q2: 'Mudah', q3: 'Hubungi SAPA 129', q4: ['SAPA 129 (KemenPPPA)'], q5: 'Tidak' },
  meta: { entry_route: 'peran-bystander', src: 'kv2', duration_ms: 45000, screen_w: 390, screen_h: 844, dpr: 3, language: 'id-ID', tz: 'Asia/Jakarta', touch: true, step_ms: { 1: 5000, 2: 4000 } },
  ...over,
});

const mkReq = (body, headers = {}, method = 'POST') => ({
  method, body,
  headers: { host: 'ruangaman.test', origin: 'https://ruangaman.test', 'user-agent': UA_IPHONE, 'x-vercel-forwarded-for': '203.0.113.7',
    'x-vercel-ip-country': 'ID', 'x-vercel-ip-country-region': 'JK', 'content-length': '500', ...headers },
});
const mkRes = () => ({ code: null, body: null, headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(o) { this.body = o; return this; }, end() { return this; } });

/** DB tiruan: menyimpan baris per id (meniru ON CONFLICT DO NOTHING), bisa diprogram gagal. */
function fakeDb({ failures = [], rpcData = true, rpcError = null } = {}) {
  const state = { rows: new Map(), calls: 0, events: [], errors: [], upsertOpts: null, queue: [...failures] };
  const db = {
    state,
    rpc: async () => (rpcError ? { data: null, error: rpcError } : { data: rpcData, error: null }),
    from: (table) => ({
      upsert: async (row, opts) => {
        state.calls++; state.upsertOpts = opts;
        const f = state.queue.shift();
        if (f === 'throw') throw new TypeError('fetch failed');
        if (f) return { error: f };
        if (!state.rows.has(row.id)) state.rows.set(row.id, row); // dobel diabaikan
        return { error: null };
      },
      insert: async (rows) => { if (table === 'error_log') state.errors.push(rows); else state.events.push(...[].concat(rows)); return { error: null }; },
      select: () => Promise.resolve({ error: null, count: state.rows.size }),
    }),
  };
  return db;
}

const run = async (handler, req) => { const res = mkRes(); await handler(req, res); return res; };
const noSleep = async () => {};

test('kiriman valid: 200, disimpan idempoten, tanpa IP mentah', async () => {
  const db = fakeDb();
  const h = submitHandler({ env: ENV, getDb: () => db, sleep: noSleep });
  const r1 = await run(h, mkReq(payload()));
  assert.equal(r1.code, 200); assert.deepEqual(r1.body, { ok: true });
  assert.deepEqual(db.state.upsertOpts, { onConflict: 'id', ignoreDuplicates: true });
  const row = db.state.rows.get(ID);
  assert.equal(row.q1, 'Ada'); assert.equal(row.q2, 'Mudah'); assert.deepEqual(row.q4, ['SAPA 129 (KemenPPPA)']);
  assert.equal(row.device_type, 'mobile'); assert.equal(row.os, 'iOS'); assert.equal(row.browser, 'Safari');
  assert.equal(row.country, 'ID'); assert.equal(row.region, 'JK'); assert.equal(row.entry_route, 'peran-bystander'); assert.equal(row.src, 'kv2');
  assert.match(row.ip_hash, /^[0-9a-f]{32}$/);
  assert.ok(!JSON.stringify(row).includes('203.0.113.7'), 'IP mentah bocor ke baris data');
  assert.equal(row.is_test, false);
  // kirim ulang dengan id yang sama (retry/klik ganda) → tetap 200, tetap 1 baris
  const r2 = await run(h, mkReq(payload()));
  assert.equal(r2.code, 200); assert.equal(db.state.rows.size, 1);
});

test('validasi dasar: method, id, q1, origin, ukuran', async () => {
  const db = fakeDb();
  const h = submitHandler({ env: ENV, getDb: () => db, sleep: noSleep });
  assert.equal((await run(h, mkReq(payload(), {}, 'GET'))).code, 405);
  assert.equal((await run(h, mkReq(payload({ id: 'bukan-uuid' })))).code, 400);
  assert.equal((await run(h, mkReq(payload({ answers: { q4: [] } })))).code, 400);
  assert.equal((await run(h, mkReq('{rusak'))).code, 400);
  assert.equal((await run(h, mkReq(payload(), { origin: 'https://penyerang.example' }))).code, 403);
  assert.equal((await run(h, mkReq(payload(), { 'content-length': '999999' }))).code, 413);
  assert.equal(db.state.rows.size, 0);
});

test('body string (text/plain) dan tanpa header Origin tetap diterima', async () => {
  const db = fakeDb();
  const h = submitHandler({ env: ENV, getDb: () => db, sleep: noSleep });
  const req = mkReq(JSON.stringify(payload()), { origin: undefined });
  assert.equal((await run(h, req)).code, 200);
});

test('rate-limit: 429; jika RPC rate-limit error → fail-open (tetap menyimpan)', async () => {
  const limited = fakeDb({ rpcData: false });
  assert.equal((await run(submitHandler({ env: ENV, getDb: () => limited, sleep: noSleep }), mkReq(payload()))).code, 429);
  assert.equal(limited.state.rows.size, 0);
  const broken = fakeDb({ rpcError: { message: 'db down' } });
  assert.equal((await run(submitHandler({ env: ENV, getDb: () => broken, sleep: noSleep }), mkReq(payload()))).code, 200);
  assert.equal(broken.state.rows.size, 1);
});

test('gangguan sementara: retry internal 3x lalu sukses', async () => {
  const db = fakeDb({ failures: [{ code: 'PGRST002', message: 'timeout' }, 'throw'] });
  const sleeps = [];
  const h = submitHandler({ env: ENV, getDb: () => db, sleep: async (ms) => sleeps.push(ms) });
  const r = await run(h, mkReq(payload()));
  assert.equal(r.code, 200); assert.equal(db.state.calls, 3); assert.equal(db.state.rows.size, 1); assert.deepEqual(sleeps, [400, 1200]);
});

test('gagal permanen/terus-menerus: jalur darurat → 202; jika darurat juga gagal → 503 (klien akan retry)', async () => {
  const dead = [];
  const permanent = fakeDb({ failures: [{ code: '23514', message: 'check violation' }] });
  const h1 = submitHandler({ env: ENV, getDb: () => permanent, sleep: noSleep, deadLetter: async (p) => { dead.push(p); return true; } });
  const r1 = await run(h1, mkReq(payload()));
  assert.equal(r1.code, 202); assert.deepEqual(r1.body, { ok: true, queued: true });
  assert.equal(permanent.state.calls, 1, 'error permanen tidak boleh di-retry'); assert.equal(dead.length, 1); assert.equal(dead[0].id, ID);
  assert.equal(permanent.state.errors.length, 1, 'error harus tercatat di error_log');

  const down = fakeDb({ failures: ['throw', 'throw', 'throw'] });
  const h2 = submitHandler({ env: ENV, getDb: () => down, sleep: noSleep, deadLetter: async () => false });
  const r2 = await run(h2, mkReq(payload()));
  assert.equal(r2.code, 503); assert.equal(r2.body.retry, true); assert.equal(down.state.calls, 3);

  const noEnv = submitHandler({ env: {}, getDb: () => { throw new Error('missing_env'); }, sleep: noSleep, deadLetter: async () => true });
  assert.equal((await run(noEnv, mkReq(payload()))).code, 202);
});

test('normalisasi: bersihkan karakter kontrol, potong, dedup q4, flag too_fast, is_test', () => {
  const body = payload({
    answers: { q1: 'Tidak ada', q2: null, q3: '  a\u0000b‮c\n' + 'x'.repeat(5000), q4: ['A', 'A', ...Array.from({ length: 40 }, (_, i) => 'o' + i)], q5: '   ' },
    meta: { duration_ms: 1200, src: 'bad src!', referrer_host: 'L.Instagram.com', dpr: 99, screen_w: -5 },
  });
  const { row } = normalize(body, mkReq(null, { 'x-test-key': 'kunci-uji' }), ENV);
  assert.ok(!/[\u0000‮]/.test(row.q3)); assert.equal(Array.from(row.q3).length, 2000); assert.ok(row.q3.startsWith('abc\n'));
  assert.equal(row.q4.length, 20); assert.equal(row.q4.filter((x) => x === 'A').length, 1);
  assert.equal(row.q5, null); assert.equal(row.flag_reason, 'too_fast'); assert.equal(row.is_test, true);
  assert.equal(row.src, null); assert.equal(row.referrer_host, 'l.instagram.com'); assert.equal(row.dpr, null); assert.equal(row.screen_w, null);
});

test('steps: hanya corong, tanpa isi jawaban; input rusak diabaikan (204)', async () => {
  const db = fakeDb();
  const h = stepsHandler({ env: ENV, getDb: () => db });
  const good = JSON.stringify({ sid: ID, entry_route: 'beranda', ev: [{ step: 2, type: 'view', t_ms: 3000 }, { step: 99, type: 'view' }, { step: 1, type: 'hack' }, { step: 3, type: 'leave', t_ms: 1, q1: 'rahasia' }] });
  const r = await run(h, mkReq(good));
  assert.equal(r.code, 204); assert.equal(db.state.events.length, 2);
  assert.ok(!JSON.stringify(db.state.events).includes('rahasia'));
  assert.equal((await run(h, mkReq('{"sid":"x","ev":[]}'))).code, 204);
  assert.equal((await run(h, mkReq(good, { origin: 'https://x.example' }))).code, 204);
  assert.equal(normalizeEvents({ sid: ID, ev: 'x' }), null);
});

test('health: 200 bila DB sehat, 503 bila tidak, tanpa membocorkan data', async () => {
  const ok = await run(healthHandler({ getDb: () => fakeDb() }), mkReq(null, {}, 'GET'));
  assert.equal(ok.code, 200); assert.deepEqual(Object.keys(ok.body).sort(), ['db', 'ok', 'ts']);
  const bad = await run(healthHandler({ getDb: () => { throw new Error('missing_env'); } }), mkReq(null, {}, 'GET'));
  assert.equal(bad.code, 503); assert.equal(bad.body.ok, false);
});

test('user-agent: iPhone, Android+Client Hints, Windows 11, in-app, iPadOS', () => {
  assert.deepEqual(parseUA(UA_IPHONE), { device_type: 'mobile', os: 'iOS', os_ver: '17.4', browser: 'Safari', browser_ver: '17.4', device_model: null });
  const droid = parseUA('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36', { platform: 'Android', platform_version: '14.0.0', model: 'SM-A546E', mobile: true });
  assert.equal(droid.device_model, 'SM-A546E'); assert.equal(droid.os_ver, '14.0.0'); assert.equal(droid.device_type, 'mobile'); assert.equal(droid.browser, 'Chrome');
  const win = parseUA('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0', { platform: 'Windows', platform_version: '15.0.0' });
  assert.equal(win.os_ver, '11'); assert.equal(win.browser, 'Edge'); assert.equal(win.device_type, 'desktop');
  assert.equal(parseUA(UA_IPHONE.replace('Safari/604.1', 'Instagram 320.0.0.1 Safari/604.1')).browser, 'Instagram (in-app)');
  assert.equal(parseUA('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15', { touch: true }).os, 'iPadOS');
  assert.equal(parseUA('').device_type, null);
});

test('hash harian: stabil dalam sehari, berbeda antarhari, null tanpa rahasia', () => {
  const d1 = new Date('2026-12-03T01:00:00Z'), d1b = new Date('2026-12-03T23:00:00Z'), d2 = new Date('2026-12-04T01:00:00Z');
  assert.equal(dayHash('s', '1.2.3.4', d1), dayHash('s', '1.2.3.4', d1b));
  assert.notEqual(dayHash('s', '1.2.3.4', d1), dayHash('s', '1.2.3.4', d2));
  assert.notEqual(dayHash('s', '1.2.3.4', d1), dayHash('s', '1.2.3.5', d1));
  assert.equal(hashSecret({ HASH_SECRET: 'x' }), 'x');
  const derived = hashSecret({ SUPABASE_SECRET_KEY: 'kunci-supabase' });
  assert.match(derived, /^[0-9a-f]{64}$/); assert.notEqual(derived, 'kunci-supabase'); assert.equal(hashSecret({}), '');
  assert.equal(dayHash('', '1.2.3.4', d1), null); assert.equal(clean('   ', 5), null);
  assert.equal(sameOrigin({ headers: { origin: 'https://a.test', host: 'a.test' } }), true);
  assert.equal(sameOrigin({ headers: { origin: 'null', host: 'a.test' } }), true, 'Origin: null tidak boleh menolak responden asli');
  assert.equal(sameOrigin({ headers: { origin: 'https://b.test', host: 'a.test' } }), false);
  assert.equal(sameOrigin({ headers: { origin: 'https://b.test', host: 'a.test' } }, 'https://b.test'), true);
});
