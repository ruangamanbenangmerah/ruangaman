// E2E UI survei di Chromium sungguhan; API ditiru (route interception) untuk mensimulasikan gangguan.
// Jalankan: node tests/e2e/survey-ui.cjs
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..', '..');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.css': 'text/css' };

function serve() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const u = decodeURIComponent(req.url.split('?')[0]);
      const f = path.join(ROOT, u === '/' ? 'index.html' : u);
      if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }).end(fs.readFileSync(f));
    }).listen(0, '127.0.0.1', () => resolve(srv));
  });
}

async function newPage(browser, base, apiHandler) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const submits = [], steps = [];
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await page.route('**/api/steps', async (r) => { steps.push(JSON.parse(r.request().postData() || '{}')); await r.fulfill({ status: 204 }); });
  await page.route('**/api/submit', async (r) => {
    const body = JSON.parse(r.request().postData() || '{}');
    submits.push(body);
    await apiHandler(r, submits.length, body);
  });
  return { ctx, page, submits, steps };
}

const radio = (page, name) => page.getByRole('radio', { name, exact: true });
const next = (page) => page.getByRole('button', { name: 'Selanjutnya' });

async function fill(page, { q1 = 'Ada', q2 = 'Mudah', q3 = 'Hubungi SAPA 129', q4 = ['SAPA 129 (KemenPPPA)', 'Puskesmas / rumah sakit'], q5 = 'Tidak' } = {}) {
  await radio(page, q1).click(); await next(page).click();
  if (q1 === 'Ada') { await radio(page, q2).click(); await next(page).click(); }
  if (q3) { await page.getByRole('textbox').fill(q3); await next(page).click(); } else { await page.getByRole('button', { name: 'Lewati' }).click(); }
  for (const o of q4) await page.getByRole('checkbox', { name: o, exact: true }).click().catch(async () => radio(page, o).click());
  await next(page).click();
  if (q5) await radio(page, q5).click();
}

const results = [];
async function t(name, fn) {
  try { await fn(); results.push(['PASS', name]); console.log('PASS', name); }
  catch (e) { results.push(['FAIL', name]); console.log('FAIL', name, '\n   ', e.message.split('\n').slice(0, 6).join('\n    ')); }
}

(async () => {
  const srv = await serve();
  const base = `http://127.0.0.1:${srv.address().port}`;
  const browser = await chromium.launch();

  await t('sukses: layar "terkirim" muncul SETELAH server membalas, payload benar', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const { page, submits, ctx } = await newPage(browser, base, async (r) => { await gate; await r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }); });
    await page.goto(base + '/?src=kv2#survei', { waitUntil: 'domcontentloaded' });
    await fill(page);
    await page.getByRole('button', { name: 'Kirim jawaban' }).click();
    await page.getByRole('button', { name: /Mengirim/ }).waitFor();
    assert.equal(await page.getByText('Terima kasih sudah membantu!').count(), 0, 'layar sukses muncul sebelum server membalas');
    assert.equal(await page.getByRole('button', { name: /Mengirim/ }).isDisabled(), true);
    release();
    await page.getByText('Terima kasih sudah membantu!').waitFor();
    assert.equal(submits.length, 1);
    const b = submits[0];
    assert.match(b.id, /^[0-9a-f-]{36}$/);
    assert.deepEqual(b.answers, { q1: 'Ada', q2: 'Mudah', q3: 'Hubungi SAPA 129', q4: ['SAPA 129 (KemenPPPA)', 'Puskesmas / rumah sakit'], q5: 'Tidak' });
    assert.equal(b.meta.entry_route, 'survei'); assert.equal(b.meta.src, 'kv2');
    assert.ok(b.meta.duration_ms >= 0 && b.meta.viewport_w === 1280 && typeof b.meta.tz === 'string');
    assert.ok(Object.keys(b.meta.step_ms).length >= 3);
    await ctx.close();
  });

  await t('klik ganda saat mengirim: hanya 1 request', async () => {
    const { page, submits, ctx } = await newPage(browser, base, async (r) => { await new Promise((x) => setTimeout(x, 800)); await r.fulfill({ status: 200, body: '{"ok":true}', contentType: 'application/json' }); });
    await page.goto(base + '/#survei', { waitUntil: 'domcontentloaded' });
    await fill(page);
    const btn = page.getByRole('button', { name: 'Kirim jawaban' });
    await btn.dblclick();
    await page.getByText('Terima kasih sudah membantu!').waitFor();
    assert.equal(submits.length, 1);
    await ctx.close();
  });

  await t('gangguan sementara: 2x gagal (503) lalu sukses; ID sama di semua percobaan', async () => {
    const { page, submits, ctx } = await newPage(browser, base, async (r, n) => {
      if (n <= 2) await r.fulfill({ status: 503, body: '{"ok":false}', contentType: 'application/json' });
      else await r.fulfill({ status: 200, body: '{"ok":true}', contentType: 'application/json' });
    });
    await page.goto(base + '/#survei', { waitUntil: 'domcontentloaded' });
    await fill(page);
    await page.getByRole('button', { name: 'Kirim jawaban' }).click();
    await page.getByText('Terima kasih sudah membantu!', { exact: false }).waitFor({ timeout: 20000 });
    assert.equal(submits.length, 3);
    assert.equal(new Set(submits.map((s) => s.id)).size, 1, 'ID berubah antar percobaan → bisa dobel');
    await ctx.close();
  });

  await t('gagal total: tampil pesan galat (role=alert), tombol aktif lagi, "Coba lagi" memakai ID yang sama lalu sukses', async () => {
    let ok = false;
    const { page, submits, ctx } = await newPage(browser, base, async (r) => {
      if (ok) await r.fulfill({ status: 200, body: '{"ok":true}', contentType: 'application/json' });
      else await r.abort('failed');
    });
    await page.goto(base + '/#survei', { waitUntil: 'domcontentloaded' });
    await fill(page);
    await page.getByRole('button', { name: 'Kirim jawaban' }).click();
    const alert = page.getByRole('alert');
    await alert.waitFor({ timeout: 25000 });
    assert.match(await alert.innerText(), /belum terkirim/);
    assert.equal(await page.getByText('Terima kasih sudah membantu!').count(), 0, 'jangan pernah tampil sukses palsu');
    assert.equal(await page.getByRole('button', { name: 'Kirim jawaban' }).isEnabled(), true);
    const firstId = submits[0].id, tried = submits.length;
    assert.ok(tried >= 4, 'harus retry otomatis, percobaan: ' + tried);
    ok = true;
    await page.getByRole('button', { name: 'Kirim jawaban' }).click();
    await page.getByText('Terima kasih sudah membantu!').waitFor();
    assert.equal(submits[submits.length - 1].id, firstId);
    await ctx.close();
  });

  await t('error 400 (tidak bisa diulang) → langsung galat, tanpa retry beruntun', async () => {
    const { page, submits, ctx } = await newPage(browser, base, async (r) => r.fulfill({ status: 400, body: '{"ok":false}', contentType: 'application/json' }));
    await page.goto(base + '/#survei', { waitUntil: 'domcontentloaded' });
    await fill(page);
    await page.getByRole('button', { name: 'Kirim jawaban' }).click();
    await page.getByRole('alert').waitFor();
    assert.equal(submits.length, 1);
    await ctx.close();
  });

  await t('202 (jalur darurat) dianggap tersimpan', async () => {
    const { page, ctx } = await newPage(browser, base, async (r) => r.fulfill({ status: 202, body: '{"ok":true,"queued":true}', contentType: 'application/json' }));
    await page.goto(base + '/#survei', { waitUntil: 'domcontentloaded' });
    await fill(page);
    await page.getByRole('button', { name: 'Kirim jawaban' }).click();
    await page.getByText('Terima kasih sudah membantu!').waitFor();
    await ctx.close();
  });

  await t('bug sisa jawaban: pilih q2 lalu ganti q1 jadi "Tidak ada" → q2 TIDAK ikut terkirim', async () => {
    const { page, submits, ctx } = await newPage(browser, base, async (r) => r.fulfill({ status: 200, body: '{"ok":true}', contentType: 'application/json' }));
    await page.goto(base + '/#survei', { waitUntil: 'domcontentloaded' });
    await radio(page, 'Ada').click(); await next(page).click();
    await radio(page, 'Sulit').click();
    await page.getByRole('button', { name: /Kembali/ }).click();
    await radio(page, 'Tidak ada').click(); await next(page).click();
    await page.getByRole('button', { name: 'Lewati' }).click();
    await page.getByRole('checkbox', { name: 'Layanan darurat (112)', exact: true }).click().catch(async () => radio(page, 'Layanan darurat (112)').click());
    await next(page).click();
    await page.getByRole('button', { name: 'Kirim jawaban' }).click();
    await page.getByText('Terima kasih sudah membantu!').waitFor();
    assert.equal(submits[0].answers.q1, 'Tidak ada'); assert.ok(submits[0].answers.q2 == null); assert.ok(submits[0].answers.q3 == null); assert.ok(submits[0].answers.q5 == null);
    await ctx.close();
  });

  await t('pertanyaan dinamis: definisi v2 dari /api/survey-config dirender & dikirim dengan sv=2', async () => {
    const { page, submits, ctx } = await newPage(browser, base, async (r) => r.fulfill({ status: 200, body: '{"ok":true}', contentType: 'application/json' }));
    const def = { questions: [
      { key: 'usia', type: 'single', required: true, text: 'Berapa usiamu?', options: [{ value: '<20', label: 'Di bawah 20' }, { value: '20+', label: '20 ke atas' }] },
      { key: 'kota', type: 'text', required: true, text: 'Kota asalmu?', placeholder: 'Ketik kota' },
      { key: 'media', type: 'multi', required: false, optionalBadge: true, text: 'Media apa?', options: [{ value: 'IG', label: 'Instagram' }, { value: 'TT', label: 'TikTok' }] },
    ] };
    await page.route('**/api/survey-config', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, version: 2, definition: def }) }));
    await page.goto(base + '/?utm_source=Instagram&utm_medium=cpc&utm_campaign=Promo_1&utm_content=vid-a&utm_term=ruang&fbclid=SECRET123#survei', { waitUntil: 'domcontentloaded' });
    await page.getByText('Berapa usiamu?').waitFor();
    await page.getByText('3 pertanyaan, sekitar 1 menit.').waitFor();
    await radio(page, '20 ke atas').click(); await next(page).click();
    await page.getByPlaceholder('Ketik kota').waitFor();
    assert.equal(await next(page).isDisabled(), true, 'teks wajib: tombol nonaktif bila kosong');
    await page.getByPlaceholder('Ketik kota').fill('Bandung'); await next(page).click();
    await page.getByText('Opsional').waitFor();
    await page.getByRole('button', { name: 'Kirim jawaban' }).click();
    await page.getByText('Terima kasih sudah membantu!').waitFor();
    const b = submits[0];
    assert.equal(b.sv, 2); assert.deepEqual(b.answers, { usia: '20+', kota: 'Bandung' });
    assert.equal(b.meta.utm_source, 'Instagram'); assert.equal(b.meta.utm_campaign, 'Promo_1'); assert.equal(b.meta.utm_term, 'ruang'); assert.equal(b.meta.click_id_type, 'fbclid');
    assert.ok(!JSON.stringify(b).includes('SECRET123'), 'nilai ID klik tidak boleh dikirim');
    await ctx.close();
  });

  await t('privasi: tidak ada cookie/localStorage/sessionStorage; steps tanpa isi jawaban', async () => {
    const { page, steps, ctx } = await newPage(browser, base, async (r) => r.fulfill({ status: 200, body: '{"ok":true}', contentType: 'application/json' }));
    await page.goto(base + '/#peran-bystander', { waitUntil: 'domcontentloaded' });
    await page.goto(base + '/#survei', { waitUntil: 'domcontentloaded' });
    await fill(page, { q3: 'RAHASIA-JAWABAN' });
    await page.getByRole('button', { name: 'Kirim jawaban' }).click();
    await page.getByText('Terima kasih sudah membantu!').waitFor();
    const store = await page.evaluate(() => ({ ls: localStorage.length, ss: sessionStorage.length, ck: document.cookie }));
    assert.deepEqual(store, { ls: 0, ss: 0, ck: '' });
    assert.equal((await ctx.cookies()).length, 0);
    assert.ok(steps.length >= 5, 'event corong harus terkirim, ada: ' + steps.length);
    assert.ok(!JSON.stringify(steps).includes('RAHASIA-JAWABAN') && !JSON.stringify(steps).includes('SAPA 129'));
    assert.ok(steps.some((s) => s.ev[0].type === 'submit_ok'));
    assert.ok(steps.every((s) => s.entry_route === 'peran-bystander'), 'rute masuk pertama (QR/KV) harus tercatat');
    await ctx.close();
  });

  await t('halaman lain tetap normal (tanpa error JS) & survei tampil di ponsel (390px)', async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    for (const h of ['beranda', 'pahami-kekerasan', 'cek-refleksi', 'cara-menolong', 'layanan-aduan', 'survei', 'hapus-jejak', 'kebijakan-privasi', 'disclaimer']) {
      await page.goto(base + '/#' + h, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('h1, h2');
    }
    assert.deepEqual(errs, []);
    await ctx.close();
  });

  await browser.close(); srv.close();
  const failed = results.filter((r) => r[0] === 'FAIL').length;
  console.log(`\n${results.length - failed}/${results.length} lulus`);
  process.exit(failed ? 1 : 0);
})();
