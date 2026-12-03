# PLAN — Backend Survei, Admin Dashboard & Backup Google Sheets
**Proyek:** Ruang Aman · Benang Merah (kampanye UNFPA Indonesia × KemenPPPA tentang kekerasan berbasis gender)
**Klien/penawaran:** Populix — Opsi B (Supabase) · **Dokumen:** draf plan v1, 3 Des 2026
**Status:** PLAN SAJA. Belum ada kode yang ditulis. Eksekusi dimulai setelah plan + jawaban pertanyaan di §12 disetujui.

---

## 1. Tujuan

1. Jawaban survei **pasti masuk** database (≈1.000 responden, tidak serentak) — tanpa hilang, tanpa dobel, tanpa "terkirim palsu".
2. **Halaman admin** dengan login untuk memantau semua data.
3. **Ekspor CSV**.
4. **Backup otomatis ke Google Sheets** (via Apps Script Web App), terpisah dari Supabase.
5. **Tracking teknis tanpa izin lokasi/perangkat**, tetap anonim.
6. **Front-end tidak diganti.** Perubahan hanya yang mutlak perlu untuk menyambungkan survei (lihat §6), dan diajukan dulu.

## 2. Hasil pembacaan (fakta, bukan asumsi)

### 2.1 Front-end (zip `ruang-aman`)
- Situs **statis**: `index.html` + `assets/js/{data,app,pages}.js`. Tanpa build step. Routing pakai hash (`/#survei`, dst.). Render lewat mesin template buatan sendiri (`app.js`), isi halaman ada di `data.js` (≈287 KB), logika per halaman di `pages.js`.
- **Survei = 5 langkah** (`__PAGES["survei"]` di `pages.js` baris ±290):
  | # | Pertanyaan | Tipe | Catatan |
  |---|---|---|---|
  | q1 | Ada layanan di sekitarmu? | pilih 1: Ada / Tidak ada / Tidak tahu | jika "Ada" → q2, selain itu loncat ke q3 |
  | q2 | Seberapa mudah dijangkau? | pilih 1, skala 5 | hanya muncul jika q1 = "Ada" |
  | q3 | Ke mana orang bisa cari bantuan? | **teks bebas** | ada tombol "Lewati"; "tidak bisa diubah setelah lanjut" |
  | q4 | Layanan mana yang kamu ketahui? | pilih banyak, 7 opsi | opsi "Tidak ada yang aku ketahui" eksklusif |
  | q5 | Kamu/orang dikenal pernah pakai layanan? | pilih 1, **opsional** | 4 opsi termasuk "Lebih memilih tidak menjawab" |
- **Temuan kritis #1:** tombol "Kirim jawaban" hanya menjalankan `setState({done:true})`. **Tidak ada pengiriman data sama sekali** (tidak ada `fetch`/XHR/storage di seluruh kode). Layar "Jawabanmu sudah terkirim" muncul tanpa bukti apa pun. File `BACA-SAYA.txt` juga mengonfirmasi ini.
- **Temuan #2:** Situs ini sengaja *privacy-first*: ada tombol **"Keluar Cepat"** (`location.replace`), halaman **"Hapus jejak penelusuran"**, tanpa cookie/localStorage. Ini korban/penyintas yang bisa saja diawasi pelaku → **desain backend & tracking harus menghormati ini** (§7).
- **Temuan #3:** Halaman Kebijakan Privasi menyatakan "tidak meminta nama, alamat, nomor telepon"; mengizinkan "jenis perangkat, browser, aktivitas penggunaan"; **kontak pengelola data masih placeholder** `[Kontak pengelola data, dikonfirmasi]`; masa retensi data "akan dijelaskan" (belum ada angka).
- **Temuan #4:** Aksesibilitas bawaan sudah cukup baik (focus ring, `aria-*` pada opsi, `lang="id"`, kontras warna ungu/putih). Akan diaudit WCAG 2.1 AA, tapi perbaikan di front-end hanya jika Anda setujui.
- QR per KV memakai **hash berbeda** (`#beranda`, `#peran-bystander`, `#peran-disabilitas`, `#pelaku`) → rute masuk pertama otomatis jadi sumber trafik, tanpa mengganti QR.

### 2.2 Penawaran Populix (file `Penawaran_Form_Populix.mhtml`)
- Opsi B Supabase **Rp 1.800.000**, Vercel free, domain tidak termasuk, "satu form", **"fitur tambahan dihitung terpisah"**.
- Supabase **free plan "dapat dijeda otomatis jika lama tidak aktif; upgrade ditanggung Populix"**; backup **tidak** disebut.
- ⚠️ **Selisih lingkup:** admin login, ekspor CSV, sync Google Sheets, dan tracking **tidak ada** di penawaran tertulis. Sebaiknya dikonfirmasi tertulis ke Populix (harga/addendum) sebelum eksekusi — keputusan bisnis ada di Anda.

### 2.3 Status MCP / akses (sudah dicek langsung)
| Sistem | Status | Detail |
|---|---|---|
| **GitHub** | ✅ | Repo `ruangamanbenangmerah/ruangaman`, **kosong** (belum ada commit). Saya kerja di branch `claude/intelligent-edison-v5mk6u`, push hanya ke branch itu, PR draft. |
| **Supabase** | ✅ | Org `ruangamanbenangmerah` · project `nkmzyizgxdqbxdhtehbu` · region **ap-northeast-1 (Tokyo)** · Postgres 17 · `ACTIVE_HEALTHY` · **plan Free** · **0 tabel** (bersih). URL: `https://nkmzyizgxdqbxdhtehbu.supabase.co` |
| **Vercel** | ✅ | Team `ruangaman` (`team_ODIbnymFyMbWbh9rczKJfe4P`) · **0 project**. Jenis plan tidak terbaca lewat MCP (kemungkinan Hobby). |
| **Google Drive / Sheets** | ✅ | Terbaca & bisa membuat spreadsheet baru. **Tidak bisa** men-deploy Apps Script lewat MCP (lihat §8). |
| Lainnya (Canva, Figma, Notion, Miro, PostHog, Docs) | ✅ terhubung | Tidak dipakai. PostHog sengaja **tidak** dipakai: mengirim data pengunjung ke pihak ketiga tidak cocok untuk topik sensitif ini. |
| Asana/Atlassian/Intercom/Linear/Slack | ❌ gagal konek | Tidak relevan. |

**Yang tidak bisa saya lakukan sendiri (butuh Anda, ±10 menit total):**
1. Menaruh **Supabase secret key** & token rahasia di Vercel env (MCP Supabase hanya memberi *publishable* key; secret key tidak akan saya lihat/ketik di chat — Anda tempel langsung di dashboard Vercel).
2. **Deploy Apps Script** sebagai Web App (tempel kode + klik Deploy). Saya siapkan kodenya + langkah bergambar.
3. Mengundang email admin & mengaktifkan MFA di akun admin masing-masing.
4. (Jika perlu) menghubungkan Vercel ↔ GitHub di dashboard Vercel.

## 3. Arsitektur

```
Pengunjung (situs statis, tanpa cookie)
   │  POST /api/submit   (id unik dibuat di browser)
   ▼
Vercel Function  ──validasi──▶  Supabase Postgres (sumber kebenaran)
   │   • honeypot, batas ukuran, rate-limit        │ tabel: submissions, events,
   │   • hash IP (garam harian), geo kasar          │ sheet_outbox, admin_users, error_log
   │   • balas 200 HANYA setelah commit DB          │ RLS: publik = NOL akses
   │                                                ▼
   │                                     pg_cron tiap menit ──▶ /api/sync-sheets ──▶ Apps Script ──▶ Google Sheet (backup)
   │                                                                         (retry + idempoten per submission_id)
   └─ Jika DB gagal → 503 → browser coba ulang; pada kegagalan berulang → jalur darurat
      langsung ke Apps Script (tab "dead-letter"), direkonsiliasi ke DB belakangan.

Admin  /admin  (halaman statis + supabase-js) ── Supabase Auth (email+password+MFA TOTP) ── RLS is_admin()
Ekspor CSV ── /api/admin-export (server, cek sesi admin, stream, aman dari formula-injection)
```
**Mengapa lewat `/api/submit`, bukan anon-key langsung ke Supabase:** satu pintu terkontrol untuk rate-limit, header geo, hash IP, log error, dan retry. Anon key tidak diberi hak tulis apa pun → tidak ada celah spam langsung ke tabel.

## 4. Strategi "data pasti masuk" (inti proyek)

| # | Mekanisme | Melindungi dari |
|---|---|---|
| 1 | **"Terkirim" hanya tampil setelah server ACK** (sekarang langsung tampil — ini yang diperbaiki) | terkirim palsu |
| 2 | **ID kiriman unik (UUID) dibuat di browser**; DB `PRIMARY KEY`/`UNIQUE` → insert idempoten (`ON CONFLICT DO NOTHING`) | dobel karena retry / klik ganda |
| 3 | Browser **retry otomatis** (3×, exponential backoff + jitter), tombol "Coba lagi" bila tetap gagal; jawaban tetap di memori halaman | jaringan putus sesaat, cold start |
| 4 | **Validasi 2 lapis**: API + `CHECK` constraint Postgres (enum q1/q2/q5, q4 ⊆ opsi sah, q3 ≤ N karakter) | data rusak/bukan dari form |
| 5 | **Commit dulu, baru balas 200** | "kelihatan masuk tapi tidak ada" |
| 6 | **Outbox Sheets** + `pg_cron` per menit + retry; tiap baris punya `sheet_synced_at` | Sheets lambat/kuota; tidak ada yang tertinggal |
| 7 | **Jalur darurat** ke Apps Script bila Supabase tidak bisa dijangkau + rekonsiliasi | Supabase pause/down |
| 8 | **Keep-alive/health check** harian (`/api/health` menjalankan query) + monitor di admin | auto-pause Free plan |
| 9 | **Rekonsiliasi**: halaman admin menampilkan `jumlah DB = jumlah Sheet = jumlah CSV` + daftar yang belum tersinkron | selisih diam-diam |
| 10 | **Backup**: Sheets (live) + ekspor CSV terjadwal. Lihat keputusan Pro plan di §12 | kehilangan/korupsi DB; Free plan **tidak** punya backup otomatis |
| 11 | **Pengujian end-to-end & beban** sebelum live (§10), termasuk simulasi DB mati & klik ganda | bug saat hari-H |

> Beban sebenarnya kecil (1.000 responden, tidak serentak). Risiko utama bukan skala, melainkan **retry, pause DB, dan ACK palsu** — itulah yang ditangani di atas.

## 5. Model data (draf)

**`submissions`** — satu baris per kiriman selesai
- `id uuid pk` (dari klien), `created_at timestamptz`, `schema_version int`
- Jawaban: `q1`, `q2 (nullable)`, `q3 text (nullable, ≤ 2000)`, `q4 text[]`, `q5 (nullable)`, `q3_skipped bool`
- Tracking teknis (§7): `entry_route`, `src`, `referrer_host`, `device_type`, `os`, `os_ver`, `browser`, `browser_ver`, `screen_w/h`, `viewport_w/h`, `dpr`, `language`, `tz`, `net_type`, `touch bool`, `country`, `region`, `ua text` (dipotong), `duration_ms`, `step_ms jsonb`
- Kontrol kualitas: `ip_hash`, `ua_hash`, `dup_suspect bool`, `flag_reason`, `is_test bool`, `deleted_at` (soft delete), `sheet_synced_at`

**`events`** — corong/drop-off tanpa isi jawaban: `session_id` (acak, hanya di memori tab), `step`, `type` (view/leave), `t`.
**`sheet_outbox`** — antrean sinkron (`submission_id`, `attempts`, `last_error`, `done_at`).
**`admin_users`** — allowlist email admin (+ peran: `admin`/`viewer`).
**`audit_log`** — siapa mengekspor/menghapus/melihat apa.
**`error_log`** — error API/sync untuk diagnosis.
**RLS:** semua tabel RLS ON, **tanpa policy untuk `anon`**. `authenticated` hanya lolos jika `is_admin()`. Penulisan hanya via service role dari Vercel Function.

## 6. Perubahan di front-end (minimal, dan **butuh persetujuan Anda**)
Prinsip: tidak ada perubahan tampilan/konten/alur kecuali yang disebut di bawah.
1. **File baru** `assets/js/track.js` (tidak menyentuh file lama) + 1 baris `<script>` di `index.html`.
2. **`pages.js` — handler `submit` survei**: dari `setState({done:true})` menjadi kirim ke `/api/submit` → tampilkan *loading* → sukses = layar "terkirim" yang sudah ada; gagal = pesan galat + tombol "Coba lagi" (butuh 1 blok UI kecil dengan gaya yang sama; teks galatnya saya ajukan dulu).
3. **`og:image`** (disebut `BACA-SAYA.txt`) diganti URL penuh setelah domain final diketahui.
4. **Teks Kebijakan Privasi**: diusulkan agar sesuai praktik sebenarnya (data teknis yang dicatat, retensi, kontak pengelola). **Hanya draf — tidak diubah tanpa persetujuan Populix/UNFPA.**
5. Hasil audit aksesibilitas → dilaporkan sebagai daftar; perbaikan hanya yang Anda setujui.

## 7. Tracking: apa yang dicatat, apa yang **tidak**

**Dicatat (tanpa izin/popup, tanpa cookie, tanpa ID permanen):**
jenis perangkat, OS & versi, browser & versi, ukuran layar/viewport, DPR, bahasa, zona waktu, tipe koneksi, dukungan sentuh, *referrer* (hostname saja), **rute masuk pertama (= QR/KV mana)**, parameter `?src=` bila ada, durasi total & per langkah, langkah tempat berhenti (drop-off, **tanpa isi jawaban**), negara + provinsi kasar dari header edge Vercel.

**Tidak dicatat:** IP mentah (hanya HMAC dengan garam yang berganti harian, untuk deteksi dobel), geolokasi presisi/GPS, cookie, localStorage/ID persisten, fingerprinting pihak ketiga, jawaban parsial, nama/kontak.

**"Unik":** (a) tiap kiriman punya UUID → tidak mungkin dobel karena retry; (b) tanda `dup_suspect` bila `ip_hash+ua_hash` sama dalam jendela waktu — **hanya ditandai, tidak diblokir** (satu kampus/kantor sering satu IP; memblokir bisa menolak responden asli).

**Catatan sensitif:** q3 (teks bebas) bisa berisi pengakuan pribadi/kekerasan walau tidak diminta. Akses dibatasi admin, masuk `audit_log`, dan perlu kebijakan retensi yang jelas.

## 8. Google Sheets (backup)
- Saya buat spreadsheet baru (via MCP) dengan tab: `submissions` (backup idempoten per `submission_id`), `dead_letter` (jalur darurat), `log`.
- Saya tulis `apps-script/Code.gs` (`doPost`, token rahasia, `LockService` untuk mencegah balapan, cek dobel per ID, batas kuota). **Anda yang men-deploy** (Extensions → Apps Script → Deploy → Web app, akses "Anyone", token di dalam) lalu menaruh URL-nya ke env Vercel.
- Sheet diperlakukan sebagai data sensitif: dibagikan hanya ke orang tertentu, bukan "anyone with link". Rumus-injeksi di-escape.
- Kuota Apps Script (sesuai syarat penawaran) cukup untuk 1.000 baris; sinkron diantre/batched.

## 9. Halaman admin (`/admin`)
- **Login** Supabase Auth (email+password), **signup dimatikan**, hanya email di `admin_users`, **MFA TOTP**, sesi pendek, `noindex`.
- **Ringkasan:** total, selesai, hari ini, 7/30 hari (grafik), rasio selesai, rata-rata durasi.
- **Corong:** berapa orang sampai tiap langkah (drop-off).
- **Distribusi jawaban:** q1, q2, q4, q5 (grafik aksesibel + tabel alternatif).
- **Segmentasi:** perangkat/OS/browser, sumber (QR/KV), wilayah, jam.
- **Tabel respons:** cari, filter (tanggal/jawaban/sumber/flag), urut, paginasi, panel detail (termasuk q3).
- **Tindakan:** tandai tes/dup, soft-delete + pulihkan (semua tercatat di `audit_log`).
- **Ekspor CSV:** semua / terfilter, UTF-8 BOM (aman di Excel), delimiter benar, **proteksi CSV-injection**, tercatat di audit.
- **Kesehatan sistem:** kiriman terakhir, antrean Sheets, error terbaru, status rekonsiliasi, tautan ke Sheet.
- Dibangun **statis tanpa build step** (selaras situs), aksesibel (WCAG 2.1 AA: keyboard, label, kontras, fokus, `aria-live`, responsif ponsel).

## 10. Pengujian & verifikasi (sebelum serah terima)
1. **Unit/validasi:** semua jalur q1→q2/q3, opsi eksklusif q4, skip q3/q5, payload jahat/terlalu besar.
2. **E2E (Playwright) di preview Vercel:** isi survei dari ponsel & desktop → cek baris di DB + Sheet.
3. **Ketahanan:** klik ganda, retry setelah 500/timeout, jaringan putus di tengah, **Supabase dimatikan (simulasi)** → jalur darurat → rekonsiliasi.
4. **Beban:** 1.000 kiriman bertahap + 50 paralel → `DB = Sheet = CSV`.
5. **Keamanan:** `get_advisors` Supabase (RLS/keamanan), uji akses anon (harus 0 baris), uji non-admin, header CSP/HSTS, rate-limit.
6. **Aksesibilitas:** axe + uji keyboard/pembaca layar pada survei & admin.
7. **Dua kali "kiriman uji" ditandai `is_test`**, lalu dibersihkan sebelum live.

## 11. Fase eksekusi (step by step, tiap fase berhenti untuk persetujuan Anda)
| Fase | Isi | Siapa |
|---|---|---|
| **0** | Jawab sisa pertanyaan §12.1 (domain, email admin, retensi, lingkup/biaya ke Populix, alert); setujui plan ini | Anda |
| **1** | Commit front-end asli apa adanya (baseline, tanpa perubahan) ke branch kerja + PR draft | Saya |
| **2** | Buat project Supabase baru di Singapore; migrasi DB (tabel, constraint, RLS, fungsi `is_admin`, outbox) via Supabase MCP + cek advisors | Saya |
| **3** | `/api/submit`, `/api/event`, `/api/health` + `track.js` + hook di `pages.js` (setelah Anda setujui §6) | Saya |
| **4** | Project Vercel + env vars (secret key Anda tempel sendiri) + preview deploy | Saya + Anda |
| **5** | Sheets: buat spreadsheet, tulis `Code.gs`; Anda deploy; `/api/sync-sheets` + `pg_cron` | Saya + Anda |
| **6** | Admin dashboard + ekspor CSV + audit/health | Saya |
| **7** | Pengujian lengkap (§10), perbaikan | Saya |
| **8** | Domain, `og:image`, undang admin + MFA, runbook singkat, serah terima, go-live | Saya + Anda |

## 12. Keputusan & pertanyaan terbuka

### 12.0 Sudah diputuskan (3 Des 2026)
| Topik | Keputusan | Konsekuensi di plan |
|---|---|---|
| Plan Supabase | **Tetap Free** | Pause dicegah dengan **keep-alive harian** (`/api/health` menjalankan query) + trafik kampanye. Free **tidak punya backup otomatis**, jadi pengaman data = Sheets (live) + **ekspor CSV terjadwal/manual** + jalur darurat §4 #7. Tambahan: tombol "Ekspor semua" di admin + pengingat mingguan. Bisa naik ke Pro kapan saja tanpa ubah kode. |
| Region | **Project baru di Singapore (`ap-southeast-1`)** | Fase 2 diawali membuat project baru (cek biaya/limit Free: maks. 2 project aktif). Project Tokyo yang kosong di-*pause* (tidak dihapus tanpa izin Anda). |
| Lokasi kasar | **Negara + provinsi** dari header Vercel, IP tidak disimpan | Wajib diungkap di Kebijakan Privasi (draf teks diajukan di Fase 3). |
| Gagal kirim | **Hanya di memori halaman** + retry otomatis + "Coba lagi" | Tidak ada jejak di perangkat. Risiko diterima: tab ditutup saat gagal → jawaban itu hilang. |

### 12.1 Masih terbuka
1. ~~Supabase Free vs Pro~~ → diputuskan (lihat 12.0).
2. ~~Region database~~ → diputuskan.
3. ~~Lokasi kasar~~ → diputuskan.
4. **Domain final** (untuk `og:image`, CORS, cookie admin, QR) dan **email admin** (+ siapa yang boleh lihat q3).
5. **Retensi data & kontak pengelola data** (placeholder di Kebijakan Privasi) — siapa pengendali data (Populix / UNFPA / KemenPPPA)?
6. ~~Jawaban gagal kirim~~ → diputuskan: memori saja.
7. **Plan Vercel:** Hobby melarang penggunaan komersial; pastikan Populix/tim sesuai ketentuan atau pertimbangkan Pro.
8. **Lingkup/biaya:** admin + CSV + Sheets + tracking di luar penawaran tertulis — sudah disepakati dengan Populix?
9. **Alert kegagalan:** email siapa yang dikabari jika sync/DB bermasalah?
10. **Cek & Refleksi:** fitur ini menampilkan hasil berdasarkan pilihan — apakah ikut dilacak/disimpan? (Default: **tidak**.)

## 13. Risiko utama
| Risiko | Mitigasi |
|---|---|
| Supabase Free pause / tanpa backup | Pro plan, keep-alive, Sheets, ekspor berkala |
| Jawaban sensitif di q3 | akses terbatas, audit, retensi, peringatan di UI admin |
| Klaim privasi ≠ praktik | selaraskan teks Kebijakan Privasi dengan §7 sebelum live |
| Secret bocor | hanya di env Vercel; tidak pernah di repo/chat; `.env` di-gitignore |
| Apps Script kuota/lambat | outbox + retry + batching; Sheet hanya backup, bukan sumber utama |
| Spam/bot | honeypot, waktu minimum, rate-limit, `dup_suspect` |
| Ketergantungan hash-routing | tidak diubah; rute masuk dibaca dari `location.hash` awal |

## 15. Progres eksekusi
| Fase | Status | Catatan |
|---|---|---|
| 0 | ✅ | Plan disetujui, 4 keputusan dicatat (§12.0). Sisa pertanyaan §12.1 belum menghalangi. |
| 1 | ✅ | Front-end asli masuk repo apa adanya (`diff -r` identik dengan zip). `main` dibuat; Anda mengizinkan push langsung ke `main` selama belum dipreview ke klien. |
| 2 | ✅ | Project Supabase baru **`ruangaman-survei`** (`rdowvludkjtrycrqklug`, ap-southeast-1). Project Tokyo lama (`nkmzyizgxdqbxdhtehbu`, kosong) di-pause. Migrasi `supabase/migrations/20261203000001_core_schema.sql` diterapkan dan **diuji** (idempoten, soft-validate + flag, jawaban immutable, anon = 0 akses, non-admin = 0 baris, rate-limit). Advisor keamanan: hanya 2 catatan yang disengaja (lihat catatan di migrasi). |

| 3 | ✅ | `api/submit.js` (validasi longgar, rate-limit fail-open, retry internal, jalur darurat, 200 hanya setelah commit), `api/steps.js`, `api/health.js` + cron keep-alive harian; klien `assets/js/survey-client.js`; hook minimal di `pages.js`/`data.js`/`index.html` (diverifikasi mekanis: 8 halaman lain identik 100%, hanya blok tombol kirim survei yang berubah). Uji: **11 unit** (DB tiruan) + **9 E2E Chromium** (sukses, klik ganda, gangguan sementara, gagal total → "Coba lagi" ID sama, 400, 202, bug sisa q2, nol penyimpanan perangkat, 9 halaman tanpa error JS). Honeypot dari §4 dibatalkan karena tidak relevan untuk form yang dirender JS; diganti rate-limit + flag `too_fast`/`possible_duplicate`. |

| 4 | 🟡 | Project Vercel **`ruangaman`** (`prj_RPGKG0lHbgMAsv1nId6j53AHwnQ2`) terhubung ke GitHub, production = `main`, deploy otomatis tiap push. `SUPABASE_URL` sudah diset. **Menunggu Anda:** tempel `SUPABASE_SECRET_KEY` di Vercel (lihat langkah di akhir pesan). `HASH_SECRET` diturunkan otomatis dari kunci itu, `TEST_KEY` tidak dipakai. |

| 5 | 🟡 | Kode selesai & teruji: `api/sync-sheets.js`, `api/admin-sheets.js` (status/rekonsiliasi, sinkron sekarang, impor dead-letter), `api/admin-export.js` (CSV), `apps-script/Code.gs` (kode asli dijalankan di sandbox tiruan: token, idempoten, sel teks anti-rumus, perbesar grid otomatis). Migrasi 0003 (lease sinkron). Spreadsheet dibuat: `1EUv8a_vgQijVDfAMQunc7pGJGqQgER6JVjWkBV429LI`. **Menunggu Anda:** deploy Apps Script + isi `SHEETS_WEBHOOK_URL`/`SHEETS_TOKEN` di Vercel. Domain `ruangaman-web.vercel.app` sudah dipasang. |

| 6 | ✅ | Dasbor `/admin` (login ramah pengelola kata sandi, ganti sandi wajib, lupa sandi, MFA TOTP, peran admin/penampil; filter lengkap, statistik harian/mingguan/bulanan/kumulatif, analitik teknis, tabel respons + aksi massal, CSV data & analitik, cetak/PDF, status Sheets + kuras antrean otomatis). **Pelacakan sesi selesai vs tidak selesai** (migrasi 0007, `survey_sessions`, tab **Sesi**, KPI di Ringkasan, CSV sesi) — hanya langkah/waktu/perangkat kasar, **tanpa jawaban** untuk yang tidak mengirim. Uji: 34 unit, 9 E2E survei, 16 E2E dasbor (CSP ketat). |
| 6b | ✅ (preview) | Pertanyaan dinamis (survey_versions, answers jsonb, editor tab Survei), analitik UTM, panel kosong disembunyikan — lihat docs/PLAN-DYNAMIC-QUESTIONS.md. |
| 7–8 | ⏳ | QA/QC penuh di browser nyata (butuh `SUPABASE_SECRET_KEY` + Apps Script), pembuatan akun admin, kebijakan privasi, runbook. |

**Catatan desain Fase 2:** teks pilihan jawaban disimpan di tabel `survey_options`. Jika klien mengubah teks pilihan di front-end, kiriman **tetap tersimpan** dan diberi `flag_reason = unknown_option:qN` — data tidak pernah ditolak karena revisi teks. Admin tinggal menambah opsi baru di `survey_options`.

## 14. Struktur repo target
```
/ index.html, assets/ ...        # front-end asli (hanya perubahan di §6)
/admin/                          # dashboard admin
/api/                            # submit, event, health, sync-sheets, admin-export
/supabase/migrations/            # SQL bernomor, bisa direplikasi
/apps-script/Code.gs
/tests/                          # e2e, validasi, beban
/docs/RUNBOOK.md                 # cara melihat data, ekspor, rotasi kunci, pemulihan
vercel.json  .gitignore  PLAN.md
```
