/**
 * Jalur darurat: bila Supabase tidak bisa menyimpan kiriman, kirim langsung ke Google Apps Script
 * (tab "dead_letter") agar jawaban tetap aman. Direkonsiliasi ke database belakangan.
 * Mengembalikan true hanya jika Apps Script mengonfirmasi {ok:true}.
 */
export async function deadLetter(payload, env = process.env, fetchImpl = fetch) {
  const url = env.SHEETS_WEBHOOK_URL;
  const token = env.SHEETS_TOKEN;
  if (!url || !token) return false;
  try {
    const r = await fetchImpl(url, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ token, mode: 'dead_letter', received_at: new Date().toISOString(), payload }),
      signal: AbortSignal.timeout(6000),
    });
    if (!r.ok) return false;
    const j = await r.json().catch(() => null);
    return !!(j && j.ok === true);
  } catch {
    return false;
  }
}
