/**
 * Quick, no-evidence answer: "Why do we say 'o'clock'?" — no documents, no
 * search, minimal thinking, one uncited block. The claim board here should
 * read as thin on purpose: no citations exist, so nothing can be documented.
 */

import type { FixtureScript } from "../transport/types";
import { ClaimsBuilder, ScriptBuilder, WalkBuilder } from "./builder";

const ANSWER =
  "O'clock is a contraction of the older phrase of the clock. Clocks were a relatively new and notable technology in the 1600s, so saying three of the clock specified you meant clock-time rather than counting hours some other way, like counting from sunrise. Over a couple of centuries of the wore down to o', the same way jack of the lantern wore down to jack-o'-lantern.";

const CONTRACTION_ORIGIN = ANSWER.slice(0, ANSWER.indexOf(". Clocks")) + ".";
const CLOCK_TIME_SPECIFICITY = ANSWER.slice(
  ANSWER.indexOf("saying three of the clock"),
  ANSWER.indexOf(", like counting from sunrise"),
);
const WORE_DOWN = ANSWER.slice(ANSWER.indexOf("of the wore down to o'"));

const script = new ScriptBuilder()
  .pause(100)
  .think(600)
  .pause(150)
  .text(ANSWER)
  .endBlock([])
  .usage({
    inputTokens: 150,
    outputTokens: 90,
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: 0,
    webSearchRequests: 0,
  })
  .done({ reason: "end_turn" });

const answerText = script.getAnswerText();

const annotation = new ClaimsBuilder(answerText)
  .pause(400)
  .claim(
    {
      id: "c1",
      text: CONTRACTION_ORIGIN,
      status: "inferred",
      confidence: "medium",
      basis: "Standard etymology, but no source document was provided to cite.",
      sources: [],
      rests_on: [],
      breaks_if: "an earlier attested form predates the of-the-clock etymology",
    },
    600,
  )
  .claim(
    {
      id: "c2",
      text: CLOCK_TIME_SPECIFICITY,
      status: "speculative",
      confidence: "low",
      basis: "Plausible explanation for the phrase's original purpose, not independently verified here.",
      sources: [],
      rests_on: ["c1"],
      breaks_if: "period sources show the phrase was used for a different reason",
    },
    550,
  )
  .claim(
    {
      id: "c3",
      text: WORE_DOWN,
      status: "speculative",
      confidence: "low",
      basis: "Analogy to jack-o'-lantern offered for illustration, not as documented proof of the sound change.",
      sources: [],
      rests_on: ["c1"],
      breaks_if: "the two contractions turn out to have unrelated linguistic histories",
    },
    500,
  )
  .unresolved(
    {
      question: "Is there earlier written evidence of 'of the clock' before the 1600s that would push the origin back further?",
      why_it_matters: "No document was attached to this answer, so the timeline above is unverified.",
    },
    500,
  )
  // The counterpart to the lease fixture's `true`: a short etymology is a
  // fine thing to read and a thin thing to walk through. WALK stays
  // available here, just unpromoted — which is the whole point of resolving
  // §15.2 as "both" (docs/walkthrough-spike.md §3).
  .explanatory(false)
  .usage(
    {
      inputTokens: 220,
      outputTokens: 160,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
      webSearchRequests: 0,
    },
    150,
  )
  .done("ok");


// ---------------------------------------------------------------------------
// Walkthrough (R2) — SINGLE-CALL path, and deliberately the short one.
//
// Six steps and a single check. This is what an honest walkthrough of a thin
// answer looks like: it does not pad to reach twelve steps, and the answer is
// flagged `is_explanatory: false` so the affordance never shouts about it.
// ---------------------------------------------------------------------------

const walkthrough = new WalkBuilder(answerText)
  .pause(450)
  .step({
    id: "s1",
    kind: "concept",
    text: "The phrase is a contraction, which means the modern form is a worn-down version of something longer that people once said in full.",
    builds_on: [],
    claim_refs: ["c1"],
    source_span: "O'clock is a contraction of the older phrase of the clock.",
    choices: [],
    answer_index: 0,
  })
  .step({
    id: "s2",
    kind: "concept",
    text: "To see why anyone bothered saying the longer version, you have to remember that clocks were once new. A technology has to be unusual before people name it out loud.",
    builds_on: ["s1"],
    claim_refs: [],
    source_span:
      "Clocks were a relatively new and notable technology in the 1600s",
    choices: [],
    answer_index: 0,
  })
  .step({
    id: "s3",
    kind: "contrast",
    text: "So the phrase was doing work we no longer need it to do: distinguishing clock-time from the other ways of telling the hour, like counting from sunrise.",
    builds_on: ["s2"],
    claim_refs: ["c2"],
    source_span:
      "saying three of the clock specified you meant clock-time rather than counting hours some other way",
    choices: [],
    answer_index: 0,
  })
  .step({
    id: "s4",
    kind: "check",
    text: "Why would a speaker in 1650 bother with the extra words?",
    builds_on: ["s3"],
    claim_refs: [],
    source_span: "",
    choices: [
      "Because clock-time was one option among several, and needed naming",
      "Because clocks were rare and expensive, so mentioning one was a boast",
      "Because the grammar of the period required it",
    ],
    answer_index: 0,
  })
  .step({
    id: "s5",
    kind: "example",
    text: "Once the distinction stopped mattering, the words carrying it wore away — the same erosion that turned jack of the lantern into jack-o'-lantern.",
    builds_on: ["s3"],
    claim_refs: ["c3"],
    source_span: "the same way jack of the lantern wore down to jack-o'-lantern",
    choices: [],
    answer_index: 0,
  })
  .step({
    id: "s6",
    kind: "concept",
    text: "Which leaves the apostrophe as the only surviving trace: a scar where the missing words used to be.",
    builds_on: ["s5"],
    claim_refs: [],
    source_span: "",
    choices: [],
    answer_index: 0,
  })
  .summary(
    "O'clock is a worn-down contraction of \"of the clock.\" In the 1600s, clocks were new enough that clock-time was one way of telling the hour among several, so saying \"three of the clock\" specified which one you meant rather than, say, counting from sunrise. Once that distinction stopped mattering, the phrase eroded — the same way \"jack of the lantern\" became \"jack-o'-lantern\" — leaving the apostrophe as the only mark of the words that dropped out.",
  )
  .usage(
    {
      inputTokens: 480,
      outputTokens: 420,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
      webSearchRequests: 0,
    },
    140,
  )
  .done("ok");

export const quickFixture: FixtureScript = {
  id: "quick",
  match: ["o'clock", "oclock", "why do we say"],
  documents: [],
  answer: script.build(),
  annotation: annotation.build(),
  walkthrough: walkthrough.build(),
};
