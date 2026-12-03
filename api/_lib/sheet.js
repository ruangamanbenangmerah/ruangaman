// Pemetaan baris database → baris Google Sheets + klien HTTP ke Apps Script Web App.

// Urutan kolom = sumber kebenaran tunggal; Apps Script membuat/menyesuaikan header dari daftar ini.
// Sengaja TIDAK memuat ip_hash, ua_hash, ua mentah, atau step_ms.
export const SHEET_PRE = ['id', 'created_at', 'survey_version'];
export const SHEET_POST = [
  'entry_route', 'src', 'referrer_host',
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'click_id_type',
  'device_type', 'device_model', 'os', 'os_ver', 'browser', 'browser_ver',
  'screen_w', 'screen_h', 'viewport_w', 'viewport_h', 'dpr', 'language', 'tz', 'net_type', 'touch',
  'country', 'region', 'duration_ms',
  'dup_suspect', 'flag_reason', 'is_test', 'deleted_at', 'schema_version',
];
const LEGACY_ANSWER_KEYS = ['q1', 'q2', 'q3', 'q4', 'q5'];

/** Kolom Sheets = id, waktu, versi, kolom jawaban (key pertanyaan), lalu metadata. Header lama q1..q5 tetap sama. */
export const sheetColumns = (answerKeys = LEGACY_ANSWER_KEYS) => [...SHEET_PRE, ...answerKeys, ...SHEET_POST];
export const SHEET_COLUMNS = sheetColumns();
export const SHEET_SELECT = [...SHEET_PRE, ...SHEET_POST, 'answers'].join(',');

const cell = (v) => {
  if (Array.isArray(v)) return v.join(' | ');
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return String(v);
};

/** Ratakan baris database: jawaban (`answers`) menjadi kolom per key. */
export function flattenRow(r) {
  return { ...r, ...(r && typeof r.answers === 'object' && r.answers ? r.answers : {}) };
}

export function toSheetRow(r, columns = SHEET_COLUMNS) {
  const flat = flattenRow(r);
  // baris lama tanpa `answers` (mis. dari dead-letter) tetap terbaca lewat kolom q1..q5
  return columns.map((c) => cell(flat[c]));
}

/** POST ke Apps Script. Mengembalikan {ok, data} atau {ok:false, error}. Tidak pernah melempar. */
export async function postSheets(env, body, fetchImpl = fetch, timeoutMs = 20000) {
  const url = env.SHEETS_WEBHOOK_URL;
  const token = env.SHEETS_TOKEN;
  if (!url || !token) return { ok: false, error: 'not_configured' };
  try {
    const r = await fetchImpl(url, {
      method: 'POST',
      redirect: 'follow', // Apps Script membalas lewat redirect 302
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ token, ...body }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) return { ok: false, error: 'http_' + r.status };
    const data = await r.json().catch(() => null);
    if (!data || data.ok !== true) return { ok: false, error: (data && data.error) || 'bad_response' };
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: String(e?.name === 'TimeoutError' ? 'timeout' : e?.message || e).slice(0, 200) };
  }
}
