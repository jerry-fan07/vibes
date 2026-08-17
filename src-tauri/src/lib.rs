//! Vibes desktop shell — Tauri v2 backend.
//!
//! Two responsibilities live here, both driven by the "key never touches the
//! webview, no CORS" requirement in plan.md's desktop section:
//!
//!   1. **Keychain-backed API key storage** (`keychain_get_api_key`,
//!      `keychain_set_api_key`, `keychain_delete_api_key`) — replaces the web
//!      build's `localStorage` key entry (see src/lib/types.ts `Settings.apiKey`
//!      doc comment) with the OS credential store via the `keyring` crate.
//!
//!   2. **A streaming HTTP bridge to api.anthropic.com** (`anthropic_request`)
//!      — the webview can't make this call itself (no CORS exemption on
//!      Anthropic's side for arbitrary origins, and we don't want the API key
//!      anywhere the DevTools network tab could ever show it), so Rust makes
//!      the HTTP request with `reqwest` and re-emits the raw SSE bytes back
//!      to the frontend as Tauri events. The frontend (src/transport/tauriNative.ts)
//!      is responsible for re-assembling/parsing the SSE text into the
//!      `StreamEvent`/`ClaimEvent` shapes defined in src/transport/types.ts —
//!      this bridge intentionally does *not* understand the Anthropic
//!      Messages API response schema, it just relays bytes. That keeps this
//!      Rust code stable even as the frontend's event-parsing evolves.
//!
//! Event contract (see src/transport/tauriNative.ts for the TS-side listener
//! TODOs):
//!   - `anthropic://chunk/{request_id}` — payload: `string`, a raw slice of
//!     the SSE response body as it arrived off the wire (NOT guaranteed to
//!     be split on line or event boundaries — the frontend must buffer and
//!     parse `data: ...\n\n` framing itself, exactly as it would for a
//!     `fetch()` body reader).
//!   - `anthropic://done/{request_id}` — payload: `null`, the HTTP response
//!     body finished without transport error (does not imply the model
//!     turn ended cleanly — that's inside the SSE payload, e.g. a final
//!     `message_stop` event, which the frontend interprets).
//!   - `anthropic://error/{request_id}` — payload: `string`, a human-readable
//!     error (missing API key, non-2xx HTTP status + body, connection
//!     failure, etc).

use serde_json::Value;
use tauri::{AppHandle, Emitter};

// ---------------------------------------------------------------------------
// Keychain-backed API key storage
// ---------------------------------------------------------------------------

/// Keychain "service" — namespaces our entry among every other app's
/// credentials in the OS store. Matches `identifier` in tauri.conf.json.
const KEYCHAIN_SERVICE: &str = "app.vibes.reader";

/// Keychain "account"/"user" — we only ever store one secret, so this is a
/// fixed label rather than a per-provider or per-user key. If Vibes ever
/// supports multiple providers this becomes e.g. `"anthropic-api-key"` vs
/// `"openai-api-key"`.
const KEYCHAIN_USER: &str = "anthropic-api-key";

/// Reads the Anthropic API key from the OS keychain, if one has been set.
///
/// Returns `Ok(None)` (not an error) when no entry exists yet — this is the
/// expected first-run state, distinct from a real keychain failure (e.g. the
/// user denies the OS keychain-access prompt on macOS, or the Secret Service
/// daemon isn't running on Linux), which surfaces as `Err`.
#[tauri::command]
fn keychain_get_api_key() -> Result<Option<String>, String> {
    let entry = keyring::Entry::new(KEYCHAIN_SERVICE, KEYCHAIN_USER).map_err(|e| e.to_string())?;
    match entry.get_password() {
        Ok(password) => Ok(Some(password)),
        // keyring's `NoEntry` variant means "nothing stored yet", which is
        // not an error condition for this app — Settings.apiKey is simply
        // null and the onboarding/API-key UI takes over.
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// Writes (or overwrites) the Anthropic API key in the OS keychain.
#[tauri::command]
fn keychain_set_api_key(key: String) -> Result<(), String> {
    let entry = keyring::Entry::new(KEYCHAIN_SERVICE, KEYCHAIN_USER).map_err(|e| e.to_string())?;
    entry.set_password(&key).map_err(|e| e.to_string())
}

/// Removes the stored API key (the desktop equivalent of clearing the BYOK
/// field / "sign out" in the web build's settings panel).
///
/// Deleting an already-absent entry is treated as success rather than an
/// error, since the caller's intent ("there should be no key stored") is
/// already satisfied.
#[tauri::command]
fn keychain_delete_api_key() -> Result<(), String> {
    let entry = keyring::Entry::new(KEYCHAIN_SERVICE, KEYCHAIN_USER).map_err(|e| e.to_string())?;
    // NOTE(verify on a machine with the real crate + docs.rs open): keyring
    // 3.x renamed `delete_password` -> `delete_credential`. If the installed
    // version differs, swap the method name accordingly — the Result shape
    // is the same either way.
    match entry.delete_credential() {
        Ok(()) => Ok(()),
        Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

// ---------------------------------------------------------------------------
// Streaming HTTP bridge to api.anthropic.com
// ---------------------------------------------------------------------------

/// Kicks off a POST to `https://api.anthropic.com{path}` with `body` as the
/// JSON payload, and streams the response back to the webview as
/// `anthropic://chunk|done|error/{request_id}` events.
///
/// This command returns almost immediately (as soon as the API key has been
/// read from the keychain) — the actual HTTP request and SSE pump run in a
/// detached `tokio` task. `tauriNative.ts` is expected to `invoke()` this to
/// kick things off and then `listen()` on the three events above rather than
/// awaiting the `invoke()` promise for the request's full duration; see the
/// TODOs in that file for the exact wiring.
///
/// `request_id` is caller-generated (e.g. a uuid or a monotonic counter) so
/// multiple concurrent requests — an answer stream and a countTokens call,
/// say — can be told apart on the event bus without Tauri needing to know
/// anything about our request semantics.
///
/// `betas` is a comma-joined string suitable for the `anthropic-beta` header
/// (e.g. `"files-api-2025-04-14,token-counting-2024-11-01"}`) — pass `None`
/// to omit the header entirely.
#[tauri::command]
async fn anthropic_request(
    app: AppHandle,
    request_id: String,
    path: String,
    body: Value,
    betas: Option<String>,
) -> Result<(), String> {
    // Resolved synchronously (well, on this async fn's first poll) so a
    // missing key rejects the `invoke()` promise immediately instead of only
    // surfacing later as an `anthropic://error/...` event — the caller can
    // show "add your API key" UI right away without needing to also listen
    // for the error event on this particular failure mode.
    let api_key = keychain_get_api_key()?
        .ok_or_else(|| "No Anthropic API key is stored in the keychain yet".to_string())?;

    tauri::async_runtime::spawn(async move {
        if let Err(message) = run_anthropic_request(&app, &request_id, &path, &body, betas.as_deref(), &api_key).await
        {
            // Best-effort: if the webview/window has already gone away the
            // emit itself can fail, but there's nothing more useful to do
            // with that failure than drop it.
            let _ = app.emit(&format!("anthropic://error/{request_id}"), message);
        }
    });

    Ok(())
}

/// The actual request + SSE pump, factored out of the `#[tauri::command]` so
/// it can return early with `?` and have the caller turn any `Err` into an
/// `anthropic://error/{request_id}` emit uniformly.
async fn run_anthropic_request(
    app: &AppHandle,
    request_id: &str,
    path: &str,
    body: &Value,
    betas: Option<&str>,
    api_key: &str,
) -> Result<(), String> {
    // A fresh client per request is wasteful in a hot path (connection pool
    // churn); a real implementation should build one `reqwest::Client` once
    // (e.g. in `tauri::Builder::setup` and stash it in `.manage(...)` state)
    // and reuse it here. Left simple for scaffold clarity.
    let client = reqwest::Client::new();
    let url = format!("https://api.anthropic.com{path}");

    let mut request = client
        .post(&url)
        .header("x-api-key", api_key)
        .header("anthropic-version", "2023-06-01")
        .header("content-type", "application/json")
        // The request body is always a streaming Messages API call
        // (`"stream": true` set by the TS caller) — this bridge doesn't add
        // or rewrite fields, it forwards exactly what tauriNative.ts sends.
        .json(body);

    if let Some(betas) = betas {
        request = request.header("anthropic-beta", betas);
    }

    // TODO(cancellation): AnswerRequest/AnnotateRequest carry an
    // `AbortSignal` on the TS side (src/transport/types.ts). There is no
    // wiring yet from an aborted JS signal to cancelling this in-flight
    // request. A real implementation should accept a companion
    // `anthropic_cancel(request_id)` command that looks up a
    // `tokio::sync::CancellationToken` (or drops a stored
    // `tokio::task::JoinHandle`) keyed by `request_id` in Tauri-managed
    // state, and race it against `response.chunk()` below with
    // `tokio::select!`.
    let mut response = request.send().await.map_err(|e| e.to_string())?;

    if !response.status().is_success() {
        let status = response.status();
        let error_body = response.text().await.unwrap_or_default();
        return Err(format!("Anthropic API error {status}: {error_body}"));
    }

    // Pump the response body as it arrives. `Response::chunk()` (available
    // via reqwest's "stream" feature) yields `Ok(Some(Bytes))` per chunk off
    // the wire, `Ok(None)` when the body is exhausted, or `Err` on a
    // transport-level failure mid-stream (dropped connection, etc). We do
    // NOT attempt to parse SSE framing (`event:`/`data:`/blank-line
    // boundaries) here — chunk boundaries from the OS socket rarely line up
    // with SSE event boundaries anyway, so the frontend must buffer and
    // parse regardless of what we do here. Keeping this dumb keeps this file
    // stable across Anthropic API schema changes.
    loop {
        match response.chunk().await {
            Ok(Some(bytes)) => {
                // The Anthropic SSE stream is UTF-8 text; `from_utf8_lossy`
                // is defensive against a chunk boundary splitting a
                // multi-byte character mid-sequence (rare but possible) —
                // in that case a `U+FFFD` replacement character may appear
                // in one chunk and the frontend's incremental UTF-8/line
                // decoder should be tolerant of it. A stricter
                // implementation could instead hold back incomplete
                // trailing bytes until the next chunk arrives.
                let text = String::from_utf8_lossy(&bytes).into_owned();
                app.emit(&format!("anthropic://chunk/{request_id}"), text)
                    .map_err(|e| e.to_string())?;
            }
            Ok(None) => break,
            Err(e) => return Err(format!("stream error: {e}")),
        }
    }

    app.emit(&format!("anthropic://done/{request_id}"), ())
        .map_err(|e| e.to_string())?;

    Ok(())
}

// ---------------------------------------------------------------------------
// App bootstrap
// ---------------------------------------------------------------------------

/// Builds and runs the Tauri application. Called from `main.rs` (and, if
/// mobile targets are ever added, from the generated mobile entry points —
/// this is why the assembly lives here rather than directly in `main.rs`).
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            keychain_get_api_key,
            keychain_set_api_key,
            keychain_delete_api_key,
            anthropic_request,
        ])
        .run(tauri::generate_context!())
        .expect("error while running the Vibes Tauri application");
}
