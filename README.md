# WA Privacy Shield (Local & Auditable)

Chrome Extension (Manifest V3) buatan lokal untuk privasi di **WhatsApp Web** tanpa tracker, tanpa koneksi server eksternal, dan 100% bisa diaudit manual.

## Fitur

- **Blur Pesan:** Blur preview pesan di daftar chat dan isi pesan di ruang chat aktif.
- **Blur Nama Kontak & Grup:** Blur nama di daftar chat, header chat aktif, dan info drawer.
- **Blur Foto Profil / Avatar:** Blur foto profil kontak & grup.
- **Blur Media:** Blur foto, video, stiker, GIF, dan media viewer.
- **Hover to Unblur:** Arahkan kursor ke elemen yang di-blur untuk melihatnya sementara.
- **Intensitas Blur:** Bisa diatur antara `2px` – `20px`.
- **Rename Tampilan Kontak / Grup (Visual Only):** Mengganti nama kontak atau grup **hanya di tampilan browser** menggunakan mapping lokal. Tidak mengubah kontak WhatsApp sama sekali.
- **Custom Action Per Chat / Grup (Klik Kanan Foto Profil atau Ikon `⋮`):**
  - **Hide Chat:** Sembunyikan chat/grup dari daftar chat secara lokal di browser.
  - **Blur Chat:** Blur khusus chat/grup tertentu (baik di daftar chat maupun saat chat dibuka), independen dari toggle blur global.
  - **Custom Color Flat (Color Picker):** Tutupi foto profil/avatar chat dengan warna flat solid pilihanmu (tersedia preset warna + color picker bebas).
- **Menu Sidebar "Hidden Chats" (Lokal / Unofficial):** Tombol **Hidden Chats** di sidebar WhatsApp Web dengan badge jumlah chat tersembunyi, panel pencarian, tombol **Unhide**, edit blur/warna, dan **Unhide Semua** — tersimpan 100% lokal di `chrome.storage.local`.
- **Shortcut Cepat:** Tekan `Alt + Shift + P` di WhatsApp Web untuk mengaktifkan/mematikan semua blur sekaligus.

## Cara Memasang di Chrome

1. Buka `chrome://extensions` di Google Chrome.
2. Aktifkan **Developer mode** (pojok kanan atas).
3. Klik **Load unpacked**.
4. Pilih folder `wa-privacy-extension` ini.
5. Buka atau refresh `https://web.whatsapp.com/`.
6. Klik ikon extension **WA Privacy Shield** di toolbar Chrome untuk mengatur fitur.

## Checklist Audit Keamanan Manual

Kamu bisa memverifikasi keamanan extension ini sendiri dengan mengecek 6 file yang ada:

1. **`manifest.json`**:
   - `permissions` hanya `["storage"]` (tidak ada `cookies`, `tabs`, `webRequest`, `<all_urls>`, dll.).
   - `content_scripts` hanya berjalan di `https://web.whatsapp.com/*`.
   - Tidak ada `background` service worker.
2. **`content.js` & `popup.js`**:
   - Tidak ada `fetch`, `XMLHttpRequest`, `WebSocket`, `sendBeacon`, atau URL eksternal.
   - Tidak ada `eval()`, `new Function()`, atau `innerHTML` (semua DOM popup dibuat dengan `createElement` + `textContent`).
   - Semua data tersimpan 100% lokal di `chrome.storage.local`.
3. **`styles.css` & `popup.css`**:
   - Murni CSS lokal, tidak memuat font atau resource eksternal.
