// Uji pertanyaan dinamis + UTM (lapisan server).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler as submitHandler, normalize } from '../../api/submit.js';
import { createHandler as configHandler } from '../../api/survey-config.js';
import { normalizeAnswers, isVisible, legacyColumns, V1_DEFINITION, clearSurveyCache } from '../../api/_lib/survey.js';
import { cleanUtm } from '../../api/_lib/util.js';
import { sanitizeFilters } from '../../api/_lib/filters.js';
import { sheetColumns, toSheetRow } from '../../api/_lib/sheet.js';
import { sessionPayload } from '../../api/_lib/session.js';
import { normalizeEvents } from '../../api/steps.js';

const ID = '3f2b8c1e-5a47-4d0b-9c1e-0a1b2c3d4e5f';
const SID = '4f2b8c1e-5a47-4d0b-9c1e-0a1b2c3d4e5f';
const ENV = { HASH_SECRET: 'x' };
const req = (body) => ({ method: 'POST', body, headers: { host: 'a.test', 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) Mobile/15E148 Safari/604.1', 'x-vercel-forwarded-for': '1.2.3.4' } });
const res = () => ({ code: null, body: null, headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(o) { this.body = o; return this; }, end() { return this; } });

const V2 = { questions: [
  { key: 'usia', type: 'single', required: true, text: 'Usia?', options: [{ value: '<20', label: '<20' }, { value: '20+', label: '20+' }] },
  { key: 'alasan', type: 'text', required: false, maxLength: 50, text: 'Alasan?' },
  { key: 'media', type: 'multi', required: true, text: 'Media?', options: [{ value: 'IG', label: 'IG' }, { value: 'TT', label: 'TT' }] },
] };

function dbWithVersions(versions) {
  const rows = new Map();
  return {
    rows,
    rpc: async () => ({ data: true, error: null }),
    from: (t) => {
      if (t === 'survey_versions') {
        let f = () => true;
        const q = { select: () => q, eq: (c, v) => { f = (r) => r[c] === v; return q; }, order: () => q, limit: async () => ({ data: versions.filter(f), error: null }), then: (a, b) => Promise.resolve({ data: versions.filter(f), error: null }).then(a, b) };
        return q;
      }
      return { upsert: async (row) => { rows.set(row.id, row); return { error: null }; }, insert: async () => ({ error: null }) };
    },
  };
}

test('normalizeAnswers: per jenis, flag wajib, kunci asing tetap tersimpan', () => {
  const { answers, flags } = normalizeAnswers(V2, { usia: '20+', alasan: 'x'.repeat(200), media: ['IG', 'IG', ''], bebas: 'hai', 'BAD KEY': 'z' });
  assert.equal(answers.usia, '20+'); assert.equal(answers.alasan.length, 50); assert.deepEqual(answers.media, ['IG']); assert.equal(answers.bebas, 'hai');
  assert.ok(!('BAD KEY' in answers)); assert.deepEqual(flags, []);
  assert.deepEqual(normalizeAnswers(V2, { usia: '20+' }).flags, ['missing_required:media']);
});

test('showIf: eq / in / ne; pertanyaan tersembunyi tidak diwajibkan', () => {
  const q2 = V1_DEFINITION.questions[1];
  assert.equal(isVisible(q2, { q1: 'Ada' }), true); assert.equal(isVisible(q2, { q1: 'Tidak ada' }), false);
  assert.equal(isVisible({ showIf: { q: 'a', in: ['x', 'y'] } }, { a: 'y' }), true);
  assert.equal(isVisible({ showIf: { q: 'a', ne: 'x' } }, { a: 'y' }), true);
  assert.equal(isVisible({ showIf: { q: 'a', ne: 'x' } }, {}), false);
  assert.deepEqual(normalizeAnswers(V1_DEFINITION, { q1: 'Tidak ada', q4: ['A'] }).flags, []);
});

test('v1 (klien lama): answers + kolom lama q1..q5 terisi (dual-write)', () => {
  const body = { id: ID, v: 1, answers: { q1: 'Ada', q2: 'Mudah', q3: 'tulis', q4: ['A', 'B'], q5: 'Tidak' }, meta: { utm_source: 'Instagram', utm_medium: 'CPC', utm_campaign: 'Camp_1', click_id_type: 'fbclid', fbclid: 'JANGAN-SIMPAN' } };
  const { row } = normalize(body, req(body), ENV);
  assert.equal(row.survey_version, 1); assert.deepEqual(row.answers, body.answers);
  assert.equal(row.q1, 'Ada'); assert.deepEqual(row.q4, ['A', 'B']); assert.equal(row.q3, 'tulis');
  assert.equal(row.utm_source, 'instagram'); assert.equal(row.utm_medium, 'cpc'); assert.equal(row.utm_campaign, 'Camp_1'); assert.equal(row.click_id_type, 'fbclid');
  assert.ok(!JSON.stringify(row).includes('JANGAN-SIMPAN'));
});

test('submit v2: memakai definisi versi 2, tidak butuh q1; kolom lama kosong', async () => {
  const db = dbWithVersions([{ version: 1, definition: V1_DEFINITION, status: 'archived' }, { version: 2, definition: V2, status: 'live' }]);
  clearSurveyCache();
  const h = submitHandler({ env: ENV, getDb: () => db, sleep: async () => {}, afterInsert: async () => {}, schedule: () => {} });
  const r = res(); await h(req({ id: ID, v: 1, sv: 2, answers: { usia: '<20', media: ['TT'] }, meta: { sid: SID } }), r);
  assert.equal(r.code, 200);
  const row = db.rows.get(ID);
  assert.equal(row.survey_version, 2); assert.deepEqual(row.answers, { usia: '<20', media: ['TT'] }); assert.equal(row.q1, null); assert.deepEqual(row.q4, []);
  const bad = res(); await h(req({ id: ID, v: 1, sv: 2, answers: {} }), bad);
  assert.equal(bad.code, 400);
});

test('submit: versi tak dikenal → tetap tersimpan (versi live) + flag unknown_version', async () => {
  const db = dbWithVersions([{ version: 2, definition: V2, status: 'live' }]);
  clearSurveyCache();
  const h = submitHandler({ env: ENV, getDb: () => db, sleep: async () => {}, afterInsert: async () => {}, schedule: () => {} });
  const r = res(); await h(req({ id: ID, sv: 7, answers: { usia: '20+', media: ['IG'] } }), r);
  assert.equal(r.code, 200);
  const row = db.rows.get(ID); assert.equal(row.survey_version, 2); assert.match(row.flag_reason, /unknown_version/);
});

test('survey-config: kirim versi live, 503 bila tidak ada', async () => {
  clearSurveyCache();
  const ok = res(); await configHandler({ getDb: () => dbWithVersions([{ version: 3, definition: V2, status: 'live' }]) })({ method: 'GET' }, ok);
  assert.equal(ok.code, 200); assert.equal(ok.body.version, 3); assert.equal(ok.body.definition.questions.length, 3);
  clearSurveyCache();
  const none = res(); await configHandler({ getDb: () => dbWithVersions([]) })({ method: 'GET' }, none);
  assert.equal(none.code, 503);
});

test('cleanUtm: huruf kecil untuk source/medium, ID klik hanya jenis yang dikenal', () => {
  assert.deepEqual(cleanUtm({ utm_source: ' FB ', utm_medium: 'Paid', utm_campaign: 'A'.repeat(300), click_id_type: 'evil' }), { utm_source: 'fb', utm_medium: 'paid', utm_campaign: 'A'.repeat(150), utm_content: null, utm_term: null, click_id_type: null });
  assert.equal(cleanUtm({ click_id_type: 'GCLID' }).click_id_type, 'gclid');
  assert.equal(cleanUtm(null).utm_source, null);
});

test('filter: answers/version/ad/utm disaring, kunci aneh dibuang', () => {
  const f = sanitizeFilters({ answers: { usia: '20+', 'BAD': 'x', media: ' ' }, version: '2', ad: 'yes', utm_campaign: 'c1', utm_x: 'z' });
  assert.deepEqual(f, { utm_campaign: 'c1', ad: 'yes', version: '2', answers: { usia: '20+' } });
  assert.deepEqual(sanitizeFilters({ version: '-1', ad: 'maybe', answers: [1] }), {});
});

test('sheet: kolom dinamis, jawaban dari answers (array digabung)', () => {
  const cols = sheetColumns(['q1', 'usia', 'media']);
  assert.deepEqual(cols.slice(0, 6), ['id', 'created_at', 'survey_version', 'q1', 'usia', 'media']);
  assert.ok(cols.includes('utm_campaign') && cols.includes('click_id_type'));
  const row = toSheetRow({ id: 'i', survey_version: 2, answers: { usia: '20+', media: ['IG', 'TT'] }, utm_source: 'ig' }, cols);
  assert.deepEqual(row.slice(0, 6), ['i', '', '2', '', '20+', 'IG | TT']); assert.equal(row[cols.indexOf('utm_source')], 'ig');
});

test('sesi & beacon membawa UTM', () => {
  const p = sessionPayload(SID, req({}), { utm_source: 'Google', utm_campaign: 'k1', click_id_type: 'gclid' });
  assert.equal(p.utm_source, 'google'); assert.equal(p.utm_campaign, 'k1'); assert.equal(p.click_id_type, 'gclid');
  assert.equal(normalizeEvents({ sid: SID, ev: [{ type: 'view', step: 12 }] }).length, 1);
  assert.equal(normalizeEvents({ sid: SID, ev: [{ type: 'view', step: 61 }] }).length, 0);
  assert.deepEqual(legacyColumns({ q1: 'a', q4: ['x'] }), { q1: 'a', q2: null, q3: null, q4: ['x'], q5: null });
});
