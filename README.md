# OffDraft

> **Private, offline grammar & rewriting—right in your browser.**

[![License: MIT](https://img.shields.io/badge/License-MIT-0284c7.svg)](./LICENSE)
[![Zero Backend](https://img.shields.io/badge/Backend-None%20(100%25%20Client--Side)-059669.svg)](./PRIVACY.md)
[![Transformers.js v4](https://img.shields.io/badge/Powered%20By-Transformers.js%20v4-f59e0b.svg)](https://huggingface.co/docs/transformers.js)
[![Offline PWA](https://img.shields.io/badge/PWA-Offline%20Ready-6366f1.svg)](#offline--cross-origin-isolation-architecture)

**OffDraft** is a free, open-source, 100% browser-based AI grammar checker, paraphraser, and writing assistant designed as an offline-first static web app for GitHub Pages. Powered by [`@huggingface/transformers`](https://huggingface.co/docs/transformers.js) v4 (`4.4.0`), WebGPU, and multi-threaded WebAssembly (`ONNX Runtime Web`), OffDraft downloads compact quantized ONNX language models directly into your browser once—then checks grammar, rewrites paragraphs, adjusts tone, and generates word-level diffs **completely offline with zero servers, zero telemetry, and zero data leaving your device**.

---

## Why OffDraft?

Most cloud writing assistants and grammar checkers upload every keystroke of your essays, emails, or confidential notes to remote servers. OffDraft flips that model:

- **100% Local AI Inference:** Models run inside a dedicated browser Web Worker (`worker.js`) using WebGPU (when available) or multi-threaded WebAssembly fallback.
- **Offline After First Setup:** A PWA Service Worker (`sw.js`), `env.useWasmCache = true`, and Transformers.js `transformers-cache` store the app shell, WASM runtimes, and model weights locally so OffDraft reloads and works with Wi-Fi turned off.
- **Zero Build Step & Zero Backend:** Pure static HTML5, CSS, and ES Modules JavaScript—fork and host directly on GitHub Pages with no Node server, API keys, or bundler required.
- **Student-Friendly Privacy Controls:** Live `100% Local • No Data Leaves Your Browser` badge, automatic local draft persistence (`localStorage`), and a one-click **Wipe All Local Data** button.

---

## Core Features

### 1. Explicit Model Selector & `ModelRegistry` Cache Manager
OffDraft **never** auto-downloads hundreds of megabytes on page load. Open **Models** in the top bar to inspect exact file counts, download sizes, and offline cache status powered by Transformers.js v4 `ModelRegistry` (`get_pipeline_files`, `get_file_metadata`, `is_pipeline_cached`, `clear_pipeline_cache`):

| Tier | Hugging Face Model | Quantization | Approx. Size | License | Capabilities |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **Fast / Default** | [`TeXlyre/grammar-t5-small-onnx`](https://huggingface.co/TeXlyre/grammar-t5-small-onnx) | `q8` | ~93 MB | **MIT** | Grammar Check, Paraphrase, Formal, Simplify, Fluency (CoEdIT) |
| **Compact CoEdIT** | [`vikasghodke/quietchip-grammar-coedit-small-onnx`](https://huggingface.co/vikasghodke/quietchip-grammar-coedit-small-onnx) | `q8` | ~93 MB | **Apache-2.0** | Grammar Check, Paraphrase, Formal, Simplify, Fluency (Merged-Decoder CoEdIT) |
| **Better Quality** | [`Xenova/t5-base-grammar-correction`](https://huggingface.co/Xenova/t5-base-grammar-correction) | `q8` | ~242 MB | **CC-BY-NC-SA-4.0** | High-accuracy Grammar & Fluency correction (Non-Commercial license) |

- Live aggregate **`progress_total`** download progress bar with MB counters.
- Calls `navigator.storage.persist()` on first download and displays live quota usage via `navigator.storage.estimate()`.
- Individual **Download**, **Load**, and **Delete Cache** controls per model.

### 2. Dual-Pane Writing Studio
- **Left Pane (Your Draft):** Live word, character, and sentence counter; sample grammar/essay snippets; Clear button; debounced `localStorage` autosave; `Ctrl/Cmd + Enter` shortcut.
- **Right Pane (Suggested Output):**
  - **Word-Level Diff View Toggle:** Bounded zero-dependency LCS diff highlighting deletions in red strikethrough (`<del>`) and additions in green (`<ins>`), with DOM-safe text rendering.
  - **5 Writing Modes:** `Grammar Check`, `Paraphrase`, `Formal`, `Simplify`, and `Fluency`.
  - **Variation / Synonym Slider (1–5):** Scales decoding strategy from conservative deterministic beam search (`1 · Exact`) to creative sampling (`temperature` + `repetition_penalty` + `top_k` up to `5 · Bold`).
  - **Smart Sentence Splitter & Live Streaming:** Splits multi-paragraph essays into individual sentences using `Intl.Segmenter` (with abbreviation protection for `Dr.`, `Mr.`, `e.g.`, `i.e.`, `U.S.`, etc.), streams each rewritten sentence live into the output pane with a progress bar, and supports instant **Cancel** mid-run.
  - **One-Click Actions:** Copy, Accept Changes (back into draft for iterative refinement), Export as `.txt`, or Export as `.md`.

### 3. Light / Dark Mode & Accessibility
- System UI fonts only (`system-ui`, `ui-monospace`)—no external font CDNs.
- Persistent Light/Dark theme toggle with zero flash on load.
- Full keyboard & `<dialog>` modal accessibility.

---

## Architecture

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ Browser Main Thread (index.html + styles.css + app.js)                  │
│  ├─ Dual-Pane Editor, Word Diff Renderer, localStorage Autosave         │
│  ├─ Sentence Splitter (Intl.Segmenter + abbreviation guard)             │
│  └─ Storage & Persistence UI (navigator.storage.estimate / persist)     │
└───────────────────────────────┬─────────────────────────────────────────┘
                                │ postMessage (non-blocking async stream)
                                ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ Dedicated Web Worker (worker.js)                                        │
│  ├─ @huggingface/transformers@4.4.0 (jsDelivr CDN, pinned v4)           │
│  ├─ env.useWasmCache = true  (ONNX Runtime WASM cached locally)         │
│  ├─ ModelRegistry (get_pipeline_files, get_file_metadata,               │
│  │                 is_pipeline_cached, clear_pipeline_cache)            │
│  └─ WebGPU Probe ──► Automatic Fallback to Multi-Threaded WASM          │
└───────────────────────────────┬─────────────────────────────────────────┘
                                │
        ┌───────────────────────┴────────────────────────┐
        ▼                                                ▼
┌──────────────────────────────┐        ┌─────────────────────────────────┐
│ Unified Offline + COI Layer  │        │ Browser Cache Storage           │
│  ├─ coi-serviceworker.js     │        │  ├─ offdraft-shell-v1 (PWA)     │
│  └─ sw.js (COOP/COEP headers │        │  ├─ offdraft-cdn-v1 (JS/WASM)   │
│     + App Shell & CDN Cache) │        │  └─ transformers-cache (ONNX)   │
└──────────────────────────────┘        └─────────────────────────────────┘
```

### Offline & Cross-Origin Isolation Architecture
GitHub Pages does not natively let static sites set custom HTTP response headers (`Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy`), which browsers require to enable `SharedArrayBuffer` for multi-threaded WebAssembly.

Meanwhile, browsers allow **only one active Service Worker per scope (`./`)**. OffDraft solves both cleanly:
1. `<head>` loads classic `./coi-serviceworker.js` so cross-origin isolation activates immediately on first visit.
2. `app.js` then registers `./sw.js`, which both **caches the entire app shell + pinned CDN runtime for offline reloads** and **preserves COOP/COEP headers on cached and network responses**—ensuring `window.crossOriginIsolated` stays `true` even with Wi-Fi turned off.

---

## Project Structure

```text
offdraft/
├── index.html                  # App shell, SEO/OpenGraph/JSON-LD metadata, dual-pane UI & modals
├── styles.css                  # Light/dark theme tokens, responsive dual-pane layout, diff styling
├── app.js                      # UI controller, sentence splitter, bounded LCS diff, SW & worker bridge
├── worker.js                   # Transformers.js v4 Web Worker, ModelRegistry, WebGPU/WASM inference
├── sw.js                       # Unified PWA offline shell cache + COOP/COEP response wrapper
├── coi-serviceworker.js        # MIT-licensed Cross-Origin Isolation bootstrap script
├── manifest.json               # Relative-path PWA manifest
├── icons/
│   ├── icon.svg                # Vector app icon
│   └── maskable-icon.svg       # Maskable PWA icon
├── robots.txt                  # Search engine crawler directives
├── sitemap.xml                 # Sitemap for GitHub Pages
├── .nojekyll                   # Bypass Jekyll processing on GitHub Pages
├── .github/workflows/
│   └── deploy-pages.yml        # Automated static validation & GitHub Pages deployment
├── LICENSE                     # MIT License
├── NOTICE.md                   # Library & Hugging Face model license attributions
├── PRIVACY.md                  # Plain-English zero-server local-only privacy policy
├── SECURITY.md                 # Security disclosure policy
├── CONTRIBUTING.md             # Contributor & local testing guidelines
└── README.md                   # Documentation & deployment guide
```

---

## Local Development & Testing

Service Workers and Cross-Origin Isolation require a **secure context** (`https://` or `http://localhost` — do not open `index.html` over `file://`).

1. **Clone the repository:**
   ```bash
   git clone https://github.com/dgneura/offdraft.git
   cd offdraft
   ```

2. **Start any local static HTTP server:**
   ```bash
   python3 -m http.server 8080
   ```

3. **Open in your browser:**
   Visit `http://localhost:8080/` in Chrome, Edge, Firefox, or Safari.
   - On the first visit, `coi-serviceworker.js` triggers one fast automatic reload to enable `window.crossOriginIsolated`.
   - Click **Models** → **Download** on your preferred model (~93 MB for `TeXlyre/grammar-t5-small-onnx`).
   - Once loaded, disconnect your network / toggle Offline in DevTools and reload the page to verify full offline editing.

---

## Step-by-Step GitHub Pages Deployment Guide

OffDraft is written with **`./`-relative paths** everywhere so it works identically at `https://<username>.github.io/offdraft/` without any configuration changes.

### Option A: Automated Deployment via GitHub Actions (Included)
1. Push this repository to GitHub (e.g., `https://github.com/<username>/offdraft`).
2. Open your repository on GitHub and go to **Settings → Pages**.
3. Under **Build and deployment → Source**, select **GitHub Actions**.
4. Push to `main` (or trigger the **Deploy OffDraft to GitHub Pages** workflow manually under the **Actions** tab).
5. Your live site will publish to `https://<username>.github.io/offdraft/`.

### Option B: Classic Branch Deployment
1. Go to **Settings → Pages** in your GitHub repository.
2. Under **Source**, choose **Deploy from a branch**.
3. Select branch **`main`** and folder **`/ (root)`**, then click **Save**.
4. Because `.nojekyll` is included at the repository root, GitHub Pages serves every static asset directly within 1–2 minutes.

> **SEO Note:** If hosting under a different GitHub username or custom domain, update the `<link rel="canonical">`, `og:url`, JSON-LD `url` in `index.html`, and URLs in `robots.txt` / `sitemap.xml` to match your public URL.

---

## Browser Compatibility & Storage Notes

- **Recommended Browsers:** Chrome / Edge (WebGPU + multi-threaded WASM), Firefox (multi-threaded WASM + WebGPU where enabled), Safari 16.4+ (WASM / WebGPU on newer releases).
- **Private / Incognito Windows:** Browser storage is ephemeral in private browsing; cached models and drafts clear when you close the private window.
- **Accuracy Reminder:** Compact 60M–250M parameter local models run completely offline on consumer laptops and phones, so they are fast and private—always review generated suggestions before submitting academic or professional work.

---

## License & Credits

- OffDraft source code is released under the **[MIT License](./LICENSE)**.
- Full third-party and model attributions (Hugging Face `@huggingface/transformers`, ONNX Runtime Web, `coi-serviceworker`, `TeXlyre/grammar-t5-small-onnx`, `vikasghodke/quietchip-grammar-coedit-small-onnx`, `Xenova/t5-base-grammar-correction`) are listed in **[`NOTICE.md`](./NOTICE.md)**.
- Read our plain-English **[`PRIVACY.md`](./PRIVACY.md)**.
