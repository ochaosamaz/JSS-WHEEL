# Monitoring WO OPEN — Integrated WO Monitoring & IR Tracking Dashboard

Dashboard gabungan 3 laporan (DHJ62C master WO + DHJ14V IR outstanding + DHJ14W WO waiting part), di-join per WO & IR: 6 KPI (Total WO, Authorised, Closed, achievement, IR Partial, IR Complete), matriks status WO × IR, grafik interaktif, filter global, Cek IR (cari pakai IR / PR / WO / PO / Part No / Stock Code / Unit), analisis aging, kesiapan material, analisis Unit & EGI, dan Master Data Explorer (5 tab: terintegrasi, DHJ62C, DHJ14W, DHJ14V, Data Quality Exceptions).

Data per 5 Des 2026 (snapshot MASTER_DATA_DASHBOARD.xlsx): 9.100 WO, 5.969 Authorised, 3.131 Closed, achievement 34,41%, IR Complete 6.592, IR Partial 2.508; matriks 3.942 / 2.027 / 2.650 / 481.

Halaman publik ini view-only dan hanya menampilkan snapshot. Panel "Data Update" hanya me-refresh dashboard di browser pengunjung (preview lokal, tervalidasi) — snapshot publik bersama diperbarui lewat push baru, seperti sebelumnya.

File: index.html memuat data dari wo-a.json, wo-b.json (9.100 WO), ir-a.json, ir-b.json, ir-c.json (4.879 IR), orphan.json (4 baris IR yatim), dan raw-*.json (baris mentah ketiga sheet, lazy-load di tab Master Data); data.json hanya ringkasan KPI untuk Panel Utama. Semua file data dipecah ≤ ~1 MB karena batas ukuran push GitHub.
