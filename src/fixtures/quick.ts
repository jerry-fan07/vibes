/**
 * Quick, no-evidence answer: "Why do we say 'o'clock'?" — no documents, no
 * search, minimal thinking, one uncited block. The claim board here should
 * read as thin on purpose: no citations exist, so nothing can be documented.
 */

import type { FixtureScript } from "../transport/types";
import { ClaimsBuilder, ScriptBuilder } from "./builder";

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

export const quickFixture: FixtureScript = {
  id: "quick",
  match: ["o'clock", "oclock", "why do we say"],
  documents: [],
  answer: script.build(),
  annotation: annotation.build(),
};
