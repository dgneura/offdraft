# Contributing to OffDraft

Thank you for helping make private, offline browser AI writing tools accessible to everyone!

## Guiding Principles

1. **Zero Build Step & Pure Static Web Standards:** Keep `index.html`, `styles.css`, `app.js`, `worker.js`, and `sw.js` runnable directly on GitHub Pages without bundlers or backend servers.
2. **Relative Paths Only:** GitHub Pages hosts project sites under `/offdraft/`. Always use `./`-relative paths in HTML, JS, CSS, `sw.js`, and `manifest.json`.
3. **Never Auto-Download Models:** Models must only download upon explicit user click.
4. **Never Block the Main Thread:** Keep Transformers.js, `ModelRegistry`, and inference strictly inside `worker.js`.
5. **Privacy & Zero Telemetry:** No external font CDNs, analytics, cookies, or tracking.

## Local Development

Service Workers and Cross-Origin Isolation require a secure context (`https://` or `http://localhost`):

```bash
python3 -m http.server 8080
```

Then open `http://localhost:8080/` (or test subpath hosting with a `/offdraft/` mount) in a modern browser.

## Pull Request Checklist

- Verify `node --check` passes on all `.js` files.
- Verify no root-absolute paths (`/styles.css`, `/sw.js`) were introduced.
- Verify light and dark modes, mobile responsive layout, and offline reload behavior.
- Update `NOTICE.md` if any library version or model reference changes.
