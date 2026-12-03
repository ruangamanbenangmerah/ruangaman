// Dasbor admin — bagian 2: tampilan (Ringkasan, Respons, Analitik, Sistem, panel detail).
(function () {
  'use strict';
  const { esc, int, pct } = U;
  const A = window.App;
  const { S, sb, $, LABEL, toast, confirmDlg, hydrate } = A;
  const H = Charts.hbars;
  // Nama langkah = pertanyaan ke-N pada versi survei yang aktif (langkah n ↔ pertanyaan ke-n).
  const liveQs = () => (S.versions.find((v) => v.status === 'live')?.definition?.questions) || [];
  const STEP_NAME = new Proxy({}, { get: (_, k) => { const q = liveQs()[Number(k) - 1]; return q ? `Q${Number(k)} · ${A.shortText(q.text, 26)}` : undefined; } });
  const choiceQs = () => S.qs.filter((q) => q.type !== 'text');
  const hasData = (arr) => Array.isArray(arr) && arr.length > 0;
  /** Panel yang disembunyikan bila datanya kosong (tidak ada gunanya tampil "tidak tersedia"). */
  const panelIf = (arr, ...a) => (hasData(arr) ? panel(...a) : '');
  const dtype = (v) => LABEL.device_type[v] || v;
  const isAdmin = () => S.role === 'admin';

  // ───────────────────────── bagian umum ─────────────────────────
  function filterSummary() {
    const a = A.activeFilters();
    return a.length ? a.map(([, l, v]) => `${l}: ${v}`).join(' · ') : 'Tanpa filter (semua data, tidak termasuk data uji/terhapus)';
  }
  function actionsBar() {
    return `<div class="row gap">
      <button class="ghost sm" data-act="csv-comma" title="Unduh semua baris sesuai filter (pemisah koma)">⬇ CSV data</button>
      <button class="ghost sm" data-act="csv-semi" title="Untuk Excel versi Indonesia (pemisah titik koma)">⬇ CSV (Excel ID)</button>
      <button class="ghost sm" data-act="csv-analytics">⬇ CSV analitik</button>
      <button class="ghost sm" data-act="print">🖨 Cetak / PDF</button></div>`;
  }
  function printHead() {
    return `<div class="print-head"><h1>Laporan statistik survei · Ruang Aman · Benang Merah</h1><p>Dibuat: ${esc(U.dt(new Date().toISOString()))} WIB · oleh ${esc(S.user?.email || '')}</p><p>Filter: ${esc(filterSummary())}</p></div>`;
  }
  const kpi = (label, value, sub, cls = '') => `<div class="kpi ${cls}"><div class="l">${esc(label)}</div><div class="v">${value}</div><div class="s">${sub || '&nbsp;'}</div></div>`;
  const panel = (title, body, { sub = '', right = '', cls = '' } = {}) => `<section class="panel ${cls}"><header><div><h2>${esc(title)}</h2>${sub ? `<p>${esc(sub)}</p>` : ''}</div>${right}</header>${body}</section>`;
  const dayLabel = (k) => { const d = new Date(k + 'T00:00:00Z').getUTCDay(); return `${['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'][d]}, ${U.dlong(k)}`; };

  // ───────────────────────── Sesi: selesai vs tidak selesai ─────────────────────────
  const SSTAT = { completed: ['Selesai', 'done'], abandoned: ['Tidak selesai', 'aband'], in_progress: ['Sedang mengisi', 'prog'] };
  function sessNums(ss) {
    const fin = ss.completed + ss.abandoned;
    return { fin, rate: fin ? (ss.completed / fin) * 100 : null };
  }
  function sessKpis(ss) {
    const { rate } = sessNums(ss);
    return [
      kpi('Mulai mengisi', int(ss.started), 'sesi unik yang membuka survei'),
      kpi('Selesai', int(ss.completed), `median ${U.dur(ss.median_complete_ms)}`, 'ok'),
      kpi('Tidak selesai', int(ss.abandoned), `berhenti, median ${U.dur(ss.median_abandon_ms)}`, ss.abandoned ? 'warn' : ''),
      kpi('Sedang mengisi', int(ss.in_progress), 'aktif < 30 menit lalu'),
      kpi('Tingkat penyelesaian', rate === null ? '—' : rate.toLocaleString('id-ID', { maximumFractionDigits: 1 }) + '%', 'selesai ÷ (selesai + tidak selesai)'),
    ].join('');
  }
  function renderSessStrip() {
    if (S.sessErr && !S.sess) return `<div class="banner bad">Data sesi belum bisa dimuat: ${esc(S.sessErr)}</div>`;
    const ss = S.sess; if (!ss) return '';
    if (!ss.started) return `<p class="note">Belum ada sesi pengisian yang terlacak pada filter ini. Sesi tercatat sejak pelacakan selesai/tidak-selesai aktif. <button class="link" data-go-tab="sesi">Lihat tab Sesi →</button></p>`;
    return `<div class="stat-row">${sessKpis(ss)}</div>`;
  }

  // ───────────────────────── Ringkasan ─────────────────────────
  function seriesFor(mode) {
    const st = S.stats, r = U.range(S.f.preset, S.f), today = U.today();
    const from = r.from || st.by_day[0]?.k || '', to = r.to && r.to < today ? r.to : today;
    const daily = from ? Charts.fillDays(st.by_day, from, to < from ? from : to) : [];
    if (mode === 'day') return { type: 'cols', items: daily, label: (i) => U.dshort(i.k), tipFn: (i) => `${dayLabel(i.k)}: ${int(i.n)} respons`, avg: 7 };
    if (mode === 'week') return { type: 'cols', items: st.by_week, label: (i) => U.dshort(i.k), tipFn: (i) => `Minggu mulai ${U.dlong(i.k)}: ${int(i.n)} respons` };
    if (mode === 'month') return { type: 'cols', items: st.by_month, label: (i) => `${U.MONTHS[+i.k.slice(5, 7) - 1]} ${i.k.slice(2, 4)}`, tipFn: (i) => `${U.MONTHS[+i.k.slice(5, 7) - 1]} ${i.k.slice(0, 4)}: ${int(i.n)} respons` };
    let c = 0; // kumulatif
    return { type: 'line', items: daily.map((d) => ({ k: d.k, n: (c += d.n) })), label: (i) => U.dshort(i.k) };
  }
  function renderTS() {
    const el = $('ts-body'); if (!el) return;
    const s = seriesFor(S.tsMode);
    el.innerHTML = (s.type === 'line' ? Charts.line(s.items, { label: s.label }) : Charts.columns(s.items, { label: s.label, tipFn: s.tipFn, avg: s.avg || 0 }))
      + Charts.dataTable(s.items, ['Periode', 'Jumlah'], (i) => i.k);
    for (const b of document.querySelectorAll('[data-ts]')) b.setAttribute('aria-pressed', String(b.dataset.ts === S.tsMode));
    hydrate(el);
  }
  const fill24 = (arr) => { const m = new Map(arr.map((x) => [x.k, x.n])); return Array.from({ length: 24 }, (_, h) => ({ k: h, n: m.get(h) || 0, label: String(h).padStart(2, '0') })); };
  const fill7 = (arr) => { const m = new Map(arr.map((x) => [x.k, x.n])); return Array.from({ length: 7 }, (_, i) => ({ k: i + 1, n: m.get(i + 1) || 0, label: U.DOW[i + 1] })); };
  const pctOf = (n, t) => (t ? ((n / t) * 100).toFixed(0) + '%' : '—');

  const QCOLORS = ['#750054', '#2F5DA8', '#C94F7C', '#1B9C85', '#FFAF42', '#6C5CE7'];
  function qPanels(st) {
    const out = [];
    choiceQs().forEach((q, i) => {
      const d = st.questions?.[q.key]; if (!d || !d.answered) return;
      const multi = q.type === 'multi';
      const lab = new Map(q.options.map((o) => [o.value, o.label]));
      const items = (d.dist || []).map((x) => ({ k: lab.get(x.k) || x.k, n: x.n, raw: x.k }));
      out.push(panel(q.short, H(items.map((x) => ({ k: x.k, n: x.n })), { total: multi ? st.total : d.answered, clickKey: 'a_' + q.key, color: QCOLORS[i % QCOLORS.length], max: 10, rawValue: (x) => (items.find((y) => y.k === x.k) || {}).raw }),
        { sub: `${int(d.answered)} dari ${int(d.asked)} menjawab${multi ? ' · boleh pilih lebih dari satu' : ''}${q.required ? '' : ' · opsional'} · klik baris untuk memfilter` }));
    });
    let html = '';
    for (let i = 0; i < out.length; i += 3) html += `<div class="grid g3">${out.slice(i, i + 3).join('')}</div>`;
    return html;
  }
  function renderRingkasan() {
    const st = S.stats; if (!st) return;
    const yest = st.by_day.find((d) => d.k === U.addDays(U.today(), -1))?.n || 0;
    const avgDay = st.days_active ? st.total / st.days_active : 0;
    const p = st.pipeline;
    const kpis = [
      kpi('Total respons', int(st.total), `${int(Math.round(avgDay * 10) / 10)} / hari aktif · ${int(st.days_active)} hari aktif`),
      kpi('Hari ini (WIB)', int(st.today), `Kemarin: ${int(yest)}`),
      kpi('7 hari terakhir', int(st.last7), `${int(Math.round((st.last7 / 7) * 10) / 10)} / hari`),
      kpi('Median durasi isi', U.dur(st.median_duration_ms), `P90: ${U.dur(st.p90_duration_ms)}`),
      kpi('Mengisi jawaban teks', int(st.text_filled ?? st.q3_filled), `${pct(st.text_filled ?? st.q3_filled, st.total)} dari respons`),
      kpi('Ditandai', int(st.flagged), `${pct(st.flagged, st.total)} · duplikat dicurigai ${int(st.dup_suspect)}`, st.flagged ? 'warn' : ''),
      kpi('Belum masuk Sheets', int(st.unsynced), st.unsynced ? 'akan dikirim otomatis' : 'semua tercadangkan', st.unsynced ? 'warn' : 'ok'),
      kpi('Respons terakhir', `<span class="small">${esc(U.rel(st.last_at))}</span>`, esc(U.dt(st.last_at))),
    ].join('');
    const funnel = (st.funnel || []).map((f) => ({ k: STEP_NAME[f.k] || 'Langkah ' + f.k, n: f.n }));
    const views1 = st.funnel?.[0]?.n || 0;
    const emptyAll = p.total_all === 0
      ? `<div class="banner">Belum ada respons masuk. Setelah survei diisi, angka dan grafik muncul di sini.</div>` : (st.total === 0 ? `<div class="banner">Tidak ada data yang cocok dengan filter. <button class="link" data-act="reset">Reset filter</button></div>` : '');
    $('panel-ringkasan').innerHTML = `${printHead()}
      <div class="page-head"><div><h1>Ringkasan</h1><p>${esc(filterSummary())}</p></div>${actionsBar()}</div>${emptyAll}
      <div class="kpis">${kpis}</div>
      ${renderSessStrip()}
      <div class="grid">${panel('Tren respons', '<div id="ts-body"></div>', { sub: 'Waktu WIB (UTC+7). Garis oranye = rata-rata 7 hari.', right: `<div class="seg" role="group" aria-label="Skala waktu"><button data-ts="day" aria-pressed="true">Harian</button><button data-ts="week" aria-pressed="false">Mingguan</button><button data-ts="month" aria-pressed="false">Bulanan</button><button data-ts="cum" aria-pressed="false">Kumulatif</button></div>` })}</div>
      ${qPanels(st)}
      <div class="grid g2">
        ${panel('Perangkat', Charts.donut(st.device_type.map((d) => ({ k: dtype(d.k), n: d.n }))) + H(st.os, { total: st.total, clickKey: 'os', color: '#1B9C85', max: 6 }), { sub: 'Jenis perangkat & sistem operasi' })}
      </div>
      <div class="grid g2">
        ${panel('Jam pengisian (WIB)', Charts.columns(fill24(st.by_hour), { width: 560, height: 200, label: (i) => i.label, every: 2, tipFn: (i) => `Pukul ${i.label}:00 — ${int(i.n)} respons`, color: '#2F5DA8' }))}
        ${panel('Hari dalam seminggu', Charts.columns(fill7(st.by_dow), { width: 560, height: 200, label: (i) => i.label, every: 1, tipFn: (i) => `${i.label}: ${int(i.n)} respons`, color: '#1B9C85' }))}
      </div>
      <div class="grid">${panel('Kapan responden mengisi? (hari × jam)', Charts.heatmap(st.by_dow_hour), { sub: 'Makin pekat = makin banyak respons' })}</div>
      <div class="grid g2">
        ${panel('Corong pengisian (sesi unik)', H(funnel, { total: views1 || undefined, color: '#750054' }) + `<p class="muted small">Selesai terkirim: <b>${int(st.submit_ok_sessions)}</b> sesi · gagal kirim: <b>${int(st.submit_fail_sessions)}</b> sesi · ${views1 ? 'penyelesaian ' + pctOf(st.submit_ok_sessions, views1) + ' dari yang membuka Q1' : ''}</p>`, { sub: 'Berapa orang yang sampai ke tiap pertanyaan (tanpa isi jawaban)' })}
        ${panel('Lama mengisi', Charts.columns(st.dur_hist.map((d) => ({ k: d.k, n: d.n, label: d.k })), { width: 560, height: 200, label: (i) => i.label, every: 1, color: '#C94F7C', tipFn: (i) => `${i.k}: ${int(i.n)} respons` }), { sub: `Median ${U.dur(st.median_duration_ms)} · P90 ${U.dur(st.p90_duration_ms)}` })}
      </div>`;
    renderTS(); hydrate($('panel-ringkasan'));
  }

  function sessRateGrid(ss) {
    const some = (k) => (ss[k] || []).some((x) => !/^\((tanpa|tidak)/.test(String(x.k)));
    const defs = [['by_src', 'Penyelesaian per sumber (?src=)', 'Sumber', 'src'], ['by_entry', 'Penyelesaian per halaman masuk', 'Halaman masuk', 'entry_route'],
      ['by_utm_source', 'Penyelesaian per utm_source', 'utm_source', 'utm_source'], ['by_utm_medium', 'Penyelesaian per utm_medium', 'utm_medium', 'utm_medium'],
      ['by_utm_campaign', 'Penyelesaian per utm_campaign', 'utm_campaign', 'utm_campaign'], ['by_utm_content', 'Penyelesaian per utm_content', 'utm_content', 'utm_content'], ['by_utm_term', 'Penyelesaian per utm_term', 'utm_term', 'utm_term']];
    const cells = defs.filter((d) => some(d[0])).map((d) => panel(d[1], Charts.rateTable(ss[d[0]], d[2], d[3])));
    let g = '';
    for (let i = 0; i < cells.length; i += 2) g += `<div class="grid g2">${cells.slice(i, i + 2).join('')}</div>`;
    return g;
  }

  // ───────────────────────── Sesi (tab) ─────────────────────────
  const SCOLS = [
    { l: 'Mulai (WIB)', sort: 'first_seen', cls: 'nowrap', r: (x) => esc(U.dt(x.first_seen)) },
    { l: 'utm_source', sort: 'utm_source', cls: 'nowrap', r: (x) => (x.utm_source ? esc(x.utm_source) : '<span class="muted">—</span>') },
    { l: 'utm_campaign', sort: 'utm_campaign', cls: 'nowrap', r: (x) => (x.utm_campaign ? esc(x.utm_campaign) : '<span class="muted">—</span>') },
    { l: 'Status', sort: 'status', cls: 'nowrap', r: (x) => { const [t, c] = SSTAT[x.status] || [x.status, '']; return `<span class="pill ${c}">${esc(t)}</span>`; } },
    { l: 'Langkah terjauh', sort: 'max_step', cls: 'nowrap', r: (x) => esc(STEP_NAME[x.max_step] || (x.max_step ? 'Langkah ' + x.max_step : 'Baru dibuka')) },
    { l: 'Lama', sort: 'elapsed_ms', cls: 'num nowrap', r: (x) => esc(U.dur(x.elapsed_ms)) },
    { l: 'Terakhir aktif', sort: 'last_seen', cls: 'nowrap', r: (x) => esc(U.dt(x.last_seen)) },
    { l: 'Perangkat', sort: 'device_type', cls: 'nowrap', r: (x) => esc(dtype(x.device_type) || '—') },
    { l: 'OS', sort: 'os', cls: 'nowrap', r: (x) => esc(x.os || '—') },
    { l: 'Browser', sort: 'browser', cls: 'nowrap', r: (x) => esc(x.browser || '—') },
    { l: 'Sumber', sort: 'src', r: (x) => (x.src ? esc(x.src) : '<span class="muted">—</span>') },
    { l: 'Halaman masuk', sort: 'entry_route', r: (x) => esc(x.entry_route || '—') },
    { l: 'Wilayah', r: (x) => esc((x.country || '?') + ' / ' + (x.region || '?')) },
    { l: 'Keluar tab?', r: (x) => (x.left_flag ? 'ya' : '—'), cls: 'nowrap' },
  ];
  function renderSesi() {
    const el = $('panel-sesi'); if (!el) return;
    const ss = S.sess;
    if (!ss) { el.innerHTML = `<div class="page-head"><div><h1>Sesi</h1></div></div>${S.sessErr ? `<div class="banner bad">Data sesi belum bisa dimuat: ${esc(S.sessErr)}</div>` : '<p class="muted">Memuat…</p>'}`; return; }
    const ign = A.ignoredForSessions(), { total, rows } = S.slist, pages = Math.max(1, Math.ceil(total / S.ssize));
    if (S.spage > pages) { S.spage = pages; S.slistDirty = true; A.refresh({ quiet: true }); return; }
    const from = total ? (S.spage - 1) * S.ssize + 1 : 0, to = Math.min(total, S.spage * S.ssize);
    const noTrace = Math.max(0, (ss.submissions_in_range || 0) - ss.completed);
    const reachTot = ss.reach?.[0]?.n || 0;
    const reach = (ss.reach || []).map((r) => ({ k: STEP_NAME[r.k] || 'Langkah ' + r.k, n: r.n }));
    const stop = (ss.abandoned_at || []).map((r) => ({ k: STEP_NAME[r.k] || (r.k ? 'Langkah ' + r.k : 'Baru dibuka, belum menjawab'), n: r.n })).sort((a, b) => b.n - a.n);
    const byDay = (ss.by_day || []).map((d) => ({ k: d.k, vals: [d.completed, d.abandoned, Math.max(0, d.started - d.completed - d.abandoned)] }));
    const series = [{ label: 'Selesai', color: '#1B9C85' }, { label: 'Tidak selesai', color: '#C94F7C' }, { label: 'Sedang mengisi', color: '#FFAF42' }];
    const head = SCOLS.map((c) => {
      const cur = c.sort && S.ssort === c.sort, arrow = cur ? (S.sdir === 'asc' ? '▲' : '▼') : '';
      return `<th class="${c.cls || ''}" scope="col"${c.sort ? ` aria-sort="${cur ? (S.sdir === 'asc' ? 'ascending' : 'descending') : 'none'}"` : ''}>${c.sort ? `<button data-ssort="${c.sort}" title="Urutkan">${esc(c.l)} <span class="arr">${arrow}</span></button>` : esc(c.l)}</th>`;
    }).join('');
    const body = rows.map((x) => `<tr aria-label="Sesi ${esc(U.dt(x.first_seen))}">${SCOLS.map((c) => `<td class="${c.cls || ''}">${c.r(x)}</td>`).join('')}</tr>`).join('');
    const sub = (v, l) => `<button data-sstatus="${v}" aria-pressed="${S.sstatus === v}">${l}</button>`;
    el.innerHTML = `${printHead()}
      <div class="page-head"><div><h1>Sesi pengisian</h1><p>${esc(filterSummary())}</p></div>
        <div class="row gap"><button class="ghost sm" data-act="csv-sessions">⬇ CSV sesi</button><button class="ghost sm" data-act="csv-analytics">⬇ CSV analitik</button><button class="ghost sm" data-act="print">🖨 Cetak / PDF</button></div></div>
      <p class="note">Mencatat <b>semua</b> yang membuka survei — yang selesai maupun yang berhenti di tengah. Untuk yang tidak selesai hanya disimpan <b>langkah terjauh, lama, dan data teknis kasar</b>; <b>jawaban tidak disimpan</b> kecuali setelah menekan Kirim.${ign.length ? ` Filter jawaban/kualitas yang aktif tidak berlaku di tab ini.` : ''}</p>
      <div class="stat-row">${sessKpis(ss)}</div>
      ${noTrace ? `<p class="note">${int(noTrace)} respons pada periode ini tidak punya jejak sesi (mis. pemblokir iklan/skrip, atau dikirim sebelum pelacakan sesi aktif) — angka “Selesai” memang bisa sedikit di bawah total respons.</p>` : ''}
      <div class="grid">${panel('Mulai, selesai, dan berhenti per hari', Charts.stacked(byDay, series, { label: (i) => U.dshort(i.k), tipFn: (i) => `${dayLabel(i.k)} — Selesai: ${int(i.vals[0])} · Tidak selesai: ${int(i.vals[1])} · Mengisi: ${int(i.vals[2])}` }), { sub: 'Berdasarkan hari sesi dimulai (WIB)' })}</div>
      <div class="grid g2">
        ${panel('Berapa yang sampai ke tiap pertanyaan', H(reach, { total: reachTot || undefined, color: '#750054', max: 5 }) + `<p class="muted small">Persen terhadap yang membuka survei. Pertanyaan bersyarat hanya muncul bila syaratnya terpenuhi.</p>`, { sub: 'Sesi yang mencapai langkah tersebut' })}
        ${panel('Di mana yang tidak selesai berhenti', H(stop, { total: ss.abandoned || undefined, color: '#C94F7C', max: 6, empty: 'Belum ada yang berhenti di tengah 🎉' }), { sub: 'Langkah terjauh yang sempat dibuka' })}
      </div>
      <div class="grid g3">
        ${panel('Penyelesaian per perangkat', Charts.rateTable(ss.by_device_type || [], 'Perangkat', 'device_type', dtype))}
        ${panel('Penyelesaian per OS', Charts.rateTable(ss.by_os || [], 'OS', 'os'))}
        ${panel('Penyelesaian per browser', Charts.rateTable(ss.by_browser || [], 'Browser', 'browser'))}
      </div>
      ${sessRateGrid(ss)}
      <section class="panel"><header><div><h2>Daftar sesi</h2><p>Satu baris per orang yang membuka survei (tanpa jawaban).</p></div></header>
        <div class="subtabs" role="group" aria-label="Status sesi">${sub('', 'Semua')}${sub('completed', 'Selesai')}${sub('abandoned', 'Tidak selesai')}${sub('in_progress', 'Sedang mengisi')}</div>
        <div class="tbar"><span><b>${int(total)}</b> sesi${total ? ` · menampilkan ${int(from)}–${int(to)}` : ''}</span><span class="grow"></span>
          <label class="sr-only" for="spg-size">Baris per halaman</label><select id="spg-size" class="sm">${[25, 50, 100, 200].map((n) => `<option value="${n}" ${n === S.ssize ? 'selected' : ''}>${n} / halaman</option>`).join('')}</select></div>
        <div class="tablewrap"><table class="data"><caption class="sr-only">Daftar sesi pengisian survei</caption><thead><tr>${head}</tr></thead><tbody>${body || `<tr><td colspan="${SCOLS.length}" class="empty">Belum ada sesi yang cocok dengan filter.</td></tr>`}</tbody></table></div>
        <div class="pager"><span class="muted small">Halaman ${S.spage} dari ${int(pages)}</span><span class="grow"></span>
          <button class="ghost sm" data-spage="first" ${S.spage <= 1 ? 'disabled' : ''} aria-label="Halaman pertama">«</button><button class="ghost sm" data-spage="prev" ${S.spage <= 1 ? 'disabled' : ''}>‹ Sebelumnya</button>
          <button class="ghost sm" data-spage="next" ${S.spage >= pages ? 'disabled' : ''}>Berikutnya ›</button><button class="ghost sm" data-spage="last" ${S.spage >= pages ? 'disabled' : ''} aria-label="Halaman terakhir">»</button></div>
      </section>`;
    hydrate(el);
  }

  // ───────────────────────── Analitik ─────────────────────────
  function matrix(rows) {
    const as = [...new Set(rows.map((r) => r.a))], bs = [...new Set(rows.map((r) => r.b))];
    if (!rows.length) return '<p class="empty">Belum ada data.</p>';
    const m = new Map(rows.map((r) => [r.a + '\u0001' + r.b, r.n]));
    return `<table class="mx"><thead><tr><th>Q1 ↓ / Q5 →</th>${bs.map((b) => `<th>${esc(b)}</th>`).join('')}<th>Total</th></tr></thead><tbody>${as.map((a) => { const t = bs.reduce((x, b) => x + (m.get(a + '\u0001' + b) || 0), 0); return `<tr><td>${esc(a)}</td>${bs.map((b) => `<td>${int(m.get(a + '\u0001' + b) || 0)}</td>`).join('')}<td><b>${int(t)}</b></td></tr>`; }).join('')}</tbody></table>`;
  }
  function renderAnalitik() {
    const st = S.stats; if (!st) return;
    const T = st.total;
    const real = (arr, re) => hasData(arr) && arr.some((x) => !re.test(String(x.k)));
    const cells = [
      panel('Jenis perangkat', Charts.donut(st.device_type.map((d) => ({ k: dtype(d.k), n: d.n })))),
      panel('Sistem operasi', H(st.os, { total: T, clickKey: 'os', color: '#1B9C85' })),
      panel('Browser', H(st.browser, { total: T, clickKey: 'browser', color: '#2F5DA8' })),
      hasData(st.device_model) ? panel('Model perangkat (top 15)', H(st.device_model, { total: T, color: '#6C5CE7' }), { sub: 'Hanya dari browser yang menyediakannya' }) : '',
      real(st.src, /^\(tanpa/) ? panel('Sumber (?src=)', H(st.src, { total: T, clickKey: 'src', color: '#FFAF42' }), { sub: 'Tag kampanye pada tautan, mis. ?src=instagram' }) : '',
      real(st.entry_route, /^\(tidak/) ? panel('Halaman masuk', H(st.entry_route, { total: T, clickKey: 'entry_route', color: '#750054' })) : '',
      real(st.referrer, /^\(langsung/) ? panel('Situs perujuk (referrer)', H(st.referrer, { total: T, color: '#C94F7C' }), { sub: 'Domain asal klik, bila ada' }) : '',
      real(st.region, /^\? \/ \?$/) ? panel('Wilayah (negara / provinsi)', H(st.region, { total: T, clickKey: 'region_combo', color: '#1B9C85' }), { sub: 'Perkiraan kasar dari jaringan; IP tidak disimpan' }) : '',
      real(st.language, /^\(tidak/) ? panel('Bahasa browser', H(st.language, { total: T, clickKey: 'language', color: '#2F5DA8' })) : '',
      real(st.net_type, /^\(tidak/) ? panel('Jenis koneksi', H(st.net_type, { total: T, color: '#8D8EA8' }), { sub: 'Hanya jika browser melaporkannya' }) : '',
      panel('Penanda kualitas data', H(st.flags.map((f) => ({ k: LABEL.flagKind(f.k), n: f.n })), { total: T, color: '#B3261E', empty: 'Tidak ada data yang ditandai 🎉' }), { sub: 'Satu respons bisa punya beberapa penanda' }),
      hasData(st.q1_q5) && S.qs.some((q) => q.key === 'q1') && S.qs.some((q) => q.key === 'q5') && st.questions?.q5?.answered ? panel('Jawaban Q1 × Q5', matrix(st.q1_q5), { sub: 'Silang antara Q1 dan Q5 (versi 1)' }) : '',
    ].filter(Boolean);
    let grid = '';
    for (let i = 0; i < cells.length; i += 3) grid += `<div class="grid g3">${cells.slice(i, i + 3).join('')}</div>`;
    $('panel-analitik').innerHTML = `${printHead()}
      <div class="page-head"><div><h1>Analitik</h1><p>Teknis & sumber trafik responden — ${esc(filterSummary())}</p></div>${actionsBar()}</div>
      <p class="muted small">Seluruh data teknis anonim: tidak memakai izin lokasi, tidak menyimpan IP mentah. Wilayah = perkiraan kasar (negara/provinsi) dari jaringan. Panel tanpa data otomatis disembunyikan.</p>
      ${adSection(st)}
      ${grid}
      <div class="grid g2">
        ${panel('Tren mingguan', Charts.columns(st.by_week.map((w) => ({ ...w })), { width: 640, label: (i) => U.dshort(i.k), height: 200, tipFn: (i) => `Minggu mulai ${U.dlong(i.k)}: ${int(i.n)}`, color: '#750054' }), { sub: 'Minggu dimulai Senin' })}
        ${panel('Tren bulanan', Charts.columns(st.by_month, { width: 640, label: (i) => `${U.MONTHS[+i.k.slice(5, 7) - 1]} ${i.k.slice(2, 4)}`, height: 200, tipFn: (i) => `${U.MONTHS[+i.k.slice(5, 7) - 1]} ${i.k.slice(0, 4)}: ${int(i.n)}`, color: '#FFAF42' }))}
      </div>`;
    hydrate($('panel-analitik'));
  }
  // ───────────────────────── Iklan & kampanye (UTM) ─────────────────────────
  const UTM_KEYS = [['utm_source', 'Sumber iklan (utm_source)'], ['utm_medium', 'Medium (utm_medium)'], ['utm_campaign', 'Kampanye (utm_campaign)'], ['utm_content', 'Materi / kreatif (utm_content)'], ['utm_term', 'Kata kunci (utm_term)']];
  const isUnset = (k) => /^\(tanpa/.test(String(k));
  function adSection(st) {
    const ad = st.ad_traffic || 0;
    const ss = S.sess;
    const sessHasUtm = ss && ['by_utm_source', 'by_utm_campaign'].some((k) => (ss[k] || []).some((x) => !isUnset(x.k)));
    if (!ad && !sessHasUtm) {
      return `<section class="panel"><header><div><h2>Iklan &amp; kampanye (UTM)</h2><p>Belum ada trafik beratribut iklan.</p></div></header>
        <p class="note">Tambahkan parameter UTM pada tautan iklan agar tiap respons terlacak sampai ke iklan asalnya, mis.<br><code>https://ruangaman-web.vercel.app/?utm_source=instagram&amp;utm_medium=paid_social&amp;utm_campaign=ruang_aman_des&amp;utm_content=video_a&amp;utm_term=remaja#survei</code><br>Panel sumber, medium, kampanye, materi, dan tingkat penyelesaian per iklan muncul di sini otomatis begitu ada data.</p></section>`;
    }
    const T = st.total;
    const dist = (key) => (st[key] || []).filter((x) => !isUnset(x.k)).length ? panel(UTM_KEYS.find((u) => u[0] === key)[1], H(st[key], { total: T, clickKey: key, color: '#750054', max: 10 })) : '';
    const rates = (key, head) => (ss && (ss['by_' + key] || []).some((x) => !isUnset(x.k))) ? panel('Penyelesaian per ' + head, Charts.rateTable(ss['by_' + key], head, key), { sub: 'Berapa yang mulai, selesai, dan berhenti dari tiap iklan' }) : '';
    const combo = hasData(st.utm_combo) ? panel('Kombinasi sumber · medium · kampanye', `<table class="mx"><thead><tr><th>utm_source</th><th>utm_medium</th><th>utm_campaign</th><th>Respons</th></tr></thead><tbody>${st.utm_combo.map((c) => `<tr><td>${esc(c.source || '—')}</td><td>${esc(c.medium || '—')}</td><td${c.campaign ? ` class="clickable" tabindex="0" role="button" data-filter="utm_campaign" data-value="${esc(c.campaign)}"` : ''}>${esc(c.campaign || '—')}</td><td>${int(c.n)} · ${pct(c.n, T)}</td></tr>`).join('')}</tbody></table>`, { sub: 'Klik kampanye untuk memfilter seluruh dasbor' }) : '';
    const cells = [dist('utm_source'), dist('utm_medium'), dist('utm_campaign'), dist('utm_content'), dist('utm_term'),
      hasData(st.click_id) ? panel('Jenis ID klik iklan', H(st.click_id, { total: T, color: '#2F5DA8' }), { sub: 'Hanya jenisnya (mis. fbclid, gclid); nilai ID klik tidak disimpan' }) : ''].filter(Boolean);
    let g = '';
    for (let i = 0; i < cells.length; i += 3) g += `<div class="grid g3">${cells.slice(i, i + 3).join('')}</div>`;
    const r2 = [rates('utm_campaign', 'kampanye'), rates('utm_source', 'sumber'), rates('utm_content', 'materi')].filter(Boolean);
    return `<h2 class="sec">Iklan &amp; kampanye (UTM)</h2>
      <div class="stat-row">${kpi('Respons dari iklan', int(ad), `${pct(ad, T)} dari respons`)}${kpi('Kampanye berbeda', int((st.utm_campaign || []).filter((x) => !isUnset(x.k)).length), 'utm_campaign unik')}${kpi('Sumber berbeda', int((st.utm_source || []).filter((x) => !isUnset(x.k)).length), 'utm_source unik')}</div>
      ${g}${combo ? `<div class="grid">${combo}</div>` : ''}${r2.length ? `<div class="grid ${r2.length > 1 ? 'g2' : ''}">${r2.join('')}</div>` : ''}`;
  }
  function analyticsCsv() {
    const st = S.stats; if (!st) return;
    const rows = [], T = st.total;
    const add = (sec, list, kf = (x) => x.k) => list.forEach((x) => rows.push([sec, kf(x), x.n, T ? Math.round((x.n / T) * 1000) / 10 : '']));
    rows.push(['ringkasan', 'filter', filterSummary(), ''], ['ringkasan', 'total_respons', st.total, ''], ['ringkasan', 'hari_ini', st.today, ''], ['ringkasan', '7_hari_terakhir', st.last7, ''], ['ringkasan', 'hari_aktif', st.days_active, ''],
      ['ringkasan', 'median_durasi_detik', st.median_duration_ms == null ? '' : Math.round(st.median_duration_ms / 1000), ''], ['ringkasan', 'p90_durasi_detik', st.p90_duration_ms == null ? '' : Math.round(st.p90_duration_ms / 1000), ''],
      ['ringkasan', 'mengisi_teks', st.text_filled ?? st.q3_filled, ''], ['ringkasan', 'respons_dari_iklan', st.ad_traffic || 0, ''], ['ringkasan', 'ditandai', st.flagged, ''], ['ringkasan', 'diduga_duplikat', st.dup_suspect, ''], ['ringkasan', 'belum_ke_sheets', st.unsynced, '']);
    add('per_hari', st.by_day); add('per_minggu(mulai_senin)', st.by_week); add('per_bulan', st.by_month);
    add('per_jam_wib', st.by_hour, (x) => String(x.k).padStart(2, '0') + ':00'); add('per_hari_minggu', st.by_dow, (x) => U.DOW[x.k]);
    for (const q of choiceQs()) add(q.key, (st.questions?.[q.key]?.dist) || []);
    for (const [k] of UTM_KEYS) add(k, (st[k] || []).filter((x) => !isUnset(x.k)));
    add('jenis_id_klik', st.click_id || []); add('versi_survei', (st.versions || []).map((v) => ({ k: 'v' + v.k, n: v.n })));
    add('jenis_perangkat', st.device_type); add('sistem_operasi', st.os); add('browser', st.browser); add('model_perangkat', st.device_model);
    add('sumber_src', st.src); add('halaman_masuk', st.entry_route); add('referrer', st.referrer); add('wilayah', st.region); add('bahasa', st.language); add('jenis_koneksi', st.net_type);
    add('penanda_kualitas', st.flags, (x) => LABEL.flagKind(x.k)); add('durasi', st.dur_hist);
    st.funnel.forEach((x) => rows.push(['corong_sesi_melihat', STEP_NAME[x.k] || x.k, x.n, ''])); st.leave.forEach((x) => rows.push(['corong_sesi_keluar_di', STEP_NAME[x.k] || x.k, x.n, '']));
    rows.push(['corong', 'sesi_kirim_berhasil', st.submit_ok_sessions, ''], ['corong', 'sesi_kirim_gagal', st.submit_fail_sessions, '']);
    const ss = S.sess;
    if (ss) {
      rows.push(['sesi', 'mulai', ss.started, ''], ['sesi', 'selesai', ss.completed, ''], ['sesi', 'tidak_selesai', ss.abandoned, ''], ['sesi', 'sedang_mengisi', ss.in_progress, ''],
        ['sesi', 'tingkat_penyelesaian_persen', sessNums(ss).rate === null ? '' : Math.round(sessNums(ss).rate * 10) / 10, ''],
        ['sesi', 'median_waktu_selesai_detik', ss.median_complete_ms == null ? '' : Math.round(ss.median_complete_ms / 1000), ''], ['sesi', 'median_waktu_berhenti_detik', ss.median_abandon_ms == null ? '' : Math.round(ss.median_abandon_ms / 1000), '']);
      (ss.reach || []).forEach((x) => rows.push(['sesi_mencapai_langkah', STEP_NAME[x.k] || x.k, x.n, ss.started ? Math.round((x.n / ss.started) * 1000) / 10 : '']));
      (ss.abandoned_at || []).forEach((x) => rows.push(['sesi_berhenti_di', STEP_NAME[x.k] || x.k, x.n, '']));
      (ss.by_day || []).forEach((x) => rows.push(['sesi_per_hari', `${x.k} mulai/selesai/tidak_selesai`, `${x.started}/${x.completed}/${x.abandoned}`, '']));
      for (const [sec, list] of [['sesi_per_perangkat', ss.by_device_type], ['sesi_per_os', ss.by_os], ['sesi_per_browser', ss.by_browser], ['sesi_per_sumber', ss.by_src], ['sesi_per_halaman_masuk', ss.by_entry], ['sesi_per_utm_source', ss.by_utm_source], ['sesi_per_utm_medium', ss.by_utm_medium], ['sesi_per_utm_campaign', ss.by_utm_campaign], ['sesi_per_utm_content', ss.by_utm_content], ['sesi_per_utm_term', ss.by_utm_term]])
        (list || []).forEach((x) => rows.push([sec, `${x.k} mulai/selesai/tidak_selesai`, `${x.started}/${x.completed}/${x.abandoned}`, x.completed + x.abandoned ? Math.round((x.completed / (x.completed + x.abandoned)) * 1000) / 10 : '']));
    }
    U.download(`ruangaman-analitik-${U.stamp()}.csv`, U.csv(['bagian', 'kunci', 'jumlah', 'persen'], rows));
    toast('CSV analitik diunduh');
  }
  function printReport() {
    document.body.classList.add('printing');
    const done = () => { document.body.classList.remove('printing'); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done); setTimeout(() => window.print(), 50);
  }

  // ───────────────────────── Respons (tabel) ─────────────────────────
  const COLS_BASE = [
    { k: 'created_at', l: 'Waktu (WIB)', sort: 'created_at', def: 1, cls: 'nowrap', r: (x) => esc(U.dt(x.created_at)) },
    '@@QCOLS@@',
    { k: 'device_type', l: 'Perangkat', sort: 'device_type', def: 1, cls: 'nowrap', r: (x) => esc((dtype(x.device_type) || '—') + (x.device_model ? ' · ' + x.device_model : '')) },
    { k: 'os', l: 'OS', sort: 'os', def: 1, cls: 'nowrap', r: (x) => esc(((x.os || '—') + ' ' + (x.os_ver || '')).trim()) },
    { k: 'browser', l: 'Browser', sort: 'browser', def: 1, cls: 'nowrap', r: (x) => esc(((x.browser || '—') + ' ' + (x.browser_ver ? x.browser_ver.split('.')[0] : '')).trim()) },
    '@@UTMCOLS@@',
    { k: 'src', l: 'Sumber', sort: 'src', def: 1, r: (x) => (x.src ? esc(x.src) : '<span class="muted">—</span>') },
    { k: 'duration_ms', l: 'Durasi', sort: 'duration_ms', def: 1, cls: 'num nowrap', r: (x) => esc(U.dur(x.duration_ms)) },
    { k: 'status', l: 'Status', def: 1, cls: 'stcol', r: (x) => pills(x) },
    { k: 'entry_route', l: 'Halaman masuk', sort: 'entry_route', r: (x) => esc(x.entry_route || '—') },
    { k: 'region', l: 'Wilayah', sort: 'region', r: (x) => esc((x.country || '?') + ' / ' + (x.region || '?')) },
    { k: 'language', l: 'Bahasa', r: (x) => esc(x.language || '—') },
    { k: 'net_type', l: 'Koneksi', r: (x) => esc(x.net_type || '—') },
    { k: 'screen', l: 'Layar', cls: 'nowrap', r: (x) => (x.screen_w ? `${x.screen_w}×${x.screen_h}` : '—') },
    { k: 'survey_version', l: 'Versi', sort: 'survey_version', cls: 'nowrap', r: (x) => 'v' + esc(x.survey_version ?? 1) },
    { k: 'id', l: 'ID', cls: 'nowrap', r: (x) => `<code>${esc(String(x.id).slice(0, 8))}</code>` },
  ];
  const dash = '<span class="muted">—</span>';
  // jawaban satu pertanyaan dari kolom `answers` (cadangan: kolom lama q1..q5 untuk baris lama)
  const ansOf = (x, key) => (x.answers && x.answers[key] !== undefined ? x.answers[key] : x[key]);
  function ansCell(q, x) {
    const v = ansOf(x, q.key);
    if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return dash;
    if (q.type === 'multi') return `<span title="${esc(v.join(' | '))}">${v.length} pilihan</span>`;
    if (q.type === 'text') return `<span class="q3" title="${esc(v)}">${esc(v)}</span>`;
    return esc(v);
  }
  const SORTABLE_Q = ['q1', 'q2', 'q5'];
  function colList() {
    const adOn = (S.stats?.ad_traffic || 0) > 0;
    const qcols = S.qs.map((q) => ({ k: 'a_' + q.key, l: q.label, tip: q.text, sort: SORTABLE_Q.includes(q.key) ? q.key : undefined, def: q.inLive ? 1 : 0, cls: q.type === 'text' ? 'q3col' : 'nowrap', r: (x) => ansCell(q, x) }));
    const ucols = [['utm_source', 'utm_source', 1], ['utm_medium', 'utm_medium', 0], ['utm_campaign', 'utm_campaign', 1], ['utm_content', 'utm_content', 0], ['utm_term', 'utm_term', 0]]
      .map(([k, l, d]) => ({ k, l, sort: ['utm_source', 'utm_medium', 'utm_campaign'].includes(k) ? k : undefined, def: d && adOn ? 1 : 0, cls: 'nowrap', r: (x) => (x[k] ? esc(x[k]) : dash) }));
    return COLS_BASE.flatMap((c) => (c === '@@QCOLS@@' ? qcols : c === '@@UTMCOLS@@' ? ucols : [c]));
  }
  function pills(x) {
    const out = [];
    if (x.deleted_at) out.push('<span class="pill del">Dihapus</span>');
    if (x.is_test) out.push('<span class="pill test">Uji</span>');
    if (x.dup_suspect) out.push('<span class="pill dup">Duplikat?</span>');
    for (const f of String(x.flag_reason || '').split(';').filter((f) => f && f !== 'possible_duplicate')) out.push(`<span class="pill flag" title="${esc(f)}">${esc(LABEL.flagKind(f))}</span>`);
    if (!x.sheet_synced_at) out.push('<span class="pill sync" title="Belum tercadangkan ke Google Sheets">Belum ke Sheets</span>');
    return out.join('') || '<span class="pill ok">OK</span>';
  }
  const visCols = () => colList().filter((c) => (S.cols ? S.cols.includes(c.k) : c.def));

  function renderRespons() {
    const el = $('panel-respons'); if (!el) return;
    const cols = visCols(), { rows, total } = S.list, pages = Math.max(1, Math.ceil(total / S.size));
    if (S.page > pages) { S.page = pages; S.listDirty = true; A.refresh({ quiet: true }); return; }
    const from = total ? (S.page - 1) * S.size + 1 : 0, to = Math.min(total, S.page * S.size);
    const allSel = rows.length && rows.every((r) => S.sel.has(r.id));
    const selCount = S.sel.size;
    const selRows = rows.filter((r) => S.sel.has(r.id));
    const hasDeleted = selRows.some((r) => r.deleted_at), hasLive = selRows.some((r) => !r.deleted_at);
    const bulk = selCount ? `<div class="bulk" role="region" aria-label="Aksi massal"><b>${selCount} dipilih</b>${isAdmin() ? `
      ${hasLive ? '<button data-bulk="test">Tandai data uji</button><button data-bulk="untest">Hapus tanda uji</button><button data-bulk="delete">Hapus (arsip)</button>' : ''}${hasDeleted ? '<button data-bulk="restore">Pulihkan</button>' : ''}` : '<span class="small">(hanya admin yang dapat mengubah)</span>'}<button data-bulk="clear">Batal pilih</button></div>` : '';
    const head = cols.map((c) => {
      const cur = S.sort === c.sort, arrow = cur ? (S.dir === 'asc' ? '▲' : '▼') : '';
      return `<th class="${c.cls || ''}" scope="col"${c.sort ? ` aria-sort="${cur ? (S.dir === 'asc' ? 'ascending' : 'descending') : 'none'}"` : ''}>${c.sort ? `<button data-sort="${c.sort}" title="Urutkan">${esc(c.l)} <span class="arr">${arrow}</span></button>` : esc(c.l)}</th>`;
    }).join('');
    const body = rows.map((x) => `<tr tabindex="0" data-id="${esc(x.id)}" class="${S.sel.has(x.id) ? 'sel ' : ''}${x.deleted_at ? 'deleted' : ''}" aria-label="Respons ${esc(U.dt(x.created_at))}">
      <td class="c"><input type="checkbox" data-pick="${esc(x.id)}" ${S.sel.has(x.id) ? 'checked' : ''} aria-label="Pilih respons ${esc(U.dt(x.created_at))}"></td>${cols.map((c) => `<td class="${c.cls || ''}">${c.r(x)}</td>`).join('')}</tr>`).join('');
    el.innerHTML = `${printHead()}
      <div class="page-head"><div><h1>Respons</h1><p>${esc(filterSummary())}</p></div>${actionsBar()}</div>
      <div class="tbar"><span><b>${int(total)}</b> respons${total ? ` · menampilkan ${int(from)}–${int(to)}` : ''}</span><span class="grow"></span>
        <label class="sr-only" for="pg-size">Baris per halaman</label><select id="pg-size" class="sm">${[25, 50, 100, 200].map((n) => `<option value="${n}" ${n === S.size ? 'selected' : ''}>${n} / halaman</option>`).join('')}</select>
        <div class="colmenu"><button class="ghost sm" id="btn-cols" aria-haspopup="true">Kolom ▾</button><div class="colpop" hidden>${(() => { const vc = visCols().map((c) => c.k); return colList().map((c) => `<label><input type="checkbox" data-col="${c.k}" ${vc.includes(c.k) ? 'checked' : ''}> ${esc(c.l)}${c.tip ? ' · ' + esc(A.shortText(c.tip, 30)) : ''}</label>`).join(''); })()}</div></div></div>
      ${bulk}
      <div class="tablewrap"><table class="data"><caption class="sr-only">Daftar respons survei</caption><thead><tr><th class="c" scope="col"><input type="checkbox" id="pick-all" ${allSel ? 'checked' : ''} aria-label="Pilih semua di halaman ini"></th>${head}</tr></thead><tbody>${body || `<tr><td colspan="${cols.length + 1}" class="empty">Tidak ada respons yang cocok dengan filter.</td></tr>`}</tbody></table></div>
      <div class="pager"><span class="muted small">Halaman ${S.page} dari ${int(pages)}</span><span class="grow"></span>
        <button class="ghost sm" data-page="first" ${S.page <= 1 ? 'disabled' : ''} aria-label="Halaman pertama">«</button><button class="ghost sm" data-page="prev" ${S.page <= 1 ? 'disabled' : ''}>‹ Sebelumnya</button>
        <label class="sr-only" for="pg-go">Ke halaman</label><input id="pg-go" type="number" min="1" max="${pages}" value="${S.page}"><button class="ghost sm" data-page="next" ${S.page >= pages ? 'disabled' : ''}>Berikutnya ›</button><button class="ghost sm" data-page="last" ${S.page >= pages ? 'disabled' : ''} aria-label="Halaman terakhir">»</button></div>`;
    if (S.drawerRow) { const fresh = rows.find((r) => r.id === S.drawerRow.id); if (fresh) S.drawerRow = fresh; }
  }
  function goPage(p) { S.page = Math.max(1, p); S.sel.clear(); S.listDirty = true; A.refresh({ quiet: true }); }

  async function bulk(kind) {
    if (kind === 'clear') { S.sel.clear(); return renderRespons(); }
    if (!isAdmin()) return toast('Hanya admin yang dapat mengubah data.', true);
    const ids = [...S.sel]; if (!ids.length) return;
    const meta = {
      test: ['Tandai sebagai data uji?', 'Data uji tidak ikut statistik dan ekspor (kecuali filter “Termasuk data uji”).', { is_test: true }, false],
      untest: ['Hapus tanda uji?', 'Respons akan kembali dihitung di statistik.', { is_test: false }, false],
      delete: ['Hapus (arsipkan) respons?', 'Data tidak dihapus permanen: hanya disembunyikan dan bisa dipulihkan lewat filter “Termasuk yang dihapus”.', { deleted_at: new Date().toISOString() }, true],
      restore: ['Pulihkan respons?', 'Respons kembali tampil di statistik.', { deleted_at: null }, false],
    }[kind];
    if (!await confirmDlg(meta[0] + ` (${ids.length})`, meta[1], 'Ya, lanjutkan', meta[3])) return;
    const { error, count } = await sb.from('submissions').update(meta[2], { count: 'exact' }).in('id', ids);
    if (error || !count) return toast('Gagal mengubah: ' + (error?.message || 'tidak ada baris berubah (hanya admin).'), true);
    await sb.rpc('log_audit', { p_action: 'bulk_' + kind, p_target: null, p_meta: { count, ids: ids.slice(0, 50) } });
    S.sel.clear(); S.listDirty = true; toast(`${count} respons diperbarui`); A.refresh();
  }

  // ───────────────────────── panel detail ─────────────────────────
  let lastFocus = null;
  function drawerAns(q, x) {
    const v = ansOf(x, q.key);
    const empty = v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
    const lab = (val) => (q.options.find((o) => o.value === val) || {}).label || val;
    let body;
    if (empty) body = `<p class="muted">${q.type === 'text' ? 'dilewati' : q.required ? 'tidak ditanyakan / tidak dijawab' : 'tidak dijawab'}</p>`;
    else if (q.type === 'multi') body = `<ul>${v.map((o) => `<li>${esc(lab(o))}</li>`).join('')}</ul>`;
    else body = `<p>${esc(q.type === 'text' ? v : lab(v))}</p>`;
    return `<div class="ans"><h3>${esc(q.label + ' · ' + q.text)}</h3>${body}</div>`;
  }
  function openDrawer(id) {
    const row = S.list.rows.find((r) => r.id === id); if (!row) return;
    S.drawerRow = row; lastFocus = document.activeElement;
    const x = row, kv = (k, v) => `<dt>${esc(k)}</dt><dd>${v === null || v === undefined || v === '' ? '<span class="muted">—</span>' : esc(v)}</dd>`;
    let steps = '';
    if (x.step_ms && typeof x.step_ms === 'object') steps = Object.entries(x.step_ms).map(([k, v]) => `${STEP_NAME[k] || 'Langkah ' + k}: ${U.dur(v)}`).join('\n');
    const admin = isAdmin();
    $('drawer-body').innerHTML = `
      <div>${pills(x)}</div>
      ${S.qs.filter((q) => ansOf(x, q.key) !== undefined || q.inLive).map((q) => drawerAns(q, x)).join('')}
      <dl class="kv">${kv('Waktu (WIB)', U.dt(x.created_at))}${kv('Lama mengisi', U.dur(x.duration_ms))}${kv('Rincian per langkah', steps)}
        ${kv('Perangkat', `${dtype(x.device_type) || ''} ${x.device_model || ''}`.trim())}${kv('Sistem operasi', `${x.os || ''} ${x.os_ver || ''}`.trim())}${kv('Browser', `${x.browser || ''} ${x.browser_ver || ''}`.trim())}
        ${kv('Layar / viewport', x.screen_w ? `${x.screen_w}×${x.screen_h} / ${x.viewport_w}×${x.viewport_h} @${x.dpr || '?'}x` : '')}${kv('Layar sentuh', x.touch === null ? '' : x.touch ? 'ya' : 'tidak')}
        ${kv('Bahasa', x.language)}${kv('Zona waktu perangkat', x.tz)}${kv('Koneksi', x.net_type)}${kv('Wilayah', x.country ? `${x.country} / ${x.region || '?'}` : '')}
        ${kv('Halaman masuk', x.entry_route)}${kv('Sumber (?src)', x.src)}${kv('Referrer', x.referrer_host)}
        ${kv('Versi survei', 'v' + (x.survey_version ?? 1))}${kv('utm_source', x.utm_source)}${kv('utm_medium', x.utm_medium)}${kv('utm_campaign', x.utm_campaign)}${kv('utm_content', x.utm_content)}${kv('utm_term', x.utm_term)}${kv('Jenis ID klik iklan', x.click_id_type)}
        ${kv('Penanda', x.flag_reason)}${kv('Masuk ke Sheets', x.sheet_synced_at ? U.dt(x.sheet_synced_at) : 'belum')}${kv('Dihapus pada', x.deleted_at ? U.dt(x.deleted_at) : '')}
        ${kv('User-Agent', x.ua)}${kv('ID', x.id)}${kv('Versi skema', x.schema_version)}</dl>
      ${admin ? `<div class="row gap"><button class="ghost" data-one="${x.is_test ? 'untest' : 'test'}">${x.is_test ? 'Hapus tanda uji' : 'Tandai data uji'}</button>${x.deleted_at ? '<button class="ghost" data-one="restore">Pulihkan</button>' : '<button class="danger" data-one="delete">Hapus (arsip)</button>'}</div>` : '<p class="muted small">Peran penampil: tidak dapat mengubah data.</p>'}`;
    const d = $('drawer'); d.hidden = false; $('scrim').hidden = false; d.setAttribute('aria-hidden', 'false');
    requestAnimationFrame(() => d.classList.add('open')); $('drawer-close').focus();
  }
  function closeDrawer() {
    const d = $('drawer'); if (d.hidden) return;
    d.classList.remove('open'); d.setAttribute('aria-hidden', 'true'); $('scrim').hidden = true; S.drawerRow = null;
    setTimeout(() => { d.hidden = true; }, 200); try { lastFocus?.focus(); } catch { /* abaikan */ }
  }

  // ───────────────────────── Sistem ─────────────────────────
  function dot(c, text, sub) { return `<div class="st"><span class="dot ${c}"></span><div><b>${esc(text)}</b>${sub ? `<div class="muted small">${sub}</div>` : ''}</div></div>`; }
  function renderSistem() {
    const st = S.stats; if (!st) return;
    const p = st.pipeline, sh = S.sheet;
    let sheetBlock = '<p class="muted">Belum diperiksa. Tekan “Periksa Sheets”.</p>';
    if (sh) {
      if (sh.error) sheetBlock = dot('bad', 'Gagal memeriksa', esc(sh.error));
      else if (!sh.configured) sheetBlock = dot('warn', 'Google Sheets belum dikonfigurasi', 'Setel SHEETS_WEBHOOK_URL dan SHEETS_TOKEN di Vercel, lalu deploy ulang.');
      else if (sh.sheet && !sh.sheet.reachable) sheetBlock = dot('bad', 'Apps Script tidak terjangkau', esc(sh.sheet.error || ''));
      else {
        const s = sh.sheet;
        sheetBlock = dot(s.in_sync && !sh.outbox_pending ? 'ok' : 'warn', s.in_sync ? 'Database ⇄ Sheets sinkron' : `${int(s.missing_in_sheet)} respons belum ada di Sheets`,
          `Database: <b>${int(sh.db_total)}</b> baris (termasuk uji/terhapus) · Sheets: <b>${int(s.rows)}</b> baris · antrean: ${int(sh.outbox_pending)} (gagal ≥5×: ${int(sh.outbox_failing)})${s.extra_in_sheet ? ` · ${int(s.extra_in_sheet)} baris hanya di Sheets` : ''}${s.dead_letter_rows ? ` · <b>${int(s.dead_letter_rows)} baris di tab dead_letter</b> (jalur darurat — klik “Impor dead-letter”)` : ''}`);
      }
    }
    $('panel-sistem').innerHTML = `
      <div class="page-head"><div><h1>Sistem</h1><p>Kesehatan pipeline data: Database → Google Sheets.</p></div><div class="row gap"><a class="btn ghost sm" href="${esc(window.ADMIN_CONFIG.SHEET_URL)}" target="_blank" rel="noopener">Buka Google Sheets ↗</a></div></div>
      <div class="sys-grid">
        <div class="kpi ${p.outbox_pending ? 'warn' : 'ok'}"><div class="l">Antrean ke Sheets</div><div class="v">${int(p.outbox_pending)}</div><div class="s">gagal berulang: ${int(p.outbox_failing)}</div></div>
        <div class="kpi ${p.errors_24h ? 'bad' : 'ok'}"><div class="l">Error 24 jam</div><div class="v">${int(p.errors_24h)}</div><div class="s">${isAdmin() ? 'lihat log di bawah' : 'hanya admin yang bisa melihat log'}</div></div>
        <div class="kpi"><div class="l">Total baris database</div><div class="v">${int(p.total_all)}</div><div class="s">uji: ${int(p.test_rows)} · dihapus: ${int(p.deleted_rows)}</div></div>
        <div class="kpi"><div class="l">Respons terakhir</div><div class="v"><span class="small">${esc(U.rel(p.last_submission_at))}</span></div><div class="s">${esc(U.dt(p.last_submission_at))}</div></div>
      </div>
      <div class="grid g2">
        ${panel('Cadangan Google Sheets', `<div id="sheet-status">${sheetBlock}</div><div class="row gap mt"><button class="ghost sm" data-sys="status">Periksa Sheets</button><button class="primary sm" data-sys="sync">Sinkronkan sekarang</button>${isAdmin() ? '<button class="ghost sm" data-sys="import">Impor dead-letter</button>' : ''}</div><p class="muted small mt">Respons baru dikirim ke Sheets otomatis. Bila Sheets sempat gagal, antrean tertahan dan dikuras ulang otomatis (pemicu Apps Script tiap 10 menit + penyapu harian). Perubahan penanda (uji/hapus) tidak diteruskan ke Sheets — Sheets adalah salinan saat respons masuk.</p>`)}
        ${panel('Layanan', `<div id="health-box"><p class="muted">Belum diperiksa.</p></div><div class="row gap mt"><button class="ghost sm" data-sys="health">Cek koneksi database</button></div><p class="muted small mt">Cek harian otomatis (Vercel Cron) juga menjaga proyek Supabase Free tidak “tidur”.</p>`)}
      </div>
      <div class="grid g2">
        ${panel('Log error terbaru', '<div id="errlog" class="muted">Memuat…</div>', { sub: isAdmin() ? '30 terakhir' : 'Khusus admin' })}
        ${panel('Log aktivitas admin', '<div id="auditlog" class="muted">Memuat…</div>', { sub: isAdmin() ? '30 terakhir (ekspor, perubahan, impor)' : 'Khusus admin' })}
      </div>`;
    if (!S.sysLoaded) { S.sysLoaded = true; loadLogs(); sysAction('status', true); } else loadLogs();
  }
  async function loadLogs() {
    if (!isAdmin()) { if ($('errlog')) $('errlog').textContent = 'Khusus admin.'; if ($('auditlog')) $('auditlog').textContent = 'Khusus admin.'; return; }
    const [e, a] = await Promise.all([sb.from('error_log').select('at,source,message').order('at', { ascending: false }).limit(30), sb.from('audit_log').select('at,actor_email,action,meta').order('at', { ascending: false }).limit(30)]);
    if ($('errlog')) $('errlog').innerHTML = e.error ? esc(e.error.message) : e.data.length ? `<table class="mini"><thead><tr><th>Waktu</th><th>Sumber</th><th>Pesan</th></tr></thead><tbody>${e.data.map((r) => `<tr><td class="nowrap">${esc(U.dt(r.at))}</td><td>${esc(r.source)}</td><td>${esc(r.message)}</td></tr>`).join('')}</tbody></table>` : 'Tidak ada error. 🎉';
    if ($('auditlog')) $('auditlog').innerHTML = a.error ? esc(a.error.message) : a.data.length ? `<table class="mini"><thead><tr><th>Waktu</th><th>Siapa</th><th>Aksi</th></tr></thead><tbody>${a.data.map((r) => `<tr><td class="nowrap">${esc(U.dt(r.at))}</td><td>${esc(r.actor_email || '—')}</td><td>${esc(r.action)} <span class="muted small">${esc(r.meta?.rows != null ? r.meta.rows + ' baris' : r.meta?.count != null ? r.meta.count + ' baris' : '')}</span></td></tr>`).join('')}</tbody></table>` : 'Belum ada aktivitas.';
  }
  async function sysAction(kind, quiet) {
    try {
      if (kind === 'health') {
        const r = await fetch('/api/health'); const j = await r.json().catch(() => ({}));
        $('health-box').innerHTML = r.ok && j.ok ? dot('ok', 'Database terhubung', esc('Dicek ' + U.dt(j.ts))) : dot('bad', 'Database bermasalah', j.config === false ? 'Variabel lingkungan belum disetel (SUPABASE_URL / SUPABASE_SECRET_KEY).' : 'Cek log Vercel.');
        return;
      }
      if (kind === 'import' && !await confirmDlg('Impor dari dead-letter?', 'Respons yang tersimpan di tab dead_letter (jalur darurat) dimasukkan kembali ke database. Aman dijalankan berulang — yang sudah ada dilewati.', 'Impor')) return;
      if (!quiet) toast(kind === 'sync' ? 'Menyinkronkan…' : 'Memeriksa…');
      const r = await A.authFetch('/api/admin-sheets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: kind === 'import' ? 'import_dead_letter' : kind }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(r.status === 401 ? 'Akses ditolak' : 'HTTP ' + r.status);
      if (kind === 'import') { toast(`Impor: ${j.imported} baru, ${j.skipped} sudah ada, ${j.invalid} tidak valid`); A.refresh(); }
      else if (kind === 'sync') { toast(j.skipped ? 'Sinkron dilewati: ' + (j.skipped === 'not_configured' ? 'Sheets belum dikonfigurasi' : 'sedang berjalan') : `Terkirim ${j.sent ?? 0}, gagal ${j.failed ?? 0}`, !!j.error); A.refresh({ quiet: true }); }
      if (kind === 'status' || kind === 'sync' || kind === 'import') { const s = await A.authFetch('/api/admin-sheets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'status' }) }); S.sheet = await s.json().catch(() => ({ error: 'Respons tidak valid' })); if (S.tab === 'sistem') { const keep = S.sysLoaded; S.sysLoaded = true; renderSistem(); S.sysLoaded = keep; } }
    } catch (e) { S.sheet = { error: String(e.message || e) }; if (!quiet) toast('Gagal: ' + (e.message || e), true); if (S.tab === 'sistem') renderSistem(); }
  }

  // ───────────────────────── init & event ─────────────────────────
  let wired = false;
  function init() {
    if (wired) return; wired = true;
    document.addEventListener('click', (e) => {
      const t = e.target;
      const act = t.closest('[data-act]')?.dataset.act;
      if (act === 'csv-sessions') return A.exportCsv('comma', 'sessions');
      if (act === 'csv-comma') return A.exportCsv('comma'); if (act === 'csv-semi') return A.exportCsv('semicolon');
      if (act === 'reset') return $('btn-reset').click(); if (act === 'csv-analytics') return analyticsCsv(); if (act === 'print') return printReport();
      const gt = t.closest('[data-go-tab]'); if (gt) return A.setTab(gt.dataset.goTab);
      const ss = t.closest('[data-sstatus]'); if (ss) { S.sstatus = ss.dataset.sstatus; S.spage = 1; S.slistDirty = true; return A.refresh({ quiet: true }); }
      const so = t.closest('[data-ssort]'); if (so) { const k = so.dataset.ssort; if (S.ssort === k) S.sdir = S.sdir === 'asc' ? 'desc' : 'asc'; else { S.ssort = k; S.sdir = k === 'first_seen' || k === 'last_seen' || k === 'elapsed_ms' || k === 'max_step' ? 'desc' : 'asc'; } S.spage = 1; S.slistDirty = true; return A.refresh({ quiet: true }); }
      const sp = t.closest('[data-spage]'); if (sp && !sp.disabled) { const pages = Math.max(1, Math.ceil(S.slist.total / S.ssize)); S.spage = Math.max(1, { first: 1, prev: S.spage - 1, next: S.spage + 1, last: pages }[sp.dataset.spage]); S.slistDirty = true; return A.refresh({ quiet: true }); }
      const ts = t.closest('[data-ts]'); if (ts) { S.tsMode = ts.dataset.ts; return renderTS(); }
      const sort = t.closest('[data-sort]'); if (sort) { const k = sort.dataset.sort; if (S.sort === k) S.dir = S.dir === 'asc' ? 'desc' : 'asc'; else { S.sort = k; S.dir = k === 'created_at' || k === 'duration_ms' ? 'desc' : 'asc'; } S.page = 1; S.listDirty = true; return A.refresh({ quiet: true }); }
      const pg = t.closest('[data-page]'); if (pg && !pg.disabled) { const pages = Math.max(1, Math.ceil(S.list.total / S.size)); return goPage({ first: 1, prev: S.page - 1, next: S.page + 1, last: pages }[pg.dataset.page]); }
      const bk = t.closest('[data-bulk]'); if (bk) return bulk(bk.dataset.bulk);
      const one = t.closest('[data-one]'); if (one && S.drawerRow) { S.sel = new Set([S.drawerRow.id]); closeDrawer(); return bulk(one.dataset.one); }
      const sys = t.closest('[data-sys]'); if (sys) return sysAction(sys.dataset.sys);
      if (t.closest('#btn-cols')) { const pop = document.querySelector('.colpop'); pop.hidden = !pop.hidden; return; }
      if (t.closest('#drawer-close') || t.id === 'scrim') return closeDrawer();
      if (t.matches('[data-pick]')) { t.checked ? S.sel.add(t.dataset.pick) : S.sel.delete(t.dataset.pick); return renderRespons(); }
      if (t.id === 'pick-all') { S.list.rows.forEach((r) => (t.checked ? S.sel.add(r.id) : S.sel.delete(r.id))); return renderRespons(); }
      if (t.matches('[data-col]')) { const keys = [...document.querySelectorAll('[data-col]')].filter((i) => i.checked).map((i) => i.dataset.col); S.cols = keys; A.LS.set('ra_cols', keys.join(',')); renderRespons(); document.querySelector('.colpop').hidden = false; return; }
      const tr = t.closest('#panel-respons tbody tr[data-id]'); if (tr && !t.closest('.c')) openDrawer(tr.dataset.id);
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches?.('#panel-respons tbody tr[data-id]')) openDrawer(e.target.dataset.id); if (e.key === 'Enter' && e.target.id === 'pg-go') goPage(Number(e.target.value) || 1); });
    document.addEventListener('change', (e) => { if (e.target.id === 'spg-size') { S.ssize = Number(e.target.value); S.spage = 1; S.slistDirty = true; A.refresh({ quiet: true }); } if (e.target.id === 'pg-size') { S.size = Number(e.target.value); A.LS.set('ra_size', String(S.size)); S.page = 1; S.listDirty = true; A.refresh({ quiet: true }); } if (e.target.id === 'pg-go') goPage(Number(e.target.value) || 1); });
  }

  window.Views = { init, renderRingkasan, renderAnalitik, renderRespons, renderSesi, renderSistem, closeDrawer };
})();
