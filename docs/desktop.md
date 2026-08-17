# Vibes desktop shell (Tauri v2)

Status: **scaffold**. `src-tauri/` builds a real Tauri v2 project layout
(`Cargo.toml`, `tauri.conf.json`, `src/main.rs`, `src/lib.rs`) with the
keychain and streaming-HTTP commands stubbed in with real (if unverified —
see below) Rust, plus a TypeScript transport (`src/transport/tauriNative.ts`)
that currently throws from every method with TODOs describing the wiring.
This document is the build/ship checklist for turning that into a shipped
desktop app.

This machine has no Rust toolchain, so none of the Rust code here has been
compiled. Treat `src-tauri/` as reviewed-for-intent, not verified-to-build —
the first thing to do on a machine with Rust installed is `cargo check`.

## Building

### Prerequisites

1. **Rust toolchain** — install via [rustup](https://rustup.rs/):
   ```sh
   curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.org | sh
   ```
2. **Tauri CLI**:
   ```sh
   cargo install tauri-cli --version "^2"
   ```
3. **Node deps** (already required for the web build):
   ```sh
   npm install
   ```
4. **Platform-specific webview/build dependencies** — see "Platform notes"
   below before running anything on a fresh machine.
5. **App icons** — `tauri.conf.json`'s `bundle.icon` list points at files
   under `src-tauri/icons/` that don't exist yet in this scaffold. Generate
   them from a source PNG/SVG with:
   ```sh
   cargo tauri icon path/to/source-icon.png
   ```
   (`cargo tauri build` will fail without these; `cargo tauri dev` does not
   need them.)

### Dev loop

```sh
cargo tauri dev
```

This runs `beforeDevCommand` (`npm run dev`, the Vite dev server on
`:5173`) automatically, waits for it, then opens a native window pointed at
`devUrl` (`http://localhost:5173`) with the Rust backend attached. Hot reload
works on the frontend side exactly as it does in a browser tab; Rust changes
require a restart of `cargo tauri dev` (or `cargo tauri dev` may itself
detect and rebuild — behavior depends on the installed CLI version).

### Production build

```sh
cargo tauri build
```

Runs `beforeBuildCommand` (`npm run build`, which type-checks then emits
`dist/`), compiles the Rust binary in release mode, and produces a
platform-native bundle (`.app`/`.dmg` on macOS, `.msi`/`.exe`/`.nsis` on
Windows, `.deb`/`.AppImage`/`.rpm` on Linux, depending on `bundle.targets`).

## Platform notes

- **Windows**: Tauri v2 renders via WebView2 (Chromium-based, ships with
  Windows 10/11 by default on most machines but is not guaranteed present on
  every install — the Tauri Windows installer bundles/bootstraps it if
  missing). No extra dev-machine setup beyond the Visual Studio C++ build
  tools that `rustup`'s Windows installer prompts for.
- **macOS**: renders via WKWebView (system-provided, no extra runtime to
  ship). Building requires Xcode command line tools (`xcode-select
  --install`).
- **Linux**: renders via WebKitGTK; dev machines need the relevant
  `webkit2gtk`/`libsoup` etc. system packages installed before `cargo tauri
  dev`/`build` will work (exact package names vary by distro — see the
  [Tauri Linux prerequisites doc](https://tauri.app/start/prerequisites/)
  current at build time).

## Signing & notarization checklist

Start procurement early — certificate issuance is calendar time (identity
verification, sometimes days), independent of engineering time.

- [ ] **Apple Developer Program enrollment** ($99/yr) — required for both a
      Developer ID signing certificate and notarization.
- [ ] **Developer ID Application certificate** — generated via Xcode or the
      Apple Developer portal; used to codesign the `.app` bundle.
- [ ] **App-specific password or API key for `notarytool`** — set up once
      enrolled; used to submit the signed build to Apple's notary service
      (`xcrun notarytool submit ... --wait`, then `xcrun stapler staple`).
- [ ] Wire signing identity + notarization credentials into
      `tauri.conf.json`'s `bundle.macOS` config (`signingIdentity`, and
      `bundle.macOS.notarize`-adjacent env vars the Tauri CLI reads,
      e.g. `APPLE_ID`, `APPLE_PASSWORD`/`APPLE_API_KEY`) — not yet present
      in this scaffold's `tauri.conf.json`; add when certs are in hand.
- [ ] **Windows EV (Extended Validation) code signing certificate** — from a
      CA (DigiCert, SSL.com, etc). EV certs typically ship on a hardware
      token or require an HSM/cloud signing service (e.g. Azure Trusted
      Signing) rather than a plain `.pfx` file — factor that into CI signing
      setup, not just local builds. Also calendar time: business-identity
      vetting for EV certs can take longer than the equivalent Apple flow.
- [ ] Wire the Windows signing config into `tauri.conf.json`'s
      `bundle.windows` (`certificateThumbprint` / `digestAlgorithm` /
      `timestampUrl`, or the CLI flags for a cloud-signing provider) — also
      not yet present in this scaffold.
- [ ] Linux: no notarization equivalent; if distributing outside a package
      manager, consider GPG-signing release artifacts.

## What replaces what, versus the web build

The web build stores the BYOK Anthropic API key in `localStorage` (see the
doc comment on `Settings.apiKey` in `src/lib/types.ts`). The desktop build
replaces that storage — **not the `Settings.apiKey` field itself**, which
stays the in-memory copy used by the UI — with three Tauri commands backed
by the OS keychain (macOS Keychain / Windows Credential Manager / Linux
Secret Service via the `keyring` crate), implemented in
`src-tauri/src/lib.rs`:

- `keychain_get_api_key() -> Option<String>`
- `keychain_set_api_key(key: String)`
- `keychain_delete_api_key()`

Similarly, HTTP calls to `api.anthropic.com` move from the browser (via
`@anthropic-ai/sdk` in `src/transport/browserByok.ts`, subject to CORS and
exposing the key to the webview/DevTools) to Rust, via the
`anthropic_request` command, which streams the raw SSE response back to the
webview as `anthropic://chunk|done|error/{request_id}` events. See the
module doc comment at the top of `src-tauri/src/lib.rs` for the exact event
contract.

## What remains to wire

`src/transport/tauriNative.ts` (`createTauriTransport()`) currently throws
from every `ModelTransport` method. In order of dependency:

1. Add `@tauri-apps/api` as an npm dependency (not yet installed — this
   scaffold deliberately avoids importing it so it can typecheck standalone;
   see the file's top comment).
2. Implement `stream()` and `annotate()`: `invoke("anthropic_request", ...)`
   + `listen("anthropic://chunk/...", ...)` etc., buffering/parsing the
   relayed SSE text into `StreamEvent`/`ClaimEvent`s. Ideally shares
   SSE-parsing logic with `browserByok.ts` rather than duplicating it.
3. Add non-streaming Rust command(s) for the small JSON calls
   (`count_tokens`, file delete/list, prewarm) — `anthropic_request` as
   specified is stream-shaped; a `anthropic_request_json` sibling that
   awaits the full body and returns `serde_json::Value` is the natural fit
   (see the TODO in `tauriNative.ts`'s `countTokens`).
4. Add a dedicated `anthropic_upload_file` Rust command for
   `POST /v1/files` (multipart, not JSON — doesn't fit `anthropic_request`'s
   `body: serde_json::Value` parameter as-is).
5. Wire request cancellation: `AnswerRequest`/`AnnotateRequest`'s
   `signal?: AbortSignal` currently has no path to actually stopping the
   Rust-side in-flight request. Needs an `anthropic_cancel(request_id)`
   command plus a cancellation-token map in Tauri-managed state (see the
   TODO in `run_anthropic_request`, `src-tauri/src/lib.rs`).
6. Wherever the app currently picks a transport (BYOK vs fixture vs
   record), branch on `isTauri()` (exported from `tauriNative.ts`) to select
   `createTauriTransport()` when running under the desktop shell.
7. Settings UI: swap whatever currently reads/writes `Settings.apiKey`
   to/from `localStorage` on desktop for calls to the three
   `keychain_*` commands when `isTauri()` is true.
8. Verify `src-tauri/` actually builds (`cargo check`, then
   `cargo tauri dev`) on a machine with the Rust toolchain — nothing in
   `src-tauri/` has been compiled yet.
