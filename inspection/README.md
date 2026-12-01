# Monitoring Daily Inspection — Public Site

Static website for Monitoring Daily Inspection | Operations Control.
Display is view-only (no edit / login), except the PIN-gated
"Update Data Harian" panel, which uploads the newest daily Excel
to a Google Sheet via Apps Script (same pattern as the Shutdown
public site). No PIN value is stored anywhere in this repo.

## URL (after push to GitHub Pages)

https://ochaosamaz.github.io/JSS-WHEEL/inspection/

No custom domain — served from the GitHub Pages project path only.

## Files

- `index.html` — single-page shell
- `app.js` — rendering, filters, order detail (vanilla JS, no external dependencies)
- `style.css` — dark theme
- `data.json` — snapshot data, generated from the Excel file (1.33 MB)
- `config.js` — APPS_SCRIPT_URL (kosong sampai Apps Script di-deploy)
- `apps-script/Code.gs` — Google Apps Script bridge (JANGAN push ke GitHub Pages)

## Update Data Harian (upload Excel, PIN-gated)

- Panel "Update Data Harian" di bawah Dashboard: masukkan PIN
  (PIN yang sama dengan update Shutdown), tekan Buka Kunci Upload,
  pilih file Excel terbaru, tekan "⬆ Upload Excel Terbaru".
- Excel di-parse di browser (SheetJS via CDN) dengan aturan data
  yang sama seperti di bawah, lalu dikirim ke Apps Script
  (config.js > APPS_SCRIPT_URL). PIN dicek server-side di Apps
  Script (Script Properties UPDATE_PIN); PIN salah ditolak dan
  tidak ada data yang berubah.
- Kalau APPS_SCRIPT_URL masih kosong, panel menampilkan
  "Upload publik belum aktif — Apps Script belum dipasang" dan
  upload tidak bisa jalan; situs tetap menampilkan snapshot
  data.json. Kalau Apps Script sudah dipasang, situs memuat data
  live dari Google Sheet dulu, fallback ke data.json kalau gagal.
- File-file upload: `config.js` (isi APPS_SCRIPT_URL setelah
  deploy), `apps-script/Code.gs` (JANGAN push folder ini ke
  GitHub Pages — file ini di-deploy terpisah sebagai Web App;
  cara setup lengkap ada di komentar atas Code.gs).

Yang masih harus dilakukan user di Google (tidak bisa otomatis):
1. Buat Spreadsheet baru, isi ID-nya di SPREADSHEET_ID di Code.gs.
2. Buat project Apps Script baru, tempel Code.gs.
3. Di Script Properties project itu, isi UPDATE_PIN dengan PIN
   yang sama seperti PIN update Shutdown.
4. (Opsional) Jalankan setup() sekali dari editor Apps Script.
5. Deploy sebagai Web App (Execute as: Me, Who has access:
   Anyone), salin URL-nya ke config.js (APPS_SCRIPT_URL),
   lalu push ke GitHub. Setiap ubah Code.gs, deploy lagi
   sebagai versi baru.

## Data source

Snapshot Excel 30 Nov 2026: `MASTER_INSPECTION_WHEEL_0_ssut.xlsx`
(2,143 rows MASTER DATA + 14V + WHS). Updated by re-generating `data.json`
from the newest daily Excel upload — this site does **not** live-sync
SharePoint.

## Data rules used

- Orders grouped by IR (370 valid IR orders, 1,522 lines) plus 224 groups
  without IR (621 lines, grouped by WO + Unit + DESC) = 594 orders.
- KPI: Total Finding 407 (distinct WO), Total IR 370, Material 372,
  Non Material 35, Executed WO 46. Targets: Daily 13 / Weekly 94 /
  Monthly 400. Monthly findings: Oct 2026 97, Nov 2026 310.
  Weekly findings (distinct WO): W41 36, W42 7, W43 37, W44 17,
  W45 73, W46 140, W47 72, W48 27.
- SOH comes from the WHS sheet (Total SOH, joined by Stock Code),
  fallback ACT WHS, then MASTER SOH. Displayed as "SOH (WHS)".
- PO data comes from sheet 14V, joined by (IR, Stock Code).
  ETA displayed = PO ETA (BL) if present, else PO Promise Date (BK),
  labelled ETA or Promise.
- Auto-status per part line, in priority order: CANCELLED if RO =
  CANCELLED; Done Supply if PO Received >= PO Order (Order > 0) or
  PO Outstanding = 0, or if CLASS = ACTIVE and RO = STORES and
  SOH WHS >= Qty; Executed if Done + Execution YES; Partial Received
  if 0 < Received < Order; Waiting Supply if PO exists but
  Received = 0; Waiting RO if no PO (PO empty or "0" — "0" is treated
  as empty, same for RO "0"); No Status if no IR yet.
  PURCHASE AS REQUIRED never uses the stock shortcut — must go via PO.
- Per-order status = worst line, progress = Done lines / total lines.

## Verification (1 Dec 2026)

- data.json parses; 594 orders, 370 IR, 407 finding, 2,143 lines, 95 units.
- G00150: PO RS0621 Received 2/2, Done, 50% (1/2).
- J00125: 20% (1/5 Done).
- L00144: PN 561-50-82310 SOH WHS 17 >= Qty 4, ACTIVE STORES => Done;
  order 50% (8/16).
- E00443: 0%, PO "0" treated as empty.
- L00309: 75%, PO RS1235 Received 26/28, Promise 1 Des 2026.
