/**
 * Core domain types for Vibes R1 ("Reader").
 *
 * These are the shared contracts referenced by the transport layer, the claim
 * machinery, the storage layer, and every UI surface. Changing anything here
 * ripples everywhere — treat this file as the schema of record.
 *
 * See plan.md §2 (architecture), §3 (evidence), §4 (claim contract).
 */

// ---------------------------------------------------------------------------
// Aura / status
// ---------------------------------------------------------------------------

/** The three-state machine that drives the aura wash, the status word and the
 * sound engine. `idle` is the pre-first-message calm. */
export type AuraState = "idle" | "listening" | "thinking" | "settled";

// ---------------------------------------------------------------------------
// Evidence: files & citations
// ---------------------------------------------------------------------------

export interface FileRef {
  /** Anthropic Files API id (`file_…`) or `local-…` for fixture mode. */
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
}

/** A document attached to the conversation and sent with every pass-A call. */
export interface AttachedDocument {
  fileRef: FileRef;
  /** Stable display title; also what citations reference. */
  title: string;
  /** Token estimate from count_tokens on attach (null until measured). */
  tokenEstimate: number | null;
  /** Kept locally so cited pages can be rendered (uploaded files cannot be
   * re-downloaded from the Files API). Absent for fixture documents. */
  blob?: Blob;
}

/** Provenance for a span of the answer. Documents cite by page or char range;
 * web results cite by URL — the board renders them differently (§3.6). */
export type Citation =
  | {
      kind: "page";
      documentTitle: string;
      documentIndex: number;
      citedText: string;
      startPage: number;
      endPage: number;
    }
  | {
      kind: "char";
      documentTitle: string;
      documentIndex: number;
      citedText: string;
      startChar: number;
      endChar: number;
    }
  | {
      kind: "web";
      url: string;
      title: string;
      citedText?: string;
    };

/** One source row in the evidence rail: an uploaded file or a searched page. */
export interface EvidenceSource {
  key: string; // documentTitle for files, url for web pages
  kind: "file" | "web";
  title: string;
  url?: string;
  claimCount: number;
}

// ---------------------------------------------------------------------------
// Conversation & answers
// ---------------------------------------------------------------------------

/** A contiguous run of answer text as returned by pass A. Cited blocks carry
 * the citations that arrived attached to them. Offsets index into the
 * concatenated answer text — this is what the citation→claim join uses. */
export interface AnswerBlock {
  start: number;
  end: number; // exclusive
  citations: Citation[];
}

export interface SearchActivity {
  query: string;
  /** Result titles/urls, if surfaced. */
  results: { url: string; title: string }[];
  error?: string;
}

export type StopInfo =
  | { reason: "end_turn" }
  | { reason: "max_tokens" }
  | { reason: "refusal"; category: string | null; explanation: string | null }
  | { reason: "research_incomplete" } // pause_turn continuations exhausted
  | { reason: "error"; message: string };

export interface UserMessage {
  id: string;
  role: "user";
  text: string;
  createdAt: number;
}

export interface AssistantMessage {
  id: string;
  role: "assistant";
  text: string;
  blocks: AnswerBlock[];
  searches: SearchActivity[];
  stop: StopInfo;
  usage: Usage | null;
  createdAt: number;
  /** The raw Anthropic content blocks of this turn, kept so multi-turn
   * history can echo search-result blocks faithfully (§3.6 sharp edge 3).
   * Absent in fixture mode; falls back to plain text when missing. */
  raw?: unknown[];
  /** Result of pass B, once run. */
  claimSet?: ClaimSet;
  /** Pass-B lifecycle for the READ/BOARD toggle affordance. */
  annotation: "none" | "running" | "done" | "unavailable";
}

export type Message = UserMessage | AssistantMessage;

export interface Conversation {
  id: string;
  title: string;
  messages: Message[];
  documents: AttachedDocument[];
  createdAt: number;
  updatedAt: number;
}

// ---------------------------------------------------------------------------
// The claim contract (v1) — plan.md §4.2
// ---------------------------------------------------------------------------

export const CONTRACT_VERSION = 1;

export type ClaimStatus = "documented" | "inferred" | "speculative";
export type ClaimConfidence = "high" | "medium" | "low";

/** Exactly what the model emits under the pass-B JSON schema. */
export interface RawClaim {
  id: string; // request-scoped ("c1"…), only used to resolve rests_on
  text: string; // verbatim span copied from the answer
  status: ClaimStatus;
  confidence: ClaimConfidence;
  basis: string;
  sources: string[];
  rests_on: string[];
  breaks_if: string;
}

export interface UnresolvedQuestion {
  question: string;
  why_it_matters: string;
}

/** Where a claim's text anchored inside the rendered answer (original,
 * un-normalised coordinates). Null when anchoring failed — the claim then
 * appears in BOARD only, with no READ underline (§4.3 step 5). */
export interface ClaimAnchor {
  start: number;
  end: number; // exclusive
  /** true when the anchor came from the fuzzy fallback rather than an exact
   * normalised-substring match. */
  fuzzy: boolean;
}

/** A claim after client-side processing: anchored, joined against pass-A
 * citations, hashed for stable identity (§4.5). */
export interface Claim extends RawClaim {
  /** Content hash of (normalised claim text + producing answer id). */
  hash: string;
  anchor: ClaimAnchor | null;
  /** Pass-A citations whose block ranges overlap this claim's anchored span.
   * Added client-side, never by the model. */
  citationBacking: Citation[];
  /** True when the model said "documented" but no citation covers the span —
   * the claim is then *displayed* as inferred (§3.2). `status` keeps the
   * model's original label; use `effectiveStatus` for display. */
  downgraded: boolean;
  effectiveStatus: ClaimStatus;
}

export interface ClaimSet {
  contractVersion: typeof CONTRACT_VERSION;
  answerId: string;
  claims: Claim[];
  unresolved: UnresolvedQuestion[];
}

// ---------------------------------------------------------------------------
// Cost ledger — plan.md §3.5
// ---------------------------------------------------------------------------

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
  /** Server-side web searches billed on this request. */
  webSearchRequests: number;
}

export interface LedgerEntry {
  at: number;
  kind: "answer" | "annotate" | "prewarm" | "count";
  model: string;
  usage: Usage;
  /** List-price cost in USD computed from the model's rates. */
  estimatedUsd: number;
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export interface Settings {
  /** BYOK key lives in localStorage on the web build (see plan §2.3 CSP note),
   * in the OS keychain under Tauri. This field is the in-memory copy. */
  apiKey: string | null;
  answerModel: string; // default "claude-opus-5"
  annotateModel: string; // default "claude-opus-5" — a cost setting (§2.4)
  /** "on-demand": pass B fires on first BOARD toggle. "auto": a beat after
   * settle. Fixture mode forces "auto" for the demo (§4.1). */
  annotationMode: "on-demand" | "auto";
  webSearchEnabled: boolean;
  maxSearches: number; // default 5
  soundMuted: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  apiKey: null,
  answerModel: "claude-opus-5",
  annotateModel: "claude-opus-5",
  annotationMode: "on-demand",
  webSearchEnabled: true,
  maxSearches: 5,
  soundMuted: false,
};

// ---------------------------------------------------------------------------
// Model pricing (list prices, USD per MTok) for the ledger
// ---------------------------------------------------------------------------

export interface ModelRates {
  inputPerMTok: number;
  outputPerMTok: number;
  cacheReadPerMTok: number;
  cacheWrite1hPerMTok: number;
}

export const MODEL_RATES: Record<string, ModelRates> = {
  "claude-opus-5": {
    inputPerMTok: 5,
    outputPerMTok: 25,
    cacheReadPerMTok: 0.5,
    cacheWrite1hPerMTok: 10,
  },
  "claude-sonnet-5": {
    inputPerMTok: 3,
    outputPerMTok: 15,
    cacheReadPerMTok: 0.3,
    cacheWrite1hPerMTok: 6,
  },
  "claude-haiku-4-5": {
    inputPerMTok: 1,
    outputPerMTok: 5,
    cacheReadPerMTok: 0.1,
    cacheWrite1hPerMTok: 2,
  },
};

/** ~$10 per 1,000 searches (verify current pricing — §3.5). */
export const WEB_SEARCH_USD_PER_SEARCH = 0.01;

export function estimateUsd(model: string, usage: Usage): number {
  const rates = MODEL_RATES[model] ?? MODEL_RATES["claude-opus-5"];
  return (
    (usage.inputTokens * rates.inputPerMTok +
      usage.outputTokens * rates.outputPerMTok +
      usage.cacheReadInputTokens * rates.cacheReadPerMTok +
      usage.cacheCreationInputTokens * rates.cacheWrite1hPerMTok) /
      1_000_000 +
    usage.webSearchRequests * WEB_SEARCH_USD_PER_SEARCH
  );
}

// ---------------------------------------------------------------------------
// Upload limits (client-side validation, §3.1)
// ---------------------------------------------------------------------------

export const FILE_LIMITS = {
  maxFileBytes: 500 * 1024 * 1024,
  maxBase64Bytes: 32 * 1024 * 1024,
  maxPdfPages: 600,
  acceptedTypes: [
    "application/pdf",
    "image/jpeg",
    "image/png",
    "image/gif",
    "image/webp",
    "text/plain",
    "text/markdown",
    "text/csv",
  ],
} as const;

export function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
