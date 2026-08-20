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
  /** Result of the R2 explain pass, once run (§9). Persisted with the
   * message so a reload does not lose it; check *answers* are never
   * persisted (§9.4). */
  walkthrough?: Walkthrough;
  /** Explain lifecycle for the WALK affordance, mirroring `annotation`. */
  explanation: "none" | "running" | "done" | "unavailable";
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

/** Claim contract version. Bumped to 2 in R2: pass B now also emits the
 * top-level `is_explanatory` flag that promotes the WALK affordance
 * (docs/walkthrough-spike.md §3). Stored v1 rows simply lack the flag and
 * fall back to the unpromoted affordance — there is deliberately no
 * migration code; being able to read old rows honestly is what the version
 * field is for (§4.5). */
export const CONTRACT_VERSION = 2;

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
  /** Request-scoped ids of claims merged into this one by the overlap merge.
   * Kept so an R2 `claim_refs` entry naming a merged-away claim still
   * resolves to the claim that absorbed it, rather than dangling. */
  absorbedIds: string[];
}

export interface ClaimSet {
  /** Not `typeof CONTRACT_VERSION`: rows written by an earlier release are
   * read back through this type and are a lower number. */
  contractVersion: number;
  answerId: string;
  claims: Claim[];
  unresolved: UnresolvedQuestion[];
  /** Pass B's judgment that this answer is worth walking through, used to
   * promote (never to gate) the WALK affordance. Absent on v1 rows. */
  isExplanatory?: boolean;
}

// ---------------------------------------------------------------------------
// The explanation contract (v1) — plan.md §9.2, docs/walkthrough-spike.md §4
// ---------------------------------------------------------------------------

/** Versioned independently of the claim contract: they are two schemas
 * through one pipeline, and they will not move in step. */
export const EXPLAIN_CONTRACT_VERSION = 1;

/** `check` is a comprehension question rather than content — the pause point
 * that makes a walkthrough more than a slideshow (§9.2). */
export type StepKind = "concept" | "example" | "contrast" | "check";

/** Exactly what the model emits under the explain JSON schema.
 *
 * Strict structured output requires every property in `required` and forbids
 * additional ones, so there is one flat step shape: non-check steps carry an
 * empty `choices` and an ignored `answer_index`, the same discipline the
 * claim schema already uses for `sources` / `rests_on`. */
export interface RawStep {
  /** Request-scoped ("s1"…), only used to resolve `builds_on`. */
  id: string;
  kind: StepKind;
  /** One atomized piece, self-contained prose. NOT verbatim — see
   * `source_span`. */
  text: string;
  /** Ids of steps this one builds on. Same graph shape as `rests_on` (§9.2),
   * so one renderer serves the board and the walkthrough. */
  builds_on: string[];
  /** Request-scoped *claim* ids (not hashes) linking a step to the answer's
   * claims. Resolved client-side; see docs/walkthrough-spike.md §4.1. */
  claim_refs: string[];
  /** Verbatim span of the source prose this step distils, so the §4.3
   * anchoring + citation join can run over rewritten step text. Empty when
   * the step is genuinely synthesised. */
  source_span: string;
  /** `check` steps only; empty otherwise. */
  choices: string[];
  /** `check` steps only; index into `choices`. Use `WalkStep.answerIndex`,
   * which is validated. */
  answer_index: number;
}

/** A step after client-side processing: graph-validated, anchored, joined
 * against the source prose's citations, hashed for stable identity. */
export interface WalkStep extends RawStep {
  /** Content hash of (normalised step text + producing answer id) — the same
   * identity scheme claims use (§4.5). */
  hash: string;
  /** `builds_on` filtered to ids that exist and do not close a cycle. */
  buildsOn: string[];
  /** Longest path from a root; drives the spine's indentation. */
  depth: number;
  /** `claim_refs` resolved to claim hashes on the answer's ClaimSet, with
   * danglers dropped. The player looks these up to show evidence. */
  claimHashes: string[];
  /** Where `source_span` anchored in the walkthrough's prose; null on miss. */
  anchor: ClaimAnchor | null;
  /** Citations whose prose blocks overlap `anchor`. Added client-side. */
  citationBacking: Citation[];
  /** `answer_index` validated against `choices`; -1 when the step cannot be
   * graded (not a check, or fewer than two choices) — such a step is shown
   * as a reflection prompt the reader can only skip. */
  answerIndex: number;
}

export interface Walkthrough {
  contractVersion: number;
  /** The answer this walkthrough explains. */
  answerId: string;
  /** The prose the steps were distilled from, and the text WALK falls back
   * to when the structure fails: the explanation prose on the evidence path,
   * the answer itself on the single-call path. */
  prose: string;
  steps: WalkStep[];
  /** One-paragraph version, for the degradation path (§9.2). */
  summary: string;
  /** True when the evidence (two-pass) path ran and `prose` is new,
   * separately cited text rather than the answer itself. */
  fromEvidence: boolean;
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
  kind: "answer" | "annotate" | "explain" | "prewarm" | "count";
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
  /** The R2 explain pass shares pass B's profile (§7), so it shares the
   * cost decision too. */
  explainModel: string; // default "claude-opus-5"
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
  explainModel: "claude-opus-5",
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
