# WA Privacy Shield (Local & Auditable)

A lightweight, 100% local **Chrome Extension (Manifest V3)** for **WhatsApp Web** privacy — zero trackers, zero external network requests, and fully auditable source code.

<img width="1329" height="822" alt="Screenshot 2026-12-10 at 16 55 41" src="https://github.com/user-attachments/assets/760d3a29-a242-4013-b8cc-eeac9084bcae" />
<img width="1329" height="824" alt="Screenshot 2026-12-10 at 16 56 01" src="https://github.com/user-attachments/assets/7f5cddb3-2cf7-4d4c-b441-201c8c9b60ff" />
<img width="1329" height="823" alt="Screenshot 2026-12-10 at 16 56 18" src="https://github.com/user-attachments/assets/fdb713d3-3660-4126-aae7-1d979476bd9b" />
<img width="1330" height="823" alt="Screenshot 2026-12-10 at 16 57 08" src="https://github.com/user-attachments/assets/05e4940d-af96-4cc3-950f-9d77ece36378" />
<img width="1329" height="822" alt="Screenshot 2026-12-10 at 17 01 49" src="https://github.com/user-attachments/assets/2d361d1d-76c6-45c4-9e81-5904feba1c8a" />

## Features

### Global Blur Controls (Sidebar Gear Icon `⚙` & Toolbar Popup)
- **Blur Contact & Group Names:** Blur names in the chat list, active chat header, and info drawer.
- **Blur Profile Photos / Avatars:** Blur contact and group avatars.
- **Blur Chat Previews (Sidebar):** Independently blur last-message previews in the chat list.
- **Blur Chat Messages:** Independently blur message bubbles, quoted replies, audio, and documents inside the active conversation.
- **Blur Media:** Blur photos, videos, stickers, GIFs, and the media viewer.
- **Hover to Unblur:** Temporarily reveal blurred elements on mouse hover.
- **Adjustable Blur Intensity:** Customize blur strength from `2px` to `20px`.
- **Quick Keyboard Shortcut:** Press `Alt + Shift + P` on WhatsApp Web to toggle all global blur rules on/off.

### Per-Chat / Group Custom Actions (Right-Click Avatar or Click `⋮`)
- **Hide Chat (Local Only):** Hide any chat or group from the main chat list without leaving empty gaps.
- **Per-Chat Blur:** Blur a specific chat/group (both in the sidebar and when opened), independent of the global blur toggle.
- **Custom Flat Color Avatar:** Replace a chat's profile photo with a solid flat color using quick presets or a custom color picker.
- **Rename Local Title (Visual Only):** Display a custom alias for any contact or group in the browser without modifying your actual WhatsApp contacts.

### In-Place "Hidden Chats" Sidebar Filter
- Click the **Hidden Chats** button in the WhatsApp Web sidebar to filter the chat list in-place and view only your hidden chats.
- Open, read, and reply to hidden conversations directly inside WhatsApp Web, or unhide them individually / all at once.
- Everything is stored locally in `chrome.storage.local` (unofficial, browser-only).

## Installation (Chrome / Chromium)

1. Clone or download this repository:
   ```bash
   git clone https://github.com/gammaprima/wa-privacy-extension.git
   ```
2. Open `chrome://extensions` in Google Chrome.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** (top-left) and select the `wa-privacy-extension` folder.
5. Open or refresh `https://web.whatsapp.com/`.
6. Use the **Hidden Chats** filter and **`⚙` Global Settings** icon in the WhatsApp Web sidebar, right-click any chat avatar / click **`⋮`** for per-chat actions, or click the extension icon in the Chrome toolbar.

## Manual Security Audit Checklist

You can easily verify that this extension is completely local and safe by inspecting the 6 source files:

1. **`manifest.json`**:
   - Requests only `["storage"]` permission (no `cookies`, `tabs`, `webRequest`, `<all_urls>`, etc.).
   - Content script runs strictly on `https://web.whatsapp.com/*`.
   - No background service worker.
2. **`content.js` & `popup.js`**:
   - Zero network calls (`fetch`, `XMLHttpRequest`, `WebSocket`, `sendBeacon`, or external URLs).
   - No `eval()`, `new Function()`, or `innerHTML` (all dynamic UI is built with `createElement`, `createElementNS`, and `textContent`).
   - All settings, aliases, and per-chat rules are stored exclusively in `chrome.storage.local`.
3. **`styles.css` & `popup.css`**:
   - Pure local CSS with no external fonts or remote assets.
