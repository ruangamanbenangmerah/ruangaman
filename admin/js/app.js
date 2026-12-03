// Dasbor admin — bagian 1: inti, autentikasi (kata sandi, MFA), state & filter.
(function () {
  'use strict';
  const { esc, int, pct } = U;
  const cfg = window.ADMIN_CONFIG;
  const $ = (id) => document.getElementById(id);
  const RECOVERY = /type=recovery/.test(location.hash); // tautan "lupa kata sandi" (hash dibersihkan oleh supabase-js)
  const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' },
  });

  // ───────────────────────── state ─────────────────────────
  const TABS = ['ringkasan', 'respons', 'sesi', 'analitik', 'survei', 'sistem'];
  const BASE_FILTER_KEYS = ['device_type', 'os', 'browser', 'src', 'entry_route', 'regionSel', 'language', 'flag', 'search', 'dur_min', 'dur_max', 'version', 'ad', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];
  const FILTER_KEYS = [...BASE_FILTER_KEYS]; // + 'a_<key>' untuk tiap pertanyaan pilihan (diisi saat definisi survei dimuat)
  const blankFilters = () => ({ preset: 'all', from: '', to: '', device_type: '', os: '', browser: '', src: '', entry_route: '', regionSel: '', language: '', flag: '', search: '', dur_min: '', dur_max: '', version: '', ad: '', utm_source: '', utm_medium: '', utm_campaign: '', utm_content: '', utm_term: '', include_test: false, include_deleted: false });
  const S = {
    user: null, role: null, tab: 'ringkasan', f: blankFilters(), facets: null, options: null,
    stats: null, list: { total: 0, rows: [] }, sort: 'created_at', dir: 'desc', page: 1, size: 50, sel: new Set(),
    tsMode: 'day', auto: 0, lastRefresh: 0, seq: 0, lseq: 0, sheet: null, drawerRow: null, ready: false,
    cols: null, listDirty: true, sysLoaded: false,
    qs: [], versions: [], live: 1, sess: null, slist: { total: 0, rows: [] }, sstatus: '', ssort: 'first_seen', sdir: 'desc', spage: 1, ssize: 50, slistDirty: true, sseq: 0,
  };
  const LS = { get: (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* abaikan */ } } };

  const LABEL = {
    device_type: { mobile: 'Ponsel', tablet: 'Tablet', desktop: 'Desktop', other: 'Lainnya' },
    flagKind: (f) => (f.startsWith('unknown_option') ? `Opsi tak dikenal (${f.split(':')[1] || '?'})` : f === 'too_fast' ? 'Terlalu cepat (<3 dtk)' : f === 'possible_duplicate' ? 'Diduga duplikat' : f),
  };
  const FIELD_NAME = { version: 'Versi survei', ad: 'Trafik', utm_source: 'utm_source', utm_medium: 'utm_medium', utm_campaign: 'utm_campaign', utm_content: 'utm_content', utm_term: 'utm_term', device_type: 'Perangkat', os: 'OS', browser: 'Browser', src: 'Sumber', entry_route: 'Halaman masuk', regionSel: 'Wilayah', language: 'Bahasa', flag: 'Status', search: 'Teks memuat', dur_min: 'Durasi ≥ (dtk)', dur_max: 'Durasi ≤ (dtk)', include_test: 'Termasuk data uji', include_deleted: 'Termasuk yang dihapus' };
  const FLAG_NAME = { clean: 'Bersih', flagged: 'Ditandai', dup: 'Diduga duplikat', unsynced: 'Belum ke Sheets' };

  // ───────────────────────── util UI ─────────────────────────
  function show(name) {
    for (const id of ['loading', 'login', 'forgot', 'setpw', 'mfa', 'denied', 'app']) {
      const el = $(id === 'app' ? 'scr-app' : 'scr-' + id);
      if (el) el.hidden = id !== name;
    }
    const first = { login: 'login-email', forgot: 'forgot-email', setpw: 'setpw-new', mfa: 'mfa-code' }[name];
    // fokus awal HANYA bila pengguna/pengelola kata sandi belum memfokuskan kolom lain di layar ini (cegah mencuri fokus saat mengetik)
    if (first) setTimeout(() => { const scr = $('scr-' + name); if (scr && !scr.hidden && !scr.contains(document.activeElement)) $(first)?.focus(); }, 30);
  }
  let toastT;
  function toast(msg, bad) { const t = $('toast'); t.textContent = msg; t.classList.toggle('bad', !!bad); t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), bad ? 6000 : 3200); }
  function setErr(id, msg) { const el = $(id); if (!el) return; el.textContent = msg || ''; el.hidden = !msg; }
  function busy(btn, on, label) { if (!btn) return; if (on) { btn.dataset.l = btn.textContent; btn.textContent = label || 'Memproses…'; } else if (btn.dataset.l) btn.textContent = btn.dataset.l; btn.disabled = on; }
  function hydrate(root) {
    (root || document).querySelectorAll('[data-w]').forEach((e) => { e.style.width = e.dataset.w + '%'; });
    (root || document).querySelectorAll('[data-bg]').forEach((e) => { e.style.background = e.dataset.bg; });
  }
  function confirmDlg(title, msg, okLabel = 'Lanjut', danger = false) {
    return new Promise((resolve) => {
      const d = $('dlg'); $('dlg-title').textContent = title; $('dlg-msg').textContent = msg;
      const ok = $('dlg-ok'); ok.textContent = okLabel; ok.className = danger ? 'danger' : 'primary';
      d.addEventListener('close', () => resolve(d.returnValue === 'ok'), { once: true });
      d.showModal();
    });
  }
  const authErr = (e) => {
    const m = String(e?.message || e || '');
    if (/invalid login credentials/i.test(m)) return 'Email atau kata sandi salah.';
    if (/email not confirmed/i.test(m)) return 'Email belum dikonfirmasi.';
    if (/rate limit|too many/i.test(m)) return 'Terlalu banyak percobaan. Tunggu beberapa menit.';
    if (/fetch|network|failed to/i.test(m)) return 'Tidak dapat terhubung. Periksa koneksi internet.';
    if (/same password|different from the old/i.test(m)) return 'Kata sandi baru harus berbeda dari yang lama.';
    if (/weak|pwned|compromised/i.test(m)) return 'Kata sandi terlalu lemah atau pernah bocor. Gunakan yang lain.';
    if (/invalid.*code|invalid totp|code/i.test(m)) return 'Kode salah atau kedaluwarsa. Coba kode terbaru.';
    return m || 'Terjadi kesalahan.';
  };

  // ───────────────────────── autentikasi ─────────────────────────
  async function afterAuth(session) {
    S.user = session.user;
    if (RECOVERY && !S.recoveryDone) return showSetPw('recovery');
    if (S.user.user_metadata?.must_change_password) return showSetPw('forced');
    return enter();
  }

  async function enter() {
    show('loading');
    const email = String(S.user.email || '').toLowerCase();
    const probe = await sb.rpc('admin_facets');
    if (probe.error) {
      const aal = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
      const row = await sb.from('admin_users').select('role').eq('email', email).maybeSingle();
      const cur = aal.data?.currentLevel, next = aal.data?.nextLevel;
      if (row.data && cur === 'aal1') return next === 'aal2' ? mfaVerify() : mfaEnroll();
      $('denied-email').textContent = email;
      return show('denied');
    }
    S.facets = probe.data;
    const row = await sb.from('admin_users').select('role').eq('email', email).maybeSingle();
    S.role = row.data?.role || 'viewer';
    await startApp();
  }

  async function login(e) {
    e.preventDefault(); setErr('login-err', '');
    const email = $('login-email').value.trim().toLowerCase(), password = $('login-pass').value;
    if (!email || !password) return setErr('login-err', 'Isi email dan kata sandi.');
    busy($('login-btn'), true, 'Masuk…');
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    busy($('login-btn'), false);
    if (error) return setErr('login-err', authErr(error));
    $('login-pass').value = '';
    await afterAuth(data.session);
  }

  async function forgot(e) {
    e.preventDefault(); setErr('forgot-err', ''); $('forgot-ok').hidden = true;
    const email = $('forgot-email').value.trim().toLowerCase();
    if (!email) return setErr('forgot-err', 'Isi email.');
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + '/admin/' });
    if (error && !/not found/i.test(error.message)) return setErr('forgot-err', authErr(error));
    $('forgot-ok').hidden = false; // selalu tampil sama (tidak membocorkan email terdaftar)
  }

  let setpwMode = 'forced';
  function showSetPw(mode) {
    setpwMode = mode;
    $('setpw-title').textContent = mode === 'change' ? 'Ganti kata sandi' : mode === 'recovery' ? 'Atur kata sandi baru' : 'Buat kata sandi Anda';
    $('setpw-lead').textContent = mode === 'forced'
      ? 'Kata sandi sementara harus diganti. Chrome/Google Password Manager akan menawarkan kata sandi acak yang kuat — pilih “Gunakan kata sandi yang disarankan” agar langsung tersimpan.'
      : 'Pilih kata sandi yang kuat. Chrome/Google Password Manager dapat menyarankan dan menyimpannya otomatis.';
    $('setpw-user').value = S.user?.email || '';
    $('setpw-new').value = ''; $('setpw-new').type = 'password'; setErr('setpw-err', ''); renderRules();
    $('setpw-cancel').hidden = mode !== 'change';
    show('setpw');
  }
  function renderRules() { $('pw-rules').innerHTML = U.pwChecks($('setpw-new').value).map(([t, ok]) => `<li class="${ok ? 'on' : ''}">${esc(t)}</li>`).join(''); }
  async function setPassword(e) {
    e.preventDefault(); setErr('setpw-err', '');
    const pw = $('setpw-new').value;
    if (!U.pwChecks(pw).every(([, ok]) => ok)) return setErr('setpw-err', 'Kata sandi belum memenuhi semua syarat di atas.');
    busy($('setpw-btn'), true, 'Menyimpan…');
    const { data, error } = await sb.auth.updateUser({ password: pw, data: { must_change_password: false } });
    busy($('setpw-btn'), false);
    if (error) return setErr('setpw-err', authErr(error));
    S.user = data.user; S.recoveryDone = true;
    $('setpw-new').value = '';
    toast('Kata sandi tersimpan.');
    return enter();
  }

  async function mfaEnroll() {
    $('mfa-title').textContent = 'Aktifkan verifikasi dua langkah';
    $('mfa-enroll').hidden = false; $('mfa-lead').hidden = true; setErr('mfa-err', ''); $('mfa-code').value = '';
    const lf = await sb.auth.mfa.listFactors();
    for (const f of lf.data?.all || []) if (f.status === 'unverified') await sb.auth.mfa.unenroll({ factorId: f.id });
    const { data, error } = await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Dasbor ' + new Date().toISOString().slice(0, 16) });
    show('mfa');
    if (error) return setErr('mfa-err', 'Gagal menyiapkan MFA: ' + authErr(error));
    S.factorId = data.id; $('mfa-qr').src = data.totp.qr_code; $('mfa-secret').textContent = data.totp.secret;
  }
  async function mfaVerify() {
    $('mfa-title').textContent = 'Verifikasi dua langkah';
    $('mfa-enroll').hidden = true; $('mfa-lead').hidden = false; setErr('mfa-err', ''); $('mfa-code').value = '';
    const lf = await sb.auth.mfa.listFactors();
    const f = (lf.data?.totp || [])[0];
    show('mfa');
    if (!f) return mfaEnroll();
    S.factorId = f.id;
  }
  async function mfaSubmit(e) {
    e.preventDefault(); setErr('mfa-err', '');
    const code = $('mfa-code').value.replace(/\D/g, '');
    if (code.length !== 6) return setErr('mfa-err', 'Masukkan 6 digit kode.');
    busy($('mfa-btn'), true, 'Memverifikasi…');
    const ch = await sb.auth.mfa.challenge({ factorId: S.factorId });
    if (ch.error) { busy($('mfa-btn'), false); return setErr('mfa-err', authErr(ch.error)); }
    const v = await sb.auth.mfa.verify({ factorId: S.factorId, challengeId: ch.data.id, code });
    busy($('mfa-btn'), false);
    if (v.error) return setErr('mfa-err', authErr(v.error));
    $('mfa-code').value = '';
    return enter();
  }

  async function signOut() {
    stopAuto(); S.ready = false;
    await sb.auth.signOut();
    S.user = null; S.stats = null; S.sheet = null; S.sysLoaded = false;
    show('login'); $('login-email').focus();
  }

  // ───────────────────────── filter ─────────────────────────
  function collectFilters() {
    const f = S.f;
    f.preset = $('f-preset').value; f.from = $('f-from').value; f.to = $('f-to').value;
    for (const k of FILTER_KEYS) { const el = $('f-' + k); if (el) f[k] = el.value.trim(); }
    f.include_test = $('f-include_test').checked; f.include_deleted = $('f-include_deleted').checked;
  }
  function writeFilters() {
    const f = S.f;
    $('f-preset').value = f.preset; $('f-from').value = f.from; $('f-to').value = f.to; $('f-custom').hidden = f.preset !== 'custom';
    for (const k of FILTER_KEYS) {
      const el = $('f-' + k); if (!el) continue;
      const v = f[k] ?? '';
      // nilai dari klik grafik / URL yang belum ada di daftar pilihan → tambahkan agar filter tidak hilang
      if (el.tagName === 'SELECT' && v && ![...el.options].some((o) => o.value === v)) { const o = document.createElement('option'); o.value = v; o.textContent = filterLabel(k, v); el.appendChild(o); }
      el.value = v;
    }
    $('f-include_test').checked = !!f.include_test; $('f-include_deleted').checked = !!f.include_deleted;
  }
  function filterLabel(k, v) {
    if (k === 'device_type') return LABEL.device_type[v] || v;
    if (k === 'flag') return FLAG_NAME[v] || v;
    if (k === 'ad') return v === 'yes' ? 'Dari iklan' : 'Bukan iklan';
    if (k.startsWith('a_') && v !== '__null__') { const q = S.qs.find((x) => 'a_' + x.key === k); const o = q?.options.find((x) => x.value === v); return o ? o.label : v; }
    if (v === '__null__') return '(kosong)';
    if (k === 'regionSel') return v.split('\u0001').map((x) => (x === '__null__' ? '?' : x)).join(' / ');
    return v;
  }
  function activeFilters() {
    const f = S.f, out = [];
    if (f.preset === 'custom') out.push(['preset', 'Periode', `${f.from ? U.dlong(f.from) : '…'} – ${f.to ? U.dlong(f.to) : '…'}`]);
    else if (f.preset !== 'all') out.push(['preset', 'Periode', $('f-preset').selectedOptions[0]?.textContent || f.preset]);
    for (const k of FILTER_KEYS) if (f[k] !== '' && f[k] != null) out.push([k, FIELD_NAME[k], filterLabel(k, f[k])]);
    if (f.include_test) out.push(['include_test', FIELD_NAME.include_test, 'ya']);
    if (f.include_deleted) out.push(['include_deleted', FIELD_NAME.include_deleted, 'ya']);
    return out;
  }
  function renderChips() {
    const a = activeFilters();
    $('chips').innerHTML = a.map(([k, l, v]) => `<span class="chip">${esc(l)}: ${esc(v)}<button type="button" data-clear="${esc(k)}" aria-label="Hapus filter ${esc(l)}">✕</button></span>`).join('');
    $('btn-reset').hidden = a.length === 0;
  }
  function syncUrl() {
    const p = new URLSearchParams(); const f = S.f;
    if (S.tab !== 'ringkasan') p.set('tab', S.tab);
    if (f.preset !== 'all') p.set('p', f.preset);
    if (f.preset === 'custom') { if (f.from) p.set('from', f.from); if (f.to) p.set('to', f.to); }
    for (const k of FILTER_KEYS) if (f[k]) p.set(k, f[k]);
    if (f.include_test) p.set('include_test', '1'); if (f.include_deleted) p.set('include_deleted', '1');
    const qs = p.toString();
    try { history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '')); } catch { /* abaikan */ }
  }
  function readUrl() {
    const p = new URLSearchParams(location.search), f = blankFilters();
    if (p.get('p')) f.preset = p.get('p'); if (p.get('from')) f.from = p.get('from'); if (p.get('to')) f.to = p.get('to');
    for (const k of FILTER_KEYS) if (p.get(k)) f[k] = p.get(k);
    f.include_test = p.get('include_test') === '1'; f.include_deleted = p.get('include_deleted') === '1';
    if (!['today', 'yesterday', '7d', '30d', 'month', 'lastmonth', 'all', 'custom'].includes(f.preset)) f.preset = 'all';
    S.f = f;
    const t = p.get('tab'); if (TABS.includes(t)) S.tab = t;
  }
  function serverFilters() { collectRegion(); return U.serverFilters(S.f); }
  function collectRegion() { const [c, r] = S.f.regionSel ? S.f.regionSel.split('\u0001') : ['', '']; S.f.country = c || ''; S.f.region = r || ''; }

  function fillSelect(id, values, labelFn) {
    const sel = $(id); if (!sel) return; const cur = sel.value;
    while (sel.options.length > 1) sel.remove(1);
    for (const v of values) { const o = document.createElement('option'); o.value = typeof v === 'object' ? v.value : v; o.textContent = typeof v === 'object' ? v.label : labelFn ? labelFn(v) : v; sel.appendChild(o); }
    if (cur && [...sel.options].some((o) => o.value === cur)) sel.value = cur;
  }
  function addNullOpt(id) { const sel = $(id); if (sel && ![...sel.options].some((o) => o.value === '__null__')) { const o = document.createElement('option'); o.value = '__null__'; o.textContent = '(tidak diketahui)'; sel.appendChild(o); } }
  function populateFilters() {
    const fa = S.facets || {}, op = S.options || {};
    fillSelect('f-device_type', fa.device_type || [], (v) => LABEL.device_type[v] || v);
    fillSelect('f-os', fa.os || []); fillSelect('f-browser', fa.browser || []); fillSelect('f-src', fa.src || []);
    fillSelect('f-entry_route', fa.entry_route || []); fillSelect('f-language', fa.language || []);
    fillSelect('f-region', (fa.region || []).map((r) => ({ value: `${r.country}\u0001${r.region ?? '__null__'}`, label: `${r.country} / ${r.region ?? '(kosong)'}` })));
    renderDynFilters();
    fillSelect('f-version', S.versions.map((v) => ({ value: String(v.version), label: `v${v.version}${v.status === 'live' ? ' (aktif)' : ''}` })));
    for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']) fillSelect('f-' + k, fa[k] || []);
    for (const id of ['f-device_type', 'f-os', 'f-browser', 'f-src', 'f-entry_route', 'f-language']) addNullOpt(id);
    writeFilters();
  }
  // Definisi survei (semua versi) → daftar pertanyaan gabungan untuk filter, grafik, tabel, detail.
  const shortText = (t, n = 34) => { const x = String(t || '').replace(/\s+/g, ' ').trim(); return x.length > n ? x.slice(0, n - 1) + '…' : x; };
  function buildQuestions(versions) {
    const live = versions.find((v) => v.status === 'live') || versions[versions.length - 1];
    const map = new Map(), order = [];
    const add = (q) => {
      const cur = map.get(q.key);
      const opts = (q.options || []).map((o) => ({ value: o.value, label: o.label || o.value }));
      if (!cur) { map.set(q.key, { key: q.key, type: q.type, text: q.text, required: !!q.required, options: opts, optionalBadge: !!q.optionalBadge }); order.push(q.key); }
      else { cur.text = q.text; cur.type = q.type; for (const o of opts) if (!cur.options.some((x) => x.value === o.value)) cur.options.push(o); }
    };
    for (const v of versions) for (const q of v.definition?.questions || []) if (v !== live) add(q);
    for (const q of live?.definition?.questions || []) add(q);
    const liveKeys = (live?.definition?.questions || []).map((q) => q.key);
    const keys = [...liveKeys, ...order.filter((k) => !liveKeys.includes(k))];
    return keys.map((k, i) => ({ ...map.get(k), n: i + 1, label: `Q${i + 1}`, short: `Q${i + 1} · ${shortText(map.get(k).text)}`, inLive: liveKeys.includes(k) }));
  }
  async function loadOptions() {
    const { data, error } = await sb.from('survey_versions').select('version,definition,status,note,created_by,created_at,published_at').order('version');
    S.versions = error ? [] : (data || []);
    S.live = (S.versions.find((v) => v.status === 'live') || {}).version || 1;
    S.qs = buildQuestions(S.versions.filter((v) => v.status !== 'draft'));
    for (let i = FILTER_KEYS.length - 1; i >= 0; i--) if (FILTER_KEYS[i].startsWith('a_')) FILTER_KEYS.splice(i, 1);
    for (const q of S.qs) if (q.type !== 'text') { FILTER_KEYS.push('a_' + q.key); FIELD_NAME['a_' + q.key] = q.label; }
    S.options = {};
  }
  function renderDynFilters() {
    const choice = S.qs.filter((q) => q.type !== 'text');
    const mk = (q) => `<div class="f"><label for="f-a_${esc(q.key)}" title="${esc(q.text)}">${esc(q.short)}</label><select id="f-a_${esc(q.key)}"><option value="">Semua</option></select></div>`;
    const host = $('dyn-filters'), extra = $('dyn-filters-extra');
    if (host) host.innerHTML = choice.slice(0, 2).map(mk).join('');
    if (extra) extra.innerHTML = choice.slice(2).map(mk).join('');
    for (const q of choice) {
      fillSelect('f-a_' + q.key, q.options.map((o) => ({ value: o.value, label: o.label })));
      if (!q.required) addNullOpt('f-a_' + q.key);
    }
  }

  function onFilterChange() {
    collectFilters(); collectRegion();
    $('f-custom').hidden = S.f.preset !== 'custom';
    S.page = 1; S.spage = 1; S.sel.clear(); S.listDirty = true; S.slistDirty = true;
    renderChips(); syncUrl(); refresh();
  }
  function setFilter(key, value) {
    if (key === 'preset') { S.f.preset = 'all'; S.f.from = ''; S.f.to = ''; }
    else if (key === 'include_test' || key === 'include_deleted') S.f[key] = false;
    else S.f[key] = value ?? '';
    writeFilters(); onFilterChange();
  }
  function applyClickFilter(key, value) {
    const nullish = /^\(/.test(value) ? '__null__' : value;
    if (key === 'region_combo') { const [c, r] = value.split(' / '); S.f.regionSel = `${c === '?' ? '' : c}\u0001${r === '?' ? '__null__' : r}`; if (c === '?') return; }
    else if (key === 'flagkind') return;
    else S.f[key] = nullish;
    writeFilters(); onFilterChange(); toast(`Filter: ${FIELD_NAME[key] || key} = ${filterLabel(key, nullish)}`);
  }

  // ───────────────────────── pengambilan data ─────────────────────────
  async function loadStats() {
    const my = ++S.seq;
    const { data, error } = await sb.rpc('admin_stats', { p_f: serverFilters() });
    if (my !== S.seq) return null;
    if (error) throw error;
    return data;
  }
  async function loadList() {
    const my = ++S.lseq;
    const { data, error } = await sb.rpc('admin_list', { p_f: serverFilters(), p_sort: S.sort, p_dir: S.dir, p_limit: S.size, p_offset: (S.page - 1) * S.size });
    if (my !== S.lseq) return null;
    if (error) throw error;
    return data;
  }
  // Sesi: hanya filter yang berlaku pada sesi (periode + perangkat/sumber/wilayah/bahasa); filter jawaban tidak berlaku.
  const SESSION_FILTER_KEYS = ['from', 'to', 'device_type', 'os', 'browser', 'src', 'entry_route', 'country', 'region', 'language', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];
  function sessionFilters(withStatus) {
    const all = serverFilters(), f = {};
    for (const k of SESSION_FILTER_KEYS) if (all[k]) f[k] = all[k];
    if (withStatus && S.sstatus) f.sstatus = S.sstatus;
    return f;
  }
  function ignoredForSessions() {
    const f = serverFilters();
    return ['answers', 'version', 'ad', 'flag', 'search', 'dur_min', 'dur_max', 'include_test', 'include_deleted'].filter((k) => f[k]);
  }
  async function loadSessStats() {
    const my = ++S.sseq;
    const { data, error } = await sb.rpc('admin_session_stats', { p_f: sessionFilters(false) });
    if (my !== S.sseq) return undefined;
    if (error) throw error;
    return data;
  }
  async function loadSessList() {
    const { data, error } = await sb.rpc('admin_session_list', { p_f: sessionFilters(true), p_sort: S.ssort, p_dir: S.sdir, p_limit: S.ssize, p_offset: (S.spage - 1) * S.ssize });
    if (error) throw error;
    return data;
  }
  async function refresh({ quiet = false } = {}) {
    if (!S.ready) return;
    S.loading = true;
    const dot = $('live-dot'); dot.className = 'live busy';
    if (!quiet) document.getElementById('main').classList.add('loading-fade');
    try {
      const prevTotal = S.stats?.total, prevAll = S.stats?.pipeline?.total_all;
      // Data sesi bersifat tambahan: kegagalannya tidak boleh menjatuhkan seluruh dasbor.
      const sessTask = loadSessStats().then((d) => ({ d }), (e) => ({ e }));
      const sListTask = S.tab === 'sesi' || S.slistDirty ? loadSessList().then((d) => ({ d }), (e) => ({ e })) : Promise.resolve(null);
      const [stats, list] = await Promise.all([loadStats(), S.tab === 'respons' || S.listDirty ? loadList() : Promise.resolve(null)]);
      const [ss, sl] = await Promise.all([sessTask, sListTask]);
      if (stats) S.stats = stats;
      if (list) { S.list = list; S.listDirty = false; }
      if (ss && ss.d !== undefined) { S.sess = ss.d; S.sessErr = null; } else if (ss?.e) S.sessErr = String(ss.e.message || ss.e);
      if (sl?.d) { S.slist = sl.d; S.slistDirty = false; } else if (sl?.e) S.sessErr = String(sl.e.message || sl.e);
      S.lastRefresh = Date.now(); setBanner('');
      dot.className = 'live on'; $('updated').textContent = 'Diperbarui ' + new Date().toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour12: false });
      if (quiet && prevAll != null && stats && stats.pipeline.total_all > prevAll) toast(`+${stats.pipeline.total_all - prevAll} respons baru`);
      if (stats) { window.Views.renderRingkasan(); window.Views.renderAnalitik(); }
      window.Views.renderRespons(); window.Views.renderSesi();
      if (S.tab === 'sistem') window.Views.renderSistem();
      void prevTotal;
    } catch (e) {
      dot.className = 'live err'; if (window.__DBG) console.error(e.stack);
      const m = String(e?.message || e);
      if (/jwt|expired|not authorized|401|403/i.test(m)) { setBanner('Sesi berakhir atau akses ditolak. Muat ulang halaman / masuk lagi.', true); }
      else setBanner('Gagal memuat data: ' + m + ' — mencoba lagi pada penyegaran berikutnya.', true);
    } finally { S.loading = false; document.getElementById('main').classList.remove('loading-fade'); }
  }
  function setBanner(msg, bad) { const b = $('banner'); b.textContent = msg || ''; b.hidden = !msg; b.classList.toggle('bad', !!bad); }

  let autoT = null;
  function stopAuto() { clearInterval(autoT); autoT = null; }
  function setAuto(sec) {
    S.auto = Number(sec) || 0; LS.set('ra_auto', String(S.auto)); stopAuto();
    if (!S.auto) return;
    autoT = setInterval(() => { if (!document.hidden && S.ready && !S.loading && Date.now() - S.lastRefresh >= S.auto * 1000 - 500) refresh({ quiet: true }); }, 1000);
  }

  // ───────────────────────── navigasi tab ─────────────────────────
  function setTab(t, focus) {
    S.tab = t;
    for (const b of document.querySelectorAll('.tabs [role=tab]')) { const on = b.dataset.tab === t; b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1; if (on && focus) b.focus(); }
    for (const n of TABS) $('panel-' + n).hidden = n !== t;
    syncUrl();
    if (t === 'respons' && S.listDirty) refresh({ quiet: true }); else if (t === 'respons') window.Views.renderRespons();
    if (t === 'sesi') { if (S.slistDirty) refresh({ quiet: true }); else window.Views.renderSesi(); }
    if (t === 'survei') window.Editor.render();
    if (t === 'sistem') window.Views.renderSistem();
  }

  async function startApp() {
    $('user-email').textContent = S.user.email; $('user-role').textContent = S.role === 'admin' ? 'admin' : 'penampil';
    await loadOptions();
    S.cols = LS.get('ra_cols', '') ? LS.get('ra_cols', '').split(',') : null;
    S.size = Number(LS.get('ra_size', '50')) || 50;
    readUrl(); populateFilters(); renderChips();
    S.ready = true; show('app');
    setTab(S.tab); window.Views.init(); window.Editor.init();
    $('auto-refresh').value = LS.get('ra_auto', '60'); setAuto($('auto-refresh').value);
    await refresh();
  }

  // ───────────────────────── ekspor via API ─────────────────────────
  async function authFetch(path, init = {}) {
    const { data } = await sb.auth.getSession();
    const token = data.session?.access_token;
    return fetch(path, { ...init, headers: { ...(init.headers || {}), Authorization: 'Bearer ' + token } });
  }
  async function exportCsv(sep, kind) {
    toast('Menyiapkan CSV…');
    try {
      const f = kind === 'sessions' ? sessionFilters(true) : serverFilters();
      const r = await authFetch('/api/admin-export?sep=' + sep + (kind === 'sessions' ? '&kind=sessions' : '') + '&f=' + encodeURIComponent(JSON.stringify(f)));
      if (!r.ok) throw new Error(r.status === 401 ? 'Akses ditolak / sesi berakhir' : 'Gagal (' + r.status + ')');
      const text = await r.text(), rows = r.headers.get('X-Row-Count');
      const name = (r.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/)?.[1] || `ruangaman-${kind === 'sessions' ? 'sesi' : 'survei'}-${U.stamp()}.csv`;
      U.download(name, text); toast(`CSV diunduh · ${int(Number(rows))} baris`);
    } catch (e) { toast('Ekspor gagal: ' + (e.message || e), true); }
  }

  // ───────────────────────── ekspor global untuk Views ─────────────────────────
  window.App = { S, sb, shortText, buildQuestions, loadOptions, populateFilters, $, LABEL, FLAG_NAME, FIELD_NAME, toast, confirmDlg, hydrate, refresh, setTab, setFilter, applyClickFilter, onFilterChange, exportCsv, authFetch, ignoredForSessions, activeFilters, filterLabel, serverFilters, setBanner, LS, signOut };

  // ───────────────────────── pemasangan event ─────────────────────────
  function wire() {
    $('form-login').addEventListener('submit', login);
    $('form-forgot').addEventListener('submit', forgot);
    $('form-setpw').addEventListener('submit', setPassword);
    $('form-mfa').addEventListener('submit', mfaSubmit);
    $('btn-forgot').addEventListener('click', () => { $('forgot-email').value = $('login-email').value; $('forgot-ok').hidden = true; setErr('forgot-err', ''); show('forgot'); });
    $('setpw-new').addEventListener('input', renderRules);
    $('btn-genpw').addEventListener('click', () => { const p = U.genPassword(20); const i = $('setpw-new'); i.value = p; i.type = 'text'; renderRules(); i.focus(); });
    $('btn-copypw').addEventListener('click', async () => { try { await navigator.clipboard.writeText($('setpw-new').value); toast('Disalin. Simpan di pengelola kata sandi.'); } catch { toast('Tidak bisa menyalin otomatis.', true); } });
    $('setpw-cancel').addEventListener('click', () => { show('app'); });
    document.addEventListener('click', (e) => {
      const t = e.target.closest('[data-toggle-pw]'); if (t) { const i = $(t.dataset.togglePw); const showing = i.type === 'text'; i.type = showing ? 'password' : 'text'; t.textContent = showing ? 'Tampilkan' : 'Sembunyikan'; return; }
      const g = e.target.closest('[data-go]'); if (g) { if (g.dataset.go === 'login') show('login'); else if (g.dataset.go === 'logout') signOut(); return; }
      const c = e.target.closest('[data-clear]'); if (c) { setFilter(c.dataset.clear, ''); return; }
      const hb = e.target.closest('[data-filter]'); if (hb) { applyClickFilter(hb.dataset.filter, hb.dataset.value); return; }
      if (!e.target.closest('.menu')) { $('menu-user').hidden = true; $('btn-user').setAttribute('aria-expanded', 'false'); }
      if (!e.target.closest('.colmenu')) document.querySelector('.colpop')?.setAttribute('hidden', '');
    });
    document.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('.hb.clickable, td.clickable')) { e.preventDefault(); applyClickFilter(e.target.dataset.filter, e.target.dataset.value); }
      if (!S.ready) return;
      if (e.key === 'Escape') window.Views.closeDrawer();
      const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName);
      if (!typing && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'r') { e.preventDefault(); refresh(); }
    });
    // tab: panah kiri/kanan
    $('scr-app').querySelector('.tabs').addEventListener('keydown', (e) => {
      const order = TABS, i = order.indexOf(S.tab), n = order.length;
      if (e.key === 'ArrowRight') { e.preventDefault(); setTab(order[(i + 1) % n], true); } else if (e.key === 'ArrowLeft') { e.preventDefault(); setTab(order[(i + n - 1) % n], true); }
    });
    for (const b of document.querySelectorAll('.tabs [role=tab]')) b.addEventListener('click', () => setTab(b.dataset.tab));
    // filter
    const deb = U.debounce(onFilterChange, 350);
    $('filterbar').addEventListener('change', (e) => { if (e.target.id === 'f-search') return; onFilterChange(); });
    $('filterbar').addEventListener('input', (e) => { if (e.target.id === 'f-search' || e.target.id === 'f-dur_min' || e.target.id === 'f-dur_max') deb(); });
    $('btn-more').addEventListener('click', () => { const x = $('f-extra'); x.hidden = !x.hidden; $('btn-more').setAttribute('aria-expanded', String(!x.hidden)); $('btn-more').textContent = x.hidden ? 'Filter lainnya ▾' : 'Filter lainnya ▴'; });
    $('btn-reset').addEventListener('click', () => { S.f = blankFilters(); writeFilters(); onFilterChange(); });
    $('btn-refresh').addEventListener('click', () => refresh());
    $('auto-refresh').addEventListener('change', (e) => setAuto(e.target.value));
    // menu pengguna
    $('btn-user').addEventListener('click', () => { const m = $('menu-user'); m.hidden = !m.hidden; $('btn-user').setAttribute('aria-expanded', String(!m.hidden)); });
    $('btn-signout').addEventListener('click', signOut);
    $('btn-chpw').addEventListener('click', () => { $('menu-user').hidden = true; showSetPw('change'); });
    // tooltip grafik
    const tt = $('tooltip');
    const place = (e) => { tt.style.left = Math.min(e.clientX + 14, innerWidth - 300) + 'px'; tt.style.top = e.clientY + 16 + 'px'; };
    document.addEventListener('mouseover', (e) => { const t = e.target.closest?.('[data-tip]'); if (t) { tt.textContent = t.dataset.tip; tt.hidden = false; place(e); } });
    document.addEventListener('mousemove', (e) => { if (!tt.hidden) place(e); });
    document.addEventListener('mouseout', (e) => { if (e.target.closest?.('[data-tip]')) tt.hidden = true; });
  }

  async function boot() {
    wire();
    sb.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_OUT' && S.ready) { S.ready = false; stopAuto(); show('login'); } });
    const { data } = await sb.auth.getSession();
    if (!data.session) return show('login');
    afterAuth(data.session);
  }
  window.addEventListener('DOMContentLoaded', boot);
})();
