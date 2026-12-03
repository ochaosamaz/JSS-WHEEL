# Monitoring Orderan Daily BSE — Procurement & Material Control

SPA redesign (2026-12-03) dari situs lama. Hash routing `#/overview` dst., base URL
tetap `/bse/`. VIEW-ONLY kecuali panel upload PIN-gated di Data Update.

## Halaman

- **Overview** — 6 KPI klik (Total Order, Total IR, Total WO, Row Completion,
  Orders Without PO, Outstanding Value), Order Pipeline + PO Coverage donut,
  Outstanding Value Summary, Order Baru per Bulan/Minggu/Hari, Order Status
  Distribution, Procurement Exceptions, Material Supply Summary, ETA Monitoring,
  Order Explorer preview.
- **Order Pipeline** — stacked bar + definisi status + tabel order per status.
- **Order Analytics** — grafik bulanan/mingguan/harian + distribusi status
  (tanpa target buatan — bukan dashboard achievement).
- **Procurement & PO** — statistik PO, outstanding per unit/brand/status/PO,
  tabel Purchase Orders.
- **Material Supply** — ringkasan baris material, donut completion, tabel material
  (qty required/received/remaining per baris — satuan per part dapat berbeda,
  tidak diagregasi lintas satuan).
- **ETA / Promise** — filter Hari Ini / 7 Hari / 30 Hari / Overdue / Tanpa ETA.
  Overdue hanya untuk baris PO yang belum Done penuh; tanggal referensi = tanggal
  snapshot data.
- **Master Data** — Order View (expandable ke baris sumber) dan Source Row /
  Material View (sorting, column visibility, pagination 25/50/100/250).
- **Data Update** — panel upload Excel harian PIN-gated (sama seperti sebelumnya).
- **Theme Settings** — Dark (default) / Light, tersimpan di localStorage (`bse-theme`).

Filter global (search, unit, brand, status order, status PO, classification,
status ETA, bulan, minggu, rentang tanggal) sinkron di semua halaman; KPI,
grafik, dan tabel menampilkan scope terfilter dengan total keseluruhan tetap
terlihat. Detail order dibuka sebagai drawer kanan — menutup drawer kembali ke
filter/konteks semula.

## Data (snapshot 1 Des 2026 — dibaca dinamis, bukan hardcode)

- 1.521 baris, 511 order, 492 IR unik (setelah dirapikan; mentah 493 karena
  `M00143 ` tertulis ganda dengan spasi ekstra), 127 unit, 487 WO
- Tanggal order 20 Sep – 1 Des 2026, total Actual Cost Rp 15,24 M
- Join P1 → 14V (IR + Stock Code): 908 baris ketemu, 613 baris belum ada di 14V
- ETA: 58 baris PO ETA asli (kolom BL — nilai teks yyyymmdd ikut diparse),
  387 baris Promise Date (BK), 463 baris tanpa ETA
- Pipeline order: Waiting RO 58, Waiting Supply 29, Partial Received 1,
  Sebagian Done 82, Done Supply 89, No Status 252 (belum ada di 14V)
- Baris Done Supply 362 (24%), outstanding Rp 13,0 M

Data dibaca live dari Google Sheet via Apps Script (`?action=get`, URL di
`config.js`) bila tersedia, fallback ke snapshot `data.json`. Badge "Live"
hanya tampil bila live GET terverifikasi.

## Aturan (sama dengan artifact Muse Monitoring Orderan Daily)

- Auto-status per baris dari 14V: Done Supply kalau (Received or 0) >=
  (Order or 0) saat ada PO — tanpa syarat Order>0 — atau PO Outstanding == 0,
  atau CLASS=ACTIVE + RO=STORES + SOH WHS >= Qty. PURCHASE AS tidak pernah
  Done via stok. Partial Received kalau 0 < Received < Order. Waiting Supply
  kalau ada PO tapi Received 0. Waiting RO kalau belum ada PO. No Status kalau
  baris belum ada di 14V. TIDAK ada status Cancelled (baris RO=CANCELLED jatuh
  ke Waiting RO). PO "0" / RO "0" dianggap kosong.
- Per order: status = baris paling tertinggal (No Status paling tertinggal),
  progress = baris Done / total baris.
- REMARK hanya tampil di baris Done Supply; baris lain "—".
- Rupiah >= Rp 1 M tampil dalam M (mis. Rp 12,7 M), tidak pernah "jt".
- Parser upload: kolom dipetakan by **header name** (header row dicari dinamis
  di 25 baris awal, P1 & 14V), kolom wajib yang hilang membuat upload gagal
  dengan pesan jelas sebelum data berubah. Quirk file sumber: header "xx"
  (class) ada di kolom Y sedangkan data class (A/P) ada di kolom X — parser
  menyelesaikan kolom class dengan validasi data (lihat `resolveClassColumn`
  di `app.js`). Tanggal Excel dibaca sebagai tanggal kalender lokal (bukan
  UTC) supaya upload dari browser WIB tidak menggeser tanggal -1 hari.
- Donut persen: legend ber-persen + angka besar di tengah (tanpa label di ring
  tipis). Chart memakai deep-merge legend/tooltip supaya warna teks tema
  tidak hilang di dark mode.

## File

- `index.html` — app shell SPA (sidebar + topbar + semua halaman + drawer)
- `app.js` — router, filter global, render semua halaman, parser Excel,
  panel upload PIN-gated
- `style.css` — design system (token sama dengan hub/inspection; aksen BSE
  ungu `#8B5CF6`, brand amber `#F59E0B`; dark default + light mode)
- `data.json` — snapshot data (~1,07 MB)
- `config.js` — `window.BSE_CONFIG.APPS_SCRIPT_URL`
- `apps-script/Code.gs` — bridge Apps Script (JANGAN push folder ini
  ke GitHub)

## Upload publik (PIN-gated, via Google Sheet + Apps Script)

Panel "Update Data Harian" di halaman Data Update: panel terkunci sampai PIN
dimasukkan (PIN yang sama dengan Shutdown / Inspection, dicek server-side di
Apps Script — PIN tidak pernah ditulis di repo ini). Setelah dibuka, upload
file DAILY_MASTER Excel terbaru: file di-parse di browser (SheetJS) dengan
aturan yang sama seperti di atas, lalu dikirim ke Apps Script
(`action: "uploadData"`) dan disimpan di Spreadsheet "Monitoring Orderan
Daily" (tab Snapshot / Lines / Meta). Situs membaca data live dari Apps Script
(`?action=get`) kalau `APPS_SCRIPT_URL` di `config.js` sudah diisi, kalau tidak
(atau kalau live gagal) fallback ke snapshot `data.json`.

Audit redesign: `~/workspace/github-pages/bse-redesign-AUDIT.md`
(catatan verifikasi: `~/workspace/github-pages/bse-redesign-VERIFY.md`).
Backup pra-redesign: `~/workspace/github-pages/bse-backup-2026-12-03/`.
