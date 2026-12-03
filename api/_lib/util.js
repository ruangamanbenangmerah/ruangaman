// Util bersama untuk Vercel Functions. Folder "_lib" tidak dijadikan route.
import { createHmac } from 'node:crypto';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// karakter kontrol (kecuali \n dan \t) + penanda arah teks yang bisa dipakai menyamarkan isi
// eslint-disable-next-line no-control-regex
const CTRL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‎‏‪-‮⁦-⁩]/g;

export const isUuid = (v) => typeof v === 'string' && UUID_RE.test(v);

/** String bersih: tanpa karakter kontrol, di-trim, dipotong per code point. null jika kosong. */
export function clean(v, max) {
  if (typeof v !== 'string') return null;
  let s = v.normalize('NFC').replace(CTRL_RE, '').trim();
  if (!s) return null;
  const cp = Array.from(s);
  if (cp.length > max) s = cp.slice(0, max).join('');
  return s;
}

/** Angka dalam rentang, dibulatkan ke integer (atau `dec` desimal). null jika tidak valid. */
export function num(v, min, max, dec = 0) {
  const n = typeof v === 'number' ? v : (typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  const f = 10 ** dec;
  return Math.round(n * f) / f;
}

export const bool = (v) => (typeof v === 'boolean' ? v : null);

/** Body bisa berupa object (application/json) atau string (text/plain dari sendBeacon). */
export function parseBody(req) {
  const b = req.body;
  if (b == null || b === '') return null;
  if (typeof b === 'object' && !Buffer.isBuffer(b)) return b;
  try { return JSON.parse(Buffer.isBuffer(b) ? b.toString('utf8') : String(b)); } catch { return null; }
}

export function clientIp(req) {
  const h = req.headers || {};
  const v = h['x-vercel-forwarded-for'] || h['x-real-ip'] || h['x-forwarded-for'] || '';
  return String(v).split(',')[0].trim() || null;
}

/**
 * HMAC dengan garam yang BERGANTI SETIAP HARI: hash tidak bisa dihubungkan antarhari,
 * dan IP mentah tidak pernah disimpan. Hanya untuk deteksi dobel & rate-limit.
 */
export function dayHash(secret, value, now = new Date()) {
  if (!secret || value == null || value === '') return null;
  const day = now.toISOString().slice(0, 10);
  const salt = createHmac('sha256', secret).update('salt:' + day).digest();
  return createHmac('sha256', salt).update(String(value)).digest('hex').slice(0, 32);
}

/**
 * Rahasia untuk hash IP/UA. Memakai HASH_SECRET bila ada; jika tidak, diturunkan dari
 * SUPABASE_SECRET_KEY dengan label khusus (sehingga cukup satu rahasia di Vercel).
 */
export function hashSecret(env = process.env) {
  if (env.HASH_SECRET) return env.HASH_SECRET;
  if (env.SUPABASE_SECRET_KEY) return createHmac('sha256', env.SUPABASE_SECRET_KEY).update('ruangaman:ip-hash:v1').digest('hex');
  return '';
}

export function sameOrigin(req, allowedExtra = '') {
  const origin = req.headers?.origin;
  // Bukan batas keamanan, hanya gesekan terhadap spam lintas-situs. Jangan sampai menolak responden asli:
  // sebagian browser/pengaturan privasi mengirim "Origin: null" atau tidak mengirim Origin sama sekali.
  if (!origin || origin === 'null') return true;
  let host;
  try { host = new URL(origin).host; } catch { return false; }
  const own = req.headers['x-forwarded-host'] || req.headers.host;
  if (own && host === own) return true;
  return allowedExtra.split(',').map((s) => s.trim()).filter(Boolean).some((a) => {
    try { return new URL(a).host === host; } catch { return a === host; }
  });
}

export function send(res, status, obj) {
  res.setHeader('Cache-Control', 'no-store');
  if (status === 204) { res.status(204).end(); return; }
  res.status(status).json(obj);
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CLICK_IDS = ['gclid', 'gbraid', 'wbraid', 'fbclid', 'ttclid', 'msclkid', 'twclid', 'li_fat_id', 'igshid', 'epik', 'rdt_cid', 'sccid'];
export { CLICK_IDS };

/** Ambil parameter iklan (UTM + jenis ID klik, TANPA nilai ID klik) dari objek datar. */
export function cleanUtm(o) {
  const m = o && typeof o === 'object' ? o : {};
  const tok = (v, max, lower) => { const c = clean(typeof v === 'string' ? v : null, max); return c ? (lower ? c.toLowerCase() : c) : null; };
  const cid = typeof m.click_id_type === 'string' ? m.click_id_type.toLowerCase() : null;
  return {
    utm_source: tok(m.utm_source, 100, true), utm_medium: tok(m.utm_medium, 100, true), utm_campaign: tok(m.utm_campaign, 150, false),
    utm_content: tok(m.utm_content, 150, false), utm_term: tok(m.utm_term, 150, false),
    click_id_type: cid && CLICK_IDS.includes(cid) ? cid : null,
  };
}
