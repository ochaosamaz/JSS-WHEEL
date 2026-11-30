# Shutdown DT2445 & GR3050 — Situs Publik (GitHub Pages)

Situs statis untuk tracker shutdown unit **DT2445 HD785-7, Engine Swap** dan **GR3050 14M**. Pilih shutdown di dropdown atas (default DT2445).
Tampilan sama seperti laporan asli: logo di kiri atas, progress besar,
donut chart, dan bar chart per job. 100% hijau, 0% merah, 1–99% oranye.

Data awal: 26 Plan Job, progress **56%** (14 selesai, 1 berjalan, 11 belum mulai).
Data GR3050: 20 Plan Job, progress **35%** (6 selesai, 2 berjalan, 12 belum mulai).
Est. Finish ditampilkan sebagai nilai manual dari laporan asli
(04 Des 2026 06:00). Catatan: 240 jam dari 29 Nov 06:00 sebenarnya
09 Des 06:00, jadi 04 Des adalah target manual, bukan Start + Duration.

## File di folder ini

- `index.html` — halaman utama
- `style.css` — tampilan, responsif HP dan PC
- `app.js` — logika: baca `data.json`, hitung progress, chart, update status
- `config.js` — isi `APPS_SCRIPT_URL` setelah Apps Script di-deploy (awalnya kosong)
- `data.json` — snapshot data 26 job, supaya situs tetap jalan tanpa Apps Script
- `logo.png` — logo DH oranye
- `CNAME` — berisi `ecielbot.my.id`
- `apps-script/Code.gs` — **jangan push folder ini ke repo publik** (sudah ada di `.gitignore`). Ini script server untuk update ke Google Sheet.
- `.gitignore` — mengecualikan `apps-script/`

> **Penting soal PIN:** PIN update **tidak ada** di file mana pun di repo ini.
> PIN hanya diketik pengguna di browser saat membuka kunci, lalu dicek
> di server Apps Script dari Script Properties (`UPDATE_PIN`).
> PIN ini penghalang ringan, **bukan keamanan kuat**: siapa pun yang
> tahu PIN bisa mengubah status. Jangan sebar PIN di tempat umum,
> ganti berkala, dan cek Version History di Google Sheet secara berkala.

## 1. Upload ke GitHub dan nyalakan GitHub Pages

1. Buat / pakai repo di akun `ochaosamaz`, misalnya repo untuk situs ini.
   Jangan pakai repo proyek lain kalau tidak mau tercampur.
2. Upload semua file **kecuali** folder `apps-script/` ke branch `main`,
   di root repo (atau folder `docs/` kalau mau, sesuaikan setting Pages).
3. Di GitHub: **Settings > Pages > Build and deployment > Deploy from a branch**,
   pilih branch `main` dan folder `/ (root)`, lalu Save.
4. Tunggu beberapa menit, lalu buka `https://ochaosamaz.github.io/<nama-repo>/`
   untuk memastikan situs tampil.

## 2. Arahkan domain ecielbot.my.id (Sumopod)

Domain sudah aktif dan nameserver-nya Sumopod (`ns1.sumopod.com` /
`ns2.sumopod.com`), jadi DNS diatur di panel Sumopod, bukan di GitHub.

1. Di panel Sumopod, buka domain `ecielbot.my.id` > **DNS Management**.
2. Tambah record **CNAME**: Host `@` (atau kosong, sesuai panel) mengarah ke
   `ochaosamaz.github.io` — ini yang membuat `ecielbot.my.id` membuka
   GitHub Pages.
   - Kalau panel Sumopod tidak mengizinkan CNAME di apex (`@`),
     pakai record **A** ke IP GitHub Pages dan tambah CNAME `www` ke
     `ochaosamaz.github.io`, lalu cek lagi di GitHub Pages.
3. Di GitHub: **Settings > Pages > Custom domain**, isi `ecielbot.my.id`,
   Save. GitHub akan memeriksa DNS dan menerbitkan sertifikat HTTPS.
   File `CNAME` di repo ini sudah berisi `ecielbot.my.id`, jadi jangan dihapus.
4. Propagasi DNS bisa makan waktu beberapa menit sampai beberapa jam.
   Cek dengan membuka `https://ecielbot.my.id` di HP dan PC.

## 3. Deploy Apps Script (supaya publik bisa update)

Tanpa langkah ini situs tetap bisa dilihat, tapi update hanya tampil
lokal dan tidak tersimpan ke Google Sheet.

1. Buka https://script.google.com, buat project baru.
2. Tempel isi `apps-script/Code.gs` ke `Code.gs` di project itu.
   Script ini membaca/menulis Spreadsheet **"Shutdown DT2445"** dan
   mengharapkan tab **"Jobs"** dengan header baris 1: `IR | Job | Status`.
   Kalau nama tab / kolom di Sheet kamu berbeda, sesuaikan `SHEET_NAME`
   di `Code.gs`.
3. Di Apps Script: **Project Settings > Script Properties > Add script property**,
   buat properti dengan nama `UPDATE_PIN` dan isi dengan PIN yang sudah
   disepakati. **Jangan tulis nilai PIN di file, README, atau GitHub.**
4. **Deploy > New deployment > Web app**:
   - Execute as: **Me**
   - Who has access: **Anyone**
   - Deploy, lalu salin URL Web App-nya.
5. Buka `config.js`, isi `APPS_SCRIPT_URL` dengan URL tersebut, lalu
   commit / upload ulang `config.js` ke GitHub.
6. Uji: buka situs, klik **Buka Kunci Update**, masukkan PIN, ubah satu
   job, klik **Simpan**, lalu cek apakah kolom Status di Google Sheet
   berubah. Cek juga Version History di Sheet kalau ada perubahan aneh.

## 4. Cara update harian

- **Dari situs publik:** buka `https://ecielbot.my.id`, klik Buka Kunci
  Update, masukkan PIN, ubah status job (slider, ketik 0–100, atau
  tombol cepat 0/25/50/75/100%), klik Simpan.
- **Dari Google Sheet langsung:** ubah kolom Status di tab Jobs.
  Situs Muse / web utama akan sinkron dari Sheet yang sama.
- **Jangan** update file `.xlsx` lokal lalu berharap situs ikut berubah —
  file lokal tidak tersambung ke situs.

## Batasan yang perlu diketahui

- GitHub Pages hanya melayani file statis. Semua tulis ke Sheet
  lewat Apps Script di atas.
- PIN dicek dengan perbandingan sederhana di server Apps Script.
  Ini cukup untuk tim kecil yang saling percaya, tapi bukan
  autentikasi pengguna (tidak ada nama pengguna / jejak siapa yang ubah,
  selain Version History di Sheet).
- Kalau PIN bocor, ganti nilai `UPDATE_PIN` di Script Properties
  dan deploy ulang Apps Script.
