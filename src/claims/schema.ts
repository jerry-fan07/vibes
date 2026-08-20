/**
 * Pass-B (annotation) contract v2 — plan.md §4.2, plus R2's `is_explanatory`.
 *
 * Sent as `output_config.format` (strict JSON schema / constrained decoding).
 * Structured outputs reject numeric range constraints, which is one reason
 * confidence is an enum, not a float. `additionalProperties: false` and full
 * `required` lists are mandatory for strict mode.
 *
 * NOTE (§3.3): this schema can never ride on the same request as citations —
 * citations + output_config.format is a 400. Do not "simplify" the two passes
 * into one.
 */

export const CLAIM_SCHEMA = {
  type: "object",
  properties: {
    claims: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          text: {
            type: "string",
            description:
              "A verbatim span copied character-for-character from the answer. Spans must not overlap each other.",
          },
          status: {
            type: "string",
            enum: ["documented", "inferred", "speculative"],
          },
          confidence: { type: "string", enum: ["high", "medium", "low"] },
          basis: {
            type: "string",
            description: "One line: where this comes from.",
          },
          sources: {
            type: "array",
            items: { type: "string" },
            description:
              'Source labels, e.g. "lease.pdf p.4" or a URL for web results.',
          },
          rests_on: {
            type: "array",
            items: { type: "string" },
            description: "ids of other claims this one depends on.",
          },
          breaks_if: {
            type: "string",
            description: "One line: what would falsify this claim.",
          },
        },
        required: [
          "id",
          "text",
          "status",
          "confidence",
          "basis",
          "sources",
          "rests_on",
          "breaks_if",
        ],
        additionalProperties: false,
      },
    },
    unresolved: {
      type: "array",
      items: {
        type: "object",
        properties: {
          question: { type: "string" },
          why_it_matters: { type: "string" },
        },
        required: ["question", "why_it_matters"],
        additionalProperties: false,
      },
    },
    // R2 (contract v2): the one-field addition §9.3 anticipated. It promotes
    // the WALK affordance; it never gates it (docs/walkthrough-spike.md §3).
    is_explanatory: {
      type: "boolean",
      description:
        "True when this answer explains how or why something works, such that walking a reader through it step by step would help.",
    },
  },
  required: ["claims", "unresolved", "is_explanatory"],
  additionalProperties: false,
} as const;

/** System prompt for pass B. Byte-stable — never interpolate anything
 * volatile here (prompt caching, §7). */
export const ANNOTATE_SYSTEM = `You are the annotation pass of a reading interface. You receive a question, a finished answer, and the list of citations the answering model attached to spans of that answer. Your job is to segment the answer into its distinct claims and tag each one.

Rules:
- "text" must be a verbatim span copied character-for-character from the answer. Prefer whole sentences or clauses. Spans must not overlap.
- status: "documented" only when the claim is directly backed by a listed citation (a quoted source or a cited web page). "inferred" when it follows from documented material plus reasonable reasoning. "speculative" when it is a judgment call, prediction, or assumption.
- basis: one plain line saying where the claim comes from.
- sources: name the specific documents/pages or URLs from the citation list that support the claim; empty if none do.
- rests_on: the ids of other claims this claim depends on. Build a real dependency structure, not a chain of everything.
- breaks_if: one plain line naming what would falsify the claim.
- unresolved: questions the answer could not settle and why each matters. These are shown to the user as clickable next questions — phrase them as questions the user could ask next.
- Cover the substantive assertions of the answer; skip pleasantries and restatements of the question.
- is_explanatory: true when the answer explains how or why something works — a mechanism, a chain of reasoning, a concept with parts — such that walking a reader through it one step at a time would genuinely help. False for lookups, lists, short factual answers, and anything that is already one idea.`;

/** System prompt for pass A. Also byte-stable for caching. */
export const ANSWER_SYSTEM = `You are a careful, plainspoken assistant inside a reading-focused interface. Answers are typeset as prose in a serif column — write flowing paragraphs, not bullet walls. When documents are attached, ground what you say in them and cite them; when you searched the web, cite the pages. Distinguish clearly between what the sources establish and what you are inferring. Keep answers focused; do not pad.`;
