# Vibes — R1 "Reader" + R2 "Teacher"

A reader for LLM answers: a beautiful, quiet chat surface (the **Aura**) that
can x-ray any answer into its claims — **documented / inferred / speculative**
— with real provenance behind "documented": citations into your uploaded
documents and searched web pages, not the model's self-report.

R2 points the same contract machinery at teaching instead of auditing: any
answer can be turned into a **walkthrough** — atomized steps that build on
each other, with comprehension checks — read one step at a time in **WALK**.

This is releases 1 and 2 of the plan in [`plan.md`](./plan.md) (design in
[`design.md`](./design.md), R2 format decision in
[`docs/walkthrough-spike.md`](./docs/walkthrough-spike.md)).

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
lease demo. Every fixture carries a walkthrough too — hit **walk me through**
under any answer, then `→` / `←` to step and `1`–`3` to answer a check.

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
| Claim contract (schema + prompts; v2 since R2) | `src/claims/schema.ts` |
| Anchoring (normalise w/ offset map → exact → fuzzy), overlap merge, **citation→claim join + downgrade rule**, stable hashes | `src/claims/*` (tested) |
| Streaming JSON claim parser (board paints in live) | `src/claims/streamParser.ts` |
| Aura (baseline CSS layers + reactive 240×160 canvas) | `src/aura/`, `src/styles/aura.css` |
| Sound (pentatonic strikes, state voicings, thinking arpeggio, drone, analyser → `--level`/`--centroid`) | `src/sound/` (lazy-loaded on first gesture) |
| READ view w/ 3 distinct underline styles, sentence inspector, BOARD w/ clickable unresolved | `src/components/` |
| Evidence rail: mixed sources w/ claim counts, token estimate, **cost ledger of actuals** | `src/components/EvidenceRail.tsx` |
| Storage: IndexedDB (conversations, claims, ref-counted file index, tombstones, ledger, blobs) | `src/storage/` |
| File lifecycle: ref-counted deletes w/ confirm, tombstone retry, conservative orphan listing | `src/App.tsx` |
| Perf harness (`?perf` + budgets) | `perf/README.md`, `src/perf/` |
| Tauri desktop scaffold (keychain + Rust SSE bridge; shell compiles and runs, transport still stubbed) | `src-tauri/`, `docs/desktop.md` |

## What's here (R2 scope)

| Area | Where |
|---|---|
| Format spike — three directions mocked at 20 atoms, measured, decided | `spike/`, `docs/walkthrough-spike.md` |
| Explanation contract v1 (schema + prompts, incl. `source_span` and check fields) | `src/explain/schema.ts` |
| `explain()` transport — single structured call with no evidence; **two passes when documents are attached**, the first of which *is* `stream()`, so the 1h document cache still hits | `src/transport/browserByok.ts` |
| Streaming step parser + shared JSON scanner (now used by both contracts) | `src/explain/streamParser.ts`, `src/lib/jsonScan.ts` |
| Walkthrough pipeline — edge validation (acyclic by construction), longest-path depth, `claim_refs`→hash resolution through the overlap merge, `source_span` anchoring + citation join, check validation, stable `st_` hashes | `src/explain/process.ts` (tested) |
| WALK player — stepper + dependency spine, keyboard-first, `check` steps with jump-back on a wrong answer, degradation to prose | `src/components/Walk.tsx`, `src/styles/walk.css` |
| `is_explanatory` (claim contract → v2) promoting, never gating, the WALK affordance | `src/claims/schema.ts`, `src/components/AnswerView.tsx` |
| Walkthrough sound figures (advance / resolve / wrong) on the existing strike engine | `src/sound/engine.ts` |
| Walkthrough fixtures — lease (evidence path, 12 steps), research (single-call, 11), quick (single-call, 6) | `src/fixtures/*.ts` |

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

## Not in R1/R2 (by design)

Claim persistence across conversations + correction propagation + matrix
(R3), hosted proxy/accounts (R4). The seams for them are here:
`contract_version` on every ClaimSet and Walkthrough, content-hash identity
for both claims and steps, persisted claim rows, `rests_on` / `builds_on`
edges sharing one graph shape.

R2 deliberately stops short of lesson persistence, spaced repetition and
multi-session curricula (§9.4). A walkthrough persists on its answer so a
reload doesn't lose it; **check answers are never persisted.**

### Verified at implementation time, and what wasn't

The R2 flow is verified end-to-end in fixture mode in Chrome: promoted vs
unpromoted affordance, the evidence path (prose streams → structuring →
spine fills), the single-call path, `source_span` anchoring picking up
`lease.pdf p.4` on a *rewritten* step, `claim_refs` resolving to claim chips
that open the inspector, keyboard stepping, a wrong check answer marking both
options and offering the jump back, Esc to READ, and survival across reload.

Not render-verified: the WALK breakpoints below 768px (the rules parse and
target correctly, but the harness could not produce a narrow viewport), and
the whole live BYOK `explain()` path, which needs a real key.
