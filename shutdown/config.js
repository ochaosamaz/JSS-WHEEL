/* Shutdown DT2445 — public site config.
 * Isi APPS_SCRIPT_URL dengan URL Web App Google Apps Script setelah
 * Code.gs di apps-script/ di-deploy. Biarkan "" sampai saat itu:
 * situs tetap jalan dari data.json lokal, tapi update tidak tersimpan
 * ke Google Sheet dan akan muncul catatan "live sync belum aktif".
 * JANGAN menulis PIN di file ini. PIN hanya diketik pengguna di
 * browser saat membuka kunci, dan dicek server-side di Apps Script.
 */
window.SHUTDOWN_CONFIG = {
  APPS_SCRIPT_URL: "https://script.google.com/macros/s/AKfycbzPvdCS9h8byHE-w5MVzE4Jgr1bB1j97c6sQ7eMMoo6tS0agreLMkF1VlwJWR79pUMKyQ/exec",
  SPREADSHEET_NAME: "Shutdown DT2445"
};
