# PLAN — Pertanyaan Survei Dinamis (ganti pertanyaan tanpa membongkar kode)

Status: **RENCANA, belum dikerjakan.** Tidak masuk `main`; dibahas dulu setelah demo ke klien.
Latar: survei dibuat untuk **Populix** (lembaga riset berbayar); yang memutuskan isi pertanyaan adalah klien Populix. Jadi revisi pertanyaan — bahkan beberapa kali, bahkan menjelang peluncuran — harus murah, cepat, dan aman bagi data.

---

## 1. Masalah hari ini (fakta dari kode)

Pertanyaan Q1–Q5 **tertulis keras** di lima tempat. Mengubah pertanyaan = mengubah semuanya:

| Lapisan | Di mana | Keterikatan |
|---|---|---|
| Tampilan survei | `assets/js/data.js` (template HTML), `assets/js/pages.js` (`q1Opts`, `q2Opts`, `q4Opts`, `q5Opts`, `nextOf`: Q1 = "Ada" → Q2, selain itu lompat ke Q3) | teks & cabang tertulis di JS |
| Klien kirim | `assets/js/survey-client.js` | bentuk `answers {q1..q5}` |
| Server | `api/submit.js` (`normalize`), `api/_lib/sheet.js` (`SHEET_COLUMNS`) | kolom tetap `q1..q5` |
| Database | tabel `submissions` (kolom `q1,q2,q3,q4[],q5`), `survey_options`, fungsi `admin_stats`, `_filtered`, `admin_list_core` | kolom tetap |
| Dashboard | `admin/js/views.js`, `app.js` (filter Q1/Q2/Q5/Q4, grafik, tabel, drawer, CSV) | judul & grafik per-Q tertulis |

Yang **sudah** aman: mengganti *teks pilihan* tidak menolak data (ditandai `unknown_option:qN`). Yang **tidak** mudah: menambah/menghapus/mengubah jenis pertanyaan, mengubah cabang, atau menjaga data lama tetap bisa dibaca setelah pertanyaan berubah.

## 2. Tujuan & prinsip

1. **Satu sumber kebenaran:** definisi survei (pertanyaan, jenis, pilihan, urutan, cabang, wajib/opsional) disimpan sebagai data, bukan kode.
2. **Semua lapisan membaca definisi itu:** tampilan survei, validasi server, kolom Sheets, filter/grafik/tabel/CSV dashboard, panduan.
3. **Data lama tidak pernah rusak:** setiap respons terikat ke **versi** definisi yang dijawabnya. Ganti pertanyaan = versi baru, bukan menimpa.
4. **Tampilan depan tetap persis** (warna, font, tata letak). Hanya cara isinya dibuat yang berubah.
5. **Tidak ada penyimpanan data baru** di perangkat responden; jaminan "data pasti masuk" (idempoten, 200 setelah commit, dead-letter, outbox→Sheets) tidak boleh melemah.
6. **Bisa diuji otomatis** (tes unit + E2E yang sudah ada diperluas), karena ini menyentuh jalur data utama.

## 3. Desain target

### 3.1 Model definisi (JSON, disimpan di DB)
```jsonc
{
  "version": 2,
  "title": "Ruang Aman · Benang Merah",
  "questions": [
    { "key": "serv_ada",  "type": "single",   "required": true,  "text": "…",  "options": [{"value":"ada","label":"Ada"}, …] },
    { "key": "mudah",     "type": "scale",    "required": true,  "text": "…",  "options": [ … ],
      "showIf": { "q": "serv_ada", "eq": "ada" } },
    { "key": "cari",      "type": "text",     "required": false, "text": "…", "maxLength": 1000 },
    { "key": "tahu",      "type": "multi",    "required": true,  "text": "…", "options": [ … ], "exclusive": ["tidak_tahu"] },
    { "key": "pernah",    "type": "single",   "required": false, "text": "…" }
  ]
}
```
- `key` **stabil** (tidak berubah walau teks diedit) → dipakai di DB, Sheets, grafik.
- Jenis awal: `single`, `multi`, `scale`, `text`. (Mudah ditambah: `number`, `rating`, `matrix` bila Populix minta.)
- Cabang: `showIf` sederhana (sama dengan / salah satu dari / tidak sama dengan) — cukup untuk kasus Q1→Q2 sekarang.
- Teks tampil memakai `label`; yang disimpan & dihitung memakai `value` (jadi **mengedit kata-kata tidak memecah statistik**).

### 3.2 Database
- `survey_versions(version int pk, definition jsonb, status draft|live|archived, created_at, published_at, note)` — hanya satu `live`.
- `submissions`: tambah `survey_version int not null`, `answers jsonb not null` (pasangan `key → value/array`). Kolom lama `q1..q5` **dipertahankan** untuk data versi 1 (tidak ada migrasi destruktif); respons baru mengisi `answers`.
- Pembantu: view/fungsi `answers_flat` yang menyajikan data v1 (kolom lama) dan v2+ (JSON) dalam bentuk seragam `(submission_id, version, key, value)`.
- `survey_options` digantikan oleh `definition`; data lama tetap.
- Fungsi statistik (`admin_stats`, `_filtered`, `admin_list_core`) dibuat **generik**: filter `{ answers: { key: value } }`, hitung per `key` dari definisi.

### 3.3 Server
- `GET /api/survey-config` → definisi `live` (cache pendek, aman publik; tidak berisi data responden).
- `POST /api/submit`: baca versi dari payload, **validasi lunak terhadap definisi** (kunci tak dikenal/opsi tak dikenal tetap disimpan + diberi flag — filosofi lama dipertahankan; jawaban **tidak pernah ditolak** karena revisi). `answers` dinormalisasi per jenis (potong, bersihkan, batas panjang).
- Sheets: satu tab per versi (`submissions_v1`, `submissions_v2`), kolom = metadata tetap + satu kolom per `key` pertanyaan; Apps Script menerima `columns` dinamis (sudah mendukung header dinamis → perubahan kecil). Rekonsiliasi per tab.

### 3.4 Tampilan survei (front-end)
- Halaman survei dirender dari definisi: satu komponen generik (`single`/`multi`/`scale`/`text`) memakai **kelas CSS & markup yang sama** dengan tampilan sekarang → pixel-identik untuk definisi v1.
- **Cadangan bawaan (fallback):** definisi v1/terbaru ikut dibundel di JS; bila `/api/survey-config` gagal, survei tetap jalan dan responden tidak pernah melihat layar kosong.
- Progres "x dari N", tombol Lanjut/Kembali, pelacakan langkah (`steps`) dan sesi diturunkan dari definisi (bukan angka 5 tetap).

### 3.5 Dashboard
- Filter, grafik, tabel Respons, drawer detail, CSV, dan "Analitik" dibuat dari definisi: tiap pertanyaan otomatis mendapat panel yang sesuai jenisnya (bar untuk `single`, bar+persen-dari-responden untuk `multi`, histogram untuk `scale`, pencarian teks untuk `text`).
- **Pemilih versi** di filter: "Semua versi (gabungan per kunci)", "Versi 2 saja", dst. Pertanyaan yang tidak ada di sebuah versi ditampilkan "tidak ditanyakan" (bukan 0 menyesatkan).
- Corong & drop-off per langkah memakai nama pertanyaan dari definisi.

### 3.6 Cara mengedit definisi (pilih tingkatnya — keputusan Anda)
| Opsi | Cara ubah pertanyaan | Biaya | Kapan cocok |
|---|---|---|---|
| **A. File + migrasi (cepat)** | Edit JSON definisi → `publish` lewat satu perintah/SQL; Claude/Anda yang menjalankan | rendah | revisi jarang, dikerjakan oleh Anda/kami |
| **B. Editor di dasbor (disarankan)** | Tab **Survei** (admin): tambah/ubah/urutkan pertanyaan & pilihan, atur cabang, **pratinjau**, simpan sebagai draft, **Terbitkan** (membuat versi baru) | sedang | revisi berulang dari klien Populix; Anda bisa menerapkan sendiri dalam menit |
| **C. Akses klien** | Peran "editor survei" untuk tim Populix, dengan alur persetujuan | tinggi | hanya bila Populix ingin mengubah sendiri |

Rekomendasi: bangun **A dulu** (fondasi), lalu **B** di atasnya.

## 4. Aturan keselamatan perubahan (penting karena survei berbayar)

1. **Sebelum peluncuran:** boleh ganti bebas; respons uji dihapus/ditandai uji.
2. **Setelah ada respons nyata:** perubahan kecil (edit kata-kata, urutan) = versi baru yang **tetap kompatibel** (key sama). Perubahan besar (hapus/ganti makna pertanyaan) = **versi baru dengan key baru**; data lama tetap utuh dan terbaca di versi lamanya. Dashboard memperingatkan "perubahan ini membuat pertanyaan X tidak sebanding dengan data sebelumnya".
3. Menerbitkan versi baru selalu lewat **draft → pratinjau → konfirmasi**, tercatat di `audit_log` (siapa, kapan, apa yang berubah/diff).
4. Responden yang sedang mengisi saat versi berganti **tetap menyelesaikan versi yang ia mulai** (versi dikunci di awal sesi, dikirim bersama jawaban).
5. Satu perintah **rollback** ke versi sebelumnya.

## 5. Fase kerja (usulan; tiap fase dapat didemokan & diuji sendiri)

| Fase | Isi | Hasil yang terlihat | Estimasi* |
|---|---|---|---|
| D0 | Bekukan definisi v1 (Q1–Q5 sekarang) sebagai JSON; tulis **tes kontrak** yang memastikan perilaku v1 tidak berubah | rujukan untuk regresi | 0,5 hari |
| D1 | DB: `survey_versions`, `survey_version`+`answers` di `submissions`, fungsi `answers_flat`, backfill v1; `GET /api/survey-config`; `submit` memvalidasi lunak & menyimpan `answers` | data baru tersimpan generik; data lama utuh | 1–1,5 hari |
| D2 | Front-end: render generik + fallback + langkah/sesi dinamis; E2E survei diperluas (v1 identik, v2 dengan pertanyaan lain & cabang berbeda) | survei bisa diganti tanpa edit kode | 1,5–2 hari |
| D3 | Dashboard generik (filter, panel, tabel, drawer, CSV, analitik, versi) + Sheets per versi | semua angka mengikuti definisi | 2 hari |
| D4 | **Editor survei di dasbor** (draft, pratinjau, terbitkan, rollback, audit) | Anda mengganti pertanyaan dalam menit | 2 hari |
| D5 | QA penuh: ganti pertanyaan di skenario nyata, 1.000 respons v1+v2, rekonsiliasi DB=Sheet=CSV, a11y, panduan diperbarui | siap dipakai | 1 hari |

*Estimasi kerja Claude, tidak termasuk waktu menunggu keputusan/umpan balik klien. D0–D3 sudah cukup untuk "ganti pertanyaan cepat"; D4 membuatnya bisa dilakukan tanpa kami.

## 6. Risiko & mitigasi

| Risiko | Mitigasi |
|---|---|
| Regresi di jalur data utama | D0 tes kontrak; semua tes lama harus tetap lulus; kerja di branch preview, **tidak ke `main`** sampai disetujui |
| Tampilan survei bergeser | komponen generik memakai markup/kelas yang sama; bandingkan tangkapan layar v1 sebelum/sesudah |
| Perbandingan antar versi menyesatkan | pemilih versi + peringatan di dashboard; key stabil bila maknanya sama |
| Definisi rusak (salah ketik) membuat survei mati | validasi skema saat terbitkan + pratinjau + fallback bawaan + rollback |
| Sheets kolom berubah | tab per versi; Apps Script sudah memakai header dinamis |
| Tampilan depan direvisi klien (desain) | terpisah dari definisi — revisi tampilan tetap mudah (CSS/markup), tidak menyentuh data |

## 7. Yang perlu Anda putuskan

1. Tingkat pengeditan: **A saja**, **A→B (disarankan)**, atau juga **C** (akses tim Populix)?
2. Jenis pertanyaan apa lagi yang mungkin diminta Populix (skala 1–10, ranking, matriks, angka, tanggal, unggah)? Menentukan bentuk skema sejak awal.
3. Apakah Populix perlu **bahasa ganda** (ID/EN) per pertanyaan? (Bila ya, `text`/`label` dibuat per bahasa dari awal.)
4. Setelah peluncuran, apakah perubahan pertanyaan masih mungkin? (menentukan seberapa ketat aturan §4.2)
5. Kapan mulai: sebelum atau sesudah Fase 7–8 (QA/kebijakan privasi/runbook)? Saran: **D0–D3 dulu bila revisi sudah hampir pasti**, selain itu selesaikan Fase 7–8 lalu D-fase.

## 8. Cara kerja & rilis
- Semua pekerjaan D-fase di **branch** `claude/intelligent-edison-v5mk6u` (pratinjau Vercel otomatis) — **tidak digabung ke `main`** sampai Anda menyetujui setelah demo.
- Migrasi DB bersifat aditif (tidak menghapus kolom lama) sehingga bisa diterapkan tanpa mengganggu situs yang sedang dipreview klien.
