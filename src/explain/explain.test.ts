import { describe, expect, it } from "vitest";
import { ExplainStreamParser } from "./streamParser";
import { buildWalkthrough } from "./process";
import {
  extractBoolean,
  extractCompleteString,
  extractArrayObjects,
} from "../lib/jsonScan";
import { ClaimStreamParser } from "../claims/streamParser";
import { buildClaimSet } from "../claims/process";
import type { AnswerBlock, Citation, RawClaim, RawStep } from "../lib/types";

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/** Field order matters here, not just field content: these objects get
 * JSON.stringify'd and fed to the parser a few characters at a time, so they
 * have to arrive in the order constrained decoding actually emits — which is
 * EXPLAIN_SCHEMA's property order, `id` first. */
function step(over: Partial<RawStep> & { id: string }): RawStep {
  return {
    id: over.id,
    kind: over.kind ?? "concept",
    text: over.text ?? `text for ${over.id}`,
    builds_on: over.builds_on ?? [],
    claim_refs: over.claim_refs ?? [],
    source_span: over.source_span ?? "",
    choices: over.choices ?? [],
    answer_index: over.answer_index ?? 0,
  };
}

const PROSE =
  "A lease is a contract, but not the only thing binding your landlord.\n\n" +
  "The rent clause asks for sixty days of written notice. " +
  "The email gives forty-five, which is not sixty.";

const CITE_LEASE: Citation = {
  kind: "page",
  documentTitle: "lease.pdf",
  documentIndex: 0,
  citedText: "sixty (60) days' written notice",
  startPage: 4,
  endPage: 4,
};

/** Block 2 covers the second paragraph and carries the citation. */
const PROSE_BLOCKS: AnswerBlock[] = [
  { start: 0, end: PROSE.indexOf("The rent clause"), citations: [] },
  { start: PROSE.indexOf("The rent clause"), end: PROSE.length, citations: [CITE_LEASE] },
];

// ---------------------------------------------------------------------------
// jsonScan — the shared scanning core
// ---------------------------------------------------------------------------

describe("jsonScan", () => {
  it("withholds a string value until its closing quote arrives", () => {
    expect(extractCompleteString('{"summary": "half wri', "summary")).toBeNull();
    expect(extractCompleteString('{"summary": "all of it"}', "summary")).toBe(
      "all of it",
    );
  });

  it("handles escapes inside a string value", () => {
    expect(
      extractCompleteString('{"summary": "he said \\"no\\" firmly"}', "summary"),
    ).toBe('he said "no" firmly');
  });

  it("is not fooled by a quote that is part of the value", () => {
    // the closing quote of the *value* is the one after `firmly`
    expect(extractCompleteString('{"summary": "a \\" b"', "summary")).toBe('a " b');
  });

  it("withholds a boolean until the literal is complete", () => {
    expect(extractBoolean('{"is_explanatory": tru', "is_explanatory")).toBeNull();
    expect(extractBoolean('{"is_explanatory": true}', "is_explanatory")).toBe(true);
    expect(extractBoolean('{"is_explanatory": false}', "is_explanatory")).toBe(
      false,
    );
  });

  it("returns null for a key that has not arrived", () => {
    expect(extractBoolean('{"steps": []', "is_explanatory")).toBeNull();
    expect(extractCompleteString('{"steps": []', "summary")).toBeNull();
  });

  it("ignores an incomplete trailing object in an array", () => {
    const buf = '{"steps": [{"id":"s1"},{"id":"s2"';
    expect(extractArrayObjects(buf, "steps")).toEqual(['{"id":"s1"}']);
  });
});

// ---------------------------------------------------------------------------
// ExplainStreamParser
// ---------------------------------------------------------------------------

describe("ExplainStreamParser", () => {
  const doc = JSON.stringify({
    steps: [
      step({ id: "s1", text: "first" }),
      step({ id: "s2", text: "second", builds_on: ["s1"] }),
    ],
    summary: "the short version",
  });

  it("emits steps incrementally across arbitrary chunk boundaries", () => {
    const parser = new ExplainStreamParser();
    const seen: RawStep[] = [];
    let summary: string | undefined;
    for (let i = 0; i < doc.length; i += 7) {
      const out = parser.push(doc.slice(i, i + 7));
      seen.push(...out.steps);
      if (out.summary !== undefined) summary = out.summary;
    }
    const tail = parser.finish();
    seen.push(...tail.steps);
    expect(seen.map((s) => s.id)).toEqual(["s1", "s2"]);
    expect(summary).toBe("the short version");
  });

  it("emits the first step before the second is complete", () => {
    const parser = new ExplainStreamParser();
    const upTo = doc.indexOf('{"id":"s2"') + 12;
    const out = parser.push(doc.slice(0, upTo));
    expect(out.steps.map((s) => s.id)).toEqual(["s1"]);
    expect(out.summary).toBeUndefined();
  });

  it("emits each step exactly once", () => {
    const parser = new ExplainStreamParser();
    const all: RawStep[] = [];
    all.push(...parser.push(doc.slice(0, 40)).steps);
    all.push(...parser.push(doc.slice(40)).steps);
    all.push(...parser.finish().steps);
    expect(all.map((s) => s.id)).toEqual(["s1", "s2"]);
  });

  it("drops a step whose shape does not match the contract", () => {
    const parser = new ExplainStreamParser();
    const bad = JSON.stringify({
      steps: [{ id: "s1", kind: "nonsense", text: "x" }, step({ id: "s2" })],
      summary: "s",
    });
    const out = parser.push(bad);
    expect(out.steps.map((s) => s.id)).toEqual(["s2"]);
  });
});

// ---------------------------------------------------------------------------
// The claim parser's contract-v2 addition
// ---------------------------------------------------------------------------

describe("ClaimStreamParser (contract v2)", () => {
  it("emits is_explanatory once, when the literal completes", () => {
    const parser = new ClaimStreamParser();
    const doc = '{"claims": [], "unresolved": [], "is_explanatory": true}';
    const first = parser.push(doc.slice(0, doc.indexOf("tru") + 3));
    expect(first.isExplanatory).toBeUndefined();
    const second = parser.push(doc.slice(doc.indexOf("tru") + 3));
    expect(second.isExplanatory).toBe(true);
    // and never again
    expect(parser.finish().isExplanatory).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// buildWalkthrough — the graph
// ---------------------------------------------------------------------------

describe("buildWalkthrough graph validation", () => {
  it("drops builds_on ids that do not exist", () => {
    const w = buildWalkthrough(
      "a1",
      PROSE,
      PROSE_BLOCKS,
      [step({ id: "s1" }), step({ id: "s2", builds_on: ["s1", "ghost"] })],
      "",
      undefined,
      false,
    );
    expect(w.steps[1].buildsOn).toEqual(["s1"]);
  });

  it("drops forward references, so the graph is always acyclic", () => {
    const w = buildWalkthrough(
      "a1",
      PROSE,
      PROSE_BLOCKS,
      [
        step({ id: "s1", builds_on: ["s2"] }), // points at a later step
        step({ id: "s2", builds_on: ["s1"] }),
      ],
      "",
      undefined,
      false,
    );
    expect(w.steps[0].buildsOn).toEqual([]);
    expect(w.steps[1].buildsOn).toEqual(["s1"]);
  });

  it("drops a self-edge", () => {
    const w = buildWalkthrough(
      "a1",
      PROSE,
      PROSE_BLOCKS,
      [step({ id: "s1", builds_on: ["s1"] })],
      "",
      undefined,
      false,
    );
    expect(w.steps[0].buildsOn).toEqual([]);
  });

  it("computes depth as the longest path from a root, not the shortest", () => {
    // s4 has a short parent (s1, depth 0) and a long one (s3, depth 2)
    const w = buildWalkthrough(
      "a1",
      PROSE,
      PROSE_BLOCKS,
      [
        step({ id: "s1" }),
        step({ id: "s2", builds_on: ["s1"] }),
        step({ id: "s3", builds_on: ["s2"] }),
        step({ id: "s4", builds_on: ["s1", "s3"] }),
      ],
      "",
      undefined,
      false,
    );
    expect(w.steps.map((s) => s.depth)).toEqual([0, 1, 2, 3]);
  });
});

// ---------------------------------------------------------------------------
// buildWalkthrough — claim_refs
// ---------------------------------------------------------------------------

function claim(over: Partial<RawClaim> & { id: string; text: string }): RawClaim {
  return {
    status: "inferred",
    confidence: "medium",
    basis: "",
    sources: [],
    rests_on: [],
    breaks_if: "",
    ...over,
  };
}

describe("buildWalkthrough claim_refs", () => {
  const answerText =
    "The rent clause asks for sixty days of written notice. The email gives forty-five.";
  const claimSet = buildClaimSet(
    "a1",
    answerText,
    [{ start: 0, end: answerText.length, citations: [] }],
    [
      claim({ id: "c1", text: "The rent clause asks for sixty days of written notice." }),
      claim({ id: "c2", text: "The email gives forty-five." }),
    ],
    [],
  );

  it("resolves request-scoped claim ids to claim hashes", () => {
    const w = buildWalkthrough(
      "a1",
      PROSE,
      PROSE_BLOCKS,
      [step({ id: "s1", claim_refs: ["c2"] })],
      "",
      claimSet,
      false,
    );
    expect(w.steps[0].claimHashes).toEqual([
      claimSet.claims.find((c) => c.id === "c2")!.hash,
    ]);
  });

  it("drops refs to claims that do not exist", () => {
    const w = buildWalkthrough(
      "a1",
      PROSE,
      PROSE_BLOCKS,
      [step({ id: "s1", claim_refs: ["c1", "c99"] })],
      "",
      claimSet,
      false,
    );
    expect(w.steps[0].claimHashes).toHaveLength(1);
  });

  it("resolves a ref to a claim that the overlap merge absorbed", () => {
    // c2's span sits inside c1's, so the merge keeps c1 and absorbs c2 —
    // a claim_ref naming c2 is still a correct reference and must land on c1.
    const merged = buildClaimSet(
      "a1",
      answerText,
      [{ start: 0, end: answerText.length, citations: [] }],
      [
        claim({
          id: "c1",
          text: "The rent clause asks for sixty days of written notice.",
        }),
        claim({ id: "c2", text: "sixty days of written notice" }),
      ],
      [],
    );
    expect(merged.claims).toHaveLength(1);
    expect(merged.claims[0].absorbedIds).toContain("c2");

    const w = buildWalkthrough(
      "a1",
      PROSE,
      PROSE_BLOCKS,
      [step({ id: "s1", claim_refs: ["c2"] })],
      "",
      merged,
      false,
    );
    expect(w.steps[0].claimHashes).toEqual([merged.claims[0].hash]);
  });

  it("survives an answer that was never annotated", () => {
    const w = buildWalkthrough(
      "a1",
      PROSE,
      PROSE_BLOCKS,
      [step({ id: "s1", claim_refs: ["c1"] })],
      "",
      undefined,
      false,
    );
    expect(w.steps[0].claimHashes).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// buildWalkthrough — anchoring & the citation join
// ---------------------------------------------------------------------------

describe("buildWalkthrough anchoring", () => {
  it("anchors source_span, not the rewritten display text", () => {
    const w = buildWalkthrough(
      "a1",
      PROSE,
      PROSE_BLOCKS,
      [
        step({
          id: "s1",
          text: "Sixty days is the bar, and the email misses it.", // nowhere in PROSE
          source_span: "The rent clause asks for sixty days of written notice.",
        }),
      ],
      "",
      undefined,
      true,
    );
    const anchor = w.steps[0].anchor!;
    expect(anchor).not.toBeNull();
    expect(PROSE.slice(anchor.start, anchor.end)).toBe(
      "The rent clause asks for sixty days of written notice.",
    );
  });

  it("joins citations from the prose blocks the anchor overlaps", () => {
    const w = buildWalkthrough(
      "a1",
      PROSE,
      PROSE_BLOCKS,
      [
        step({
          id: "s1",
          source_span: "The rent clause asks for sixty days of written notice.",
        }),
        step({
          id: "s2",
          source_span: "A lease is a contract",
        }),
      ],
      "",
      undefined,
      true,
    );
    expect(w.steps[0].citationBacking).toEqual([CITE_LEASE]);
    expect(w.steps[1].citationBacking).toEqual([]); // block 1 carries none
  });

  it("leaves a synthesised step unanchored and uncited, without failing", () => {
    const w = buildWalkthrough(
      "a1",
      PROSE,
      PROSE_BLOCKS,
      [step({ id: "s1", source_span: "" })],
      "",
      undefined,
      true,
    );
    expect(w.steps[0].anchor).toBeNull();
    expect(w.steps[0].citationBacking).toEqual([]);
  });

  it("leaves a span that is not in the prose unanchored", () => {
    const w = buildWalkthrough(
      "a1",
      PROSE,
      PROSE_BLOCKS,
      [step({ id: "s1", source_span: "an entirely unrelated sentence about otters" })],
      "",
      undefined,
      true,
    );
    expect(w.steps[0].anchor).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// buildWalkthrough — checks
// ---------------------------------------------------------------------------

describe("buildWalkthrough checks", () => {
  const grade = (over: Partial<RawStep>) =>
    buildWalkthrough(
      "a1",
      PROSE,
      PROSE_BLOCKS,
      [step({ id: "s1", kind: "check", ...over })],
      "",
      undefined,
      false,
    ).steps[0].answerIndex;

  it("keeps a valid answer index", () => {
    expect(grade({ choices: ["a", "b", "c"], answer_index: 2 })).toBe(2);
  });

  it("marks an out-of-range answer index ungradable rather than clamping it", () => {
    // Clamping would silently mark a different option correct — worse than
    // showing the question without grading it.
    expect(grade({ choices: ["a", "b"], answer_index: 7 })).toBe(-1);
    expect(grade({ choices: ["a", "b"], answer_index: -1 })).toBe(-1);
  });

  it("marks a check with fewer than two choices ungradable", () => {
    expect(grade({ choices: ["only one"], answer_index: 0 })).toBe(-1);
    expect(grade({ choices: [], answer_index: 0 })).toBe(-1);
  });

  it("never marks a non-check gradable", () => {
    const w = buildWalkthrough(
      "a1",
      PROSE,
      PROSE_BLOCKS,
      [step({ id: "s1", kind: "concept", choices: ["a", "b"], answer_index: 1 })],
      "",
      undefined,
      false,
    );
    expect(w.steps[0].answerIndex).toBe(-1);
  });
});

// ---------------------------------------------------------------------------
// buildWalkthrough — identity & shape
// ---------------------------------------------------------------------------

describe("buildWalkthrough identity", () => {
  it("stamps step hashes keyed on text + answer id, distinct from claims", () => {
    const a = buildWalkthrough("a1", PROSE, [], [step({ id: "s1", text: "x" })], "", undefined, false);
    const b = buildWalkthrough("a2", PROSE, [], [step({ id: "s1", text: "x" })], "", undefined, false);
    expect(a.steps[0].hash).toMatch(/^st_/);
    expect(a.steps[0].hash).not.toBe(b.steps[0].hash);
    expect(
      buildWalkthrough("a1", PROSE, [], [step({ id: "sX", text: "x" })], "", undefined, false)
        .steps[0].hash,
    ).toBe(a.steps[0].hash); // identity is content, not the request-scoped id
  });

  it("carries the contract version, the prose and the evidence flag", () => {
    const w = buildWalkthrough("a1", PROSE, PROSE_BLOCKS, [], "short", undefined, true);
    expect(w.contractVersion).toBe(1);
    expect(w.answerId).toBe("a1");
    expect(w.prose).toBe(PROSE);
    expect(w.summary).toBe("short");
    expect(w.fromEvidence).toBe(true);
    expect(w.steps).toEqual([]);
  });
});
