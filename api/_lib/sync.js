// Sinkron outbox → Google Sheets. Idempoten di kedua sisi (Apps Script menolak id yang sudah ada).
import { SHEET_SELECT, sheetColumns, toSheetRow, postSheets } from './sheet.js';
import { allAnswerKeys } from './survey.js';

/**
 * Kirim baris outbox yang belum terkirim ke Sheets (maks. 5×100 per pemanggilan).
 * - Memakai "lease" di DB agar tidak ada dua sinkron berjalan bersamaan.
 * - minGapSeconds > 0 untuk pemicu tanpa autentikasi (membatasi frekuensi → kuota Apps Script aman).
 * - Gagal → backoff eksponensial per baris (30 dtk … 1 jam), tidak pernah menghapus data.
 */
export async function syncPending({ db, env, fetchImpl = fetch, now = () => new Date(), limit = 100, minGapSeconds = 0 }) {
  if (!env.SHEETS_WEBHOOK_URL || !env.SHEETS_TOKEN) return { skipped: 'not_configured' };
  const { data: claimed, error: claimErr } = await db.rpc('sheet_sync_claim', { p_lease_seconds: 90, p_min_gap_seconds: minGapSeconds });
  if (claimErr) return { error: claimErr.message };
  if (!claimed) return { skipped: 'busy_or_throttled' };

  let sent = 0, failed = 0, error = null;
  try {
    for (let loop = 0; loop < 5; loop++) {
      const { data: pending, error: pe } = await db.from('sheet_outbox')
        .select('submission_id, attempts').is('done_at', null).lte('next_attempt_at', now().toISOString())
        .order('created_at', { ascending: true }).limit(limit);
      if (pe) { error = pe.message; break; }
      if (!pending || !pending.length) break;

      const ids = pending.map((p) => p.submission_id);
      const { data: rows, error: re } = await db.from('submissions').select(SHEET_SELECT).in('id', ids);
      if (re) { error = re.message; break; }

      const columns = sheetColumns(await allAnswerKeys(db));
      const res = await postSheets(env, { mode: 'append', columns, rows: (rows || []).map((r) => toSheetRow(r, columns)) }, fetchImpl);
      if (res.ok) {
        const t = now().toISOString();
        await db.from('sheet_outbox').update({ done_at: t, last_error: null }).in('submission_id', ids);
        await db.from('submissions').update({ sheet_synced_at: t }).in('id', ids);
        sent += ids.length;
      } else {
        failed += ids.length;
        error = res.error;
        for (const p of pending) {
          const attempts = (p.attempts || 0) + 1;
          const delaySec = Math.min(30 * 2 ** Math.min(attempts, 7), 3600);
          await db.from('sheet_outbox').update({
            attempts, last_error: String(res.error).slice(0, 300),
            next_attempt_at: new Date(now().getTime() + delaySec * 1000).toISOString(),
          }).eq('submission_id', p.submission_id);
        }
        break;
      }
    }
  } finally {
    try { await db.rpc('sheet_sync_release'); } catch { /* lease kedaluwarsa sendiri dalam 90 dtk */ }
  }
  return { sent, failed, ...(error ? { error } : {}) };
}
