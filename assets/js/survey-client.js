/*
 * Klien survei Ruang Aman · Benang Merah
 * - Mengirim jawaban ke /api/submit dengan ID unik (idempoten) + retry otomatis.
 * - Mencatat corong per langkah (/api/steps) TANPA isi jawaban.
 * - Mengumpulkan info teknis kasar yang tersedia tanpa izin pengguna.
 * - TIDAK memakai cookie, localStorage, sessionStorage, IndexedDB, atau pustaka pihak ketiga.
 *   Semua state hidup di memori halaman dan hilang saat tab ditutup.
 */
(function () {
  'use strict';

  // Muat definisi survei lebih awal (sejak halaman pertama dibuka) agar siap saat halaman survei dibuka.
  try {
    window.__RA_CFG = fetch('/api/survey-config', { credentials: 'omit', cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; });
  } catch (e) { window.__RA_CFG = null; }

  var SUBMIT_URL = '/api/submit';
  var STEPS_URL = '/api/steps';
  var RETRY_DELAYS = [0, 1000, 3000, 7000]; // ms; percobaan 1 langsung, lalu backoff
  var ATTEMPT_TIMEOUT = 12000;

  function uuid() {
    try { if (window.crypto && crypto.randomUUID) return crypto.randomUUID(); } catch (e) { /* lanjut */ }
    var b = new Uint8Array(16);
    if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(b);
    else for (var i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
    b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
    var h = Array.prototype.map.call(b, function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }

  // Dibaca SEKARANG (saat skrip dimuat) = halaman tempat pengunjung masuk (QR/KV mana).
  var entryRoute = (function () {
    try { return decodeURIComponent((location.hash || '').replace(/^#/, '') || 'beranda').slice(0, 100); } catch (e) { return 'beranda'; }
  })();
  var src = (function () {
    try {
      var v = new URLSearchParams(location.search).get('src');
      return v && /^[\w.\-]{1,40}$/.test(v) ? v : null;
    } catch (e) { return null; }
  })();
  var referrerHost = (function () {
    try {
      if (!document.referrer) return null;
      var h = new URL(document.referrer).hostname;
      return h && h !== location.hostname ? h : null;
    } catch (e) { return null; }
  })();

  // Parameter iklan (UTM) + JENIS ID klik (nilai ID klik TIDAK disimpan). Dibaca saat skrip dimuat, seperti `src`.
  var ads = (function () {
    var o = { utm_source: null, utm_medium: null, utm_campaign: null, utm_content: null, utm_term: null, click_id_type: null };
    var CLICKS = ['gclid', 'gbraid', 'wbraid', 'fbclid', 'ttclid', 'msclkid', 'twclid', 'li_fat_id', 'igshid', 'epik', 'rdt_cid', 'sccid'];
    try {
      var h = location.hash || '', qi = h.indexOf('?');
      var sets = [new URLSearchParams(location.search)];
      if (qi >= 0) sets.push(new URLSearchParams(h.slice(qi + 1)));
      sets.forEach(function (p) {
        Object.keys(o).forEach(function (k) {
          if (k === 'click_id_type' || o[k]) return;
          var v = p.get(k);
          if (v) { v = v.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 150); if (v) o[k] = v; }
        });
        if (!o.click_id_type) for (var i = 0; i < CLICKS.length; i++) if (p.has(CLICKS[i])) { o.click_id_type = CLICKS[i]; break; }
      });
    } catch (e) { /* abaikan */ }
    return o;
  })();

  var sid = uuid();          // ID sesi acak, hanya di memori tab
  var submitId = null;       // dibuat sekali per upaya kirim, dipakai ulang saat retry
  var startedAt = 0, stepStart = 0, curStep = 0, stepMs = {}, done = false, leaveSent = false;
  var ch = null;             // Client Hints (tanpa popup izin)

  function loadHints() {
    try {
      var d = navigator.userAgentData;
      if (!d) return;
      ch = { platform: d.platform || null, mobile: !!d.mobile };
      if (d.getHighEntropyValues) {
        d.getHighEntropyValues(['platformVersion', 'model']).then(function (v) {
          ch.platform_version = v.platformVersion || null;
          ch.model = v.model || null;
        }, function () { /* abaikan */ });
      }
    } catch (e) { /* abaikan */ }
  }

  function beacon(type, step, tMs) {
    var body = JSON.stringify({ sid: sid, entry_route: entryRoute, src: src, lang: (navigator.language || null), utm_source: ads.utm_source, utm_medium: ads.utm_medium, utm_campaign: ads.utm_campaign, utm_content: ads.utm_content, utm_term: ads.utm_term, click_id_type: ads.click_id_type, ev: [{ step: step, type: type, t_ms: tMs }] });
    try {
      if (navigator.sendBeacon && navigator.sendBeacon(STEPS_URL, new Blob([body], { type: 'text/plain' }))) return;
    } catch (e) { /* jatuh ke fetch */ }
    try {
      fetch(STEPS_URL, { method: 'POST', body: body, headers: { 'Content-Type': 'text/plain' }, keepalive: true, credentials: 'omit' })['catch'](function () {});
    } catch (e) { /* abaikan */ }
  }

  function closeStep(now) {
    if (curStep && stepStart) stepMs[curStep] = (stepMs[curStep] || 0) + (now - stepStart);
    stepStart = now;
  }

  /** Dipanggil saat halaman survei tampil. Mereset pencatatan untuk upaya baru. */
  function start() {
    done = false; submitId = null; stepMs = {}; curStep = 0; startedAt = Date.now();
    sid = uuid(); // setiap upaya pengisian = sesi baru (agar 'selesai' tidak menempel pada upaya berikutnya)
    loadHints();
    step(1);
  }

  function step(n) {
    var now = Date.now();
    if (!startedAt) startedAt = now;
    closeStep(now);
    curStep = n; leaveSent = false;
    beacon('view', n, now - startedAt);
  }

  /** Dipanggil saat halaman survei ditinggalkan atau tab disembunyikan sebelum selesai. */
  function leave() {
    if (!startedAt || done || leaveSent || !curStep) return;
    leaveSent = true;
    beacon('leave', curStep, Date.now() - startedAt);
  }

  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') leave(); });
  window.addEventListener('pagehide', leave);

  function meta(now) {
    var m = {
      sid: sid, entry_route: entryRoute, src: src, referrer_host: referrerHost,
      utm_source: ads.utm_source, utm_medium: ads.utm_medium, utm_campaign: ads.utm_campaign, utm_content: ads.utm_content, utm_term: ads.utm_term, click_id_type: ads.click_id_type,
      duration_ms: startedAt ? now - startedAt : null,
      step_ms: stepMs, ch: ch
    };
    try { m.screen_w = screen.width; m.screen_h = screen.height; } catch (e) { /* */ }
    try { m.viewport_w = window.innerWidth; m.viewport_h = window.innerHeight; m.dpr = window.devicePixelRatio; } catch (e) { /* */ }
    try { m.language = navigator.language; } catch (e) { /* */ }
    try { m.tz = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { /* */ }
    try { m.net_type = navigator.connection && navigator.connection.effectiveType; } catch (e) { /* */ }
    try { m.touch = ('ontouchstart' in window) || (navigator.maxTouchPoints || 0) > 0; } catch (e) { /* */ }
    return m;
  }

  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  // → {ok:true} | {ok:false, fatal:true} (jangan diulang) | {ok:false} (boleh diulang)
  function postOnce(body) {
    return new Promise(function (resolve) {
      var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = setTimeout(function () { if (ctrl) ctrl.abort(); resolve({ ok: false }); }, ATTEMPT_TIMEOUT);
      fetch(SUBMIT_URL, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body,
        credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: ctrl ? ctrl.signal : undefined
      }).then(function (res) {
        clearTimeout(timer);
        if (res.status === 200 || res.status === 202) { resolve({ ok: true }); return; }
        resolve({ ok: false, fatal: res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429 });
      }, function () { clearTimeout(timer); resolve({ ok: false }); });
    });
  }

  function sendWithRetry(body) {
    var i = 0;
    function attempt() {
      return wait(RETRY_DELAYS[i] + (i ? Math.floor(Math.random() * 400) : 0)).then(function () { return postOnce(body); }).then(function (r) {
        if (r.ok) return true;
        if (r.fatal) return false;
        i++;
        if (i >= RETRY_DELAYS.length) return false;
        return attempt();
      });
    }
    return attempt();
  }

  /**
   * Kirim jawaban. Resolve true HANYA jika server mengonfirmasi tersimpan.
   * Aman dipanggil ulang ("Coba lagi"): ID yang sama → tidak pernah dobel.
   */
  function submit(ans, version) {
    if (done) return Promise.resolve(true);
    if (!submitId) submitId = uuid();
    ans = ans || {};
    var now = Date.now();
    closeStep(now);
    // `ans` sudah berisi HANYA jawaban pertanyaan yang tampil (disaring oleh halaman survei)
    var payload = { id: submitId, v: 1, sv: version || 1, answers: ans, meta: meta(now) };
    return sendWithRetry(JSON.stringify(payload)).then(function (ok) {
      if (ok) { done = true; beacon('submit_ok', curStep, Date.now() - startedAt); }
      else beacon('submit_fail', curStep, Date.now() - startedAt);
      return ok;
    }, function () { return false; });
  }

  window.RuangAmanSurvey = { start: start, step: step, leave: leave, submit: submit };
})();
