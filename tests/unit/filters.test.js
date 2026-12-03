import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeFilters } from '../../api/_lib/filters.js';

test('filter: kunci asing dibuang, tipe dipaksa, tanggal polos = hari WIB', () => {
  const f = sanitizeFilters({ from: '2026-12-01', to: '2026-12-03', device_type: 'mobile', evil: 'x', '; drop': 1, flag: 'hack', dur_min: '5000', dur_max: 'abc', include_test: '1', search: ' halo ' });
  assert.deepEqual(Object.keys(f).sort(), ['device_type', 'dur_min', 'from', 'include_test', 'search', 'to']);
  assert.equal(f.from, '2026-11-30T17:00:00.000Z');   // 1 Des 00:00 WIB
  assert.equal(f.to, '2026-12-03T17:00:00.000Z');     // eksklusif: awal 4 Des WIB
  assert.equal(f.search, 'halo'); assert.equal(f.dur_min, 5000); assert.equal(f.include_test, true);
});

test('filter: input bukan objek / tanggal rusak aman', () => {
  assert.deepEqual(sanitizeFilters(null), {});
  assert.deepEqual(sanitizeFilters({ from: 'bukan-tanggal', to: '2026-13-45', flag: 'dup' }), { flag: 'dup' });
  assert.equal(sanitizeFilters({ search: 'x'.repeat(500) }).search.length, 100);
});
