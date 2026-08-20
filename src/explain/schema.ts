/**
 * The explanation contract v1 — plan.md §9.2, as amended by the phase-8 spike
 * (docs/walkthrough-spike.md §4).
 *
 * A second schema through the same pipeline as §4: streamed structured
 * output, client-side anchoring, degradation to prose. `builds_on` is
 * deliberately the same graph shape as `rests_on`, so one renderer serves the
 * board and the walkthrough.
 *
 * NOTE (§3.3): like CLAIM_SCHEMA, this can never ride on the same request as
 * citations — citations + output_config.format is a 400. An explanation that
 * rests on evidence therefore goes two-pass, exactly like the answer does.
 * An explanation with no attached documents needs no citations of its own and
 * can be a single structured call.
 */

/** How the three deviations from plan.md §9.2's sketch are spelled here:
 *  - `claim_refs` holds request-scoped claim *ids*, not hashes (a hash keys
 *    on a runtime answer id, so nothing could ever author one);
 *  - `source_span` exists at all, because step `text` is rewritten rather
 *    than verbatim and would otherwise never anchor;
 *  - `choices` / `answer_index` exist at all, because "answering wrong" needs
 *    something to be wrong against.
 * Reasoning in docs/walkthrough-spike.md §4. */
export const EXPLAIN_SCHEMA = {
  type: "object",
  properties: {
    steps: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          kind: {
            type: "string",
            enum: ["concept", "example", "contrast", "check"],
          },
          text: {
            type: "string",
            description:
              "One atomized piece of the explanation, as self-contained prose. For a check step, this is the question.",
          },
          builds_on: {
            type: "array",
            items: { type: "string" },
            description:
              "ids of steps this one depends on. Build a real dependency structure, not a chain of everything.",
          },
          claim_refs: {
            type: "array",
            items: { type: "string" },
            description:
              'ids of claims from the <claims> list that this step explains, e.g. "c3". Empty when none apply.',
          },
          source_span: {
            type: "string",
            description:
              "A verbatim span copied character-for-character from the source text this step distils. Empty string when the step is not drawn from any one span.",
          },
          choices: {
            type: "array",
            items: { type: "string" },
            description:
              'For kind "check": 2-4 answer options, exactly one correct. Empty array for every other kind.',
          },
          answer_index: {
            type: "integer",
            description:
              'For kind "check": the 0-based index of the correct option in "choices". 0 for every other kind.',
          },
        },
        required: [
          "id",
          "kind",
          "text",
          "builds_on",
          "claim_refs",
          "source_span",
          "choices",
          "answer_index",
        ],
        additionalProperties: false,
      },
    },
    summary: {
      type: "string",
      description:
        "One-paragraph version of the whole explanation, used if the steps cannot be rendered.",
    },
  },
  required: ["steps", "summary"],
  additionalProperties: false,
} as const;

/**
 * System prompt for the structuring pass. Byte-stable — never interpolate
 * anything volatile here (prompt caching, §7).
 *
 * Deliberately says nothing about *which* prose it is structuring: the
 * single-call path hands it the answer, the evidence path hands it a fresh
 * explanation. Keeping the prompt identical across both keeps the cached
 * prefix identical across both.
 */
export const EXPLAIN_SYSTEM = `You are the explanation pass of a reading interface. You receive a question, a piece of source text that answers it, and the list of claims already extracted from that answer. Your job is to break the explanation into atomized steps that build on each other, so a reader can walk through it one piece at a time.

Rules:
- Each step's "text" is one self-contained idea, written as plain prose a person could read aloud. Rewrite freely — you are teaching, not quoting. Two or three sentences at most.
- "source_span" must be a verbatim span copied character-for-character from the source text that the step is drawn from. Use the empty string when a step is a bridge you wrote rather than a distillation of any one passage. Do not paraphrase into this field.
- "builds_on": the ids of the steps a reader must already understand. The first step builds on nothing. Order steps so that everything a step builds on comes earlier.
- kind: "concept" introduces an idea; "example" makes a concept concrete; "contrast" distinguishes two things that are easily confused; "check" is a comprehension question.
- Include a "check" every four to six steps, and always after the hardest turn in the argument. A check's "builds_on" must name the step it is checking, first. Its "choices" must contain exactly one correct option and two or three genuinely tempting wrong ones — a wrong answer should reflect a real misunderstanding, not carelessness. "answer_index" is the index of the correct one.
- "claim_refs": the ids of claims from the <claims> list that a step explains. Leave empty when no listed claim matches.
- Aim for eight to sixteen steps. Cover the reasoning, not the pleasantries.
- "summary": one paragraph that would stand on its own if none of the above could be shown.`;

/**
 * The instruction turn appended to the conversation on the evidence path.
 *
 * This rides on an ordinary `stream()` call — same ANSWER_SYSTEM, same
 * document prefix, same history — precisely so the 1-hour document cache
 * breakpoint still hits (docs/walkthrough-spike.md §4.3). It must therefore
 * be byte-stable, and it must never enter `conversation.messages`.
 */
export const EXPLAIN_PROSE_INSTRUCTION = `Now teach me that answer, rather than restating it.

Write a walkthrough of the reasoning: start from what a reader has to understand first, build one step at a time, and make each move explicit rather than assumed. Where the documents settle something, say so and cite them as you go. Where the answer was inferring or guessing, say that too. Prose only — no headings, no numbered lists.`;
