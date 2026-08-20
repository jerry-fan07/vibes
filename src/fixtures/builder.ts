/**
 * Fixture authoring helpers — accumulate answer text and stream events so
 * fixture modules never hand-compute character offsets, and so claim text
 * gets verified as a verbatim substring of the answer at module load time
 * (fail fast if a fixture author typos a claim span).
 *
 * See src/transport/types.ts for StreamEvent / ClaimEvent / FixtureScript,
 * and src/lib/types.ts for Citation / RawClaim / UnresolvedQuestion / Usage /
 * StopInfo.
 */

import type { ClaimEvent, ExplainEvent, StreamEvent } from "../transport/types";
import type {
  Citation,
  RawClaim,
  RawStep,
  StopInfo,
  UnresolvedQuestion,
  Usage,
} from "../lib/types";

export type Timed<E> = { delayMs: number; event: E };

// A deterministic but "human" looking cadence — cycled, not random, so
// fixture playback is reproducible across runs.
const TEXT_DELAY_CYCLE = [30, 45, 80, 25, 60, 55, 35, 70, 50, 65, 40, 75];
const CHUNK_SIZE_CYCLE = [3, 5, 2, 4, 6, 3, 5, 4, 2, 6];

/** Splits `chunk` into runs of `word + trailing whitespace` so pieces can be
 * regrouped without losing or duplicating any character. */
function tokenize(chunk: string): string[] {
  return chunk.match(/\S+\s*/g) ?? (chunk.length ? [chunk] : []);
}

/** The shared streaming cadence: 2-6 word pieces, 20-90ms apart, cycled
 * rather than random so playback is reproducible. `counter` is carried by the
 * caller so a builder's cadence stays continuous across calls. */
function paceChunk(
  chunk: string,
  counter: number,
  fixedDelayMs?: number,
): { pieces: { text: string; delayMs: number }[]; counter: number } {
  const tokens = tokenize(chunk);
  const pieces: { text: string; delayMs: number }[] = [];
  let i = 0;
  let n = counter;
  while (i < tokens.length) {
    const size = CHUNK_SIZE_CYCLE[n % CHUNK_SIZE_CYCLE.length];
    pieces.push({
      text: tokens.slice(i, i + size).join(""),
      delayMs: fixedDelayMs ?? TEXT_DELAY_CYCLE[n % TEXT_DELAY_CYCLE.length],
    });
    i += size;
    n++;
  }
  return { pieces, counter: n };
}

/**
 * Builds the pass-A (`answer`) event list for a FixtureScript.
 *
 * Usage is chained: `new ScriptBuilder().think(2500).text("...").endBlock([])
 * .usage(u).done({reason:"end_turn"})`. Call `.build()` at the end to get the
 * `{delayMs, event}[]` array the FixtureScript expects, and `.getAnswerText()`
 * to hand the finished answer to a ClaimsBuilder for the annotation stream.
 */
export class ScriptBuilder {
  private entries: Timed<StreamEvent>[] = [{ delayMs: 0, event: { type: "start" } }];
  private text_ = "";
  private blockStart = 0;
  private textCounter = 0;
  private pendingExtraDelay = 0;

  private push(event: StreamEvent, baseDelay: number): this {
    this.entries.push({ delayMs: baseDelay + this.pendingExtraDelay, event });
    this.pendingExtraDelay = 0;
    return this;
  }

  /** Adds extra delay to whatever the next event pushes — a way to author a
   * deliberate beat/breath between two calls without inventing a fake event. */
  pause(ms: number): this {
    this.pendingExtraDelay += ms;
    return this;
  }

  /** Emits thinking_start, then thinking_stop after `ms` — the aura's think
   * window. Call `.pause(ms)` beforehand for extra-long silent stretches (eg.
   * research fixtures) without inflating a single delay unrealistically. */
  think(ms: number): this {
    this.push({ type: "thinking_start" }, 40);
    this.push({ type: "thinking_stop" }, ms);
    return this;
  }

  /** Splits `chunk` into 2-6 word pieces and emits a `text` event per piece,
   * pacing them 20-90ms apart (varied, cycling — not random). Appends every
   * piece to the tracked answer text so offsets/verbatim checks stay honest.
   * Pass `fixedDelayMs` to override the cycle for this call (eg. a burst). */
  text(chunk: string, fixedDelayMs?: number): this {
    const { pieces, counter } = paceChunk(chunk, this.textCounter, fixedDelayMs);
    for (const piece of pieces) {
      this.text_ += piece.text;
      this.push({ type: "text", text: piece.text }, piece.delayMs);
    }
    this.textCounter = counter;
    return this;
  }

  /** Closes an answer block: start = end of the previous block, end = current
   * accumulated text length. Ranges come out contiguous and ascending by
   * construction — never hand-compute them. */
  endBlock(citations: Citation[] = [], delayMs = 10): this {
    const start = this.blockStart;
    const end = this.text_.length;
    this.push({ type: "block", start, end, citations }, delayMs);
    this.blockStart = end;
    return this;
  }

  searchQuery(query: string, delayMs = 400): this {
    return this.push({ type: "search_query", query }, delayMs);
  }

  searchResults(results: { url: string; title: string }[], delayMs = 700): this {
    return this.push({ type: "search_results", results }, delayMs);
  }

  searchError(message: string, delayMs = 300): this {
    return this.push({ type: "search_error", message }, delayMs);
  }

  /** A pause_turn continuation request the transport re-issued internally. */
  continuing(delayMs = 300): this {
    return this.push({ type: "continuing" }, delayMs);
  }

  usage(usage: Usage, delayMs = 100): this {
    return this.push({ type: "usage", usage }, delayMs);
  }

  done(stop: StopInfo, delayMs = 50): this {
    return this.push({ type: "done", stop }, delayMs);
  }

  /** Throws if `spanText` is not a verbatim substring of the answer text
   * accumulated so far. Fixtures call this (directly, or transitively via
   * ClaimsBuilder.claim) at module scope, so a typo'd span fails at import
   * time rather than silently rendering an unanchored claim. */
  assertVerbatim(spanText: string): void {
    if (!this.text_.includes(spanText)) {
      throw new Error(
        `ScriptBuilder.assertVerbatim: span not found verbatim in answer text: ${JSON.stringify(
          spanText,
        )}`,
      );
    }
  }

  getAnswerText(): string {
    return this.text_;
  }

  build(): Timed<StreamEvent>[] {
    return this.entries;
  }
}

/**
 * Builds the pass-B (`annotation`) event list for a FixtureScript. Every
 * claim/unresolved item is checked against the finished answer text so the
 * BOARD always has something real to anchor onto.
 */
export class ClaimsBuilder {
  private entries: Timed<ClaimEvent>[] = [{ delayMs: 0, event: { type: "start" } }];
  private pendingExtraDelay = 0;

  constructor(private readonly answerText: string) {}

  private push(event: ClaimEvent, baseDelay: number): this {
    this.entries.push({ delayMs: baseDelay + this.pendingExtraDelay, event });
    this.pendingExtraDelay = 0;
    return this;
  }

  pause(ms: number): this {
    this.pendingExtraDelay += ms;
    return this;
  }

  /** Throws if `spanText` isn't a verbatim substring of the answer text this
   * builder was constructed with. */
  assertVerbatim(spanText: string): void {
    if (!this.answerText.includes(spanText)) {
      throw new Error(
        `ClaimsBuilder.assertVerbatim: claim text not found verbatim in answer text: ${JSON.stringify(
          spanText,
        )}`,
      );
    }
  }

  claim(claim: RawClaim, delayMs = 650): this {
    this.assertVerbatim(claim.text);
    return this.push({ type: "claim", claim }, delayMs);
  }

  unresolved(item: UnresolvedQuestion, delayMs = 500): this {
    return this.push({ type: "unresolved", item }, delayMs);
  }

  /** Contract v2: pass B's is_explanatory flag, which promotes the WALK
   * affordance on this answer. */
  explanatory(value: boolean, delayMs = 200): this {
    return this.push({ type: "explanatory", value }, delayMs);
  }

  usage(usage: Usage, delayMs = 100): this {
    return this.push({ type: "usage", usage }, delayMs);
  }

  done(
    outcome: "ok" | "truncated" | "refused" | "error",
    message?: string,
    delayMs = 50,
  ): this {
    return this.push({ type: "done", outcome, message }, delayMs);
  }

  build(): Timed<ClaimEvent>[] {
    return this.entries;
  }
}

/**
 * Builds the R2 `walkthrough` event list for a FixtureScript (plan.md §9.2).
 *
 * Covers both transport paths:
 *
 *   - **single-call** (no documents): steps anchor into the *answer*, so
 *     construct with the answer text and go straight to `.step()`.
 *   - **evidence** (documents attached): call `.prose()` / `.proseBlock()`
 *     first to stream a fresh, cited explanation; steps then anchor into
 *     that instead, exactly as they do at runtime.
 *
 * Every `source_span` is checked as a verbatim substring of whichever base
 * applies, and every `builds_on` edge is checked to point at an already-
 * emitted step — both at module load, so a fixture typo fails at import
 * rather than rendering a stepless walkthrough at demo time.
 */
export class WalkBuilder {
  private entries: Timed<ExplainEvent>[] = [
    { delayMs: 0, event: { type: "start" } },
  ];
  private proseText = "";
  private blockStart = 0;
  private textCounter = 0;
  private pendingExtraDelay = 0;
  private emittedIds = new Set<string>();

  /** @param answerText the text steps anchor into on the single-call path.
   * Superseded by the accumulated prose as soon as `.prose()` is used — the
   * same rule the app applies when deciding the anchor base. */
  constructor(private readonly answerText: string) {}

  private push(event: ExplainEvent, baseDelay: number): this {
    this.entries.push({ delayMs: baseDelay + this.pendingExtraDelay, event });
    this.pendingExtraDelay = 0;
    return this;
  }

  pause(ms: number): this {
    this.pendingExtraDelay += ms;
    return this;
  }

  /** What `source_span` is checked against, and what the player will anchor
   * into: the fresh explanation if there is one, else the answer. */
  private anchorBase(): string {
    return this.proseText.length > 0 ? this.proseText : this.answerText;
  }

  /** Evidence path: stream a chunk of the freshly generated explanation, at
   * the same cadence as an answer. */
  prose(chunk: string, fixedDelayMs?: number): this {
    const { pieces, counter } = paceChunk(chunk, this.textCounter, fixedDelayMs);
    for (const piece of pieces) {
      this.proseText += piece.text;
      this.push({ type: "prose", text: piece.text }, piece.delayMs);
    }
    this.textCounter = counter;
    return this;
  }

  /** Evidence path: close a prose block and attach its citations. Ranges come
   * out contiguous by construction — never hand-compute them. */
  proseBlock(citations: Citation[] = [], delayMs = 10): this {
    const start = this.blockStart;
    const end = this.proseText.length;
    this.push({ type: "prose_block", start, end, citations }, delayMs);
    this.blockStart = end;
    return this;
  }

  /** Evidence path: the prose is finished, the structuring pass begins. */
  structuring(delayMs = 300): this {
    return this.push({ type: "structuring" }, delayMs);
  }

  assertVerbatim(spanText: string): void {
    if (spanText.length > 0 && !this.anchorBase().includes(spanText)) {
      throw new Error(
        `WalkBuilder.assertVerbatim: source_span not found verbatim in the source text: ${JSON.stringify(
          spanText,
        )}`,
      );
    }
  }

  step(step: RawStep, delayMs = 520): this {
    this.assertVerbatim(step.source_span);
    for (const parent of step.builds_on) {
      if (!this.emittedIds.has(parent)) {
        throw new Error(
          `WalkBuilder.step: "${step.id}" builds_on "${parent}", which has not been emitted yet. Steps must come after everything they build on — the client drops forward edges.`,
        );
      }
    }
    if (step.kind === "check" && step.choices.length < 2) {
      throw new Error(
        `WalkBuilder.step: check "${step.id}" needs at least two choices to be gradable.`,
      );
    }
    if (
      step.kind === "check" &&
      (step.answer_index < 0 || step.answer_index >= step.choices.length)
    ) {
      throw new Error(
        `WalkBuilder.step: check "${step.id}" has answer_index ${step.answer_index}, outside its ${step.choices.length} choices.`,
      );
    }
    this.emittedIds.add(step.id);
    return this.push({ type: "step", step }, delayMs);
  }

  summary(text: string, delayMs = 260): this {
    return this.push({ type: "summary", text }, delayMs);
  }

  usage(usage: Usage, delayMs = 100): this {
    return this.push({ type: "usage", usage }, delayMs);
  }

  done(
    outcome: "ok" | "truncated" | "refused" | "error",
    message?: string,
    delayMs = 50,
  ): this {
    return this.push({ type: "done", outcome, message }, delayMs);
  }

  /** The accumulated explanation prose, for a fixture that wants to assert
   * against it. */
  getProseText(): string {
    return this.proseText;
  }

  build(): Timed<ExplainEvent>[] {
    return this.entries;
  }
}
