// CSV aman untuk Excel/Sheets: kutip semua sel, netralkan formula-injection, BOM UTF-8.

/** Sel yang diawali = + - @ tab/CR dianggap formula oleh Excel/Sheets → awali dengan apostrof. */
export function safeCell(v) {
  if (v === null || v === undefined) return '';
  let s = typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : Array.isArray(v) ? v.join(' | ') : typeof v === 'object' ? JSON.stringify(v) : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}

export function toCsv(columns, rows, sep = ',') {
  const lines = [columns.map(safeCell).join(sep)];
  for (const r of rows) lines.push(columns.map((c) => safeCell(r[c])).join(sep));
  return '﻿' + lines.join('\r\n') + '\r\n';
}
