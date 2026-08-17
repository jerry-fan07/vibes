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
import { ClaimsBuilder, ScriptBuilder } from "./builder";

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

export const leaseFixture: FixtureScript = {
  id: "lease",
  match: ["rent", "lease", "landlord", "deposit", "repaint"],
  documents: [
    { title: "lease.pdf", filename: "lease.pdf", mimeType: "application/pdf" },
    { title: "emails.txt", filename: "emails.txt", mimeType: "text/plain" },
  ],
  answer: script.build(),
  annotation: annotation.build(),
};
