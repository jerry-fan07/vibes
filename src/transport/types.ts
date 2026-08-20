/**
 * The transport adapter — one interface, several implementations, so the
 * BYOK → hosted-proxy migration never touches UI code (plan.md §2.3).
 *
 * Implementations in R1:
 *   - BrowserBYOK  (src/transport/browserByok.ts) — SDK in the browser
 *   - Fixture      (src/transport/fixture.ts)     — canned streams, no key
 *   - Record       (src/transport/record.ts)      — wraps any live transport,
 *     captures real streams with token timing to JSON for new fixtures
 *   - TauriNative  (src/transport/tauriNative.ts) — scaffold; keychain + Rust HTTP
 */

import type {
  AttachedDocument,
  Citation,
  FileRef,
  Message,
  RawClaim,
  RawStep,
  StopInfo,
  UnresolvedQuestion,
  Usage,
} from "../lib/types";

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

export interface AnswerRequest {
  /** Full prior conversation including the just-sent user message (last). */
  messages: Message[];
  documents: AttachedDocument[];
  model: string;
  webSearch: boolean;
  maxSearches: number;
  signal?: AbortSignal;
}

export interface AnnotateRequest {
  /** The question that produced the answer. */
  question: string;
  /** The finished answer text (concatenated pass-A text blocks). */
  answerText: string;
  /** Pass A's citations — the annotator classifies against these, it never
   * re-reads the documents (§3.3). */
  citations: Citation[];
  model: string;
  signal?: AbortSignal;
}

/**
 * The R2 explain pass (§9.2). One request covers both paths, because which
 * path applies is a property of the evidence, not of the caller:
 *
 *   - **no documents** → a single structured call. Nothing needs citing that
 *     the answer has not already cited, so the steps stream directly and the
 *     prose pass is skipped.
 *   - **documents attached** → two passes, for the §3.3 reason. Pass A is an
 *     ordinary `stream()` over the same history and the same cached document
 *     prefix, with one appended instruction turn, producing fresh cited
 *     explanatory prose; pass B structures that prose under the schema.
 */
export interface ExplainRequest {
  /** Full conversation through the answer being explained. Pass A of the
   * evidence path replays it so the cached prefix still hits. */
  messages: Message[];
  documents: AttachedDocument[];
  /** The answer being explained. */
  answerId: string;
  question: string;
  answerText: string;
  /** The answer's pass-A citations, listed for the structuring pass exactly
   * as annotate() lists them. */
  citations: Citation[];
  /** `[id] text` material for `claim_refs`. Request-scoped ids, not hashes
   * (docs/walkthrough-spike.md §4.1). */
  claims: { id: string; text: string }[];
  model: string;
  signal?: AbortSignal;
}

// ---------------------------------------------------------------------------
// Stream events
// ---------------------------------------------------------------------------

/**
 * Pass-A stream events. The transport flattens the Anthropic SSE shape (and
 * the pause_turn continuation loop) into this — the UI never sees raw SSE.
 *
 * Citations are accumulated per text block by the transport and emitted once,
 * at block end, with the block's character range within the concatenated
 * answer so far. This is exactly what the §4.3 join needs.
 */
export type StreamEvent =
  | { type: "start" }
  | { type: "thinking_start" }
  | { type: "thinking_stop" }
  | { type: "text"; text: string }
  | { type: "block"; start: number; end: number; citations: Citation[] }
  | { type: "search_query"; query: string }
  | {
      type: "search_results";
      results: { url: string; title: string }[];
    }
  | { type: "search_error"; message: string }
  | { type: "continuing" } // a pause_turn continuation request was issued
  | { type: "raw"; content: unknown[] } // assistant content blocks (for echo)
  | { type: "usage"; usage: Usage }
  | { type: "done"; stop: StopInfo };

/** Pass-B stream events — the board paints in as the JSON arrives (§2.3). */
export type ClaimEvent =
  | { type: "start" }
  /** A truncation retry has begun: discard everything emitted so far. The
   * retry re-generates the whole document from scratch, so without this the
   * consumer would hold the truncated attempt's items *plus* the retry's. */
  | { type: "restart" }
  | { type: "claim"; claim: RawClaim }
  | { type: "unresolved"; item: UnresolvedQuestion }
  /** Contract v2: pass B's judgment that this answer is worth walking
   * through. Promotes the WALK affordance; never gates it. */
  | { type: "explanatory"; value: boolean }
  | { type: "usage"; usage: Usage }
  | {
      type: "done";
      outcome: "ok" | "truncated" | "refused" | "error";
      message?: string;
    };

/**
 * Explain-pass stream events — the spine fills in as steps arrive.
 *
 * `prose` / `prose_block` only appear on the evidence path, and carry the
 * same shape as the pass-A `text` / `block` pair so the citation join can run
 * over them unchanged. When no `prose` arrives, the caller anchors steps
 * against the answer itself.
 */
export type ExplainEvent =
  | { type: "start" }
  /** A truncation retry has begun: discard every step emitted so far. */
  | { type: "restart" }
  /** Evidence path only: a delta of the freshly generated explanation. */
  | { type: "prose"; text: string }
  /** Evidence path only: a finished prose block and its citations, in
   * explanation coordinates. */
  | { type: "prose_block"; start: number; end: number; citations: Citation[] }
  /** Evidence path only: the prose is complete; the structuring pass begins. */
  | { type: "structuring" }
  | { type: "step"; step: RawStep }
  | { type: "summary"; text: string }
  | { type: "usage"; usage: Usage }
  | {
      type: "done";
      outcome: "ok" | "truncated" | "refused" | "error";
      message?: string;
    };

// ---------------------------------------------------------------------------
// The interface
// ---------------------------------------------------------------------------

export interface ModelTransport {
  readonly name: string;

  /** Pass A: documents + citations + web search, no schema. Streams. Handles
   * pause_turn continuations internally (max 5). */
  stream(req: AnswerRequest): AsyncIterable<StreamEvent>;

  /** Pass B: schema, no documents, no citations-as-blocks. Streams so the
   * board can paint in as claims arrive. */
  annotate(req: AnnotateRequest): AsyncIterable<ClaimEvent>;

  /** R2 (§9.2): turn a finished answer into a walkthrough. Single structured
   * call when nothing is attached; two passes when it is. Streams. */
  explain(req: ExplainRequest): AsyncIterable<ExplainEvent>;

  upload(file: File): Promise<FileRef>;

  /** Token estimate for the current request shape, for the evidence rail.
   * Returns null when the transport can't count (fixture mode, or the
   * count_tokens/file_id combination is unavailable — §3.5 verify note). */
  countTokens(req: AnswerRequest): Promise<number | null>;

  deleteFile(ref: FileRef): Promise<void>;

  /** Orphan reconciliation (§3.7). */
  listFiles(): Promise<FileRef[]>;

  /** Cache-warm on attach: max_tokens:0 prefill request (§3.5). Optional —
   * fixture mode is a no-op. Returns the usage of the warm call, if any. */
  prewarm?(req: AnswerRequest): Promise<Usage | null>;
}

// ---------------------------------------------------------------------------
// Fixture script format (also produced by the Record wrapper)
// ---------------------------------------------------------------------------

/** A recorded/authored pass-A stream: events with millisecond delays so the
 * aura and sound replay with genuine pacing (§2.3). */
export interface FixtureScript {
  id: string;
  /** Substrings that select this script for a user prompt; first match wins. */
  match: string[];
  /** Fixture documents that appear in the evidence rail for this script. */
  documents: { title: string; filename: string; mimeType: string }[];
  answer: { delayMs: number; event: StreamEvent }[];
  annotation: { delayMs: number; event: ClaimEvent }[];
  /** R2: the walkthrough for this answer. Optional so a recorded script that
   * predates the explain pass still loads. */
  walkthrough?: { delayMs: number; event: ExplainEvent }[];
}
