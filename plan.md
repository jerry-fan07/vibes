# Vibes — Implementation Plan (Full)

**Date**: 17 August 2026
**Status**: Full product plan — nothing built yet. Supersedes the v1-only plan of the same date; everything that plan deferred is now planned here, staged behind release gates.
**Companion doc**: [`design.md`](./design.md)

---

## 1. Decisions locked

| Question | Decision |
|---|---|
| Primary surface | Readable transcript + **Aura** status wash, with a `READ` / `BOARD` toggle on any answer |
| Aesthetic | **Aura minimal** — warm paper ground, Newsreader serif at large sizes, IBM Plex Mono for status, no bubbles, no avatars, no spinner |
| Model access | **BYOK** — user supplies their own Anthropic key. Hosted proxy is release 4 (§11); BYOK remains the privacy tier forever |
| Platform | **Desktop-first, mobile readable.** Full experience ≥1024px; below that the board collapses to stacked read-mode |
| Claim depth | Starts as an **x-ray of one answer** (release 1) — claims tagged documented / inferred / speculative, with sources and what-would-break-it. Grows into correction propagation and a shared claim pool (release 3, §10) |
| Evidence | **File upload + web search from release 1** — PDFs, images, and text via the Files API, plus the server-side web search tool. Native citations are the ground truth behind "documented" |
| File lifecycle | **Deleting a conversation deletes its uploaded files** from the user's Anthropic account, ref-counted and confirmed first |
| Sound | Web Audio engine, **on by default after the first user gesture**, with a persistent mute |
| Better explaining | **Release 2 (§9)**, with a design-exploration spike before any implementation |
| Native targets | *(recommended — confirm)* Windows + macOS via **Tauri** (Rust shell, web frontend), same codebase as the web build |
| Release sequencing | **Four releases, each gated on the previous one proving out**: R1 Reader → R2 Teacher → R3 Knowledge → R4 Hosted (see release map below). Later releases are planned in enough detail to design the seams now, not to commit estimates |

Every row above is a decision made in the requirements conversation except the Tauri row (my answer to the "would Rust be a good decision?" question — reject it and §2 changes, nothing else does) and the release-sequencing row, which is this plan's structural proposal.

**Amendments from the plan review (17 Aug)**, now baked in throughout: underline styles are three distinct styles (§8); claim confidence is an enum, not a float (§4.2); pass-B failure handling targets truncation/refusal, not malformed JSON (§4.4); `annotate()` streams (§2.3); document cache uses the 1-hour TTL with a `max_tokens: 0` prewarm and a conversation-tail breakpoint (§3.5); the citation→claim join algorithm is specified (§4.3); annotation is on-demand by default under BYOK (§4.1); the cost ledger tracks actuals (§3.5); `unresolved` questions are clickable (§4.2); fixtures get a record mode (§2.3); the web build ships a strict CSP (§2.3); signing/notarization procurement starts in phase 1 (§13).

### Release map

| Release | Name | Ships | Corresponds to |
|---|---|---|---|
| **R1** | **Reader** | Aura + sound, file upload + web search + citations, claim x-ray with READ/BOARD, desktop builds, responsive | `design.md` features 1 + 2; the old "v1" |
| **R2** | **Teacher** | Better explaining — the explanation contract + walkthrough player | `design.md` feature 3 |
| **R3** | **Knowledge** | Claim persistence, correction propagation, shared claim pool, multi-question matrix | Rethink 3a + 3c |
| **R4** | **Everyone** | Hosted proxy, accounts, sync, billing; local Rust intelligence as needed | Removes the BYOK reach ceiling |

**The gates matter more than the dates.** R2 starts only after R1 shows people actually toggle into BOARD (the x-ray earning its keep is the premise of everything downstream). R3 starts only after R2's explanation contract confirms the structured-output machinery generalises. R4 starts only after there is retention worth paying to host. Estimates for R2+ are directional; R1's are commitments.

---

## 2. Architecture

### 2.1 Why Rust belongs in the shell, not the renderer

Nothing in this app is CPU-bound in R1. The work is streaming text over the network, compositing a blurred colour field on the GPU, and synthesising four sine partials per note. Perceived latency is Anthropic's time-to-first-token; the jank risk is GPU fill-rate on large blurred layers. A hand-written Rust render loop makes neither faster.

The designs are also *entirely* CSS — `filter: blur(84px)`, `mix-blend-mode: multiply`, `text-wrap: pretty`, Newsreader at 30px. Reimplementing gaussian blur fields, blend modes, and serif text layout in `egui` / `iced` / a GPUI-style renderer is months of work to land somewhere that looks worse.

**Tauri gives the parts that actually matter**, at ~5–10 MB per binary:

| | Web (browser) | Tauri desktop | Electron | Pure-Rust GUI |
|---|---|---|---|---|
| Windows + macOS | ✓ | ✓ native binaries | ✓ | ✓ |
| Also mobile / Linux / no-install | ✓ | — | — | — |
| Binary size | 0 | ~5–10 MB | ~120 MB | ~15 MB |
| Reuses the CSS designs | ✓ | ✓ | ✓ | ✗ full rewrite |
| API key at rest | localStorage ⚠️ | **OS keychain** ✓ | keychain ✓ | keychain ✓ |
| CORS to `api.anthropic.com` | needs browser-access header | **none — native HTTP** | none | none |
| Render speed | system webview | same webview | bundled Chromium | fastest; irrelevant here |

Tauri runs WebView2 on Windows and WKWebView on macOS. One frontend codebase ships to both the web and desktop binaries — maximum reach *and* real native apps.

**Where Rust earns its keep later** — and the boundary is designed for it from day one: local PDF/document parsing for evidence, and local embedding search over uploaded files and the claim pool. Both are genuinely CPU-bound and both go behind a Tauri command (or a WASM module for the web build). Planned in §12; not R1.

### 2.2 Stack

- **Vite + TypeScript + React 19.** The framework choice is deliberately low-stakes: the two hot paths (streaming token append, aura animation) bypass React entirely and write to the DOM directly. If React's runtime ever shows up in a profile, Solid or Svelte is a drop-in swap for the shell.
- **Plain CSS with custom properties.** No Tailwind — the designs are bespoke, and design tokens as CSS vars are what the state machine mutates anyway.
- **No animation library.** CSS transitions + one `requestAnimationFrame` loop, total.
- **`@anthropic-ai/sdk`** for the model transport, behind a one-file adapter (§2.3).

### 2.3 The transport adapter

One interface, three implementations, so the BYOK → hosted-proxy migration never touches UI code:

```ts
interface ModelTransport {
  stream(req: AnswerRequest): AsyncIterable<StreamEvent>   // documents + citations, no schema
  annotate(req: AnnotateRequest): AsyncIterable<ClaimEvent> // schema, no documents, no citations.
                                                           // Streams — §4.1 wants the board to
                                                           // paint in as the JSON arrives; a
                                                           // Promise<ClaimSet> can't do that
  explain(req: ExplainRequest): AsyncIterable<StepEvent>   // R2 (§9); same schema machinery
  upload(file: File): Promise<FileRef>
  countTokens(req: AnswerRequest): Promise<number>         // cost estimate before sending
  deleteFile(ref: FileRef): Promise<void>
  listFiles(): Promise<FileRef[]>                          // orphan reconciliation (§3.7)
}
```

| Implementation | Used by | Key handling |
|---|---|---|
| `BrowserBYOK` | Web build | SDK with `dangerouslyAllowBrowser: true`; key in `localStorage`. Needs the `anthropic-dangerous-direct-browser-access` header for CORS — **verify against current API docs at implementation time**. The web build ships a **strict Content-Security-Policy**: with the key in localStorage, any XSS is key theft |
| `TauriNative` | Desktop builds | HTTP from the Rust side; key in the OS keychain. No CORS, no browser key exposure |
| `HostedProxy` | Release 4 (§11) | Key server-side; adds auth + rate limiting + billing |
| `Fixture` | Dev + demo | Canned transcripts with realistic token timing — lets the whole interface be built and demoed with no key at all |

`Fixture` is not throwaway scaffolding. It is how the app demos to someone who does not have an Anthropic key, which is the single biggest limitation of the BYOK decision. It gets a companion: a **`Record` wrapper** around any live transport that captures real streams *with token timing* to JSON. Fixtures then replay genuine pacing — including a real multi-search research turn with its long thinking phase — instead of hand-authored approximations. The Aura and sound are timing-sensitive by design; the fixtures must be too.

### 2.4 Models

Default to **`claude-opus-5`** for answers (1M context, thinking on by default, $5/$25 per MTok).

The annotation pass (§4.2) is a good candidate for a cheaper model — it is a mechanical segment-and-tag job over text that already exists. `claude-sonnet-5` ($3/$15 — ignore the $2/$10 intro price, which lapses 2026-08-31, two weeks out) or `claude-haiku-4-5` ($1/$5) would both cut cost meaningfully. **This is a cost decision, not a technical one — expose it as a setting and default to Opus 5** rather than silently downgrading. The same setting governs the R2 explanation pass and the R3 recompute pass, which are the same shape of job.

### 2.5 The data layer grows in three steps

Designed now so nothing gets rebuilt:

1. **R1 — local conversation store.** Conversations, messages, file index (`file_id → [conversation_ids]`), settings. IndexedDB on the web, SQLite via Tauri on desktop, behind one storage interface.
2. **R3 — the claim pool joins it.** Claims become first-class rows with stable identities (§4.5), a `rests_on` edge table, and provenance links back to the answer that produced them. Same local store, new tables.
3. **R4 — sync.** The hosted account syncs the same schema. Sync is what finally lets orphan reconciliation (§3.7) stop being conservative: a synced record can tell "another device's file" from "genuinely orphaned".

---

## 3. Evidence: files, web search, and citations

Without evidence, "documented" is a label the model assigns itself with nothing behind it. Two sources supply it: **files the user uploads** (§3.1) and **the open web** (§3.6). Both make the x-ray honest — the difference between the model *claiming* a fact is documented and the app being able to *show you the page it came from*.

### 3.1 Upload mechanism

**Files API** (`client.beta.files.upload`, beta header `files-api-2025-04-14`) as the primary path, referenced in message content by `file_id`:

```jsonc
{ "type": "document", "source": { "type": "file", "file_id": "file_011C…" },
  "title": "lease.pdf", "citations": { "enabled": true } }
```

Why Files API rather than inline base64: a document stays in context across every turn of a conversation. Base64 re-uploads the entire file on every single request — a 40-page lease resent twenty times is twenty times the upload. Files API uploads once and references cheaply thereafter. Base64 stays as a fallback for small files if the beta is unavailable.

**Under BYOK this has a genuinely good privacy property**: files upload to *the user's own Anthropic account* using *their own key*. We never hold them. That property inverts if the hosted proxy lands (§11), which is decided deliberately there rather than discovered later.

| | Limit |
|---|---|
| File size | 500 MB (Files API) / 32 MB per request (base64) |
| PDF pages | 600 (Opus 5's 1M context; 100 on 200k-context models) |
| Org storage | 100 GB |
| Types | PDF, images (JPEG/PNG/GIF/WebP), plain text (`.txt`, `.md`, `.csv`, source files) |

Client-side validation enforces these *before* upload, with a clear message — not a 413 from the API.

### 3.2 Citations are the ground truth

Setting `citations: {enabled: true}` on document blocks makes the model return its answer split into multiple `text` blocks, where cited blocks carry a `citations` array with:

- `cited_text` — the exact quoted span from the source
- `document_title` / `document_index` — which file
- a location: `page_location` (1-indexed start/end page) for PDFs, `char_location` for plain text

(**Verify at implementation time:** the all-or-none rule for `citations: {enabled}` across document blocks in one request.)

**This is real provenance, not the model's self-report.** A claim backed by a citation can be traced to a page number and an exact quote; a claim without one cannot.

That gives the board an integrity check it otherwise wouldn't have:

> A claim the annotation pass labels **documented** is downgraded to **inferred** unless pass A actually returned a citation covering it.

The model doesn't get to grade its own homework. This is the single most valuable thing file upload buys, and it's worth more than the upload feature itself. The join that computes it is specified in §4.3.

### 3.3 A hard API constraint that shapes the architecture

**Citations are incompatible with `output_config.format` — sending both returns a 400.** (Verified against current API docs at plan time.)

The two-pass split chosen in §4.1 for latency reasons turns out to be *required* for this reason too:

| | Documents | Citations | Structured output |
|---|---|---|---|
| **Pass A** — the answer | ✓ attached | ✓ enabled | ✗ plain prose |
| **Pass B** — the annotation | ✗ not resent | ✗ | ✓ strict JSON schema |

Pass B receives the question, the finished answer text, and *the list of citations pass A produced* — not the documents themselves. It classifies and structures; it does not re-read the sources. This also keeps pass B cheap, since the documents never enter its context.

**Do not "simplify" this to a single call later.** One call cannot have both citations and a JSON schema. This constraint is why the architecture looks the way it does — and it applies equally to the R2 explanation pass whenever an explanation rests on evidence (§9.2).

### 3.4 The evidence rail is the file manager

The mocks already designed this UI — it just needs to be recognised as the upload surface rather than decoration:

- **Rethink 3a's Evidence rail** lists each source with a live claim count: `lease.pdf — 2 claims`, `bank export — 2 claims`, `photos & emails — 1 claim`. Searched pages join the same list, marked as web rather than uploaded.
- **Rethink 1d's context spine** shows what is actually in context and how much: `lease.pdf — full`, `email thread — 6 of 14`, `bank export — summary`, with fill bars.

So: drop a file → it appears in the rail → claims citing it increment its count → clicking a source filters the board to claims resting on it, and clicking a citation opens the quoted page. Files with no claims resting on them show as unused, which is itself useful information. In R1 the cited page renders via PDF.js in the webview; §12 moves heavy parsing to Rust if profiles demand it.

### 3.5 Cost, caching, and being honest about it

Documents dominate input tokens — a 40-page lease is roughly 30k tokens, resent on every turn of the conversation. Under BYOK the user pays for this directly, so the app must be straight with them:

- **Prompt caching is mandatory, not an optimisation.** Documents go in the stable prefix with a cache breakpoint; Opus 5's minimum cacheable prefix is 512 tokens, so any real document caches. Cache reads run ~0.1× input price — a ~90% saving from the second turn onward.
- **Use the 1-hour TTL on the document breakpoint.** The default cache lives 5 minutes, and this app's core loop is *slow reading* — a user who actually reads a long answer before asking the next question routinely blows the 5-minute TTL and pays a full cache re-write. `cache_control: {type: "ephemeral", ttl: "1h"}` costs 2× on the write (vs 1.25× for 5m) and breaks even from the third request — the right trade for a reading-paced app.
- **"Cache-warm on attach" has a concrete mechanism: a `max_tokens: 0` request.** The API runs prefill, writes the cache at the breakpoint, and returns immediately with empty content and zero output tokens billed. Must be non-streaming and carry no `output_config.format` — both fine for the pass-A-shaped prefix.
- **Cache the conversation tail too, not just the documents.** A second breakpoint on the last content block of the newest turn lets each request reuse the entire prior conversation (max 4 breakpoints per request). Caveat: a breakpoint looks back at most 20 content blocks for the previous cache entry — a search-heavy research turn (many `server_tool_use` + result pairs) can exceed that; drop an intermediate breakpoint inside long turns.
- **The document prefix must stay byte-stable.** Interpolating a timestamp, a filename ordering that isn't sorted, or a per-turn session id ahead of the documents silently invalidates the cache on every request and multiplies the user's bill roughly tenfold. This is the highest-consequence caching mistake available in this app.
- **Show the cost before it is spent.** `client.messages.count_tokens` on attach gives an accurate count; render an estimate in the evidence rail. (**Verify at implementation time that `count_tokens` accepts `file_id` document blocks** — the estimate flow depends on it.) Verify with `usage.cache_read_input_tokens` — if that stays zero across turns, a silent invalidator is at work.
- **Keep a ledger of actuals, not just estimates.** Every response's `usage` block (input, output, cache read/write) feeds a running per-conversation cost in the evidence rail, set in IBM Plex Mono like the rest of the status layer. It is the cache-invalidation canary made visible, the trust feature a BYOK app owes its users — and in R4 it becomes the billing meter (§11), so it is load-bearing twice.
- **Web searches bill separately** from tokens (on the order of $10 per 1,000 searches — confirm current pricing at implementation). `max_uses` caps them per request; the default should be modest.

### 3.6 Web search as the second evidence source

The server-side search tool needs no execution loop on our side — declare it and results arrive as content blocks in the same response:

```jsonc
{ "type": "web_search_20260209", "name": "web_search", "max_uses": 5 }
```

`web_search_20260209` is the current variant (Opus 5, Sonnet 5, Opus 4.6+) and has **dynamic filtering built in** — it runs code execution under the hood to filter results before they reach the context window. Consequence: **do not also declare `code_execution` in `tools`.** Two execution environments confuse the model, and this is an easy mistake to make when someone later adds code execution for an unrelated reason.

Optionally pair with `web_fetch_20260209`, which retrieves the full content of URLs *already present in the conversation* — so a user can paste a link and have it read properly rather than searched for. If added, enable its `citations` option so fetched pages feed the same provenance machinery.

**Three sharp edges to plan around:**

1. **`stop_reason: "pause_turn"`.** The server-side tool loop caps at ~10 iterations; a long research turn stops with `pause_turn` rather than finishing. The fix is to re-send the conversation with the assistant's partial turn appended — **not** to append a "Continue." message, which corrupts the transcript. Cap continuations at ~5 so a pathological turn can't loop forever. This must be in the streaming loop from the start; retrofitting it means every long research answer silently truncates.
2. **Server-tool errors return HTTP 200, not exceptions.** A failed search arrives as a `web_search_tool_result` block whose `content` is an *error object* rather than the usual *list* of results. Code that indexes `content[0]` will break on the error path. Branch on shape before indexing.
3. **Search results are a second citation shape.** Document citations carry `page_location` / `char_location`; web results carry URLs. The anchoring layer (§4.3) handles both, and the board shows them differently — a page reference and a link are not the same kind of evidence, and shouldn't look identical. **Verify the exact web-result citation block shape against current API docs at implementation time**, including exactly which result blocks (and any encrypted content they carry) must be echoed back in multi-turn history — getting the echo wrong 400s or silently degrades search-turn conversations.

**Two things this unlocks beyond coverage:**

- **The evidence rail becomes mixed-source.** Uploaded files and searched pages sit in the same list with the same claim counts, so "this answer rests on your lease and two statutes I looked up" is legible at a glance. Rethink 3a's rail already has the right shape for this.
- **The thinking state finally has something to do.** The Aura's thinking wash and the arpeggio were designed for a wait that a plain completion doesn't really have. A multi-search research turn makes that wait real, and the interface is already built to make it pleasant rather than dead air.

Defaults: search on, `max_uses: 5`, `user_location` **not** sent (it sharpens results but leaks location — make it opt-in). `allowed_domains` / `blocked_domains` exist and are the hook for a "only search these sources" mode — planned as part of R3's trust controls (§10.4), not R1.

### 3.7 File lifecycle and deletion

Files persist in the user's Anthropic account until explicitly deleted, and consume their storage quota. **Deleting a conversation deletes the files it uploaded.**

- **Ref-counted.** The same file attached to two conversations is deleted only when the last conversation referencing it goes. A local `file_id → [conversation_ids]` index tracks this.
- **Confirmed, never silent.** The delete dialog names what goes: *"Also removes 3 uploaded files from your Anthropic account."* These are the user's own documents in their own account — destroying them without saying so is not acceptable, even as a tidy-up.
- **Failure never blocks.** A failed `files.delete` (offline, already gone, rate-limited) is queued for retry; the conversation still deletes. A tombstone list is retried on next launch.
- **Orphan reconciliation, carefully.** Files can strand — app closed mid-delete, or a crash. On launch, compare `files.list()` against the local index.

  **The dangerous version of this is auto-deleting anything not in the local index.** The same API key is shared across the web build, the macOS app, and the Windows app, each with its own local store — so "unknown to me" frequently means "belongs to another device," not "orphaned." Auto-deleting those would destroy files from a conversation that is alive and well somewhere else.

  So: auto-delete only files this client uploaded and still tracks. Anything unrecognised is surfaced in settings as a reviewable list the user can clear manually, never touched automatically. Conservative by default, because the failure mode is unrecoverable data loss in someone's own account. R4's sync (§11) is what finally lets this stop being conservative.

---

## 4. The hard part: the claim contract

**The engineering core of this app is a structured-output contract, not CSS.** The claim board, the provenance underlines, the R2 walkthroughs (§9), and the R3 knowledge layer (§10) all need the model to emit parseable structure. `design.md`'s third feature says this outright — "syntax that we can parse to create our own unique displays." Everything else in R1 is comparatively routine, and the contract machinery built here is reused by every later release.

### 4.1 Why two passes, not one

| Approach | Time to first text | Risk |
|---|---|---|
| Single call, structured output only | Bad — nothing renders until JSON streams | Total failure if schema breaks |
| Single call, prose + trailing JSON | Good | Fragile — one malformed block loses the structure |
| **Two calls: stream prose, then annotate** | **Best — prose is a normal stream** | Structure failure degrades to plain chat |

**Chosen: two passes** — and per §3.3 this is not merely preferable but required, since citations and structured output cannot coexist in one call.

1. **Pass A — the answer.** Ordinary streaming call (`client.messages.stream`) with the uploaded documents attached and citations enabled, adaptive thinking, `effort` tuned per §7. Renders token-by-token exactly as a normal chat. Aura runs listening → thinking → settled.
2. **Pass B — the annotation.** A second call receives *the question, the finished answer text, and pass A's citations* — not the documents — and returns claims under a strict `output_config.format` JSON schema. Underlines and the board paint in as the JSON streams.

**When pass B runs is a setting, and the default is on-demand.** Under BYOK, annotating every answer doubles the per-answer call count for a view many answers never open. Default: pass B fires on first BOARD toggle (or first underline hover), with a quiet "x-ray available" affordance on settled answers. An `auto` mode annotates every answer a beat after it settles, for people who live in BOARD view — and it is the demo default in fixture mode, where the wow matters and the tokens are free. Either way: the user sees a fast, normal chat first, and if pass B fails they still have a fast, normal chat.

### 4.2 Schema (v1 of the contract)

```jsonc
{
  "claims": [{
    "id": "c1",
    "text": "verbatim span copied from the answer",
    "status": "documented" | "inferred" | "speculative",
    // Enum, not a 0–1 float: structured outputs reject numeric range
    // constraints (minimum/maximum), so a float range is unenforceable —
    // and buckets render better on the board anyway.
    "confidence": "high" | "medium" | "low",
    "basis": "one line: where this comes from",
    "sources": ["lease.pdf p.4"],
    "rests_on": ["c3", "c7"],   // other claim ids
    "breaks_if": "one line: what would falsify this"
  }],
  // Added client-side, not by the model: the pass-A citations covering this
  // claim. Empty ⇒ "documented" is downgraded to "inferred" (§3.2, §4.3).
  // "citation_backing": [{ "document_title", "page", "cited_text" }]
  "unresolved": [{ "question": "…", "why_it_matters": "…" }]
}
```

`rests_on` is what powers the "rests on 3 claims" panel in the sentence inspector — it gives real dependency structure without the recompute engine that full propagation needs. It is the exact seam R3's propagation (§10.1) is built on.

**`unresolved` questions render clickable.** Clicking one prefills it as the next message. Near-zero engineering, and it turns the board from a read-only display into the conversation's steering wheel — the cheapest "wow" in the plan.

The schema prompt also instructs: claim spans must not overlap. Overlaps that slip through anyway are merged client-side (keep the larger span, union the metadata) so READ-view underlines stay unambiguous.

### 4.3 Anchoring claims to rendered text — and the citation join

Models are unreliable at character offsets, so **the schema asks for verbatim spans and the client does the matching**:

1. Normalise both sides (collapse whitespace, unify quotes/dashes) — **producing an offset map back to original positions, not just a normalised string**. The map is load-bearing: step 4's join is impossible without it.
2. Exact substring match against the rendered answer.
3. On miss, fall back to a token-overlap fuzzy match above a similarity threshold.
4. **The citation→claim join.** Pass A returns the answer as multiple text blocks; record each block's character range within the concatenated answer and which blocks carry citations. A claim is citation-backed iff its anchored span (mapped back through the offset map to original coordinates) overlaps a cited block's range. Attach those citations as `citation_backing`; a claim labelled `documented` with empty backing is downgraded to `inferred` (§3.2).
5. On anchor miss, keep the claim in the BOARD view but draw no underline in READ view.

A claim that can't be anchored degrades to "listed but not highlighted" — never to a crash or a mis-highlighted sentence. This join is roughly a day of fiddly offset arithmetic; it is budgeted explicitly in phase 4 rather than hiding inside "span anchoring".

### 4.4 Graceful degradation ladder

| Failure | Behaviour |
|---|---|
| Pass B truncated (`stop_reason: max_tokens`) or refused (`refusal`) | These, not malformed JSON, are the realistic failures — `output_config.format` constrains decoding, so the model *can't* emit schema-invalid output. Generous streamed `max_tokens`, one retry, then board toggle disabled with a quiet inline note. Chat unaffected |
| Pass A hits `max_tokens` mid-answer | Present the partial with a "truncated" marker and a continue affordance; run pass B only on completed answers |
| Some spans unanchorable | Those claims appear in BOARD only |
| Pass B network error | Silent; toggle shows "unavailable", retry on click |
| User has no key | Fixture mode — the interface fully demoable |
| File upload fails or exceeds limits | Caught client-side before upload; clear message naming the limit. Conversation continues without it |
| Files API beta unavailable | Fall back to inline base64 for files under 32 MB; warn that large files will be slower per turn |
| Model returns no citations despite documents | All claims fall back to "inferred". Honest, and visibly different from a cited answer |
| Web search returns an error block | Rendered as "search unavailable" in the evidence rail; the answer still completes from what it has |
| `stop_reason: "pause_turn"` mid-research | Auto-continue up to 5 times, then present the partial answer with a "research incomplete" marker rather than pretending it finished |
| File delete fails | Queued and retried on next launch; conversation deletion is never blocked |

Every one of these leaves a working chat app. That is the design constraint, and it extends unchanged to the R2 explanation contract (§9) and R3 recompute passes (§10): structure failure always degrades to prose.

### 4.5 Seams designed now for later releases

Three cheap decisions in R1 that make R3 possible without a rewrite:

- **Stable claim identity.** A claim's durable id is a content hash of (normalised claim text + producing answer id), not the model's `"c1"`. The model's ids are request-scoped wiring for `rests_on`; the hash is what the claim pool (§10.2) dedupes and the propagation engine (§10.1) keys on.
- **The claim graph is persisted, not just rendered.** Claims and their `rests_on` edges go into the local store (§2.5) from phase 4 — R1 only ever reads one answer's subgraph, but the rows are already the right shape.
- **The contract carries a version field.** `"contract_version": 1` on every stored ClaimSet, so R3 can migrate or re-annotate old answers deliberately instead of guessing.

---

## 5. Rebuilding the Aura for 60fps

The mock's technique is the single biggest threat to "buttery smooth" and needs replacing, not porting.

### 5.1 What the mock does, and why it will jank

From `Chat Window Concepts.dc.html`:

- Six circles, 260–480px, each with `filter: blur(58–92px)` — very large blur radii on large elements, meaning large intermediate textures and a separable gaussian on every frame they move.
- `mix-blend-mode: multiply` / `screen` on each — forces backdrop readback and kills compositor fast paths.
- CSS keyframes translating and scaling all six continuously.
- **A `requestAnimationFrame` loop writing `filter: hue-rotate(…) saturate(…)` and `transform: scale(…)` to a wrapping element every single frame** — this invalidates the filter result cache each frame and is the worst offender in the file.
- The same loop writes `opacity` + `transform` to up to 21 elements per frame (7 bands × 3 ref arrays).

On an M-series Mac at 720p this is fine. At 1440p on integrated graphics it will not hold 60fps.

### 5.2 The replacement

**Baseline path — zero JS per frame (used whenever sound is off):**

- Three pre-composed layers (calm / thinking / warm), each **one** element with a `radial-gradient` background and a **small** blur (≤24px, applied to an already-soft gradient rather than a hard-edged circle).
- Drift comes from `transform: translate3d()` + `scale()` keyframes only.
- State changes are `opacity` crossfades between the three layers.
- `will-change: transform, opacity` and `contain: paint` on the container.
- **No `filter` is ever mutated after first paint. No blend modes on animated elements** — the palette is chosen so plain alpha compositing reads the same.

**Reactive path — one canvas (used when sound is on):**

- A single `<canvas>` at **240×160 device pixels**, CSS-scaled to fill. The browser's bilinear upscale *is* the blur — a 240×160 field stretched to 1440p is smooth by construction, with no gaussian pass at all.
- Per frame: 4–6 `createRadialGradient` fills. ~38k pixels touched. Effectively free.
- Audio level maps to gradient radius and alpha, not to any CSS `filter`.

**Rules that apply to both:**

- Animate **only** `transform`, `opacity`, and CSS custom properties. Never `filter`, `width`, `top`, `box-shadow`.
- The analyser loop writes **one** CSS variable on the root (`--level`), not per-element styles. Spectral centroid is computed every third frame, not every frame.
- `prefers-reduced-motion: reduce` → drift frozen, colour retained, crossfades capped at 200ms.

### 5.3 Other performance work

- **Streaming text**: tokens buffer and flush once per rAF into a text node directly. No React re-render per token. The annotated version swaps in once, after pass B.
- **Transcript**: `content-visibility: auto` on completed turns; virtualise past ~60 turns.
- **Fonts**: `font-display: swap`, subset Newsreader and IBM Plex Mono, self-hosted (the mocks pull from Google Fonts — a render-blocking third-party request that also breaks the Tauri offline case).
- **Bundle**: code-split the BOARD view; it is not needed for first paint. Same for the R2 walkthrough player and R3 matrix when they land.

### 5.4 Performance budget

| Metric | Target |
|---|---|
| Sustained frame rate | 60fps on an M1 MacBook Air **and** a 2019 Intel-iGPU laptop at 1440p |
| Main-thread work per frame | ≤8ms (half the budget, leaving headroom) |
| INP | <200ms |
| LCP | <1.5s on simulated 4G |
| JS bundle | ≤150KB gzipped, first load |
| Layout/paint per animation frame | Zero — compositor only |

These get a `perf/` harness with a scripted scenario and a CI-checkable trace, added in phase 1 rather than bolted on at the end. Every later release's surfaces (walkthrough player, matrix) are added to the same harness before they ship.

---

## 6. Sound

The mock's engine is real and worth keeping: pentatonic strikes with four sine partials and per-partial decay envelopes, per-state chord voicings (Am7 open / Dsus unresolved / Cadd9 resolved), an arpeggio while thinking, a held four-oscillator drone through a lowpass, and an AnalyserNode feeding the visual field.

**Constraints:**

- **Web Audio cannot start before a user gesture.** "On by default after first interaction" means: the AudioContext is created and resumed on the first send, not on page load. Until then the visuals carry state alone — which they must be able to do regardless.
- Mute state persists in `localStorage`, and the toggle stays visible at all times (someone opening this in a meeting needs it in one click).
- The whole audio module lazy-loads on first gesture — it should not be in the first-paint bundle.

**Trim from the mock for R1:** the multi-band pitch→colour mapping (7 tracked bands, 21 DOM writes/frame) collapses to a single level + centroid feeding two CSS variables. The perceptual result is nearly identical at a fraction of the cost.

**R2 extends the vocabulary, gently:** walkthrough steps get a per-step voicing (a small upward figure on advance, resolution on the final step) drawn from the same pentatonic engine — new notes, no new machinery. Designed in the R2 spike, not improvised in code.

---

## 7. Prompting and model configuration

- **Pass A**: `claude-opus-5`, adaptive thinking (on by default), `effort` swept across `medium` / `high` / `xhigh` on real prompts before picking a default. Streaming is required.
- **Pass B** (and the R2 explain / R3 recompute passes, which share this profile): strict `output_config.format` JSON schema, low effort — mechanical extraction over text that already exists. Leave thinking on adaptive at low effort rather than disabling it.
- **Prompt-cache the system prompt.** Opus 5's minimum cacheable prefix is 512 tokens. Keep the system prompt byte-stable and put anything volatile (timestamps, session ids) after the last cache breakpoint. Interpolating a timestamp into the system prompt would silently invalidate the cache on every single request.
- `thinking.display` defaults to `"omitted"`. Set `"summarized"` **only if** we choose to surface reasoning in the UI. We currently don't — the claim x-ray is the reasoning surface, and it is better than a raw trace.
- Handle `stop_reason: "refusal"` before reading `content`. Opus 5 ships elevated safety classifiers and returns HTTP 200 on a decline; indexing `content[0]` unconditionally will break.
- **Pass A carries the web search tool and handles `pause_turn`** — see §3.6. The continuation loop belongs in the streaming layer from phase 0, even before search ships, because retrofitting it means long research answers truncate silently.
- **Pass A opts into server-side refusal fallbacks** — `fallbacks: "default"` with the `server-side-fallback-2026-07-01` beta header. Fallbacks are opt-in: without them a flagged request simply stops with nothing on screen. With them, a policy decline is re-served by the recommended fallback model inside the same call, routed by refusal category. Cheap insurance against a benign-but-flagged question dead-ending on the user; drop it if you'd rather surface refusals directly.
- **Schema compilation is a one-time cost.** A new `output_config.format` schema pays a compile on first use, then caches for 24 hours — don't misattribute the first pass-B latency of a session to the model.

---

## 8. Reach and accessibility

The Aura design has one structural accessibility risk: **colour as the primary status channel**. The mock already mitigates this by pairing every state with a lowercase word (`listening` / `thinking` / `settled`) — that word is load-bearing, not decoration, and stays.

- Claim status is never colour-only either: documented / inferred / speculative each carry a text label in BOARD view and a distinct underline style (solid / dashed / dotted) in READ view — three *distinct* styles, or documented vs inferred collapses back to colour-only.
- Streaming answers announce through an `aria-live="polite"` region, throttled so a screen reader isn't read every token.
- Contrast checked against WCAG AA on the warm ground — the mock's `#96907F` placeholder text on `#F3F1EC` will need darkening.
- Full keyboard path: send, toggle READ/BOARD, step through claims, mute. R2 adds: step through walkthrough. R3 adds: navigate the matrix.
- `prefers-reduced-motion` and `prefers-reduced-transparency` both honoured.

**Responsive breakpoints** (desktop-first, mobile readable):

| Width | Layout |
|---|---|
| ≥1280px | Full: reading column + claim spine |
| 1024–1280px | Spine narrows; board keeps 3 columns |
| 768–1024px | Spine becomes a slide-over sheet; board goes 2-column |
| <768px | READ only by default; BOARD is a full-screen sheet; aura simplifies to two layers |

---

## 9. Release 2 — Better explaining (walkthroughs)

`design.md` feature 3: the LLM emits "atomized pieces of information that combine to create an explanation of a complex concept in a walkthrough." This is the claim contract's machinery pointed at teaching instead of auditing.

### 9.1 Design exploration first — a real spike, with exit criteria

More walkthrough-format concepts before any code. At least three distinct directions get mocked at the same fidelity as the Rethink series:

- **The stepper** — one atom on screen at a time, advance on keypress, prior atoms compress into a breadcrumb spine (the claim spine's sibling).
- **The build-up** — atoms accumulate on a single canvas, each new one visually attaching to what it `builds_on`, so the finished explanation *is* its own dependency diagram.
- **Progressive prose** — the answer renders as normal Newsreader prose, but sentences arrive in dependency order with the rest greyed back, closer to READ view than to slides.

Exit criteria for the spike, committed now so it can't drift: pick the direction that (a) survives a 20-atom explanation without scrolling hell, (b) degrades to readable prose when the schema fails, and (c) needs no new Aura machinery. One week, timeboxed, ends in a decision memo.

### 9.2 The explanation contract

A second schema through the same pipeline as §4 — streamed structured output, client-side anchoring, degradation to prose:

```jsonc
{
  "contract_version": 1,
  "steps": [{
    "id": "s1",
    "kind": "concept" | "example" | "contrast" | "check",
    "text": "one atomized piece, self-contained prose",
    "builds_on": ["s0"],        // step ids — same graph shape as rests_on
    "claim_refs": ["<claim hash>"]  // optional links into the answer's claims
  }],
  "summary": "one-paragraph version for the degradation path"
}
```

- **`builds_on` is deliberately the same shape as `rests_on`** — one graph renderer serves the board and the walkthrough.
- **`kind: "check"`** is a comprehension question, not content — rendered as a pause point the user can answer or skip. Answering wrong offers to expand the step it checks. This is the feature's teeth; without it a walkthrough is just a slideshow.
- **Evidence-backed explanations go two-pass, exactly like §4.1** — the §3.3 constraint applies unchanged. But an explanation with *no* attached evidence needs no citations, so it can be a **single** structured call: stream the steps directly, skip the prose pass. The transport's `explain()` covers both.
- Degradation: schema failure or truncation renders `summary` (or plain prose from a retry without the schema). Same ladder, same constraint — always a working chat app.

### 9.3 The walkthrough player

- A third mode alongside READ/BOARD: **WALK**. Enters from an affordance that appears when the answer is explanatory (pass B can flag it: an `is_explanatory` boolean is a one-field schema addition) or on explicit request ("walk me through this").
- Keyboard-first: advance/back/expand-step/exit. Steps announce via the existing `aria-live` region.
- Aura: the thinking wash maps to "step assembling"; the per-step sound figures come from the §6 vocabulary designed in the spike.
- Code-split like BOARD; not in first paint.

### 9.4 What R2 deliberately does not do

No lesson persistence, no spaced repetition, no multi-session curricula. A walkthrough is an ephemeral rendering of one answer. If `check` steps prove sticky, a "revisit what you got wrong" feature becomes an R3+ candidate — the claim pool is the natural home for it.

---

## 10. Release 3 — The knowledge layer

R1 x-rays one answer. R3 makes claims durable, correctable, and reusable across the whole workspace. This is Rethink 3a (propagation) and 3c (shared pool + matrix), buildable now because §4.5's seams exist.

### 10.1 Correction propagation

The user can tell the app a claim is wrong — and the app owes them an honest account of what that breaks.

- **The interaction.** In BOARD or the sentence inspector: *mark wrong* (with an optional one-line correction) or *mark confirmed*. Both persist to the claim pool with provenance ("corrected by you, 3 Sep").
- **The graph does the first half free.** `rests_on` edges already exist. Marking c3 wrong immediately marks every transitive dependent **stale** — a visual state (dimmed, dashed border), distinct from *wrong*, because staleness is a question, not a verdict.
- **The recompute pass does the second half.** An explicit user action ("re-evaluate 4 stale claims") fires one structured call per affected answer: input is the original question + answer, the corrected claim(s), and the stale subgraph; output is the same claim schema plus a per-claim `revision`: `stands` | `weakened` | `falls` | `replaced_by`, with one line of reasoning. Only the affected subgraph is sent — never the whole pool.
- **Answers get a diff view, not silent rewrites.** If claims fall, the original answer text is *annotated* ("this sentence rested on a corrected claim"), never regenerated behind the user's back. Regeneration is offered, as a normal new turn.
- **Cost honesty continues.** The recompute button shows its token estimate before firing, like everything else (§3.5).

### 10.2 The shared claim pool

- **Claims outlive their conversation.** Every ClaimSet's claims (keyed by the §4.5 content hash) land in a workspace-level pool table with provenance: producing answer, conversation, date, sources, corrections.
- **Dedupe conservatively.** Exact-hash matches merge automatically (provenance accumulates). *Similar* claims — same assertion, different wording — are only ever **suggested** as merges, side by side, never auto-merged. A wrong merge silently corrupts every conversation that touches the claim; a missed merge costs a duplicate row. Asymmetric, so err cold. (Similarity search is where §12's local embeddings become load-bearing.)
- **The payoff is cross-conversation propagation.** Correct a claim once and every conversation resting on it shows the staleness — the moment the app stops being a chat log and starts being a knowledge tool.
- **Pool UI.** A workspace view: claims filterable by source, status, correction state; each row links back to every answer that used it. The evidence rail's claim counts (§3.4) become pool-backed, so "lease.pdf — 14 claims across 3 conversations" is the same component, deeper data.
- **Scope: per-workspace, local.** No sharing between people in R3; that is an R4+ question and a large one (trust, authorship, merge conflicts between *people*).

### 10.3 The multi-question matrix

Rethink 3c's second half: several questions asked over the same evidence, displayed as a matrix — questions × sources (cells: the claims that question drew from that source), or questions × claims.

- **Filling the matrix is embarrassingly parallel** and not latency-sensitive beyond the first question. Interactive fills stream normally; a bulk fill ("run these 6 questions against these 4 documents") is a candidate for the **Batches API at 50% token cost** — worth it under BYOK. Verify tool/citation support on Batches at implementation; if search isn't supported there, batch fills run documents-only and say so.
- **The matrix reads the pool, not raw answers** — a cell is a set of pool claims, so corrections propagate into the matrix for free, and two questions that surfaced the same claim visibly share it.
- **Prompt caching across the fill**: every question shares the document prefix, so fills after the first read cache at ~0.1×. Fire one, await first token, then fan out (cache entries only become readable once the first response starts streaming).

### 10.4 Trust controls

`allowed_domains` / `blocked_domains` land here as a **"only search these sources" mode** — per-conversation, visible in the evidence rail ("web: restricted to 3 domains"). This is what makes the board's "documented" label defensible for legal, medical, or internal-docs work, and it's the natural companion to a pool the user is starting to rely on.

---

## 11. Release 4 — Hosted proxy, accounts, sync

BYOK caps reach; this release removes the cap without abandoning the property that made BYOK good. The transport interface (§2.3) means none of this touches UI code.

### 11.1 The proxy

- **Thin, streaming-first.** Auth in, SSE passthrough out; the proxy holds the org key, injects it, and forwards the stream untouched. No prompt rewriting, no middleware cleverness — the client remains the source of truth for request shapes, so BYOK and hosted stay byte-compatible.
- **Per-user rate limits and hard spend caps.** The R1 cost ledger (§3.5) is already the meter; the proxy enforces caps server-side and the client renders the same ledger against a quota instead of a wallet.
- **Web search and Files pass through** with per-user attribution. `max_uses` gets a server-side ceiling regardless of client settings.

### 11.2 The file-privacy decision — made here, deliberately

Under BYOK, files live in *the user's own* Anthropic account; we never hold them. Hosted inverts that: files uploaded through the proxy land in **our** org's Anthropic storage, attributed to users by our metadata. That makes us a data controller. Before any hosted build:

- **Retention policy published first**: files deleted from Anthropic storage when the conversation is deleted (same ref-counting as §3.7, now server-side and authoritative), plus a hard retention ceiling.
- **We store metadata, never content**: the proxy streams uploads through; file bytes are never written to our disks.
- **BYOK remains the privacy tier, permanently and visibly** — hosted is the convenience tier, and the settings screen says exactly what differs.

This resolves the old open question 3: the answer is (a) proxy-streams-through with published retention, with BYOK kept as the escape hatch.

### 11.3 Accounts and sync

- Auth: passkeys first, email fallback. No passwords.
- Sync is the §2.5 schema — conversations, claim pool, file index — with last-write-wins per row and the claim pool's provenance making conflicts rare and visible.
- **Sync retires the conservative orphan sweep** (§3.7): a synced file index is authoritative across devices, so "unknown to every device" finally does mean orphaned. This resolves the old open question 2: local-only until R4, synced after.

### 11.4 Billing

Metered against the ledger (list-priced tokens + searches + storage), with the free tier sized so the demo-to-habit path doesn't hit a wall mid-first-week. Details deferred to R4 planning proper; the only decision needed *now* is already made — the ledger records actuals from day one, so there will be real usage distributions to price against.

---

## 12. Local intelligence (Rust, behind the boundary)

Two genuinely CPU-bound jobs, both behind the Tauri-command / WASM boundary designed in §2.1. Neither ships until profiling or a feature demands it.

- **Document parsing.** R1 renders cited PDF pages with PDF.js, which is fine to ~hundreds of pages. If profiles show big-document jank — or R3's pool wants full-text extraction of every upload for local search — parsing moves to Rust (`pdfium-render` or `lopdf` + text extraction) as a Tauri command, WASM fallback on the web.
- **Embedding search.** Anthropic has no embeddings endpoint, so similarity is local by necessity: a small embedding model (ONNX/candle, quantised) over pool claims and document chunks. Powers §10.2's merge suggestions and "which of my documents bears on this question." Runs native under Tauri; on the web, either the WASM build (slower, acceptable for pool sizes under ~10k claims) or degrade to lexical search honestly.

Trigger, not schedule: build each the release it blocks, not before.

---

## 13. Phases

### R1 — Reader (committed estimates)

| # | Phase | Est. | Delivers |
|---|---|---|---|
| 0 | Shell + transport | 1 wk | Vite/TS/React skeleton, transport adapter, BYOK key entry + storage, streaming chat, `pause_turn` loop, **fixture mode + record mode** |
| 1 | Aura system | 1–2 wk | Design tokens, three-state machine, CSS-layer aura, perf harness + budget enforcement. **Start signing-cert + notarization enrollment now** — Apple and Windows cert procurement is calendar time phase 6 cannot compress |
| 2 | Sound | 1 wk | Web Audio engine, gesture unlock, mute persistence, analyser → CSS vars, reduced-motion + a11y pass |
| 3 | Evidence + citations | 2 wk | Drag-drop upload, Files API transport, **web search + `pause_turn` continuation**, mixed-source evidence rail, citation rendering + page jump + link-out, prompt caching (1h TTL, prewarm, tail breakpoint), token/cost estimate + **actuals ledger**, **ref-counted file deletion + orphan reconciliation** |
| 4 | Claim contract | 2 wk | Schema, annotation pass (on-demand default), streaming JSON parse, span anchoring + offset map, **citation→claim join + downgrade rule**, persisted claim rows + hashes (§4.5), degradation ladder, READ underlines + sentence inspector |
| 5 | BOARD view | 1 wk | Documented / inferred / unresolved columns, READ↔BOARD toggle, source filtering, **clickable unresolved**, export prose + export board |
| 6 | Desktop | 0.5 wk | Tauri wrap, keychain key storage, native HTTP transport, Windows + macOS builds, signing/notarization (certs already in hand from phase 1) |
| 7 | Responsive | 1 wk | Breakpoints down to 390px, sheet patterns, touch targets |

Phases 0–2 need no structured output from the model at all, which is why they come first: they de-risk the visual and audio work independently of the schema work. **Phase 3 sits before the claim contract deliberately** — it ships something useful on its own (chatting with your documents, with real citations), and phase 4 then lands on a codebase where "documented" already has evidence behind it.

**R1 gate → R2:** BOARD engagement — do people toggle in, and return?

### R2 — Teacher (directional estimates)

| # | Phase | Est. | Delivers |
|---|---|---|---|
| 8 | Explaining spike | 1 wk | Three walkthrough concepts at mock fidelity, spike exit criteria applied, decision memo, sound vocabulary sketches |
| 9 | Explanation contract + WALK | 2–3 wk | `explain()` transport, step schema, single-call path (no evidence) + two-pass path (evidence), walkthrough player, `check` steps, degradation to prose, perf-harness scenarios |

**R2 gate → R3:** the contract machinery generalised cleanly (two schemas, one pipeline) and walkthroughs get repeat use.

### R3 — Knowledge (directional estimates)

| # | Phase | Est. | Delivers |
|---|---|---|---|
| 10 | Claim pool | 1.5 wk | Pool tables + provenance, exact-hash merge, pool UI, evidence-rail counts go pool-backed |
| 11 | Correction propagation | 2 wk | Mark wrong/confirmed, staleness cascade, recompute pass + `revision` field, answer diff view, cost-estimated recompute button |
| 12 | Matrix + trust controls | 1.5 wk | Question matrix, batch fills (Batches API where supported), cache-aware fan-out, `allowed_domains` restricted-search mode |
| 12b | Local intelligence (as pulled) | — | Embedding search when merge-suggestion quality demands it (§12) |

**R3 gate → R4:** retention worth hosting — people keeping pools alive across weeks.

### R4 — Everyone (planned, not estimated)

| # | Phase | Delivers |
|---|---|---|
| 13 | Proxy + policy | Streaming proxy, auth, rate limits + spend caps, **retention policy published before launch**, server-side file ref-counting |
| 14 | Accounts + sync | Passkey auth, schema sync, orphan sweep retired, cross-device pool |
| 15 | Billing | Metered tiers against the ledger |

---

## 14. Risks

| Risk | Severity | Mitigation |
|---|---|---|
| **BYOK caps reach.** Most people don't have an Anthropic key. "Available to as many users as possible" and "user brings their own key" genuinely pull against each other | High | Fixture mode makes the app fully demoable with no key; hosted proxy (R4) is designed for from day one behind the transport adapter |
| **The full plan tempts building R3 before R1 proves out.** A knowledge layer on top of a reader nobody uses is a monument | High | Release gates are explicit and behavioural (BOARD engagement, walkthrough reuse, pool retention). R2+ estimates are directional and re-planned at each gate |
| Model doesn't comply with the claim schema on long or unusual answers | High | Strict `output_config.format` (constrained decoding); realistic failures are truncation/refusal, handled per §4.4. Never blocks the answer |
| **Document token cost surprises the user on their own key.** A 40-page lease resent every turn is real money | High | Prompt caching from day one (1h TTL, prewarm, tail breakpoint), byte-stable document prefix, token estimate on attach, actuals ledger, `cache_read_input_tokens` monitored to catch silent invalidation |
| Someone later "simplifies" the two passes into one, breaking citations | Medium | Documented as a hard API constraint in §3.3 — citations and `output_config.format` are mutually exclusive and return a 400 (verified against current docs) |
| Large PDFs make the first (uncached) turn slow | Medium | Upload and cache-warm on attach (`max_tokens: 0` prewarm, §3.5) rather than on first send, so the wait lands where the user expects it |
| **Orphan sweep deletes another device's files.** One key, three clients, three local stores — "unknown to me" usually means "belongs to another install" | High | Auto-delete only files this client uploaded and tracks; unrecognised files listed for manual review (§3.7). Structurally fixed by R4 sync |
| `pause_turn` unhandled → long research answers truncate with no error | Medium | Continuation loop lands in phase 0's streaming layer, before search ships |
| **Wrong claim-pool merge corrupts every conversation touching the claim** | High | Exact-hash merges only; similarity merges are suggested, never automatic; provenance always visible (§10.2) |
| **Propagation recompute costs explode on deep graphs** | Medium | Subgraph-only recompute, explicit user trigger, token estimate shown before firing (§10.1) |
| **Hosted proxy makes us a data controller before we're ready** | High | Retention policy is a phase-13 *entry* criterion, not an afterthought; proxy streams file bytes through, never stores them; BYOK stays as the privacy tier (§11.2) |
| Walkthrough schema fails on genuinely creative explanations | Medium | `summary` field + retry-without-schema degradation; the spike's exit criterion (b) requires graceful prose fallback (§9.2) |
| Someone adds `code_execution` alongside `web_search_20260209`, which already runs it internally | Low | Called out in §3.6; the two execution environments confuse the model |
| Web search makes answers slower and less deterministic | Low | Genuinely fine here — the Aura's thinking state and arpeggio were designed for exactly this wait |
| Verbatim spans don't anchor to rendered text | Medium | Normalise (with offset map) → exact → fuzzy → list-without-underline. Degradation is visible but harmless |
| Aura still janks on low-end hardware despite the rebuild | Medium | Perf budget enforced from phase 1, not audited at the end; canvas path is already the cheap one; auto-downgrade to two static layers if frame time exceeds budget |
| Annotation pass doubles per-answer latency-to-full-experience | Low | Prose is already on screen; annotation is on-demand by default and additive when auto. Optionally a faster model for pass B |
| Sound surprises someone in a shared space | Low | Gesture-gated by the browser anyway; persistent visible mute; state remembered |
| Tauri webview differences (WKWebView vs WebView2 vs Chrome) | Low | Test the aura on all three early — phase 1, not phase 6 |
| Signing/notarization stalls the desktop release | Low | Cert + notarization enrollment starts in phase 1 (§13); phase 6 assumes certs in hand |

---

## 15. Open questions

1. **Does the annotation pass use a cheaper model?** A cost decision, defaulting to Opus 5 until decided; the setting also governs the R2/R3 passes (§2.4).
2. **Walkthrough trigger UX** — model-flagged (`is_explanatory`), explicit request only, or both? Decided in the R2 spike (§9.1/§9.3).
3. **Claim-pool scope beyond one person.** R3 is deliberately single-user-per-workspace. Shared pools between people raise authorship, trust, and human merge-conflict questions big enough to be their own release — decide *whether*, not just how, at the R3 gate.
4. **R4 billing shape** — subscription vs metered vs hybrid. The ledger's real usage distributions (collected from R1 onward) are the input; decision belongs at phase 15, not before.
5. **Implementation-time verifications carried in-line**: `count_tokens` with `file_id` blocks (§3.5), citations all-or-none rule (§3.2), web-result citation block shape and multi-turn echo requirements (§3.6), browser CORS header behaviour (§2.3), Batches API tool/citation support (§10.3).

Resolved since the v1 plan: conversation persistence (local until R4, synced after — §11.3), hosted file privacy (stream-through proxy + published retention, BYOK kept as the privacy tier — §11.2), search scoping (R3 trust controls — §10.4).
