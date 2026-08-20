# R2 phase 8 — walkthrough format spike: decision memo

**Date**: 20 August 2026
**Status**: closed. Decision below is binding on phase 9.
**Spike artefact**: [`spike/walkthrough-concepts.html`](../spike/walkthrough-concepts.html)
(serve the repo and open `/spike/walkthrough-concepts.html`; `file://` works too)
**Plan reference**: [`plan.md`](../plan.md) §9.1

---

## 1. What was tested, and against what

Three directions, mocked at the same fidelity, rendering **the same twenty
atoms** inside **the same fixed 560px viewport**. The test explanation
(`spike/atoms.js`) is deliberately not a toy: 20 atoms, maximum graph depth
12, three `check` steps, and a dependency graph with genuine joins (`s11`
and `s19` each have two parents).

The exit criteria were committed in §9.1 before any of this was built:

| | criterion |
|---|---|
| **(a)** | survives a 20-atom explanation without scrolling hell |
| **(b)** | degrades to readable prose when the schema fails |
| **(c)** | needs no new Aura machinery |

Everything numeric below was **measured in the mock**, not estimated.

---

## 2. The three directions

### A — The stepper

One atom on the stage, advanced by keypress; prior atoms compress into a
breadcrumb spine indented by dependency depth.

- **(a) passes.** The stage never overflows, at any atom count — that is
  structural, not lucky: one atom is always one screenful. The spine holds
  all 20 rows *without scrolling at all* (558px of content in a 558px
  column) and begins scrolling itself, never the page, at roughly 24 atoms.
- **(b) passes.** The degradation state is the same frame with the summary
  in it. No layout change, no empty chrome left behind.
- **(c) passes.** `thinking` while steps stream in, `settled` on arrival.
  No new states, no new machinery.

One real finding: at depth 12, honest indentation eats the whole 244px
spine. The mock caps indent at four levels. Ship the cap.

### B — The build-up

Atoms accumulate on one canvas, each attaching to what it `builds_on`, so
the finished explanation is its own dependency diagram.

- **(a) fails.** At 20 atoms the canvas measures **2,944px across a 1,122px
  frame** — 13 depth columns, 1,822px of horizontal scroll — with card text
  already down at 12.5px. Only five columns are visible at once. The format
  promises "see the shape and read the atoms"; at 20 atoms you get to pick
  one. Shrinking the type to fit trades the second for the first.
- (b) would pass, (c) would pass. They don't rescue it.

This is the painful cut. At five atoms it is the most beautiful of the
three, and it is the direction that most obviously belongs to this app. Its
idea survives — see §3.

### C — Progressive prose

Ordinary Newsreader prose; sentences arrive in dependency order with the
remainder greyed back.

- **(a) fails.** 3.1 screens of continuous scroll with no fixed frame of
  reference. Worse, the greyed-back remainder reads as a rendering fault
  rather than as pacing — you see a broken page, not a paced one.
- **(b) passes trivially** — it is already prose.
- **(c) passes.**

The deeper objection is not (a). It is that progressive prose is READ view
with an opacity ramp. It adds a *mode* without adding a *way of seeing*,
and R2's whole thesis is that explanation has a different shape from
assertion.

---

## 3. Decision

**Ship A, the stepper — and put the build-up's dependency graph into the
spine rather than throwing it away.**

The spine is not a progress bar. It is the same graph the build-up drew,
read vertically instead of horizontally: indentation is `builds_on` depth,
so the shape of the explanation is legible at a glance while exactly one
atom is legible as prose. The build-up's failure was never the graph; it
was spending the horizontal axis on it. Vertical costs nothing — there was
already a column there.

Concretely, phase 9 builds:

- **Stage**: one atom, Newsreader at `--size-answer`, with its `builds_on`
  parents named underneath as buttons that jump back.
- **Spine**: every step, glyph by `kind`, indented by depth (capped at 4),
  with three visual states — done, current, and **ancestor of current**.
  The ancestor state is what makes it a graph rather than a list: standing
  on `s13` you can see the four atoms it actually rests on.
- **Checks**: choices numbered 1–9, answerable by keypress. A wrong answer
  marks both the wrong choice and the right one, then offers a jump to
  `builds_on[0]` — the step the check checks. **No second model call**
  (§9.4): the graph already knows what to re-show.
- **Degradation**: same frame, summary in place.

### Keyboard map (criterion for "keyboard-first", §9.3)

| key | action |
|---|---|
| `→` / `space` | advance |
| `←` | back |
| `1`–`9` | answer the current check |
| `e` | expand — jump to the first `builds_on` parent |
| `Esc` | exit to READ |

Each step announces through the existing `aria-live` region.

### Sound vocabulary (§6 — "new notes, no new machinery")

Drawn from the existing pentatonic strike engine; no new nodes, no new
graph, three new note sets:

| event | figure |
|---|---|
| advance | a two-note rising figure, root → fifth, at the strike envelope already used for paragraph flushes |
| final step | the same figure resolving downward onto the root, an octave below — the `settled` voicing's own tonic, so arrival is heard as arrival |
| wrong check answer | a single unresolved second, quiet and short — audible as "not that", never as a buzzer |

Exposed as one added method on the `SoundEngine` contract,
`figure("advance" | "resolve" | "wrong")`. Mute governs it like everything
else.

### Open question §15.2 — walkthrough trigger UX — resolved: **both**

`explain()` is always available on any substantive answer, and is
*promoted* when pass B flags the answer `is_explanatory`. Rationale: a
model-gated affordance is invisible exactly when the model's judgment is
wrong, and an always-loud affordance competes with "x-ray available" on
every answer in the transcript. Promotion costs one boolean and gets both.

This is the one-field schema addition §9.3 anticipated. It bumps the claim
contract to `contract_version: 2`; stored v1 rows simply lack the flag and
fall back to the unpromoted affordance. **No migration code** — that is
what the version field is for.

---

## 4. Findings that change the §9.2 contract

The spike surfaced four things the plan's sketch of the contract does not
survive contact with. All four are phase-9 binding.

1. **`claim_refs` carries claim *ids*, not claim hashes.** §9.2 sketches
   `"claim_refs": ["<claim hash>"]`. A hash is `claimHash(text, answerId)`
   where `answerId` is a runtime-generated id — so no fixture could ever
   bake one, and asking a model to copy 16 hex characters is a needless
   error surface. The schema takes request-scoped ids (`"c3"`), which the
   client resolves against the ClaimSet, dropping danglers.

2. **Steps need a `source_span`.** §9.2 steps are "self-contained prose" —
   rewritten, unlike claim spans, which are verbatim. Anchoring the step's
   *display text* into the source prose would therefore miss almost always,
   and the evidence path would silently attach zero citations, collapsing
   it into the no-evidence path. So each step also carries the verbatim
   span of the source prose it distils; the existing `anchorAll` +
   block-overlap join then works unchanged. Empty when a step is genuinely
   synthesised.

3. **The evidence path's first pass must reuse `stream()`, not a new
   prompt.** A separate system prompt or message shape would invalidate the
   cached prefix — including the 1-hour document breakpoint — which is
   precisely the §14 "document cost surprises the user on their own key"
   risk. The evidence path therefore issues an ordinary `stream()` call
   with the same `ANSWER_SYSTEM`, the same document prefix, the full
   history, and one appended byte-stable instruction turn. Neither that
   turn nor its prose ever enters `conversation.messages`.

4. **The explanation prose is the degradation text, not `summary`.** On the
   evidence path we have real, cited, model-written prose in hand before
   the structuring pass runs. Falling back to a one-paragraph `summary`
   when we are holding something better would be a downgrade. `summary`
   remains the fallback for the single-call path, which has no prose of its
   own.

---

## 5. What this spike did not decide

- **Walkthrough persistence beyond the message.** §9.4 stands: no
  curricula, no spaced repetition. The walkthrough persists on its answer
  so a reload does not lose it; **check answers are never persisted.**
- **A step-level x-ray.** Steps link to claims; they are not claims and get
  no status underlines. If that turns out to be wanted, it is R3 work on
  the pool, not R2 work on the player.
- **Whether `check` steps are load-bearing.** §9.2 calls them "the
  feature's teeth." The spike cannot test that — it needs real use, which
  is what the R2 gate measures.
