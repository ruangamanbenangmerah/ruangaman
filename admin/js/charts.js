// Grafik SVG buatan sendiri (tanpa pustaka). Semua string dikembalikan sebagai HTML; label lewat U.esc.
// Tidak memakai atribut style= (CSP ketat): warna lewat atribut presentasi SVG / kelas CSS.
(function () {
  const { esc, int, pct } = U;
  const C = ['#750054', '#FFAF42', '#2F5DA8', '#1B9C85', '#C94F7C', '#6C5CE7', '#8D8EA8'];
  const niceMax = (v) => { if (v <= 4) return 4; const p = Math.pow(10, Math.floor(Math.log10(v))); const f = v / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; };
  const tip = (t) => ` data-tip="${esc(t)}"`;

  function fillDays(points, from, to) {
    if (!points.length && !(from && to)) return [];
    const map = new Map(points.map((p) => [p.k, p.n]));
    const start = from || points[0].k, end = to || points[points.length - 1].k;
    const out = []; let d = start, guard = 0;
    while (d <= end && guard++ < 1500) { out.push({ k: d, n: map.get(d) || 0 }); d = U.addDays(d, 1); }
    return out;
  }

  /** Grafik batang vertikal (+ opsional garis rata-rata bergerak). items: [{k, n, label?}] */
  function columns(items, { width = 900, height = 240, color = C[0], label = (i) => i.label ?? i.k, tipFn, avg = 0, every, unit = '' } = {}) {
    if (!items.length) return '<p class="empty">Belum ada data pada filter ini.</p>';
    const W = width, H = height, L = 40, R = 8, T = 10, B = 30, pw = W - L - R, ph = H - T - B;
    const max = niceMax(Math.max(1, ...items.map((i) => i.n)));
    const bw = pw / items.length, gap = Math.min(4, bw * 0.2);
    const ev = every || Math.max(1, Math.ceil(items.length / 12));
    let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Grafik batang, ${items.length} kelompok, total ${int(items.reduce((a, b) => a + b.n, 0))}">`;
    for (let g = 0; g <= 4; g++) {
      const y = T + ph - (ph * g) / 4;
      s += `<g class="grid"><line x1="${L}" x2="${W - R}" y1="${y}" y2="${y}"></line></g><text x="${L - 6}" y="${y + 4}" text-anchor="end">${int((max * g) / 4)}</text>`;
    }
    items.forEach((it, i) => {
      const h = (it.n / max) * ph, x = L + i * bw + gap / 2, y = T + ph - h;
      const t = tipFn ? tipFn(it) : `${label(it)}: ${int(it.n)}${unit}`;
      s += `<rect class="bar" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(1, bw - gap).toFixed(1)}" height="${Math.max(0, h).toFixed(1)}" rx="${Math.min(4, bw / 3).toFixed(1)}" fill="${color}"${tip(t)}></rect>`;
      s += `<rect x="${(L + i * bw).toFixed(1)}" y="${T}" width="${bw.toFixed(1)}" height="${ph}" fill="transparent"${tip(t)}></rect>`;
      if (i % ev === 0) s += `<text x="${(x + (bw - gap) / 2).toFixed(1)}" y="${H - 10}" text-anchor="middle">${esc(label(it))}</text>`;
    });
    if (avg > 1 && items.length > avg) {
      const pts = items.map((_, i) => { const a = items.slice(Math.max(0, i - avg + 1), i + 1); const m = a.reduce((x, y) => x + y.n, 0) / a.length; return [L + i * bw + bw / 2, T + ph - (m / max) * ph]; });
      s += `<polyline fill="none" stroke="${C[1]}" stroke-width="2.5" stroke-linejoin="round" points="${pts.map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' ')}"></polyline>`;
    }
    s += `<line class="axis" x1="${L}" x2="${W - R}" y1="${T + ph}" y2="${T + ph}"></line></svg>`;
    if (avg > 1 && items.length > avg) s += `<div class="legend"><span><i data-bg="${color}"></i>Per periode</span><span><i data-bg="${C[1]}"></i>Rata-rata ${avg} periode</span></div>`;
    return s;
  }

  /** Batang bertumpuk. items: [{k, vals:[n1,n2,..]}], series: [{label,color}] */
  function stacked(items, series, { width = 900, height = 240, label = (i) => i.k, tipFn } = {}) {
    if (!items.length) return '<p class="empty">Belum ada data pada filter ini.</p>';
    const W = width, H = height, L = 40, R = 8, T = 10, B = 30, pw = W - L - R, ph = H - T - B;
    const sum = (i) => i.vals.reduce((a, b) => a + b, 0);
    const max = niceMax(Math.max(1, ...items.map(sum)));
    const bw = pw / items.length, gap = Math.min(4, bw * 0.2), ev = Math.max(1, Math.ceil(items.length / 12));
    let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Grafik batang bertumpuk: ${series.map((x) => x.label).join(', ')}">`;
    for (let g = 0; g <= 4; g++) { const y = T + ph - (ph * g) / 4; s += `<g class="grid"><line x1="${L}" x2="${W - R}" y1="${y}" y2="${y}"></line></g><text x="${L - 6}" y="${y + 4}" text-anchor="end">${int((max * g) / 4)}</text>`; }
    items.forEach((it, i) => {
      let y = T + ph; const bwid = Math.min(bw - gap, 56), x = L + i * bw + (bw - bwid) / 2;
      const t = tipFn ? tipFn(it) : `${label(it)} — ${series.map((sr, k) => `${sr.label}: ${int(it.vals[k])}`).join(' · ')}`;
      it.vals.forEach((v, k) => { const h = (v / max) * ph; y -= h; if (h > 0) s += `<rect class="bar" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(1, bwid).toFixed(1)}" height="${h.toFixed(1)}" fill="${series[k].color}"${tip(t)}></rect>`; });
      s += `<rect x="${(L + i * bw).toFixed(1)}" y="${T}" width="${bw.toFixed(1)}" height="${ph}" fill="transparent"${tip(t)}></rect>`;
      if (i % ev === 0) s += `<text x="${(x + bwid / 2).toFixed(1)}" y="${H - 10}" text-anchor="middle">${esc(label(it))}</text>`;
    });
    s += `<line class="axis" x1="${L}" x2="${W - R}" y1="${T + ph}" y2="${T + ph}"></line></svg>`;
    return s + `<div class="legend">${series.map((x) => `<span><i data-bg="${x.color}"></i>${esc(x.label)}</span>`).join('')}</div>`;
  }

  /** Tabel tingkat penyelesaian per kelompok. rows: [{k, started, completed, abandoned}] */
  function rateTable(rows, head = 'Kelompok', clickKey, labelFn = (k) => k) {
    if (!rows.length) return '<p class="empty">Belum ada data sesi.</p>';
    return `<table class="mx rate"><thead><tr><th>${esc(head)}</th><th>Mulai</th><th>Selesai</th><th>Tidak selesai</th><th class="bar-col">Tingkat selesai</th></tr></thead><tbody>${rows.map((r) => {
      const fin = r.completed + r.abandoned, rate = fin ? (r.completed / fin) * 100 : null;
      const click = clickKey && !/^\(/.test(r.k) ? ` class="clickable" tabindex="0" role="button" data-filter="${esc(clickKey)}" data-value="${esc(r.k)}"` : '';
      return `<tr><td${click}>${esc(labelFn(r.k))}</td><td>${int(r.started)}</td><td>${int(r.completed)}</td><td>${int(r.abandoned)}</td><td class="bar-col">${rate === null ? '—' : `<span class="mini-track"><span class="fill" data-w="${rate.toFixed(1)}" data-bg="#1B9C85"></span></span> ${rate.toLocaleString('id-ID', { maximumFractionDigits: 0 })}%`}</td></tr>`;
    }).join('')}</tbody></table>`;
  }

  /** Garis/area (mis. kumulatif). */
  function line(items, { height = 240, color = C[0], label = (i) => i.k } = {}) {
    if (!items.length) return '<p class="empty">Belum ada data pada filter ini.</p>';
    const W = 900, H = height, L = 40, R = 14, T = 10, B = 30, pw = W - L - R, ph = H - T - B;
    const max = niceMax(Math.max(1, ...items.map((i) => i.n)));
    const x = (i) => L + (items.length === 1 ? pw / 2 : (i * pw) / (items.length - 1)), y = (v) => T + ph - (v / max) * ph;
    const ev = Math.max(1, Math.ceil(items.length / 12));
    let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Grafik garis kumulatif, nilai akhir ${int(items[items.length - 1].n)}">`;
    for (let g = 0; g <= 4; g++) { const yy = T + ph - (ph * g) / 4; s += `<g class="grid"><line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}"></line></g><text x="${L - 6}" y="${yy + 4}" text-anchor="end">${int((max * g) / 4)}</text>`; }
    const pts = items.map((it, i) => `${x(i).toFixed(1)},${y(it.n).toFixed(1)}`);
    s += `<polygon fill="${color}" fill-opacity=".1" points="${L},${T + ph} ${pts.join(' ')} ${x(items.length - 1).toFixed(1)},${T + ph}"></polygon>`;
    s += `<polyline fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round" points="${pts.join(' ')}"></polyline>`;
    items.forEach((it, i) => {
      const t = `${label(it)}: ${int(it.n)}`;
      if (items.length <= 60) s += `<circle class="dot" cx="${x(i).toFixed(1)}" cy="${y(it.n).toFixed(1)}" r="3" fill="#fff" stroke="${color}" stroke-width="2"${tip(t)}></circle>`;
      else s += `<rect x="${(x(i) - pw / items.length / 2).toFixed(1)}" y="${T}" width="${(pw / items.length).toFixed(1)}" height="${ph}" fill="transparent"${tip(t)}></rect>`;
      if (i % ev === 0) s += `<text x="${x(i).toFixed(1)}" y="${H - 10}" text-anchor="middle">${esc(label(it))}</text>`;
    });
    return s + `<line class="axis" x1="${L}" x2="${W - R}" y1="${T + ph}" y2="${T + ph}"></line></svg>`;
  }

  /** Daftar batang horizontal dengan persen. items: [{k, n}]. clickKey → baris bisa diklik untuk memfilter. */
  function hbars(items, { total, color, clickKey, max = 12, empty = 'Belum ada data.', rawValue } = {}) {
    if (!items.length) return `<p class="empty">${esc(empty)}</p>`;
    const tot = total ?? items.reduce((a, b) => a + b.n, 0);
    const top = Math.max(...items.map((i) => i.n), 1);
    const shown = items.slice(0, max), rest = items.slice(max);
    const rows = shown.concat(rest.length ? [{ k: `Lainnya (${rest.length})`, n: rest.reduce((a, b) => a + b.n, 0), other: true }] : []);
    return `<div class="hbars">${rows.map((it) => {
      const click = clickKey && !it.other ? ` class="hb clickable" role="button" tabindex="0" data-filter="${esc(clickKey)}" data-value="${esc(rawValue ? (rawValue(it) ?? it.k) : it.k)}" title="Klik untuk memfilter"` : ' class="hb"';
      return `<div${click}><span class="k" title="${esc(it.k)}">${esc(it.k)}</span><span class="n"><b>${int(it.n)}</b> · ${pct(it.n, tot)}</span><span class="track"><span class="fill" data-w="${((it.n / top) * 100).toFixed(1)}"${color ? ` data-bg="${color}"` : ''}></span></span></div>`;
    }).join('')}</div>`;
  }

  function donut(items, { size = 150 } = {}) {
    const tot = items.reduce((a, b) => a + b.n, 0);
    if (!tot) return '<p class="empty">Belum ada data.</p>';
    const r = 56, cx = 75, cy = 75, sw = 22, circ = 2 * Math.PI * r;
    let off = 0, arcs = '';
    items.slice(0, 7).forEach((it, i) => {
      const len = (it.n / tot) * circ;
      arcs += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${C[i % C.length]}" stroke-width="${sw}" stroke-dasharray="${len.toFixed(2)} ${(circ - len).toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})"${tip(`${it.k}: ${int(it.n)} (${pct(it.n, tot)})`)}></circle>`;
      off += len;
    });
    const legend = items.slice(0, 7).map((it, i) => `<li><i data-bg="${C[i % C.length]}"></i>${esc(it.k)} — <b>${int(it.n)}</b> (${pct(it.n, tot)})</li>`).join('');
    return `<div class="donut-wrap"><svg class="chart" viewBox="0 0 150 150" width="${size}" height="${size}" role="img" aria-label="Diagram cincin, total ${int(tot)}"><circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#ECE6EC" stroke-width="${sw}"></circle>${arcs}<text class="c" x="${cx}" y="${cy + 7}">${int(tot)}</text></svg><ul class="legend donut-legend">${legend}</ul></div>`;
  }

  /** Peta panas hari × jam. cells: [{d:1..7, h:0..23, n}] */
  function heatmap(cells) {
    const tot = cells.reduce((a, b) => a + b.n, 0);
    if (!tot) return '<p class="empty">Belum ada data.</p>';
    const map = new Map(cells.map((c) => [c.d + ':' + c.h, c.n])), max = Math.max(...cells.map((c) => c.n));
    const L = 34, T = 18, cw = 34, ch = 26, W = L + 24 * cw + 4, H = T + 7 * ch + 6;
    let s = `<svg class="chart heat" viewBox="0 0 ${W} ${H}" role="img" aria-label="Peta panas jumlah respons per hari dan jam (WIB)">`;
    for (let h = 0; h < 24; h += 1) if (h % 2 === 0) s += `<text class="l" x="${L + h * cw + cw / 2}" y="12" text-anchor="middle">${String(h).padStart(2, '0')}</text>`;
    for (let d = 1; d <= 7; d++) {
      s += `<text class="l" x="${L - 6}" y="${T + (d - 1) * ch + ch / 2 + 4}" text-anchor="end">${U.DOW[d]}</text>`;
      for (let h = 0; h < 24; h++) {
        const n = map.get(d + ':' + h) || 0, a = n ? 0.12 + 0.88 * (n / max) : 0;
        s += `<rect x="${L + h * cw + 1}" y="${T + (d - 1) * ch + 1}" width="${cw - 2}" height="${ch - 2}" rx="5" fill="${n ? '#750054' : '#F3EEF5'}" fill-opacity="${n ? a.toFixed(2) : 1}"${tip(`${U.DOW[d]} ${String(h).padStart(2, '0')}:00 — ${int(n)} respons`)}></rect>`;
      }
    }
    return s + '</svg>';
  }

  /** Tabel data sebagai alternatif teks grafik (aksesibilitas). */
  function dataTable(items, head = ['Kelompok', 'Jumlah'], labelFn = (i) => i.k) {
    if (!items.length) return '';
    return `<details class="tbl"><summary>Lihat sebagai tabel</summary><table class="mini"><thead><tr><th>${esc(head[0])}</th><th>${esc(head[1])}</th></tr></thead><tbody>${items.map((i) => `<tr><td>${esc(labelFn(i))}</td><td>${int(i.n)}</td></tr>`).join('')}</tbody></table></details>`;
  }

  window.Charts = { C, stacked, rateTable, columns, line, hbars, donut, heatmap, dataTable, fillDays };
})();
