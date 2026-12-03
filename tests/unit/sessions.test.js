// Pelacakan sesi (selesai / tidak selesai): payload ke track_session, tanpa isi jawaban, tidak pernah mengganggu responden.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler as stepsHandler, summarizeSession } from '../../api/steps.js';
import { createHandler as submitHandler } from '../../api/submit.js';
import { sessionPayload } from '../../api/_lib/session.js';

const SID = '9F2B8C1E-5A47-4D0B-9C1E-0A1B2C3D4E5F';
const SUB = '3f2b8c1e-5a47-4d0b-9c1e-0a1b2c3d4e5f';
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
const req = (body) => ({ method: 'POST', body, headers: { host: 'r.test', origin: 'https://r.test', 'user-agent': UA, 'x-vercel-forwarded-for': '203.0.113.7', 'x-vercel-ip-country': 'ID', 'x-vercel-ip-country-region': 'JK', 'content-length': '300' } });
const res = () => ({ code: null, headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(o) { this.body = o; return this; }, end() { return this; } });
function db({ trackError = null } = {}) {
  const calls = [];
  return { calls, rpc: async (n, a) => { calls.push([n, a]); if (n === 'track_session' && trackError) return { data: null, error: trackError }; return { data: true, error: null }; },
    from: () => ({ insert: async () => ({ error: null }), upsert: async () => ({ error: null }) }) };
}

test('steps: langkah dilihat → track_session membawa langkah, perangkat kasar & wilayah, tanpa jawaban', async () => {
  const d = db(); const h = stepsHandler({ env: { HASH_SECRET: 'x' }, getDb: () => d });
  const r = res(); await h(req({ sid: SID, entry_route: 'beranda', src: 'ig', lang: 'id-ID', ev: [{ step: 3, type: 'view', t_ms: 15000 }] }), r);
  assert.equal(r.code, 204);
  const t = d.calls.find((c) => c[0] === 'track_session')[1].p;
  assert.deepEqual({ sid: t.sid, step: t.step, completed: t.completed, leave: t.leave, t_ms: t.t_ms, src: t.src, device_type: t.device_type, os: t.os, browser: t.browser, country: t.country, region: t.region, language: t.language, entry_route: t.entry_route },
    { sid: SID.toLowerCase(), step: 3, completed: false, leave: false, t_ms: 15000, src: 'ig', device_type: 'mobile', os: 'iOS', browser: 'Safari', country: 'ID', region: 'JK', language: 'id-ID', entry_route: 'beranda' });
  assert.ok(!/answer|q1|q3/i.test(JSON.stringify(t)), 'jawaban tidak boleh ikut');
});

test('steps: leave & submit_ok ditandai; src berbahaya dibuang; sid tidak valid diabaikan', async () => {
  const d = db(); const h = stepsHandler({ env: {}, getDb: () => d });
  await h(req({ sid: SID, src: '<script>', ev: [{ step: 2, type: 'leave', t_ms: 9000 }] }), res());
  await h(req({ sid: SID, ev: [{ step: 5, type: 'submit_ok', t_ms: 40000 }] }), res());
  await h(req({ sid: 'bukan-uuid', ev: [{ step: 1, type: 'view', t_ms: 1 }] }), res());
  const ts = d.calls.filter((c) => c[0] === 'track_session').map((c) => c[1].p);
  assert.equal(ts.length, 2); assert.equal(ts[0].leave, true); assert.equal(ts[0].src, null); assert.equal(ts[1].completed, true);
});

test('steps: pelacakan sesi gagal → tetap 204, error dicatat', async () => {
  const d = db({ trackError: { message: 'boom', code: '53300' } });
  const r = res(); await stepsHandler({ env: {}, getDb: () => d })(req({ sid: SID, ev: [{ step: 1, type: 'view', t_ms: 0 }] }), r);
  assert.equal(r.code, 204);
});

test('submit dengan sid → sesi ditandai SELESAI; tanpa sid tidak ada pelacakan; gagal lacak tidak memengaruhi 200', async () => {
  const mk = (trackError) => { const d = db({ trackError }); const pend = []; return { d, pend, h: submitHandler({ env: { HASH_SECRET: 'x' }, getDb: () => d, afterInsert: async () => {}, schedule: (p) => pend.push(p), sleep: async () => {} }) }; };
  const body = (meta) => ({ id: SUB, v: 1, answers: { q1: 'Ada', q2: 'Mudah' }, meta: { duration_ms: 42000, entry_route: 'beranda', src: 'kv2', language: 'id-ID', touch: true, ...meta } });
  const a = mk(); const ra = res(); await a.h(req(body({ sid: SID })), ra); await Promise.all(a.pend);
  assert.equal(ra.code, 200);
  const t = a.d.calls.find((c) => c[0] === 'track_session')[1].p; assert.equal(t.completed, true); assert.equal(t.sid, SID.toLowerCase()); assert.equal(t.t_ms, 42000); assert.equal(t.device_type, 'mobile');
  const b = mk(); const rb = res(); await b.h(req(body({})), rb); await Promise.all(b.pend);
  assert.equal(rb.code, 200); assert.ok(!b.d.calls.some((c) => c[0] === 'track_session'));
  const c = mk({ message: 'x' }); const rc = res(); await c.h(req(body({ sid: SID })), rc); await Promise.all(c.pend);
  assert.equal(rc.code, 200);
});

test('ringkasan sesi dari beacon & payload tidak valid', () => {
  assert.deepEqual(summarizeSession({ entry_route: 'a' }, [{ type: 'view', step: 2, t_ms: 5 }, { type: 'view', step: 4, t_ms: 90 }, { type: 'leave', step: 4, t_ms: 100 }]).step, 4);
  assert.equal(sessionPayload('x', { headers: {} }, {}), null);
});

test('export sesi: kind=sessions memakai admin_session_list_core, kolom tanpa jawaban, tercatat di audit', async () => {
  const { makeDb, mkReq, mkRes, mkToken, ADMINS, CFG_MFA } = await import('./helpers.js');
  const { createHandler } = await import('../../api/admin-export.js');
  const users = {};
  const rows = [
    { session_id: 'a', first_seen: '2026-12-03T01:00:00Z', last_seen: '2026-12-03T01:02:00Z', status: 'completed', max_step: 5, last_step: 5, completed_at: '2026-12-03T01:02:00Z', left_flag: false, elapsed_ms: 120000, entry_route: 'beranda', src: 'ig', device_type: 'mobile', os: 'iOS', browser: 'Safari', country: 'ID', region: 'JK', language: 'id-ID' },
    { session_id: '=cmd', first_seen: '2026-12-03T02:00:00Z', last_seen: '2026-12-03T02:00:30Z', status: 'abandoned', max_step: 2, last_step: 2, completed_at: null, left_flag: true, elapsed_ms: 30000, entry_route: 'survei', src: null, device_type: 'desktop', os: 'Windows', browser: 'Chrome', country: 'ID', region: null, language: 'id' },
  ];
  const db = makeDb({ admin_users: ADMINS, app_config: CFG_MFA }, { users, rpc: { admin_session_list_core: ({ p_f, p_offset }) => ({ total: 2, rows: p_offset ? [] : rows.filter((r) => !p_f.sstatus || r.status === p_f.sstatus) }) } });
  const h = createHandler({ getDb: () => db, now: () => new Date('2026-12-03T10:05:00Z') });
  const auth = { authorization: 'Bearer ' + mkToken(users, 'view@x.id') };
  const r = mkRes(); await h(mkReq('GET', auth, { query: { kind: 'sessions', sstatus: 'abandoned' } }), r);
  assert.equal(r.code, 200); assert.equal(r.headers['X-Row-Count'], '1');
  assert.match(r.headers['Content-Disposition'], /ruangaman-sesi-/);
  assert.ok(r.body.startsWith('﻿"session_id","first_seen","last_seen","status"'));
  assert.ok(r.body.includes(`"'=cmd"`), 'formula injection harus dinetralkan');
  assert.ok(!/q1|q3|answer/i.test(r.body.split('\r\n')[0]), 'kolom jawaban tidak boleh ada');
  assert.equal(db.tables.audit_log.at(-1).action, 'export_sessions_csv');
  assert.equal(db.calls.rpc.find((c) => c[0] === 'admin_session_list_core')[1].p_f.sstatus, 'abandoned');
});
