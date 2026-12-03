// Helper uji: DB tiruan berantai (mirip query-builder supabase-js), req/res tiruan, token admin tiruan.

export function makeDb(seed = {}, opts = {}) {
  const tables = { submissions: [], sheet_outbox: [], admin_users: [], app_config: [], audit_log: [], error_log: [], events: [], ...seed };
  const calls = { rpc: [] };
  const users = opts.users || {};

  class Q {
    constructor(t) { this.t = t; this.f = []; this.op = 'select'; this.ord = []; this.lim = null; this.rng = null; this.cnt = false; this.head = false; this.single = false; this.cols = null; }
    select(cols, o) { this.cols = cols; if (o?.count) this.cnt = true; if (o?.head) this.head = true; return this; }
    update(v) { this.op = 'update'; this.val = v; return this; }
    insert(v) { this.op = 'insert'; this.val = v; return this; }
    upsert(v, o) { this.op = 'upsert'; this.val = v; this.o = o; return this; }
    is(c, v) { this.f.push((r) => (v === null ? r[c] == null : r[c] === v)); return this; }
    eq(c, v) { this.f.push((r) => r[c] === v); return this; }
    in(c, a) { this.f.push((r) => a.includes(r[c])); return this; }
    lte(c, v) { this.f.push((r) => r[c] <= v); return this; }
    lt(c, v) { this.f.push((r) => r[c] < v); return this; }
    gte(c, v) { this.f.push((r) => r[c] >= v); return this; }
    order(c, o) { this.ord.push([c, o?.ascending !== false]); return this; }
    limit(n) { this.lim = n; return this; }
    range(a, b) { this.rng = [a, b]; return this; }
    maybeSingle() { this.single = true; return this; }
    then(res, rej) { return Promise.resolve(this.exec()).then(res, rej); }
    exec() {
      const tbl = tables[this.t];
      if (this.op === 'update') { tbl.filter((r) => this.f.every((fn) => fn(r))).forEach((r) => Object.assign(r, this.val)); return { data: null, error: null }; }
      if (this.op === 'insert') { [].concat(this.val).forEach((v) => tbl.push({ ...v })); return { data: null, error: null }; }
      if (this.op === 'upsert') { [].concat(this.val).forEach((v) => { if (!tbl.some((r) => r.id === v.id)) tbl.push({ ...v }); }); return { data: null, error: null }; }
      let rows = tbl.filter((r) => this.f.every((fn) => fn(r)));
      for (const [c, asc] of [...this.ord].reverse()) rows = [...rows].sort((a, b) => (a[c] < b[c] ? -1 : a[c] > b[c] ? 1 : 0) * (asc ? 1 : -1));
      const count = rows.length;
      if (this.rng) rows = rows.slice(this.rng[0], this.rng[1] + 1);
      if (this.lim != null) rows = rows.slice(0, this.lim);
      if (this.cols && this.cols !== '*') { const cs = this.cols.split(',').map((s) => s.trim()); rows = rows.map((r) => Object.fromEntries(cs.map((c) => [c, r[c]]))); }
      else rows = rows.map((r) => ({ ...r }));
      if (this.head) return { data: null, error: null, count };
      if (this.single) return { data: rows[0] ?? null, error: null };
      return { data: rows, error: null, count: this.cnt ? count : undefined };
    }
  }

  return {
    tables, calls,
    from: (t) => new Q(t),
    rpc: async (name, args) => {
      calls.rpc.push([name, args]);
      const impl = opts.rpc?.[name];
      if (impl) return { data: impl(args), error: null };
      return { data: name === 'sheet_sync_release' ? null : true, error: null };
    },
    auth: { getUser: async (token) => (users[token] ? { data: { user: { email: users[token] } }, error: null } : { data: { user: null }, error: { message: 'invalid' } }) },
  };
}

export const b64url = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

/** Buat token admin tiruan + daftarkan ke users. */
export function mkToken(users, email, aal = 'aal2') {
  const t = `h.${b64url({ aal })}.s${Object.keys(users).length}`;
  users[t] = email;
  return t;
}

export const mkRes = () => ({
  code: null, body: null, headers: {},
  setHeader(k, v) { this.headers[k] = v; },
  status(c) { this.code = c; return this; },
  json(o) { this.body = o; return this; },
  send(b) { this.body = b; return this; },
  end() { return this; },
});

export const mkReq = (method, headers = {}, extra = {}) => ({ method, headers: { host: 'x.test', ...headers }, ...extra });

export const ADMINS = [{ email: 'admin@x.id', role: 'admin' }, { email: 'view@x.id', role: 'viewer' }];
export const CFG_MFA = [{ key: 'require_mfa', value: true }];

export function subRow(i, over = {}) {
  const n = String(i).padStart(8, '0');
  return {
    id: `${n}-0000-4000-8000-000000000000`, created_at: new Date(Date.UTC(2026, 11, 3, 0, 0, 0) + i * 1000).toISOString(),
    schema_version: 1, q1: 'Ada', q2: 'Mudah', q3: 'teks ' + i, q3_skipped: false, q4: ['SAPA 129 (KemenPPPA)'], q5: 'Tidak',
    entry_route: 'beranda', src: null, device_type: 'mobile', os: 'Android', browser: 'Chrome', country: 'ID', region: 'JK',
    ip_hash: 'SECRETHASH', ua_hash: 'SECRETUA', ua: 'SECRET-UA', dup_suspect: false, is_test: false, deleted_at: null, sheet_synced_at: null, ...over,
  };
}
