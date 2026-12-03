// Definisi survei berversi: muat (dengan cache singkat), normalisasi jawaban per jenis pertanyaan, dual-write kolom lama q1..q5.
import V1 from './survey-v1.json' with { type: 'json' };
import { clean } from './util.js';

export const V1_DEFINITION = V1;
export const LEGACY_KEYS = ['q1', 'q2', 'q3', 'q4', 'q5'];
const TTL_MS = 30000;
const cache = new Map(); // 'live' | 'v:<n>' → { at, value }

export function clearSurveyCache() { cache.clear(); }

/** Ambil versi live (version=null) atau versi tertentu. Mengembalikan {version, definition, status} atau null. Cache 30 dtk. */
export async function getSurvey(db, version = null, now = () => Date.now()) {
  const key = version == null ? 'live' : 'v:' + version;
  const hit = cache.get(key);
  if (hit && now() - hit.at < TTL_MS) return hit.value;
  let value = null;
  try {
    let q = db.from('survey_versions').select('version, definition, status');
    q = version == null ? q.eq('status', 'live') : q.eq('version', version);
    const { data, error } = await q.limit(1);
    if (!error && Array.isArray(data) && data[0]) value = { version: data[0].version, definition: data[0].definition, status: data[0].status };
  } catch { /* jatuh ke cadangan */ }
  if (value) cache.set(key, { at: now(), value });
  return value;
}

/** Daftar key jawaban dari semua versi (urutan kemunculan pertama) — untuk kolom Sheets/CSV. */
export async function allAnswerKeys(db) {
  const keys = [];
  try {
    const { data } = await db.from('survey_versions').select('version, definition').order('version', { ascending: true });
    for (const v of data || []) for (const q of v.definition?.questions || []) if (q?.key && !keys.includes(q.key)) keys.push(q.key);
  } catch { /* cadangan di bawah */ }
  for (const q of V1.questions) if (!keys.includes(q.key)) keys.push(q.key);
  return keys;
}

/** Apakah pertanyaan tampil, berdasarkan jawaban sebelumnya. */
export function isVisible(q, answers) {
  const s = q.showIf;
  if (!s) return true;
  const v = answers[s.q];
  const arr = Array.isArray(v) ? v : (v == null ? [] : [v]);
  if (s.eq !== undefined) return arr.includes(s.eq);
  if (Array.isArray(s.in)) return arr.some((x) => s.in.includes(x));
  if (s.ne !== undefined) return arr.length > 0 && !arr.includes(s.ne);
  return true;
}

/**
 * Bersihkan jawaban sesuai definisi. Longgar: tidak menolak nilai di luar opsi (database yang memberi flag),
 * jawaban wajib yang kosong hanya diberi flag. Kunci tak dikenal tetap disimpan sebagai teks (agar tak ada data hilang).
 * @returns {{answers: object, flags: string[]}}
 */
export function normalizeAnswers(def, raw) {
  const answers = {}, flags = [];
  const src = raw && typeof raw === 'object' ? raw : {};
  const qs = Array.isArray(def?.questions) ? def.questions : [];
  const known = new Set();
  for (const q of qs) {
    known.add(q.key);
    const v = src[q.key];
    if (q.type === 'multi') {
      const out = [];
      if (Array.isArray(v)) for (const o of v) { const c = clean(o, 200); if (c && !out.includes(c)) out.push(c); if (out.length >= 20) break; }
      if (out.length) answers[q.key] = out;
    } else {
      const max = q.type === 'text' ? Math.min(Number(q.maxLength) || 2000, 5000) : 200;
      const c = clean(typeof v === 'string' ? v : (typeof v === 'number' ? String(v) : null), max);
      if (c) answers[q.key] = c;
    }
  }
  for (const q of qs) if (q.required && isVisible(q, answers) && answers[q.key] === undefined) flags.push('missing_required:' + q.key);
  for (const k of Object.keys(src)) {
    if (known.has(k) || !/^[a-z][a-z0-9_]{0,30}$/.test(k)) continue;
    const c = clean(typeof src[k] === 'string' ? src[k] : null, 500);
    if (c && Object.keys(answers).length < 60) answers[k] = c;
  }
  return { answers, flags };
}

/** Salin jawaban versi lama (q1..q5) ke kolom lama agar dasbor/Sheets lama tetap konsisten. */
export function legacyColumns(answers) {
  const a = answers || {};
  const s = (k) => (typeof a[k] === 'string' ? a[k] : null);
  return { q1: s('q1'), q2: s('q2'), q3: s('q3'), q4: Array.isArray(a.q4) ? a.q4 : [], q5: s('q5') };
}
