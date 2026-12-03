// Menyalin api/_lib/survey-v1.json → assets/js/survey-def.js (definisi bawaan front-end). Jalankan: node scripts/gen-survey-def.mjs
import { readFileSync, writeFileSync } from 'node:fs';
const d = JSON.parse(readFileSync(new URL('../api/_lib/survey-v1.json', import.meta.url), 'utf8'));
writeFileSync(new URL('../assets/js/survey-def.js', import.meta.url),
  '/* Definisi survei bawaan (versi 1). Dipakai bila /api/survey-config tak terjangkau. DISALIN dari api/_lib/survey-v1.json oleh scripts/gen-survey-def.mjs — jangan ubah manual. */\nwindow.RA_SURVEY_DEF = ' + JSON.stringify({ version: 1, definition: d }) + ';\n');
