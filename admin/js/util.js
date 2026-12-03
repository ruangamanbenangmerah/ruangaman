// Util umum dasbor admin. Semua teks dari pengguna WAJIB lewat esc() sebelum masuk innerHTML.
(function () {
  const U = {};
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  U.esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
  U.int = (n) => (n === null || n === undefined || Number.isNaN(Number(n)) ? '—' : Number(n).toLocaleString('id-ID'));
  U.pct = (n, total, d = 1) => (total ? ((n / total) * 100).toLocaleString('id-ID', { maximumFractionDigits: d, minimumFractionDigits: 0 }) + '%' : '—');
  U.dur = (ms) => {
    if (ms === null || ms === undefined) return '—';
    const s = Math.round(ms / 1000);
    if (s < 60) return s + ' dtk';
    const m = Math.floor(s / 60), r = s % 60;
    return m < 60 ? `${m} mnt ${r} dtk` : `${Math.floor(m / 60)} j ${m % 60} mnt`;
  };
  const TZ = 'Asia/Jakarta';
  const dtf = new Intl.DateTimeFormat('id-ID', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  U.dt = (iso) => { if (!iso) return '—'; const d = new Date(iso); return Number.isNaN(d.getTime()) ? '—' : dtf.format(d).replace(/\./g, ':').replace(',', ''); };
  U.rel = (iso) => {
    if (!iso) return 'belum ada';
    const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
    if (s < 60) return 'baru saja'; if (s < 3600) return Math.floor(s / 60) + ' mnt lalu';
    if (s < 86400) return Math.floor(s / 3600) + ' jam lalu'; return Math.floor(s / 86400) + ' hari lalu';
  };
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  U.MONTHS = MONTHS;
  U.dshort = (ymd) => { const [y, m, d] = String(ymd).split('-'); return `${+d} ${MONTHS[+m - 1]}`; };
  U.dlong = (ymd) => { const [y, m, d] = String(ymd).split('-'); return `${+d} ${MONTHS[+m - 1]} ${y}`; };
  U.DOW = ['', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];

  // tanggal WIB (UTC+7, tanpa DST) sebagai 'YYYY-MM-DD'
  U.today = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
  U.addDays = (ymd, n) => { const d = new Date(ymd + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  U.monthStart = (ymd) => ymd.slice(0, 7) + '-01';
  U.range = (preset, custom) => {
    const t = U.today();
    switch (preset) {
      case 'today': return { from: t, to: t };
      case 'yesterday': { const y = U.addDays(t, -1); return { from: y, to: y }; }
      case '7d': return { from: U.addDays(t, -6), to: t };
      case '30d': return { from: U.addDays(t, -29), to: t };
      case 'month': return { from: U.monthStart(t), to: t };
      case 'lastmonth': { const ms = U.monthStart(t); const le = U.addDays(ms, -1); return { from: U.monthStart(le), to: le }; }
      case 'custom': return { from: custom?.from || '', to: custom?.to || '' };
      default: return { from: '', to: '' };
    }
  };
  // state UI → filter jsonb server (tanggal WIB inklusif → rentang ISO [from, to+1hari))
  U.serverFilters = (st) => {
    const f = {};
    const r = U.range(st.preset, st);
    if (r.from) f.from = new Date(r.from + 'T00:00:00+07:00').toISOString();
    if (r.to) f.to = new Date(new Date(r.to + 'T00:00:00+07:00').getTime() + 86400000).toISOString();
    for (const k of ['device_type', 'os', 'browser', 'src', 'entry_route', 'country', 'region', 'language', 'flag', 'search', 'version', 'ad', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']) if (st[k]) f[k] = st[k];
    for (const k of Object.keys(st)) if (k.startsWith('a_') && st[k]) (f.answers = f.answers || {})[k.slice(2)] = st[k]; // filter jawaban per pertanyaan
    if (st.dur_min !== '' && st.dur_min != null && !Number.isNaN(Number(st.dur_min))) f.dur_min = Math.round(Number(st.dur_min) * 1000);
    if (st.dur_max !== '' && st.dur_max != null && !Number.isNaN(Number(st.dur_max))) f.dur_max = Math.round(Number(st.dur_max) * 1000);
    if (st.include_test) f.include_test = true;
    if (st.include_deleted) f.include_deleted = true;
    return f;
  };

  // CSV aman (kutip semua, netralkan rumus, BOM UTF-8) — sama dengan sisi server
  U.safeCell = (v) => {
    if (v === null || v === undefined) return '';
    let s = Array.isArray(v) ? v.join(' | ') : typeof v === 'object' ? JSON.stringify(v) : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  };
  U.csv = (header, rows, sep = ',') => '﻿' + [header, ...rows].map((r) => r.map(U.safeCell).join(sep)).join('\r\n') + '\r\n';
  U.download = (name, text, mime = 'text/csv;charset=utf-8') => {
    const url = URL.createObjectURL(new Blob([text], { type: mime }));
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };
  U.stamp = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 16).replace(/[-:T]/g, '');

  // kata sandi acak kuat (tanpa karakter yang mudah tertukar)
  U.genPassword = (len = 20) => {
    const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnpqrstuvwxyz', '23456789', '!@#$%^&*-_=+?'];
    const all = sets.join('');
    const rnd = (n) => { const b = new Uint32Array(1); const lim = Math.floor(0x100000000 / n) * n; let x; do { crypto.getRandomValues(b); x = b[0]; } while (x >= lim); return x % n; };
    const out = sets.map((s) => s[rnd(s.length)]);
    while (out.length < len) out.push(all[rnd(all.length)]);
    for (let i = out.length - 1; i > 0; i--) { const j = rnd(i + 1); [out[i], out[j]] = [out[j], out[i]]; }
    return out.join('');
  };
  U.pwChecks = (pw) => [
    ['Minimal 12 karakter', pw.length >= 12], ['Ada huruf besar dan kecil', /[a-z]/.test(pw) && /[A-Z]/.test(pw)],
    ['Ada angka', /\d/.test(pw)], ['Ada simbol', /[^A-Za-z0-9]/.test(pw)],
  ];
  U.debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  window.U = U;
})();
