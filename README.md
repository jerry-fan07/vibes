# Vibes — R1 "Reader"

A reader for LLM answers: a beautiful, quiet chat surface (the **Aura**) that
can x-ray any answer into its claims — **documented / inferred / speculative**
— with real provenance behind "documented": citations into your uploaded
documents and searched web pages, not the model's self-report.

This is release 1 of the plan in [`plan.md`](./plan.md) (design in
[`design.md`](./design.md)).

## Run it

```sh
npm install
npm run dev        # http://localhost:5173
```

Two ways in:

- **BYOK** — paste your Anthropic API key. It stays in this browser
  (localStorage) and is sent only to `api.anthropic.com`. The production
  build ships a strict CSP for exactly this reason.
- **"explore without a key"** — fixture mode: canned transcripts with real
  token pacing (including a long multi-search research turn). The full
  interface works, with auto-annotation on, at zero cost.

Fixture prompts to try: anything mentioning *rent/lease/landlord* (the
flagship lease demo), *EU AI Act* (web-search research turn), or
*"why do we say o'clock"* (quick answer). Unmatched prompts fall back to the
lease demo.

```sh
npm test           # vitest — claim machinery + fixture integrity
npm run typecheck
npm run build      # tsc + vite; CSP injected into dist/index.html
```

## What's here (R1 scope)

| Area | Where |
|---|---|
| Transport adapter (`stream`/`annotate`/`upload`/`countTokens`/…) | `src/transport/types.ts` |
| BYOK transport — citations, web search, `pause_turn` loop, prompt caching (1h doc TTL + tail breakpoint), `max_tokens:0` prewarm, refusal fallbacks | `src/transport/browserByok.ts` |
| Fixture player + Record wrapper (capture real streams to fixtures — `localStorage.setItem("vibes:record","1")`) | `src/transport/fixture.ts`, `record.ts` |
| Claim contract v1 (schema + prompts) | `src/claims/schema.ts` |
| Anchoring (normalise w/ offset map → exact → fuzzy), overlap merge, **citation→claim join + downgrade rule**, stable hashes | `src/claims/*` (tested) |
| Streaming JSON claim parser (board paints in live) | `src/claims/streamParser.ts` |
| Aura (baseline CSS layers + reactive 240×160 canvas) | `src/aura/`, `src/styles/aura.css` |
| Sound (pentatonic strikes, state voicings, thinking arpeggio, drone, analyser → `--level`/`--centroid`) | `src/sound/` (lazy-loaded on first gesture) |
| READ view w/ 3 distinct underline styles, sentence inspector, BOARD w/ clickable unresolved | `src/components/` |
| Evidence rail: mixed sources w/ claim counts, token estimate, **cost ledger of actuals** | `src/components/EvidenceRail.tsx` |
| Storage: IndexedDB (conversations, claims, ref-counted file index, tombstones, ledger, blobs) | `src/storage/` |
| File lifecycle: ref-counted deletes w/ confirm, tombstone retry, conservative orphan listing | `src/App.tsx` |
| Perf harness (`?perf` + budgets) | `perf/README.md`, `src/perf/` |
| Tauri desktop scaffold (keychain + Rust SSE bridge; not yet compiled) | `src-tauri/`, `docs/desktop.md` |

## Verify-at-implementation-time items (plan §15.5) — current status

- **Citations + `output_config.format` are mutually exclusive** — confirmed
  against current docs; the two-pass architecture depends on it.
- **`count_tokens` with `file_id` document blocks** — implemented
  optimistically; failure degrades to "estimate unavailable"
  (`browserByok.ts#countTokens`). Verify against a live key.
- **Citations all-or-none rule** — we enable citations on *all* document
  blocks, valid under either reading.
- **Web-result citation block shape / multi-turn echo** — we echo raw
  assistant content blocks when available (`AssistantMessage.raw`); verify
  encrypted-content echo against a live search turn.
- **Browser CORS header** — the SDK's `dangerouslyAllowBrowser` sets it;
  verify on first live call.

## Not in R1 (by design)

Better explaining / walkthroughs (R2), claim persistence across
conversations + correction propagation + matrix (R3), hosted proxy/accounts
(R4). The seams for them are here: `contract_version` on every ClaimSet,
content-hash claim identity, persisted claim rows, `rests_on` edges.
