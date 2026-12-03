import { createClient } from '@supabase/supabase-js';

let client;

/** Klien Supabase server-side (secret key, melewati RLS). Hanya dipakai di Vercel Functions. */
export function getDb() {
  if (client) return client;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error('missing_env');
  client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      // batas waktu tegas: fungsi Vercel Hobby maks. 10 dtk, jangan menggantung
      fetch: (input, init = {}) => {
        const t = AbortSignal.timeout(7000);
        const signal = init.signal ? AbortSignal.any([init.signal, t]) : t;
        return fetch(input, { ...init, signal });
      },
    },
  });
  return client;
}

/** Catat error ke tabel error_log (best-effort, tidak boleh melempar). */
export async function logError(db, source, message, detail) {
  try { await db.from('error_log').insert({ source, message: String(message).slice(0, 500), detail: detail ?? null }); } catch { /* abaikan */ }
}
