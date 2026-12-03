// Saring filter dari klien menjadi jsonb aman untuk fungsi database (_filtered). Kunci di luar daftar dibuang.
const STR_KEYS = ['device_type', 'os', 'browser', 'src', 'entry_route', 'q1', 'q2', 'q5', 'country', 'region', 'language', 'device_model', 'q4_has', 'search'];
const FLAGS = ['flagged', 'clean', 'dup', 'unsynced'];
const SSTATUS = ['completed', 'in_progress', 'abandoned'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function ts(v, endOfDay) {
  const s = String(v ?? '').trim();
  if (!s) return null;
  if (DATE.test(s)) { // tanggal polos = hari WIB
    const d = new Date(`${s}T00:00:00+07:00`);
    return Number.isNaN(d.getTime()) ? null : new Date(d.getTime() + (endOfDay ? 86400000 : 0)).toISOString();
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function sanitizeFilters(input) {
  const f = {};
  const q = input && typeof input === 'object' ? input : {};
  const from = ts(q.from, false), to = ts(q.to, DATE.test(String(q.to ?? '')));
  if (from) f.from = from;
  if (to) f.to = to;
  for (const k of STR_KEYS) {
    const v = q[k];
    if (typeof v === 'string' && v.trim() !== '') f[k] = v.trim().slice(0, k === 'search' ? 100 : 200);
  }
  if (FLAGS.includes(q.flag)) f.flag = q.flag;
  if (SSTATUS.includes(q.sstatus)) f.sstatus = q.sstatus;
  for (const k of ['dur_min', 'dur_max']) {
    const n = Number(q[k]);
    if (q[k] !== '' && q[k] != null && Number.isFinite(n) && n >= 0 && n <= 86400000) f[k] = Math.trunc(n);
  }
  const on = (v) => v === true || v === 1 || v === '1' || v === 'true';
  if (on(q.include_test)) f.include_test = true;
  if (on(q.include_deleted)) f.include_deleted = true;
  return f;
}
