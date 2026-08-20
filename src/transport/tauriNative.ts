/**
 * TauriNative transport — SCAFFOLD ONLY.
 *
 * This is the desktop `ModelTransport` implementation: instead of calling
 * the Anthropic SDK directly from the browser (see `browserByok.ts`), it
 * hands requests to the Rust backend (`src-tauri/src/lib.rs`), which owns
 * the API key (OS keychain, never `localStorage` — see the `Settings.apiKey`
 * doc comment in `../lib/types.ts`) and makes the HTTP call itself so the
 * key never crosses into the webview and there's no CORS story to solve.
 *
 * Every method below throws. Wiring this up for real is tracked in
 * `docs/desktop.md` ("what remains to wire"); the TODO on each method
 * explains exactly which Rust command(s)/event(s) it should call once the
 * `@tauri-apps/api` package is added as a dependency.
 *
 * IMPORTANT — this file must typecheck WITHOUT `@tauri-apps/api` installed.
 * That package isn't a dependency yet (see package.json), so nothing here
 * imports from it. Instead:
 *   - `isTauri()` probes `window` with an `as any` cast rather than importing
 *     `@tauri-apps/api/core`'s `isTauri` helper.
 *   - Every "how to call this" comment below shows the intended
 *     `invoke`/`listen` usage as a comment, not real code, e.g.:
 *       // import { invoke } from "@tauri-apps/api/core";
 *       // import { listen } from "@tauri-apps/api/event";
 *   Once `@tauri-apps/api` is added to package.json, those comments become
 *   real imports at the top of this file and the method bodies below get
 *   replaced with the described implementations.
 */

import type {
  AnnotateRequest,
  AnswerRequest,
  ClaimEvent,
  ExplainEvent,
  ExplainRequest,
  ModelTransport,
  StreamEvent,
} from "./types";
import type { FileRef, Usage } from "../lib/types";

// ---------------------------------------------------------------------------
// Environment detection
// ---------------------------------------------------------------------------

/**
 * True when running inside the Tauri desktop shell (as opposed to the
 * plain-web Vite build). Tauri v2 injects `window.__TAURI_INTERNALS__` into
 * every webview it hosts; its presence is the standard, dependency-free way
 * to detect "am I in Tauri" from frontend code that may or may not have
 * `@tauri-apps/api` installed.
 *
 * Once `@tauri-apps/api` is a dependency, this can instead delegate to its
 * exported `isTauri()` (from `@tauri-apps/api/core`), which does the same
 * check plus a couple of extra guards. Kept as a manual probe here so this
 * file has zero dependency on the package not yet being installed.
 */
export function isTauri(): boolean {
  return (
    typeof window !== "undefined" &&
    "__TAURI_INTERNALS__" in (window as unknown as Record<string, unknown>)
  );
}

// ---------------------------------------------------------------------------
// Scaffold error helper
// ---------------------------------------------------------------------------

/** `never`-returning throw helper so every method body below is one line
 * and the message stays identical across all of them. */
function notWired(method: string): never {
  throw new Error(
    `TauriNative transport is a scaffold — wire to the Rust SSE bridge (see src-tauri/src/lib.rs). ` +
      `[ModelTransport.${method} not implemented]`,
  );
}

// ---------------------------------------------------------------------------
// The transport
// ---------------------------------------------------------------------------

/**
 * Constructs the desktop transport. Call sites should guard with
 * `isTauri()` first (or the caller that selects a transport implementation
 * should) — this scaffold intentionally throws unconditionally rather than
 * silently no-op'ing, so accidental use before it's wired up fails loudly.
 */
export function createTauriTransport(): ModelTransport {
  return {
    name: "tauri-native",

    /**
     * Pass A (documents + citations + web search, streamed).
     *
     * TODO: implement as an async generator:
     *   1. Generate a `request_id` (e.g. `crypto.randomUUID()`).
     *   2. Build the Anthropic Messages API request body from `req`
     *      (messages, documents as `file_id` content blocks, model,
     *      web_search tool config, `stream: true`) — this is the same body
     *      shape `browserByok.ts` constructs for the SDK, just serialized to
     *      a plain object instead of handed to the SDK client.
     *   3. Before invoking, register listeners (so no chunk is missed):
     *        // const unlistenChunk = await listen<string>(
     *        //   `anthropic://chunk/${requestId}`,
     *        //   (event) => sseBuffer.push(event.payload),
     *        // );
     *        // const unlistenDone = await listen(`anthropic://done/${requestId}`, ...);
     *        // const unlistenError = await listen<string>(
     *        //   `anthropic://error/${requestId}`,
     *        //   (event) => sseBuffer.fail(new Error(event.payload)),
     *        // );
     *   4. Kick off the request:
     *        // await invoke("anthropic_request", {
     *        //   requestId,
     *        //   path: "/v1/messages",
     *        //   body: requestBody,
     *        //   betas: betaHeaderStringOrNull,
     *        // });
     *   5. Drain an internal async queue fed by the chunk listener: each
     *      `anthropic://chunk/*` payload is a raw slice of SSE response
     *      text (not guaranteed to be aligned to `data: ...\n\n` framing —
     *      see the doc comment on `run_anthropic_request` in lib.rs). Buffer
     *      and split on blank lines the same way a `fetch()` body reader
     *      would, then parse each `data: {...}` line as one Anthropic SSE
     *      event and translate it into `StreamEvent`s (this is the same
     *      translation `browserByok.ts` does from SDK stream events — reuse
     *      that logic rather than duplicating it).
     *   6. Handle the `pause_turn` continuation loop here (max 5), same as
     *      the browser transport — issue a follow-up `anthropic_request`
     *      call with a fresh `request_id` when the stream ends on
     *      `pause_turn`, emitting a `{ type: "continuing" }` StreamEvent
     *      first.
     *   7. On `anthropic://done`, `req.signal?.aborted`, or after the final
     *      `message_stop`, call the three `unlisten*()` functions returned
     *      by `listen()` to avoid leaking event handlers.
     *   8. Wire `req.signal` (AbortSignal) to a future `anthropic_cancel`
     *      Rust command once that exists (see the cancellation TODO in
     *      `run_anthropic_request`, lib.rs) — today aborting the signal has
     *      no way to stop the in-flight Rust-side request.
     */
    stream(_req: AnswerRequest): AsyncIterable<StreamEvent> {
      return notWired("stream");
    },

    /**
     * Pass B (schema-constrained claim extraction, streamed).
     *
     * TODO: structurally identical to `stream()` above — same
     * invoke("anthropic_request", ...) + listen(...) dance, a fresh
     * `request_id`, `path: "/v1/messages"` with the pass-B tool/schema body
     * built from `req` (question, answerText, citations, model). Parse the
     * relayed SSE into `ClaimEvent`s instead of `StreamEvent`s (reuse
     * whatever parsing helper `browserByok.ts` factors out, if it factors
     * one out — otherwise this and `stream()` should share a small
     * SSE-line-buffering utility here).
     */
    annotate(_req: AnnotateRequest): AsyncIterable<ClaimEvent> {
      return notWired("annotate");
    },

    /**
     * The R2 explain pass (plan.md §9.2).
     *
     * TODO: this one is *not* a third copy of the same dance — it is two
     * calls, and which two depends on `req.documents`:
     *   - documents empty → exactly the `annotate()` shape above, with
     *     EXPLAIN_SCHEMA / EXPLAIN_SYSTEM and the answer as source text.
     *   - documents present → first an ordinary answer-shaped streaming call
     *     (the same one `stream()` makes: same system prompt, same document
     *     prefix, same history, plus the byte-stable
     *     EXPLAIN_PROSE_INSTRUCTION turn and no web-search tool), relaying
     *     its text/citation deltas out as `prose` / `prose_block` events;
     *     then the schema call over the prose it produced.
     * `browserByok.explain()` is the reference implementation, and the
     * reason its evidence path calls its own `stream()` rather than
     * building a bespoke request applies here identically — a different
     * message shape misses the 1h document cache breakpoint
     * (docs/walkthrough-spike.md §4.3). Whatever this file ends up using to
     * issue an answer-shaped call, `explain()` must reuse it verbatim.
     */
    explain(_req: ExplainRequest): AsyncIterable<ExplainEvent> {
      return notWired("explain");
    },

    /**
     * TODO: the Files API upload endpoint (`POST /v1/files`) takes
     * multipart/form-data, not JSON — `anthropic_request`'s `body:
     * serde_json::Value` parameter as specified doesn't support that
     * directly. Options once this is wired for real:
     *   (a) add a dedicated Rust command, e.g.
     *       `anthropic_upload_file(bytes: Vec<u8>, filename: String,
     *       mime_type: String) -> Result<FileRef, String>` that builds the
     *       multipart body in Rust with `reqwest::multipart::Form` and
     *       returns the parsed `FileRef` directly (no SSE involved — file
     *       upload isn't a streaming response), or
     *   (b) extend `anthropic_request` to accept an optional raw-bytes
     *       payload alongside `body`.
     *   (a) is simpler and keeps `anthropic_request` focused on the
     *   Messages-API-shaped streaming calls it already handles.
     */
    upload(_file: File): Promise<FileRef> {
      return notWired("upload");
    },

    /**
     * TODO: `POST /v1/messages/count_tokens` is a small non-streaming JSON
     * call — this is the easy one. Once `anthropic_request` (or a
     * non-streaming sibling command, e.g. `anthropic_request_json` that
     * `await`s the whole body and returns `serde_json::Value` directly
     * instead of emitting chunk events) exists, this becomes essentially:
     *   // const result = await invoke<{ input_tokens: number }>(
     *   //   "anthropic_request_json",
     *   //   { path: "/v1/messages/count_tokens", body: countTokensBody },
     *   // );
     *   // return result.input_tokens;
     * Return `null` (matching the fixture-mode contract in
     * `ModelTransport.countTokens`'s doc comment) if the request fails in a
     * way that indicates "can't count" rather than a hard error.
     */
    countTokens(_req: AnswerRequest): Promise<number | null> {
      return notWired("countTokens");
    },

    /**
     * TODO: `DELETE /v1/files/{file_id}` — another small non-streaming call,
     * same shape as `countTokens` above via a JSON-returning command variant.
     */
    deleteFile(_ref: FileRef): Promise<void> {
      return notWired("deleteFile");
    },

    /**
     * TODO: `GET /v1/files` (paginated) — same non-streaming JSON command
     * pattern; loop on `has_more`/`last_id` the way the Files API expects,
     * mapping each entry to a `FileRef`. Used for orphan reconciliation
     * (plan.md §3.7), so this should tolerate partial failure (return what
     * it has rather than throwing) once implemented for real — this
     * scaffold throws unconditionally for now, which is intentionally
     * stricter than the eventual behavior.
     */
    listFiles(): Promise<FileRef[]> {
      return notWired("listFiles");
    },

    /**
     * TODO: optional cache-warm prefill (`max_tokens: 0`, non-streaming).
     * Same non-streaming JSON command pattern as `countTokens`; return the
     * parsed `usage` block as a `Usage`, or `null` if the warm call itself
     * is skipped/unsupported. Since `prewarm` is optional on
     * `ModelTransport`, an alternative to wiring this is simply omitting it
     * from the returned object until implemented — it's included here as a
     * throwing stub so callers that unconditionally check
     * `transport.prewarm?.(...)` see the same "not wired" error as every
     * other method rather than silently getting `undefined`.
     */
    prewarm(_req: AnswerRequest): Promise<Usage | null> {
      return notWired("prewarm");
    },
  };
}
