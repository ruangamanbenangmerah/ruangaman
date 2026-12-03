// Otorisasi admin untuk endpoint server. Token = access token Supabase Auth milik admin yang login.

export const bearer = (req) => {
  const m = /^Bearer (.+)$/i.exec(String(req.headers?.authorization || ''));
  return m ? m[1] : null;
};

export function jwtClaims(token) {
  try { return JSON.parse(Buffer.from(String(token).split('.')[1], 'base64url').toString('utf8')); } catch { return null; }
}

/**
 * Mengembalikan {email, role} bila token valid, email terdaftar di admin_users, dan (jika require_mfa) sesi MFA aal2.
 * Selain itu null. `getUser` memverifikasi token ke Supabase (bukan sekadar decode).
 */
export async function requireStaff(req, db, { needAdmin = false } = {}) {
  const token = bearer(req);
  if (!token) return null;
  try {
    const { data, error } = await db.auth.getUser(token);
    if (error || !data?.user?.email) return null;
    const email = data.user.email.toLowerCase();
    const { data: rows } = await db.from('admin_users').select('role').eq('email', email).limit(1);
    const role = rows?.[0]?.role;
    if (!role) return null;
    const { data: cfg } = await db.from('app_config').select('value').eq('key', 'require_mfa').maybeSingle();
    const requireMfa = cfg ? cfg.value !== false : true;
    if (requireMfa && jwtClaims(token)?.aal !== 'aal2') return null;
    if (needAdmin && role !== 'admin') return null;
    return { email, role };
  } catch {
    return null;
  }
}

export async function audit(db, actor, action, target, meta) {
  try { await db.from('audit_log').insert({ actor_email: actor, action, target: target ?? null, meta: meta ?? {} }); } catch { /* best-effort */ }
}
