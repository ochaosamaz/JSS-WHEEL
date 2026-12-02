# Monitoring Orderan Daily — public, view-only

Situs statis (tanpa edit / upload / PIN / login), mirroring situs publik
Monitoring Daily Inspection. Data dari `data.json` snapshot yang dibuat dari
file `DAILY_MASTER_0_xnzd.xlsx` (sheet P1 + 14V + SOH WHS).

## Data (snapshot 1 Des 2026)

- 1.521 baris, 511 order, 492 IR unik (setelah dirapikan; mentah 493 karena
  `M00143 ` tertulis ganda dengan spasi ekstra), 127 unit, 487 WO
- Tanggal order 20 Sep – 1 Des 2026, total Actual Cost Rp 15,24 M
- Join P1 → 14V (IR + Stock Code): 908 baris ketemu, 613 baris belum ada di 14V
- ETA: 58 baris PO ETA asli (kolom BL — nilai teks yyyymmdd ikut diparse),
  387 baris Promise Date (BK), 463 baris tanpa ETA
- Pipeline order: Waiting RO 58, Waiting Supply 29, Partial Received 1,
  Sebagian Done 82, Done Supply 89, No Status 252 (belum ada di 14V)

## Aturan (sama dengan artifact Muse Monitoring Orderan Daily)

- Auto-status per baris dari 14V: Done Supply kalau (Received or 0) >=
  (Order or 0) saat ada PO, atau PO Outstanding == 0, atau CLASS=ACTIVE
  + RO=STORES + SOH WHS >= Qty. PURCHASE AS tidak pernah Done via stok.
  Partial Received kalau 0 < Received < Order. Waiting Supply kalau ada PO
  tapi Received 0. Waiting RO kalau belum ada PO. No Status kalau baris
  belum ada di 14V. TIDAK ada status Cancelled (baris RO=CANCELLED jatuh
  ke Waiting RO). PO "0" / RO "0" dianggap kosong.
- Per order: status = baris paling tertinggal (No Status paling tertinggal),
  progress = baris Done / total baris.
- REMARK hanya tampil di baris Done Supply; baris lain "—".
- Rupiah >= Rp 1 M tampil dalam M (mis. Rp 12,7 M), tidak pernah "jt".
- Unit mulai tertutup semua; klik unit untuk membuka daftar order.

## File

- `index.html` — halaman (Dashboard + Order per Unit + detail order)
- `app.js` — render + panel Aging & Risiko ETA (dihitung dari data.json)
- `style.css` — tema gelap (salinan dari situs Inspection)
- `data.json` — snapshot data (~1,07 MB)

## Upload publik (PIN-gated, via Google Sheet + Apps Script)

Panel "Update Data Harian" di halaman ini sama seperti di situs
Monitoring Daily Inspection: panel terkunci sampai PIN dimasukkan
(PIN yang sama dengan Shutdown / Inspection, dicek server-side di
Apps Script — PIN tidak pernah ditulis di repo ini). Setelah dibuka,
upload file DAILY_MASTER Excel terbaru: file di-parse di browser
(SheetJS) dengan aturan yang sama seperti di atas (P1 baris 15,
join 14V, ETA BL yyyymmdd, REMARK hanya di Done Supply), lalu
dikirim ke Apps Script (`action: "uploadData"`) dan disimpan di
Spreadsheet "Monitoring Orderan Daily" (tab Snapshot / Lines / Meta).
Situs membaca data live dari Apps Script (`?action=get`) kalau
`APPS_SCRIPT_URL` di `config.js` sudah diisi, kalau tidak (atau kalau
live gagal) fallback ke snapshot `data.json`.

- `config.js` — `window.BSE_CONFIG.APPS_SCRIPT_URL` (kosong sampai
  Apps Script di-deploy; panel menampilkan "upload publik belum aktif").
- `apps-script/Code.gs` — bridge Apps Script (JANGAN push folder ini
  ke GitHub). Isi `SPREADSHEET_ID` dengan ID Spreadsheet "Monitoring
  Orderan Daily" (baru), jalankan `setup()` sekali, set Script
  Property `UPDATE_PIN` ke PIN yang sama, deploy sebagai Web App
  (Execute as Me, Anyone), lalu isi URL-nya di `config.js`.
  Setiap perubahan Code.gs harus di-deploy ulang sebagai versi baru.

Rebuild data.json: parser Python `/tmp/build_bse.py` (bukan bagian repo).
