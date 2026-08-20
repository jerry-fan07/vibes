/**
 * Flagship demo fixture: "Can my landlord raise my rent in March, and can
 * they keep my deposit for the repainting?" — two documents (a lease PDF and
 * an email thread), a warm precise answer with citations into both, and a
 * claim board that demonstrates the full contract: documented claims backed
 * by citations, a rests_on chain, inferred/speculative claims, and — on
 * purpose — one "documented" claim whose block carries no citation, so the
 * client-side join downgrades it to inferred (§3.2).
 */

import type { FixtureScript } from "../transport/types";
import type { Citation } from "../lib/types";
import { ClaimsBuilder, ScriptBuilder, WalkBuilder } from "./builder";

// ---------------------------------------------------------------------------
// Prose — sentences are named so claim spans can be sliced out of the exact
// same string that went into the answer, never retyped.
// ---------------------------------------------------------------------------

const P1 =
  "Those are really two separate questions under your paperwork, and they land differently. The rent increase turns on a notice clause; the deposit question turns on the line between normal wear and tear and something you can actually be billed for. Here's how each one shakes out.";

const S1 =
  "Your lease is explicit about how rent can move: Rent may be adjusted no more than once per twelve-month period, upon sixty (60) days' written notice.";
const RENT_CLAUSE = S1.slice(S1.indexOf("Rent may"));

const S2 =
  "Your landlord's email on January 15th gives notice that the new rent takes effect March 1st.";

const S3 =
  "That gap between January 15th and March 1st is forty-five days, well short of the sixty-day window the lease requires, which means the notice as sent doesn't yet satisfy the clause.";
const NOTICE_SHORTFALL = S3.slice(0, S3.indexOf(", which means"));
const NOTICE_INSUFFICIENT = S3.slice(S3.indexOf("the notice as sent"));

const S4 =
  "On the deposit side, the lease is equally specific: Landlord may deduct from the security deposit only for damage beyond normal wear and tear, and routine repainting between tenancies is not chargeable to the tenant.";
const DEPOSIT_CLAUSE = S4.slice(S4.indexOf("Landlord may deduct"));

const S5 =
  "That clause is paired with a move-out condition report requirement, so any deduction for paint has to be tied to documented damage rather than the fact that a unit is simply due for a fresh coat.";
const PAINT_NEEDS_DOCUMENTATION = S5.slice(S5.indexOf("any deduction for paint"));

const S6 =
  "Put together, you have a reasonable basis to push back on both the timing of the rent increase and a blanket repainting charge.";
const REASONABLE_BASIS = S6.slice(S6.indexOf("you have a reasonable basis"));

const S7 =
  "The strength of that pushback depends on two things you haven't confirmed yet: whether you received anything in writing before the January 15th email, and what condition the walls were actually in when you moved out.";
const WRITING_BEFORE_EMAIL = S7.slice(
  S7.indexOf("whether you received"),
  S7.indexOf(", and what condition"),
);

// ---------------------------------------------------------------------------
// Citations
// ---------------------------------------------------------------------------

const LEASE_DOC = 0; // documents[0] = lease.pdf
const EMAILS_DOC = 1; // documents[1] = emails.txt

const CITE_RENT_CLAUSE: Citation = {
  kind: "page",
  documentTitle: "lease.pdf",
  documentIndex: LEASE_DOC,
  citedText: RENT_CLAUSE,
  startPage: 4,
  endPage: 4,
};

const CITE_NOTICE_EMAIL: Citation = {
  kind: "char",
  documentTitle: "emails.txt",
  documentIndex: EMAILS_DOC,
  citedText:
    "Hi — quick note that rent will go to $2,150 starting March 1st. This email serves as notice.",
  startChar: 512,
  endChar: 608,
};

const CITE_DEPOSIT_CLAUSE: Citation = {
  kind: "page",
  documentTitle: "lease.pdf",
  documentIndex: LEASE_DOC,
  citedText: DEPOSIT_CLAUSE,
  startPage: 7,
  endPage: 7,
};

const CITE_MOVEOUT_REPORT: Citation = {
  kind: "page",
  documentTitle: "lease.pdf",
  documentIndex: LEASE_DOC,
  citedText:
    "A move-out condition report shall be completed jointly by Landlord and Tenant, itemizing any damage beyond normal wear and tear.",
  startPage: 8,
  endPage: 8,
};

// ---------------------------------------------------------------------------
// Answer stream
// ---------------------------------------------------------------------------

const script = new ScriptBuilder()
  .pause(150)
  .think(2500)
  .pause(300)
  // Block 1 — intro, no citation.
  .text(P1 + "\n\n")
  .endBlock([])
  // Block 2 — rent clause, cited to lease.pdf p.4.
  .text(S1 + " ")
  .endBlock([CITE_RENT_CLAUSE])
  // Block 3 — the email notice date, cited to emails.txt.
  .text(S2 + " ")
  .endBlock([CITE_NOTICE_EMAIL])
  // Block 4 — the shortfall conclusion. Deliberately UNCITED: this is the
  // block the "documented but mislabeled" claim (c3) anchors into, so the
  // client-side join demonstrates the downgrade-to-inferred path.
  .text(S3 + "\n\n")
  .endBlock([])
  // Block 5 — deposit clause, cited to lease.pdf p.7.
  .text(S4 + " ")
  .endBlock([CITE_DEPOSIT_CLAUSE])
  // Block 6 — move-out report requirement, cited to lease.pdf p.8.
  .text(S5 + "\n\n")
  .endBlock([CITE_MOVEOUT_REPORT])
  // Block 7 — closing, no citation.
  .text(S6 + " " + S7)
  .endBlock([])
  .usage({
    inputTokens: 34000,
    outputTokens: 600,
    cacheReadInputTokens: 31000,
    cacheCreationInputTokens: 0,
    webSearchRequests: 0,
  })
  .done({ reason: "end_turn" });

const answerText = script.getAnswerText();

// ---------------------------------------------------------------------------
// Annotation stream
// ---------------------------------------------------------------------------

const annotation = new ClaimsBuilder(answerText)
  .pause(900)
  // Documented, backed by block 2's citation.
  .claim(
    {
      id: "c1",
      text: RENT_CLAUSE,
      status: "documented",
      confidence: "high",
      basis: "Lease clause quoted verbatim.",
      sources: ["lease.pdf p.4"],
      rests_on: [],
      breaks_if: "a signed lease rider changes the notice clause",
    },
    700,
  )
  // Documented, backed by block 3's citation.
  .claim(
    {
      id: "c2",
      text: S2,
      status: "documented",
      confidence: "high",
      basis: "Email date quoted from the correspondence.",
      sources: ["emails.txt"],
      rests_on: [],
      breaks_if: "the email thread includes an earlier notice not surfaced here",
    },
    620,
  )
  // "documented" but its span sits in the uncited block 4 — the client
  // downgrades this to inferred at render time.
  .claim(
    {
      id: "c3",
      text: NOTICE_SHORTFALL,
      status: "documented",
      confidence: "medium",
      basis: "Computed from the notice-clause and email-date claims above.",
      sources: ["lease.pdf p.4"],
      rests_on: ["c1", "c2"],
      breaks_if: "the sixty-day requirement is computed from a different trigger date than notice-sent",
    },
    780,
  )
  .claim(
    {
      id: "c4",
      text: NOTICE_INSUFFICIENT,
      status: "inferred",
      confidence: "medium",
      basis: "Direct consequence of the forty-five/sixty day comparison.",
      sources: [],
      rests_on: ["c3"],
      breaks_if: "the landlord already sent an earlier written notice that started the clock sooner",
    },
    540,
  )
  // Documented, backed by block 5's citation.
  .claim(
    {
      id: "c5",
      text: DEPOSIT_CLAUSE,
      status: "documented",
      confidence: "high",
      basis: "Deposit clause quoted verbatim.",
      sources: ["lease.pdf p.7"],
      rests_on: [],
      breaks_if: "the unit sustained damage beyond normal wear and tear",
    },
    690,
  )
  // Documented, backed by block 6's citation.
  .claim(
    {
      id: "c6",
      text: PAINT_NEEDS_DOCUMENTATION,
      status: "documented",
      confidence: "medium",
      basis: "Move-out report requirement paired with the deposit clause.",
      sources: ["lease.pdf p.8"],
      rests_on: ["c5"],
      breaks_if: "the move-out inspection documents wall damage",
    },
    610,
  )
  .claim(
    {
      id: "c7",
      text: REASONABLE_BASIS,
      status: "inferred",
      confidence: "medium",
      basis: "Conclusion drawn from the notice shortfall and the deposit documentation requirement.",
      sources: [],
      rests_on: ["c3", "c5", "c6"],
      breaks_if: "the landlord produces an earlier written notice or documented wall damage",
    },
    850,
  )
  .claim(
    {
      id: "c8",
      text: WRITING_BEFORE_EMAIL,
      status: "speculative",
      confidence: "low",
      basis: "Not established either way by the documents provided.",
      sources: [],
      rests_on: [],
      breaks_if: "records confirm no earlier notice existed",
    },
    480,
  )
  .unresolved(
    {
      question: "Did you receive the rent-increase notice in writing, and when?",
      why_it_matters:
        "If an earlier written notice started the sixty-day clock sooner, the March 1st date could already be valid.",
    },
    550,
  )
  .unresolved(
    {
      question:
        "What condition were the walls in when you moved out, and is there a signed move-out inspection report?",
      why_it_matters:
        "Without documented damage beyond normal wear and tear, the lease doesn't allow the landlord to bill you for repainting.",
    },
    500,
  )
  .explanatory(true)
  .usage(
    {
      inputTokens: 900,
      outputTokens: 700,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
      webSearchRequests: 0,
    },
    200,
  )
  .done("ok");


// ---------------------------------------------------------------------------
// Walkthrough (R2, §9.2) — the EVIDENCE path.
//
// Two documents are attached, so the live transport would run two passes: an
// ordinary answer-shaped call producing fresh, cited explanatory prose, then
// the schema call that structures it. The fixture replays both, which is why
// the steps below anchor into W1-W7 rather than into the answer.
// ---------------------------------------------------------------------------

const W1 =
  "Start with what kind of document you are holding. A lease is a contract, but the two questions you asked are governed by two different clauses inside it, which is why they come apart in the answer.";

const W2 =
  "The rent question turns on a single sentence on page four: Rent may be adjusted no more than once per twelve-month period, upon sixty (60) days' written notice. Two conditions, joined — a frequency limit and a notice period — and the landlord has to clear both, not either.";

const W3 =
  "The frequency limit is not in play here. The notice period is. Your landlord's email of January 15th says rent goes to $2,150 starting March 1st, and it says the email itself is the notice.";

const W4 =
  "So the arithmetic is the argument. January 15th to March 1st is forty-five days. The clause asks for sixty. But notice what that does and does not establish: a clause about when rent may rise is not a clause about whether it may, and reading it as the second is the most common way a tenant overplays a good hand.";

const W5 =
  "The deposit question runs on different machinery — not a deadline but a standard. Page seven says the landlord may deduct only for damage beyond normal wear and tear, and adds that routine repainting between tenancies is not chargeable to the tenant.";

const W6 =
  "That clause does not stand alone. Page eight requires a move-out condition report completed jointly, itemizing damage beyond normal wear and tear. Read together, the two put the burden on the landlord to point at something specific rather than at the general fact that a wall could use a fresh coat.";

const W7 =
  "Which is why your two objections have different shapes. On rent you have an arithmetic objection, and arithmetic is checkable. On the deposit you have an evidentiary objection, and evidence is something one of you has and the other does not. What is missing from your file is the same thing in both cases: a dated record.";

const walkthrough = new WalkBuilder(answerText)
  .pause(400)
  .prose(W1 + "\n\n")
  .proseBlock([])
  .prose(W2 + "\n\n")
  .proseBlock([CITE_RENT_CLAUSE])
  .prose(W3 + "\n\n")
  .proseBlock([CITE_NOTICE_EMAIL])
  .prose(W4 + "\n\n")
  .proseBlock([])
  .prose(W5 + "\n\n")
  .proseBlock([CITE_DEPOSIT_CLAUSE])
  .prose(W6 + "\n\n")
  .proseBlock([CITE_MOVEOUT_REPORT])
  .prose(W7)
  .proseBlock([])
  .pause(200)
  .structuring()
  .step({
    id: "s1",
    kind: "concept",
    text: "Your lease answers your two questions with two different clauses, and the two behave differently. Keeping them apart is most of the work.",
    builds_on: [],
    claim_refs: [],
    source_span:
      "the two questions you asked are governed by two different clauses inside it, which is why they come apart in the answer",
    choices: [],
    answer_index: 0,
  })
  .step({
    id: "s2",
    kind: "concept",
    text: "The rent clause sets two conditions at once: how often rent may move, and how much warning you get before it does. The landlord has to satisfy both of them, not whichever is easier.",
    builds_on: ["s1"],
    claim_refs: ["c1"],
    source_span:
      "Two conditions, joined — a frequency limit and a notice period — and the landlord has to clear both, not either.",
    choices: [],
    answer_index: 0,
  })
  .step({
    id: "s3",
    kind: "example",
    text: "Only one of the two is live in your case. Rent has not moved twice inside a year, so the whole question is the sixty days of written notice.",
    builds_on: ["s2"],
    claim_refs: [],
    source_span: "The frequency limit is not in play here. The notice period is.",
    choices: [],
    answer_index: 0,
  })
  .step({
    id: "s4",
    kind: "example",
    text: "Your landlord's own email fixes both ends of the calculation for you: sent January 15th, effective March 1st, and declaring itself to be the notice.",
    builds_on: ["s3"],
    claim_refs: ["c2"],
    source_span:
      "Your landlord's email of January 15th says rent goes to $2,150 starting March 1st, and it says the email itself is the notice.",
    choices: [],
    answer_index: 0,
  })
  .step({
    id: "s5",
    kind: "concept",
    text: "Forty-five days against a sixty-day requirement. That is the entire rent argument — arithmetic, not interpretation, which is what makes it strong.",
    builds_on: ["s4"],
    claim_refs: ["c3"],
    source_span:
      "January 15th to March 1st is forty-five days. The clause asks for sixty.",
    choices: [],
    answer_index: 0,
  })
  .step({
    id: "s6",
    kind: "contrast",
    text: "But be careful what it establishes. A clause about when rent may rise is not a clause about whether it may. This notice fails; the landlord's right to raise the rent on a properly noticed date survives untouched.",
    builds_on: ["s5"],
    claim_refs: ["c4"],
    source_span:
      "a clause about when rent may rise is not a clause about whether it may, and reading it as the second is the most common way a tenant overplays a good hand",
    choices: [],
    answer_index: 0,
  })
  .step({
    id: "s7",
    kind: "check",
    text: "Your landlord withdraws the January email and sends an identical notice on March 1st, effective June 1st. Does your objection still apply?",
    builds_on: ["s6"],
    claim_refs: [],
    source_span: "",
    choices: [
      "No — ninety days clears the sixty-day requirement",
      "Yes — the first notice was defective, so no increase is possible this year",
      "Only if you never replied to the first email",
    ],
    answer_index: 0,
  })
  .step({
    id: "s8",
    kind: "concept",
    text: "The deposit question runs on different machinery. Not a deadline but a standard: damage beyond normal wear and tear — with repainting named outright as something that does not meet it.",
    builds_on: ["s1"],
    claim_refs: ["c5"],
    source_span:
      "the landlord may deduct only for damage beyond normal wear and tear, and adds that routine repainting between tenancies is not chargeable to the tenant",
    choices: [],
    answer_index: 0,
  })
  .step({
    id: "s9",
    kind: "concept",
    text: "A second clause turns that standard into a procedure. A joint move-out report has to itemize the damage, which means the landlord has to point at something specific rather than assert a general need.",
    builds_on: ["s8"],
    claim_refs: ["c6"],
    source_span:
      "requires a move-out condition report completed jointly, itemizing damage beyond normal wear and tear",
    choices: [],
    answer_index: 0,
  })
  .step({
    id: "s10",
    kind: "contrast",
    text: "So your two objections are not the same species. One you can settle with a calendar. The other depends on a document you may never have been shown.",
    builds_on: ["s6", "s9"],
    claim_refs: ["c7"],
    source_span:
      "On rent you have an arithmetic objection, and arithmetic is checkable. On the deposit you have an evidentiary objection, and evidence is something one of you has and the other does not.",
    choices: [],
    answer_index: 0,
  })
  .step({
    id: "s11",
    kind: "check",
    text: "Which of these would most weaken the rent half of your position?",
    builds_on: ["s5"],
    claim_refs: [],
    source_span: "",
    choices: [
      "An earlier notice, in writing, sent before January 15th",
      "A larger increase than $2,150",
      "The landlord having already repainted the unit",
    ],
    answer_index: 0,
  })
  .step({
    id: "s12",
    kind: "concept",
    text: "Both halves come down to the same missing item, which is why one email can serve both: a dated record. What was sent before January 15th, and what the move-out report actually says.",
    builds_on: ["s10", "s7", "s11"],
    claim_refs: ["c8"],
    source_span:
      "What is missing from your file is the same thing in both cases: a dated record.",
    choices: [],
    answer_index: 0,
  })
  .summary(
    "Your lease governs the two questions through two different clauses. The rent clause requires sixty days' written notice; the landlord's January 15th email gives forty-five, so that notice does not carry the increase — though it leaves the landlord free to notice a later date properly. The deposit clause allows deductions only for damage beyond normal wear and tear, names repainting as non-chargeable, and is paired with a joint move-out report requirement that puts the burden on the landlord to itemize actual damage. The rent objection is arithmetic and you can check it yourself; the deposit objection is evidentiary and turns on a document you may not have seen. Both hinge on the same missing thing: a dated record.",
  )
  .usage(
    {
      inputTokens: 35200,
      outputTokens: 1450,
      cacheReadInputTokens: 31000,
      cacheCreationInputTokens: 0,
      webSearchRequests: 0,
    },
    180,
  )
  .done("ok");

export const leaseFixture: FixtureScript = {
  id: "lease",
  match: ["rent", "lease", "landlord", "deposit", "repaint"],
  documents: [
    { title: "lease.pdf", filename: "lease.pdf", mimeType: "application/pdf" },
    { title: "emails.txt", filename: "emails.txt", mimeType: "text/plain" },
  ],
  answer: script.build(),
  annotation: annotation.build(),
  walkthrough: walkthrough.build(),
};
