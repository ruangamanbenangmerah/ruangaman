// Guard: Postgres allows max 100 args per function call. jsonb_build_object with >50 pairs
// fails at runtime ("cannot pass more than 100 arguments to a function") — mocks never catch it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const DIR = new URL('../../supabase/migrations/', import.meta.url);
const NAMES = /\b(jsonb_build_object|json_build_object|jsonb_build_array|json_build_array|concat|format|coalesce|greatest|least)\s*\(/gi;

function argCount(sql, open) { // open = index of '(' ; counts top-level args, skipping strings/nesting
  let depth = 0, n = 1, i = open, inStr = false, empty = true;
  for (; i < sql.length; i++) {
    const c = sql[i];
    if (inStr) { if (c === "'") { if (sql[i + 1] === "'") i++; else inStr = false; } continue; }
    if (c === "'") { inStr = true; empty = false; continue; }
    if (c === '-' && sql[i + 1] === '-') { while (i < sql.length && sql[i] !== '\n') i++; continue; }
    if (c === '(' || c === '[') { depth++; if (depth > 1) empty = false; continue; }
    if (c === ')' || c === ']') { depth--; if (depth === 0) break; continue; }
    if (c === ',' && depth === 1) { n++; continue; }
    if (!/\s/.test(c)) empty = false;
  }
  return empty ? 0 : n;
}

test('no SQL function call in migrations exceeds 100 arguments', () => {
  const bad = [];
  for (const f of readdirSync(DIR).filter((x) => x.endsWith('.sql'))) {
    const sql = readFileSync(new URL(f, DIR), 'utf8');
    for (const m of sql.matchAll(NAMES)) {
      const n = argCount(sql, m.index + m[0].length - 1);
      if (n > 90) bad.push(`${f}: ${m[1]}( … ) has ${n} args (limit 100)`);
    }
  }
  assert.deepEqual(bad, []);
});
