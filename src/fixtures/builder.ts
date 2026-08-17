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

import type { ClaimEvent, StreamEvent } from "../transport/types";
import type {
  Citation,
  RawClaim,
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
    const tokens = tokenize(chunk);
    let i = 0;
    while (i < tokens.length) {
      const size = CHUNK_SIZE_CYCLE[this.textCounter % CHUNK_SIZE_CYCLE.length];
      const piece = tokens.slice(i, i + size).join("");
      i += size;
      const delay =
        fixedDelayMs ?? TEXT_DELAY_CYCLE[this.textCounter % TEXT_DELAY_CYCLE.length];
      this.text_ += piece;
      this.push({ type: "text", text: piece }, delay);
      this.textCounter++;
    }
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
