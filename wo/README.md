# Monitoring WO OPEN

Dashboard gabungan 3 laporan (DHJ62C master WO + DHJ14V IR outstanding + DHJ14W WO waiting part), di-join per WO & IR: total WO, Authorised vs Closed, achievement (Closed ÷ Total WO), IR Complete vs Partial, filter EGI / Maintenance Type / Bulan / Nomor Unit / Priority, dan fitur Cek IR (status WO Closed atau belum, IR Complete atau Partial, detail part + PO/ETA).

Data per 5 Des 2026 (snapshot MASTER_DATA_DASHBOARD.xlsx): 9.100 WO, 5.969 Authorised, 3.131 Closed, achievement 34,4%, IR Complete 6.592, IR Partial 2.508.

Halaman publik ini view-only dan hanya menampilkan snapshot — upload data terbaru dilakukan lewat Muse.

File: index.html memuat data dari data-wo-a.json, data-wo-b.json, data-ir-a.json, data-ir-b.json (9.100 WO + 4.879 IR, snapshot 5 Des 2026 — dipecah 4 file karena batas ukuran push GitHub); data.json hanya ringkasan KPI untuk Panel Utama.
