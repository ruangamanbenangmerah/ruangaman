// Dasbor admin — tab "Survei": versi pertanyaan, editor draf, pratinjau, terbitkan / kembalikan. Hanya admin yang boleh mengubah.
(function () {
  'use strict';
  const { esc, int } = U;
  const A = window.App;
  const { S, sb, $, toast, confirmDlg } = A;
  const isAdmin = () => S.role === 'admin';
  const TYPES = { single: 'Pilih satu', multi: 'Pilih banyak', scale: 'Skala (pilih satu berurutan)', text: 'Teks bebas' };
  const ST = { live: ['Aktif', 'done'], draft: ['Draf', 'prog'], archived: ['Arsip', 'test'] };
  const E = { draft: null, ver: null, err: '', info: '' }; // draf yang sedang diedit: {version|null, note, questions[]}
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const blankQ = (n) => ({ key: 'q' + n, type: 'single', required: true, text: '', hint: '', note: '', placeholder: '', optionalBadge: false, locked: false, maxLength: '', exclusive: [], optionsText: '', showQ: '', showOp: 'eq', showVal: '', exclusiveText: '' });

  // ───────── definisi ⇄ bentuk formulir ─────────
  function toForm(def) {
    return (def.questions || []).map((q) => ({
      key: q.key, type: q.type, required: !!q.required, text: q.text || '', hint: q.hint || '', note: q.note || '', placeholder: q.placeholder || '',
      optionalBadge: !!q.optionalBadge, locked: !!q.locked, maxLength: q.maxLength || '', exclusive: (q.exclusive || []).slice(),
      optionsText: (q.options || []).map((o) => (o.label && o.label !== o.value ? `${o.value} | ${o.label}` : o.value)).join('\n'),
      showQ: q.showIf?.q || '', showOp: q.showIf ? (q.showIf.in ? 'in' : q.showIf.ne !== undefined ? 'ne' : 'eq') : 'eq',
      showVal: q.showIf ? (q.showIf.in ? q.showIf.in.join(' | ') : (q.showIf.eq ?? q.showIf.ne ?? '')) : '',
      exclusiveText: (q.exclusive || []).join('\n'),
    }));
  }
  function fromForm(qs) {
    return { title: 'Survei', questions: qs.map((f) => {
      const q = { key: f.key.trim(), type: f.type, required: !!f.required, text: f.text.trim() };
      if (f.hint.trim()) q.hint = f.hint.trim();
      if (f.note.trim()) q.note = f.note.trim();
      if (f.type === 'text') { if (f.placeholder.trim()) q.placeholder = f.placeholder.trim(); if (Number(f.maxLength) > 0) q.maxLength = Number(f.maxLength); }
      else {
        q.options = f.optionsText.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const [v, ...r] = l.split('|'); const value = v.trim(); return { value, label: (r.join('|').trim()) || value }; });
        if (f.type === 'multi') { const ex = f.exclusiveText.split('\n').map((x) => x.trim()).filter(Boolean); if (ex.length) q.exclusive = ex; }
      }
      if (!f.required && f.optionalBadge) q.optionalBadge = true;
      if (f.locked) q.locked = true;
      if (f.showQ) {
        const vals = f.showVal.split('|').map((x) => x.trim()).filter(Boolean);
        q.showIf = f.showOp === 'in' ? { q: f.showQ, in: vals } : f.showOp === 'ne' ? { q: f.showQ, ne: vals[0] || '' } : { q: f.showQ, eq: vals[0] || '' };
      }
      return q;
    }) };
  }

  // ───────── tampilan ─────────
  function versionRows() {
    return S.versions.slice().reverse().map((v) => {
      const [t, c] = ST[v.status] || [v.status, ''];
      const n = (v.definition?.questions || []).length;
      const acts = [`<button class="ghost sm" data-ed="view" data-v="${v.version}">Lihat</button>`];
      if (isAdmin()) {
        acts.push(`<button class="ghost sm" data-ed="copy" data-v="${v.version}">${v.status === 'draft' ? 'Edit' : 'Salin jadi draf'}</button>`);
        if (v.status !== 'live') acts.push(`<button class="primary sm" data-ed="publish" data-v="${v.version}">${v.status === 'archived' ? 'Kembalikan jadi aktif' : 'Terbitkan'}</button>`);
        if (v.status === 'draft') acts.push(`<button class="danger sm" data-ed="discard" data-v="${v.version}">Hapus draf</button>`);
      }
      return `<tr><td class="nowrap"><b>v${v.version}</b></td><td><span class="pill ${c}">${esc(t)}</span></td><td class="num">${n}</td><td>${esc(v.note || '—')}</td><td class="nowrap">${esc(v.published_at ? U.dt(v.published_at) : '—')}</td><td class="nowrap">${acts.join(' ')}</td></tr>`;
    }).join('');
  }
  const field = (label, html, cls = '') => `<label class="ed-f ${cls}"><span>${esc(label)}</span>${html}</label>`;
  function qCard(f, i, all) {
    const prev = all.slice(0, i).filter((x) => x.key.trim());
    const isText = f.type === 'text';
    return `<fieldset class="ed-q" data-i="${i}"><legend>Pertanyaan ${i + 1}</legend>
      <div class="ed-row">
        ${field('Kode (key, unik)', `<input data-f="key" value="${esc(f.key)}" maxlength="31" spellcheck="false">`)}
        ${field('Jenis', `<select data-f="type">${Object.entries(TYPES).map(([k, l]) => `<option value="${k}" ${f.type === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`)}
        <label class="ed-chk"><input type="checkbox" data-f="required" ${f.required ? 'checked' : ''}> Wajib dijawab</label>
        <span class="grow"></span>
        <button class="ghost sm" data-ed="up" data-i="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Naik">↑</button><button class="ghost sm" data-ed="down" data-i="${i}" ${i === all.length - 1 ? 'disabled' : ''} aria-label="Turun">↓</button><button class="danger sm" data-ed="del" data-i="${i}">Hapus</button>
      </div>
      ${field('Teks pertanyaan', `<textarea data-f="text" rows="2">${esc(f.text)}</textarea>`, 'wide')}
      ${field('Petunjuk di bawah pertanyaan (opsional)', `<input data-f="hint" value="${esc(f.hint)}">`, 'wide')}
      ${isText ? `<div class="ed-row">${field('Placeholder', `<input data-f="placeholder" value="${esc(f.placeholder)}">`)}${field('Maks. karakter', `<input data-f="maxLength" type="number" min="1" max="5000" value="${esc(f.maxLength)}">`)}</div>`
        : field('Pilihan jawaban — satu per baris. Boleh “nilai | label tampil”', `<textarea data-f="optionsText" rows="5" spellcheck="false">${esc(f.optionsText)}</textarea>`, 'wide')}
      ${f.type === 'multi' ? field('Pilihan eksklusif (mis. “Tidak ada”), satu per baris — memilihnya menghapus pilihan lain', `<textarea data-f="exclusiveText" rows="2">${esc(f.exclusiveText)}</textarea>`, 'wide') : ''}
      ${field('Catatan kecil di bawah (opsional)', `<input data-f="note" value="${esc(f.note)}">`, 'wide')}
      <div class="ed-row">
        <label class="ed-chk"><input type="checkbox" data-f="optionalBadge" ${f.optionalBadge ? 'checked' : ''} ${f.required ? 'disabled' : ''}> Tampilkan label “Opsional”</label>
        <label class="ed-chk"><input type="checkbox" data-f="locked" ${f.locked ? 'checked' : ''}> Kunci jawaban (tak bisa kembali ke pertanyaan ini)</label>
      </div>
      <div class="ed-row">
        ${field('Tampil hanya jika pertanyaan…', `<select data-f="showQ"><option value="">(selalu tampil)</option>${prev.map((p) => `<option value="${esc(p.key)}" ${f.showQ === p.key ? 'selected' : ''}>${esc(p.key)}</option>`).join('')}</select>`)}
        ${f.showQ ? field('…jawabannya', `<select data-f="showOp"><option value="eq" ${f.showOp === 'eq' ? 'selected' : ''}>sama dengan</option><option value="in" ${f.showOp === 'in' ? 'selected' : ''}>salah satu dari</option><option value="ne" ${f.showOp === 'ne' ? 'selected' : ''}>bukan</option></select>`) : ''}
        ${f.showQ ? field('Nilai (pisahkan dengan | bila banyak)', `<input data-f="showVal" value="${esc(f.showVal)}">`) : ''}
      </div></fieldset>`;
  }
  function editorHtml() {
    const d = E.draft; if (!d) return '';
    return `<section class="panel"><header><div><h2>${d.version ? `Edit draf v${d.version}` : 'Draf baru'}</h2><p>Perubahan baru berlaku untuk responden setelah draf <b>diterbitkan</b>. Jawaban lama tetap tersimpan sesuai versinya.</p></div></header>
      ${E.err ? `<div class="banner bad" role="alert">${esc(E.err)}</div>` : ''}${E.info ? `<div class="banner" role="status">${esc(E.info)}</div>` : ''}
      ${field('Catatan versi (untuk riwayat, mis. “Tambah pertanyaan usia”)', `<input id="ed-note" value="${esc(d.note || '')}" maxlength="200">`, 'wide')}
      ${d.questions.map((f, i) => qCard(f, i, d.questions)).join('')}
      <div class="row gap"><button class="ghost" data-ed="add">+ Tambah pertanyaan</button><span class="grow"></span>
        <button class="ghost" data-ed="validate">Periksa</button><button class="ghost" data-ed="preview">Pratinjau</button><button class="primary" data-ed="save">Simpan draf</button><button class="ghost" data-ed="cancel">Tutup editor</button></div>
      <div id="ed-preview"></div>
      <details class="tbl"><summary>Lihat JSON definisi</summary><pre class="ed-json">${esc(JSON.stringify(fromForm(d.questions), null, 1))}</pre></details></section>`;
  }
  function previewHtml(def) {
    return `<div class="ed-prev">${def.questions.map((q, i) => `<div class="ans"><h3>${i + 1}. ${esc(q.text || '(teks kosong)')}${q.required ? '' : ' <span class="pill sync">opsional</span>'}</h3>
      ${q.hint ? `<p class="muted small">${esc(q.hint)}</p>` : ''}
      ${q.type === 'text' ? '<p class="muted">[kotak teks bebas]</p>' : `<ul>${q.options.map((o) => `<li>${q.type === 'multi' ? '☐' : '○'} ${esc(o.label)}</li>`).join('')}</ul>`}
      ${q.showIf ? `<p class="muted small">Tampil jika <code>${esc(q.showIf.q)}</code> ${q.showIf.in ? 'salah satu dari' : q.showIf.ne !== undefined ? 'bukan' : '='} <b>${esc(q.showIf.in ? q.showIf.in.join(', ') : q.showIf.eq ?? q.showIf.ne)}</b></p>` : ''}</div>`).join('')}</div>`;
  }
  function render() {
    const el = $('panel-survei'); if (!el) return;
    const live = S.versions.find((v) => v.status === 'live');
    el.innerHTML = `<div class="page-head"><div><h1>Survei</h1><p>Pertanyaan yang tampil ke responden. Versi aktif: <b>${live ? 'v' + live.version : '—'}</b> (${(live?.definition?.questions || []).length} pertanyaan).</p></div></div>
      ${isAdmin() ? '' : '<p class="note">Peran penampil: hanya bisa melihat. Perubahan pertanyaan dilakukan oleh admin.</p>'}
      <p class="note">Mengganti pertanyaan = membuat versi baru. Setiap respons mengingat versi yang diisinya, jadi data lama tidak rusak dan dasbor, Google Sheets, dan CSV otomatis mengikuti. Teks promosi lain di situs (mis. “5 pertanyaan”) perlu disesuaikan manual bila jumlahnya berubah.</p>
      <section class="panel"><header><div><h2>Riwayat versi</h2></div>${isAdmin() ? '<button class="primary sm" data-ed="new">+ Draf baru dari versi aktif</button>' : ''}</header>
        <div class="tablewrap"><table class="data"><thead><tr><th>Versi</th><th>Status</th><th>Pertanyaan</th><th>Catatan</th><th>Diterbitkan</th><th>Aksi</th></tr></thead><tbody>${versionRows()}</tbody></table></div>
        <div id="ed-view"></div></section>
      ${editorHtml()}`;
  }

  // ───────── aksi ─────────
  async function reloadAll(msg) {
    await A.loadOptions(); A.populateFilters(); render(); await A.refresh(); if (msg) toast(msg);
  }
  const verOf = (n) => S.versions.find((v) => v.version === Number(n));
  function openDraft(def, version, note) { E.draft = { version, note: note || '', questions: toForm(def) }; E.err = ''; E.info = ''; render(); $('panel-survei').querySelector('.ed-q')?.scrollIntoView({ block: 'start' }); }
  async function check() {
    const def = fromForm(E.draft.questions);
    const { data, error } = await sb.rpc('survey_validate', { def });
    if (error) { E.err = error.message; E.info = ''; return false; }
    if (data) { E.err = data; E.info = ''; return false; }
    E.err = ''; E.info = 'Definisi valid.'; return true;
  }
  async function act(kind, el) {
    const v = el.dataset.v, i = Number(el.dataset.i);
    if (kind === 'view') { const x = verOf(v); $('ed-view').innerHTML = `<h3>v${x.version} — ${esc(x.note || '')}</h3>${previewHtml(x.definition)}`; return; }
    if (!isAdmin()) return toast('Hanya admin yang dapat mengubah survei.', true);
    const q = E.draft?.questions;
    if (kind === 'new') { const live = S.versions.find((x) => x.status === 'live'); if (!live) { E.draft = { version: null, note: '', questions: [blankQ(1)] }; E.err = ''; E.info = ''; return render(); }
      return openDraft(live.definition, null, ''); }
    if (kind === 'copy') { const x = verOf(v); return openDraft(x.definition, x.status === 'draft' ? x.version : null, x.status === 'draft' ? x.note : `Salinan v${x.version}`); }
    if (kind === 'add') { q.push(blankQ(q.length + 1)); return render(); }
    if (kind === 'del') { q.splice(i, 1); return render(); }
    if (kind === 'up' && i > 0) { [q[i - 1], q[i]] = [q[i], q[i - 1]]; return render(); }
    if (kind === 'down' && i < q.length - 1) { [q[i + 1], q[i]] = [q[i], q[i + 1]]; return render(); }
    if (kind === 'cancel') { E.draft = null; return render(); }
    if (kind === 'validate') { await check(); return render(); }
    if (kind === 'preview') { await check(); render(); $('ed-preview').innerHTML = previewHtml(fromForm(q)); return; }
    if (kind === 'save') {
      if (!(await check())) return render();
      const { data, error } = await sb.rpc('admin_survey_save', { p_def: fromForm(q), p_note: E.draft.note || null, p_version: E.draft.version });
      if (error) { E.err = error.message; render(); return; }
      E.draft.version = data; await A.loadOptions(); E.info = `Draf v${data} tersimpan. Belum tampil ke responden sampai diterbitkan.`; render(); return;
    }
    if (kind === 'publish') {
      const x = verOf(v);
      const ok = await confirmDlg(`Terbitkan v${x.version}?`, 'Responden berikutnya langsung melihat pertanyaan versi ini. Yang sedang mengisi tetap memakai versi yang mereka mulai. Versi aktif sekarang diarsipkan (bisa dikembalikan).', 'Ya, terbitkan');
      if (!ok) return;
      const { error } = await sb.rpc('admin_survey_publish', { p_version: x.version });
      if (error) return toast('Gagal menerbitkan: ' + error.message, true);
      E.draft = null; return reloadAll(`v${x.version} sekarang aktif`);
    }
    if (kind === 'discard') {
      if (!await confirmDlg(`Hapus draf v${v}?`, 'Draf dihapus permanen. Versi yang sudah punya respons tidak bisa dihapus.', 'Hapus', true)) return;
      const { error } = await sb.rpc('admin_survey_discard', { p_version: Number(v) });
      if (error) return toast('Gagal: ' + error.message, true);
      if (E.draft?.version === Number(v)) E.draft = null; return reloadAll('Draf dihapus');
    }
  }
  function init() {
    const el = $('panel-survei'); if (!el) return;
    el.addEventListener('click', (e) => { const b = e.target.closest('[data-ed]'); if (b) act(b.dataset.ed, b); });
    const onEdit = (e) => {
      const t = e.target; if (!E.draft) return;
      if (t.id === 'ed-note') { E.draft.note = t.value; return; }
      const card = t.closest('.ed-q'); if (!card || !t.dataset.f) return;
      const f = E.draft.questions[Number(card.dataset.i)], k = t.dataset.f;
      f[k] = t.type === 'checkbox' ? t.checked : t.value;
      if (['type', 'required', 'showQ'].includes(k) && e.type === 'change') { render(); }
    };
    el.addEventListener('input', onEdit); el.addEventListener('change', onEdit);
  }
  window.Editor = { init, render };
})();
