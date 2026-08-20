/**
 * Research-turn demo fixture: "What changed in the EU AI Act's obligations
 * for general-purpose models this year?" — no attached documents, two web
 * searches, a pause_turn continuation, and an answer with web citations. The
 * long thinking/search stretch before any text lands is the point: this is
 * the aura's moment (§4.1).
 */

import type { FixtureScript } from "../transport/types";
import type { Citation } from "../lib/types";
import { ClaimsBuilder, ScriptBuilder, WalkBuilder } from "./builder";

// ---------------------------------------------------------------------------
// Prose
// ---------------------------------------------------------------------------

const P1 =
  "The core obligations for general-purpose AI models haven't been rewritten this year, but two things around them moved: the Commission tightened how the systemic-risk threshold gets applied, and the voluntary Code of Practice that providers use to demonstrate compliance became the de facto enforcement baseline.";
const THRESHOLD_TIGHTENED = P1.slice(
  P1.indexOf("the Commission tightened"),
  P1.indexOf(", and the voluntary"),
);
const CODE_OF_PRACTICE_BASELINE = P1.slice(P1.indexOf("the voluntary Code of Practice"));

const S1 =
  "The GPAI Code of Practice, finalized as a stopgap in 2025, is now being treated by the AI Office as the reference standard for compliance audits, so providers who signed on are getting lighter-touch reviews than those relying solely on the statutory minimum.";
const LIGHTER_TOUCH_REVIEWS = S1.slice(S1.indexOf("providers who signed on"));

const S2 =
  "The bigger technical change is on the systemic-risk side: the Commission's updated guidelines clarify that the 10^25 FLOPs training-compute threshold is now a rebuttable presumption rather than a hard line, meaning a model trained below that figure can still be designated systemic-risk if it reaches broad-enough downstream reach, and one trained above it can seek an exemption with sufficient safety documentation.";
const BELOW_THRESHOLD_STILL_RISK = S2.slice(
  S2.indexOf("a model trained below"),
  S2.indexOf(", and one trained above"),
);
const ABOVE_THRESHOLD_EXEMPTION = S2.slice(S2.indexOf("one trained above it"));

const S3 =
  "For anyone shipping a fine-tuned derivative, the practical upshot is the same either way: you inherit the base model's obligations unless you can show your changes are modification-adjacent rather than a new GPAI model in your own right.";
const INHERIT_OBLIGATIONS = S3.slice(S3.indexOf("you inherit the base model's obligations"));

// ---------------------------------------------------------------------------
// Citations
// ---------------------------------------------------------------------------

const CITE_CODE_OF_PRACTICE: Citation = {
  kind: "web",
  url: "https://artificialintelligenceact.eu/gpai-code-of-practice-update/",
  title: "GPAI Code of Practice: 2026 Update Tracker",
  citedText:
    "The AI Office is treating Code of Practice signatories as presumptively compliant pending formal harmonised standards.",
};

const CITE_THRESHOLD_GUIDELINES: Citation = {
  kind: "web",
  url: "https://digital-strategy.ec.europa.eu/en/library/commission-guidelines-systemic-risk-gpai",
  title: "Commission guidelines on systemic-risk GPAI thresholds",
  citedText: "Compute-based classification operates as a rebuttable presumption, not a bright-line rule.",
};

// ---------------------------------------------------------------------------
// Answer stream
// ---------------------------------------------------------------------------

const script = new ScriptBuilder()
  .pause(200)
  .think(5000)
  .searchQuery("EU AI Act general-purpose AI model obligations 2026 update", 600)
  .searchResults(
    [
      {
        url: "https://digital-strategy.ec.europa.eu/en/policies/ai-act-general-purpose-ai-models",
        title: "General-purpose AI models under the AI Act | Shaping Europe's digital future",
      },
      {
        url: "https://artificialintelligenceact.eu/gpai-code-of-practice-update/",
        title: "GPAI Code of Practice: 2026 Update Tracker",
      },
      {
        url: "https://iapp.org/news/a/eu-ai-act-gpai-obligations-2026/",
        title: "What changed for GPAI providers in 2026 — IAPP",
      },
    ],
    3200,
  )
  .think(6000)
  .searchQuery("GPAI systemic risk compute threshold amendment 2026", 600)
  .searchResults(
    [
      {
        url: "https://digital-strategy.ec.europa.eu/en/library/commission-guidelines-systemic-risk-gpai",
        title: "Commission guidelines on systemic-risk GPAI thresholds",
      },
      {
        url: "https://www.euractiv.com/section/tech/news/eu-revises-compute-threshold-for-frontier-ai-models/",
        title: "EU revises compute threshold for frontier AI models — Euractiv",
      },
      {
        url: "https://artificialintelligenceact.eu/article/51/",
        title: "Article 51 — Classification of GPAI models as systemic risk",
      },
    ],
    3000,
  )
  .continuing(1500)
  .pause(800)
  // Block 1 — scene-setting, no citation.
  .text(P1 + "\n\n")
  .endBlock([])
  // Block 2 — Code of Practice becoming the enforcement baseline, cited.
  .text(S1 + "\n\n")
  .endBlock([CITE_CODE_OF_PRACTICE])
  // Block 3 — the compute-threshold change, cited.
  .text(S2 + "\n\n")
  .endBlock([CITE_THRESHOLD_GUIDELINES])
  // Block 4 — closing, no citation.
  .text(S3)
  .endBlock([])
  .usage({
    inputTokens: 2200,
    outputTokens: 550,
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: 0,
    webSearchRequests: 2,
  })
  .done({ reason: "end_turn" });

const answerText = script.getAnswerText();

// ---------------------------------------------------------------------------
// Annotation stream
// ---------------------------------------------------------------------------

const annotation = new ClaimsBuilder(answerText)
  .pause(700)
  .claim(
    {
      id: "c1",
      text: LIGHTER_TOUCH_REVIEWS,
      status: "documented",
      confidence: "medium",
      basis: "Reported directly by the Code of Practice tracker.",
      sources: ["artificialintelligenceact.eu — GPAI Code of Practice tracker"],
      rests_on: [],
      breaks_if: "the AI Office withdraws presumptive-compliance treatment for signatories",
    },
    650,
  )
  .claim(
    {
      id: "c2",
      text: BELOW_THRESHOLD_STILL_RISK,
      status: "documented",
      confidence: "high",
      basis: "Stated in the Commission's updated guidelines.",
      sources: ["digital-strategy.ec.europa.eu — systemic-risk guidelines"],
      rests_on: [],
      breaks_if: "the guidelines are superseded by a formal harmonised standard",
    },
    600,
  )
  .claim(
    {
      id: "c3",
      text: ABOVE_THRESHOLD_EXEMPTION,
      status: "documented",
      confidence: "high",
      basis: "Stated in the Commission's updated guidelines.",
      sources: ["digital-strategy.ec.europa.eu — systemic-risk guidelines"],
      rests_on: ["c2"],
      breaks_if: "the exemption pathway is narrowed in a future amendment",
    },
    620,
  )
  .claim(
    {
      id: "c4",
      text: THRESHOLD_TIGHTENED,
      status: "inferred",
      confidence: "medium",
      basis: "Summarizes the shift from a bright-line to a rebuttable-presumption threshold.",
      sources: [],
      rests_on: ["c2", "c3"],
      breaks_if: "the presumption is later formalized as a hard line again",
    },
    540,
  )
  .claim(
    {
      id: "c5",
      text: INHERIT_OBLIGATIONS,
      status: "inferred",
      confidence: "medium",
      basis: "Practical conclusion for downstream fine-tuners drawn from the Code of Practice and threshold changes.",
      sources: [],
      rests_on: ["c1", "c2", "c3"],
      breaks_if: "the AI Office publishes a separate carve-out for fine-tuned derivatives",
    },
    720,
  )
  .claim(
    {
      id: "c6",
      text: CODE_OF_PRACTICE_BASELINE,
      status: "speculative",
      confidence: "low",
      basis: "Characterization of enforcement posture, not a formal legal status.",
      sources: [],
      rests_on: [],
      breaks_if: "the AI Office issues a statement disclaiming Code-of-Practice reliance as sufficient",
    },
    500,
  )
  .unresolved(
    {
      question: "Has the AI Office published formal harmonised standards yet, or is the Code of Practice still the only reference?",
      why_it_matters:
        "Once harmonised standards exist, the Code of Practice's presumptive-compliance role may narrow or disappear.",
    },
    550,
  )
  .unresolved(
    {
      question: "Does the model in question sit above or below the revised compute threshold, and has that been independently verified?",
      why_it_matters:
        "The threshold is now a rebuttable presumption, so classification depends on downstream reach as much as raw compute.",
    },
    500,
  )
  .explanatory(true)
  .usage(
    {
      inputTokens: 1400,
      outputTokens: 620,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
      webSearchRequests: 0,
    },
    200,
  )
  .done("ok");


// ---------------------------------------------------------------------------
// Walkthrough (R2, §9.2) — the SINGLE-CALL path.
//
// No documents are attached (the evidence here is searched web pages, already
// cited by the answer), so the live transport makes one structured call and
// skips the prose pass entirely. Steps therefore anchor into the *answer*,
// and their evidence reaches them through claim_refs rather than through
// citations of their own.
// ---------------------------------------------------------------------------

const walkthrough = new WalkBuilder(answerText)
  .pause(500)
  .step({
    id: "s1",
    kind: "concept",
    text: "Nothing in the statute itself was rewritten this year. What moved is the layer around it — how the existing obligations get applied and demonstrated.",
    builds_on: [],
    claim_refs: [],
    source_span:
      "The core obligations for general-purpose AI models haven't been rewritten this year",
    choices: [],
    answer_index: 0,
  })
  .step({
    id: "s2",
    kind: "concept",
    text: "The Code of Practice is voluntary. It was written as a stopgap until formal harmonised standards exist — a way to show compliance, not a source of obligations.",
    builds_on: ["s1"],
    claim_refs: ["c6"],
    source_span: "The GPAI Code of Practice, finalized as a stopgap in 2025",
    choices: [],
    answer_index: 0,
  })
  .step({
    id: "s3",
    kind: "contrast",
    text: "Voluntary is not the same as optional in practice. Once the regulator treats signing as evidence of good faith, not signing starts to cost something — even though nothing formally requires it.",
    builds_on: ["s2"],
    claim_refs: ["c1"],
    source_span:
      "providers who signed on are getting lighter-touch reviews than those relying solely on the statutory minimum",
    choices: [],
    answer_index: 0,
  })
  .step({
    id: "s4",
    kind: "check",
    text: "A provider ignores the Code of Practice entirely and complies with the statute directly. Are they in breach?",
    builds_on: ["s3"],
    claim_refs: [],
    source_span: "",
    choices: [
      "No — the Code is voluntary; they face heavier scrutiny, not liability",
      "Yes — the Code became binding when the AI Office adopted it",
      "Only if they are above the compute threshold",
    ],
    answer_index: 0,
  })
  .step({
    id: "s5",
    kind: "concept",
    text: "The second change is about which models count as systemic-risk in the first place. That classification used to hang on a single compute number.",
    builds_on: ["s1"],
    claim_refs: ["c4"],
    source_span:
      "the Commission's updated guidelines clarify that the 10^25 FLOPs training-compute threshold",
    choices: [],
    answer_index: 0,
  })
  .step({
    id: "s6",
    kind: "concept",
    text: "A rebuttable presumption is a default with a door in it. The number still decides the starting position, but either side can argue their way out of it with evidence.",
    builds_on: ["s5"],
    claim_refs: [],
    source_span: "a rebuttable presumption rather than a hard line",
    choices: [],
    answer_index: 0,
  })
  .step({
    id: "s7",
    kind: "example",
    text: "The door swings both ways. A model under the threshold can still be designated systemic-risk if its downstream reach is broad enough.",
    builds_on: ["s6"],
    claim_refs: ["c2"],
    source_span:
      "a model trained below that figure can still be designated systemic-risk if it reaches broad-enough downstream reach",
    choices: [],
    answer_index: 0,
  })
  .step({
    id: "s8",
    kind: "example",
    text: "And a model over the threshold can seek an exemption, if its safety documentation is good enough to rebut the presumption.",
    builds_on: ["s6"],
    claim_refs: ["c3"],
    source_span: "one trained above it can seek an exemption with sufficient safety documentation",
    choices: [],
    answer_index: 0,
  })
  .step({
    id: "s9",
    kind: "contrast",
    text: "So the compute number changed job. It used to answer the question; now it only decides who has to do the arguing.",
    builds_on: ["s7", "s8"],
    claim_refs: [],
    source_span: "",
    choices: [],
    answer_index: 0,
  })
  .step({
    id: "s10",
    kind: "check",
    text: "Your model trains at 3 × 10^24 FLOPs and is embedded in a product with a hundred million users. What is your position?",
    builds_on: ["s9"],
    claim_refs: [],
    source_span: "",
    choices: [
      "Presumed not systemic-risk, but designable as one on downstream reach",
      "Definitively outside the systemic-risk regime",
      "Systemic-risk, because user count now replaces the compute test",
    ],
    answer_index: 0,
  })
  .step({
    id: "s11",
    kind: "concept",
    text: "Fine-tuning a derivative does not escape any of this. You inherit the base model's obligations unless you can show your changes are modification-adjacent rather than a new model of your own.",
    builds_on: ["s9"],
    claim_refs: ["c5"],
    source_span: "you inherit the base model's obligations",
    choices: [],
    answer_index: 0,
  })
  .summary(
    "The AI Act's general-purpose model obligations were not rewritten this year; two things around them moved. The voluntary GPAI Code of Practice has become the de facto reference standard for compliance audits, so signatories get lighter-touch review while non-signatories face heavier scrutiny without being in breach. And the 10^25 FLOPs systemic-risk threshold is now a rebuttable presumption rather than a bright line, so a smaller model can be designated on downstream reach and a larger one can seek an exemption on safety documentation — the compute figure now decides who carries the argument rather than deciding the outcome. Fine-tuned derivatives inherit the base model's obligations either way.",
  )
  .usage(
    {
      inputTokens: 1600,
      outputTokens: 1100,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
      webSearchRequests: 0,
    },
    160,
  )
  .done("ok");

export const researchFixture: FixtureScript = {
  id: "research",
  match: ["eu ai act", "ai act", "gpai", "general-purpose model", "eu", "search", "research"],
  documents: [],
  answer: script.build(),
  annotation: annotation.build(),
  walkthrough: walkthrough.build(),
};
