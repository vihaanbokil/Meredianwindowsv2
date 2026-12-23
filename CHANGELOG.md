# Changelog

## 1.0.0 — Release Readiness Hardening
- **Security:** Added strict IPC channel allowlists in `electron/preload.cjs`, fixed `isDomainPermitted` substring matching, moved `crawl:background` script execution to main-process trusted source, validated `setWindowOpenHandler` URLs, hardened production CSP, and replaced PowerShell hotkey spawning with native `globalShortcut`.
- **Reliability:** Added React `ErrorBoundary`, rotating file logging (`logs/meredian.log`), exact `.exe` matching for Deep Focus app sealing, master password rotation (with Tide Vault re-encryption), and JSON workspace backup import.
- **Cleanup & Docs:** Removed unused Revision Atelier dependencies/handlers, updated `README.md`, and added `PRIVACY.md`, `TERMS.md`, `LICENSE`, automated tests, and CI release workflow.
