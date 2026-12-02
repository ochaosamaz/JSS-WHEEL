/* Monitoring Orderan Daily — public site config.
 * Isi APPS_SCRIPT_URL dengan URL Web App Google Apps Script setelah
 * Code.gs di apps-script/ di-deploy. Biarkan "" sampai saat itu:
 * situs tetap jalan dari data.json lokal (snapshot), dan panel
 * "Update Data Harian" akan menampilkan "upload publik belum aktif".
 * JANGAN menulis PIN di file ini. PIN hanya diketik pengguna di
 * browser saat membuka kunci upload, dan dicek server-side di
 * Apps Script (Script Properties UPDATE_PIN — PIN yang sama dengan
 * situs Shutdown / Monitoring Daily Inspection).
 */
window.BSE_CONFIG = {
  APPS_SCRIPT_URL: "https://script.google.com/macros/s/AKfycbyDJS-Bm-sXkQ8miyxvwMAf6Gfl2TZofdX7FanOn81tL8Xgq8dY6bMqCuhD3ZEdRuiK5A/exec"
};
