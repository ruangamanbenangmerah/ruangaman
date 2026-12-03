/**
 * Ruang Aman · Benang Merah — penerima backup Google Sheets
 * Dipasang sebagai Web App pada spreadsheet backup (Extensions → Apps Script).
 *
 * Keamanan:
 *  - Setiap permintaan wajib membawa TOKEN (Script Properties → TOKEN). Tanpa token → ditolak.
 *  - Semua sel ditulis sebagai TEKS (format "@") sehingga jawaban yang diawali = + - @ tidak dieksekusi sebagai rumus.
 *  - Idempoten: id yang sudah ada tidak ditulis ulang.
 *
 * Mode (field "mode" pada body JSON):
 *  append       {columns:[...], rows:[[...]]}   tab "submissions", kolom pertama = id
 *  dead_letter  {payload:{...}, received_at}    tab "dead_letter" (jalur darurat bila Supabase tidak terjangkau)
 *  ids          {}                              daftar id di tab submissions (untuk rekonsiliasi)
 *  dead_letters {}                              isi tab dead_letter (untuk diimpor kembali ke database)
 *
 * Penguras otomatis (backlog): jalankan installTrigger() SEKALI. Setiap 10 menit drainBacklog() memanggil
 * https://<domain>/api/sync-sheets (alamat di Script Property SYNC_URL) sehingga antrean yang tertahan
 * (mis. Sheets sempat error) dikirim ulang sendiri tanpa menunggu ada responden baru.
 */

var SHEET_SUBMISSIONS = 'submissions';
var SHEET_DEAD = 'dead_letter';
var DEAD_HEADERS = ['received_at', 'id', 'payload_json'];

function doGet() {
  return json_({ ok: true, service: 'ruangaman-backup' }); // tanpa data
}

function doPost(e) {
  var lock = null;
  try {
    var req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var token = PropertiesService.getScriptProperties().getProperty('TOKEN');
    if (!token || !safeEquals_(String(req.token || ''), token)) return json_({ ok: false, error: 'unauthorized' });

    lock = LockService.getScriptLock();
    lock.waitLock(25000);

    switch (req.mode) {
      case 'append': return json_(append_(req));
      case 'dead_letter': return json_(deadLetter_(req));
      case 'ids': return json_(ids_());
      case 'dead_letters': return json_(deadLetters_());
      default: return json_({ ok: false, error: 'mode' });
    }
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message ? err.message : err).slice(0, 200) });
  } finally {
    if (lock) { try { lock.releaseLock(); } catch (x) { /* abaikan */ } }
  }
}

/** Jalankan SEKALI dari editor (Run → setup) untuk membuat tab & header. Aman dijalankan ulang. */
function setup() {
  sheet_(SHEET_SUBMISSIONS);
  var d = sheet_(SHEET_DEAD);
  if (d.getLastRow() === 0) { d.getRange(1, 1, 1, DEAD_HEADERS.length).setValues([DEAD_HEADERS]); d.setFrozenRows(1); }
}

/** Jalankan SEKALI dari editor: set SYNC_URL di Script Properties dulu (mis. https://ruangaman-web.vercel.app/api/sync-sheets). */
function installTrigger() {
  removeTriggers_();
  ScriptApp.newTrigger('drainBacklog').timeBased().everyMinutes(10).create();
}

function removeTriggers_() {
  var all = ScriptApp.getProjectTriggers();
  for (var i = 0; i < all.length; i++) {
    if (all[i].getHandlerFunction() === 'drainBacklog') ScriptApp.deleteTrigger(all[i]);
  }
}

/** Dipanggil pemicu waktu. Tidak membawa data; server membatasi 1 proses / 30 dtk, jadi aman dipanggil sering. */
function drainBacklog() {
  var url = PropertiesService.getScriptProperties().getProperty('SYNC_URL');
  if (!url) return;
  try {
    UrlFetchApp.fetch(url, { method: 'post', muteHttpExceptions: true, followRedirects: true });
  } catch (e) { /* jaringan putus: dicoba lagi 10 menit kemudian */ }
}

// ───────────────────────── mode ─────────────────────────

function append_(req) {
  var columns = req.columns, rows = req.rows;
  if (!Array.isArray(columns) || columns.length === 0 || columns[0] !== 'id' || !Array.isArray(rows)) return { ok: false, error: 'bad_request' };
  var sh = sheet_(SHEET_SUBMISSIONS);
  var headers = ensureHeaders_(sh, columns);
  var existing = idSet_(sh);

  var out = [], dup = 0;
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (!Array.isArray(r) || !r[0]) continue;
    var id = String(r[0]);
    if (existing[id]) { dup++; continue; }
    existing[id] = true;
    var line = new Array(headers.length);
    for (var c = 0; c < headers.length; c++) line[c] = '';
    for (var k = 0; k < columns.length; k++) {
      var pos = headers.indexOf(columns[k]);
      if (pos >= 0) line[pos] = r[k] === null || r[k] === undefined ? '' : String(r[k]);
    }
    out.push(line);
  }
  if (out.length) {
    var start = sh.getLastRow() + 1;
    ensureSize_(sh, start + out.length - 1, headers.length);
    var rng = sh.getRange(start, 1, out.length, headers.length);
    rng.setNumberFormat('@'); // TEKS: cegah penafsiran rumus
    rng.setValues(out);
  }
  return { ok: true, appended: out.length, duplicates: dup };
}

function deadLetter_(req) {
  var p = req.payload;
  if (!p || typeof p !== 'object' || !p.id) return { ok: false, error: 'bad_request' };
  var sh = sheet_(SHEET_DEAD);
  if (sh.getLastRow() === 0) { sh.getRange(1, 1, 1, DEAD_HEADERS.length).setValues([DEAD_HEADERS]); sh.setFrozenRows(1); }
  var existing = idSet_(sh, 2);
  if (existing[String(p.id)]) return { ok: true, duplicate: true };
  ensureSize_(sh, sh.getLastRow() + 1, DEAD_HEADERS.length);
  var rng = sh.getRange(sh.getLastRow() + 1, 1, 1, DEAD_HEADERS.length);
  rng.setNumberFormat('@');
  rng.setValues([[String(req.received_at || new Date().toISOString()), String(p.id), JSON.stringify(p)]]);
  return { ok: true, stored: true };
}

function ids_() {
  var sh = sheet_(SHEET_SUBMISSIONS);
  var list = Object.keys(idSet_(sh));
  var dead = sheet_(SHEET_DEAD);
  return { ok: true, ids: list, dead_letter: Math.max(dead.getLastRow() - 1, 0) };
}

function deadLetters_() {
  var sh = sheet_(SHEET_DEAD);
  var n = sh.getLastRow();
  var items = [];
  if (n > 1) {
    var vals = sh.getRange(2, 3, n - 1, 1).getValues();
    for (var i = 0; i < vals.length; i++) {
      try { items.push(JSON.parse(vals[i][0])); } catch (e) { /* baris rusak dilewati */ }
    }
  }
  return { ok: true, items: items };
}

// ───────────────────────── util ─────────────────────────

function sheet_(name) {
  var ss = SpreadsheetApp.getActive();
  return ss.getSheetByName(name) || ss.insertSheet(name);
}

/** Sheet baru hanya 1000 baris × 26 kolom; menulis di luar batas melempar error → perbesar dulu. */
function ensureSize_(sh, rows, cols) {
  var mr = sh.getMaxRows(), mc = sh.getMaxColumns();
  if (rows > mr) sh.insertRowsAfter(mr, rows - mr + 500);
  if (cols > mc) sh.insertColumnsAfter(mc, cols - mc);
}

/** Pastikan header ada; kolom baru yang belum ada ditambahkan di kanan (tidak menggeser data lama). */
function ensureHeaders_(sh, columns) {
  var width = sh.getLastColumn();
  var headers = width > 0 ? sh.getRange(1, 1, 1, width).getValues()[0].map(String) : [];
  var changed = false;
  for (var i = 0; i < columns.length; i++) {
    if (headers.indexOf(columns[i]) < 0) { headers.push(columns[i]); changed = true; }
  }
  if (changed || width === 0) {
    ensureSize_(sh, 1, headers.length);
    var h = sh.getRange(1, 1, 1, headers.length);
    h.setNumberFormat('@');
    h.setValues([headers]);
    sh.setFrozenRows(1);
  }
  return headers;
}

/** Himpunan id dari kolom ke-N (default kolom 'id' di baris header, atau kolom 1). */
function idSet_(sh, col) {
  var set = {};
  var last = sh.getLastRow();
  if (last < 2) return set;
  var c = col || 1;
  if (!col) {
    var headers = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0];
    var idx = headers.indexOf('id');
    c = idx >= 0 ? idx + 1 : 1;
  }
  var vals = sh.getRange(2, c, last - 1, 1).getValues();
  for (var i = 0; i < vals.length; i++) { var v = String(vals[i][0]); if (v) set[v] = true; }
  return set;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** Perbandingan waktu-konstan (cegah timing attack pada token). */
function safeEquals_(a, b) {
  if (a.length !== b.length) return false;
  var r = 0;
  for (var i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
