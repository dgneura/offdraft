# Privacy Policy — OffDraft

**Effective Date:** 2026  
**Summary:** Your writing never leaves your device. OffDraft has no backend server, no database, no analytics, no cookies, and no tracking.

---

## 1. What Happens to Your Text
- Every character you type, paste, grammar-check, or rewrite in OffDraft is processed **100% locally inside your web browser** using a dedicated Web Worker (`worker.js`), WebGPU, or WebAssembly.
- **Zero server transmission:** Your drafts, essays, and AI outputs are never uploaded to OffDraft, GitHub, Hugging Face, or any third-party API.
- **Local autosave:** Your current draft and UI preferences (theme, mode, variation slider, diff toggle) are saved solely in your browser's `localStorage` so your text survives accidental tab refreshes.

## 2. Network Requests (Initial Setup & Optional Model Downloads Only)
Because OffDraft is a static web app, your browser makes outbound HTTPS requests only to download static files and, when you explicitly click **Download**, AI model weights:
1. **Static Host (e.g., GitHub Pages):** Serves the HTML, CSS, JavaScript, icons, and Service Worker files.
2. **jsDelivr CDN (`cdn.jsdelivr.net`):** Serves the pinned `@huggingface/transformers` v4 JavaScript runtime and ONNX Runtime Web WASM binaries (cached locally afterward).
3. **Hugging Face Hub (`huggingface.co` / Hub CDN):** Used **only** when you open the **Models** modal (to query file metadata/sizes via `ModelRegistry`) or explicitly click **Download** on a model. No essay text is ever included in any Hugging Face request.

Once the app shell and at least one model are cached, you can disconnect Wi-Fi completely and OffDraft continues working offline.

## 3. Cookies, Telemetry & Analytics
- OffDraft uses **zero cookies**.
- OffDraft includes **zero analytics scripts, error trackers, fingerprinting, or ads**.
- System fonts are used exclusively; no external font CDNs are contacted.

## 4. Deleting Your Data
You remain in full control of all locally stored data:
- Click **Wipe All Local Data** in the header (or inside the **Models** dialog) to erase all `localStorage` drafts, settings, and downloaded model weights from browser Cache Storage.
- You can also delete individual cached models anytime via **Models → Delete Cache**.
- Using a private/incognito window automatically clears all cached weights and drafts when the browser closes.
