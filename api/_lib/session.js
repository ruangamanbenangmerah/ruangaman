// Pelacakan sesi pengisian (selesai / tidak selesai). TANPA isi jawaban. Best-effort: tidak pernah mengganggu responden.
import { logError } from './db.js';
import { parseUA } from './ua.js';
import { bool, clean, cleanUtm, isUuid } from './util.js';

/** Info kasar perangkat dari header (UA + lokasi kasar edge Vercel). */
export function deviceInfo(req, meta = {}) {
  const h = req.headers || {};
  const p = parseUA(clean(h['user-agent'], 400) || '', { mobile: bool(meta.mobile), touch: bool(meta.touch) });
  return {
    device_type: p.device_type, os: clean(p.os, 60), browser: clean(p.browser, 60),
    country: clean(h['x-vercel-ip-country'], 8), region: clean(h['x-vercel-ip-country-region'], 100),
  };
}

export function sessionPayload(sid, req, extra = {}) {
  if (!isUuid(sid)) return null;
  const src = clean(extra.src, 100);
  return {
    sid: sid.toLowerCase(), step: extra.step ?? null, completed: !!extra.completed, leave: !!extra.leave, t_ms: extra.t_ms ?? null,
    entry_route: clean(extra.entry_route, 100), src: src && /^[\w.\-]+$/.test(src) ? src : null, language: clean(extra.language, 35),
    ...deviceInfo(req, extra),
    ...cleanUtm(extra),
  };
}

export async function trackSession(db, payload) {
  if (!db || !payload) return;
  try {
    const { error } = await db.rpc('track_session', { p: payload });
    if (error) await logError(db, 'track_session', error.message, { code: error.code || null });
  } catch { /* pelacakan tidak boleh mengganggu */ }
}
