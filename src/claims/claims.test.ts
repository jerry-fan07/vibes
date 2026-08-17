import { describe, expect, it } from "vitest";
import { normalizeWithMap, normalizePlain, toOriginalSpan } from "./normalize";
import { anchorAll } from "./anchor";
import { buildClaimSet } from "./process";
import { claimHash } from "./hash";
import { ClaimStreamParser } from "./streamParser";
import type { AnswerBlock, RawClaim } from "../lib/types";

// ---------------------------------------------------------------------------
// normalize
// ---------------------------------------------------------------------------

describe("normalizeWithMap", () => {
  it("collapses whitespace and maps back to original indices", () => {
    const input = "hello   world\n\nagain";
    const n = normalizeWithMap(input);
    expect(n.text).toBe("hello world again");
    // "world" starts at norm index 6, original index 8
    expect(n.map[6]).toBe(8);
    const span = toOriginalSpan(n, 6, 11);
    expect(input.slice(span.start, span.end)).toBe("world");
  });

  it("unifies curly quotes and dashes", () => {
    const n = normalizeWithMap("it’s “fine” — mostly");
    expect(n.text).toBe(`it's "fine" - mostly`);
  });

  it("trims leading and trailing whitespace", () => {
    expect(normalizePlain("  a b  ")).toBe("a b");
  });
});

// ---------------------------------------------------------------------------
// anchor
// ---------------------------------------------------------------------------

const ANSWER =
  "Your lease caps rent increases at once per year. The landlord must give sixty days' notice.\n\n" +
  "Because the emails show no notice was sent, a March increase would not be enforceable. " +
  "This is a judgment call based on the timeline you described.";

describe("anchorAll", () => {
  it("anchors exact verbatim spans (across whitespace differences)", () => {
    const anchors = anchorAll(ANSWER, [
      "Your lease caps rent increases at once per year.",
      "a March increase would not be enforceable",
    ]);
    expect(anchors[0]).not.toBeNull();
    expect(anchors[0]!.fuzzy).toBe(false);
    expect(ANSWER.slice(anchors[0]!.start, anchors[0]!.end)).toBe(
      "Your lease caps rent increases at once per year.",
    );
    expect(ANSWER.slice(anchors[1]!.start, anchors[1]!.end)).toBe(
      "a March increase would not be enforceable",
    );
  });

  it("anchors when the model used curly quotes the answer wrote straight", () => {
    const anchors = anchorAll(ANSWER, [
      "The landlord must give sixty days’ notice.",
    ]);
    expect(anchors[0]).not.toBeNull();
    expect(anchors[0]!.fuzzy).toBe(false);
  });

  it("falls back to fuzzy matching on near-verbatim spans", () => {
    const anchors = anchorAll(ANSWER, [
      // one word changed: "shows" vs "show"
      "the emails shows no notice was sent",
    ]);
    expect(anchors[0]).not.toBeNull();
    expect(anchors[0]!.fuzzy).toBe(true);
    const got = ANSWER.slice(anchors[0]!.start, anchors[0]!.end);
    expect(got).toContain("no notice was sent");
  });

  it("returns null for text not in the answer", () => {
    const anchors = anchorAll(ANSWER, [
      "the moon is made of a different substance entirely",
    ]);
    expect(anchors[0]).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// join + downgrade + merge
// ---------------------------------------------------------------------------

function raw(partial: Partial<RawClaim> & { id: string; text: string }): RawClaim {
  return {
    status: "inferred",
    confidence: "medium",
    basis: "b",
    sources: [],
    rests_on: [],
    breaks_if: "x",
    ...partial,
  };
}

describe("buildClaimSet", () => {
  const blocks: AnswerBlock[] = [
    {
      start: 0,
      end: 92, // first paragraph — cited
      citations: [
        {
          kind: "page",
          documentTitle: "lease.pdf",
          documentIndex: 0,
          citedText: "Rent may be adjusted no more than once per twelve-month period.",
          startPage: 4,
          endPage: 4,
        },
      ],
    },
    { start: 92, end: ANSWER.length, citations: [] },
  ];

  it("joins citations to claims whose spans overlap cited blocks", () => {
    const set = buildClaimSet("ans-1", ANSWER, blocks, [
      raw({
        id: "c1",
        text: "Your lease caps rent increases at once per year.",
        status: "documented",
      }),
    ], []);
    expect(set.claims[0].citationBacking).toHaveLength(1);
    expect(set.claims[0].downgraded).toBe(false);
    expect(set.claims[0].effectiveStatus).toBe("documented");
  });

  it('downgrades "documented" claims with no citation backing to inferred', () => {
    const set = buildClaimSet("ans-1", ANSWER, blocks, [
      raw({
        id: "c2",
        text: "a March increase would not be enforceable",
        status: "documented", // model grading its own homework
      }),
    ], []);
    expect(set.claims[0].citationBacking).toHaveLength(0);
    expect(set.claims[0].downgraded).toBe(true);
    expect(set.claims[0].status).toBe("documented"); // original label kept
    expect(set.claims[0].effectiveStatus).toBe("inferred");
  });

  it("keeps unanchorable claims, without an anchor", () => {
    const set = buildClaimSet("ans-1", ANSWER, blocks, [
      raw({ id: "c3", text: "entirely fabricated span" }),
    ], []);
    expect(set.claims).toHaveLength(1);
    expect(set.claims[0].anchor).toBeNull();
    expect(set.claims[0].citationBacking).toHaveLength(0);
  });

  it("merges overlapping spans, keeps larger, unions metadata, remaps rests_on", () => {
    const set = buildClaimSet("ans-1", ANSWER, blocks, [
      raw({
        id: "c1",
        text: "Your lease caps rent increases at once per year. The landlord must give sixty days' notice.",
        sources: ["lease.pdf p.4"],
      }),
      raw({
        id: "c2",
        text: "The landlord must give sixty days' notice.",
        sources: ["lease.pdf p.6"],
      }),
      raw({
        id: "c3",
        text: "a March increase would not be enforceable",
        rests_on: ["c2"],
      }),
    ], []);
    expect(set.claims).toHaveLength(2);
    const kept = set.claims.find((c) => c.id === "c1")!;
    expect(kept.sources.sort()).toEqual(["lease.pdf p.4", "lease.pdf p.6"]);
    const dependent = set.claims.find((c) => c.id === "c3")!;
    expect(dependent.rests_on).toEqual(["c1"]); // remapped from absorbed c2
  });

  it("stamps stable hashes keyed on text + answer id", () => {
    const a = claimHash("same text", "ans-1");
    const b = claimHash("same text", "ans-1");
    const c = claimHash("same text", "ans-2");
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
});

// ---------------------------------------------------------------------------
// streaming parser
// ---------------------------------------------------------------------------

describe("ClaimStreamParser", () => {
  const claim1 = {
    id: "c1",
    text: "t1",
    status: "documented",
    confidence: "high",
    basis: "b1",
    sources: ["s"],
    rests_on: [],
    breaks_if: "x",
  };
  const claim2 = { ...claim1, id: "c2", text: 'has "quotes" and {braces}' };
  const full = JSON.stringify({
    claims: [claim1, claim2],
    unresolved: [{ question: "q?", why_it_matters: "because" }],
  });

  it("emits claims incrementally across arbitrary chunk boundaries", () => {
    for (const chunkSize of [1, 3, 7, 20, full.length]) {
      const parser = new ClaimStreamParser();
      const got: string[] = [];
      let unresolved = 0;
      for (let i = 0; i < full.length; i += chunkSize) {
        const res = parser.push(full.slice(i, i + chunkSize));
        got.push(...res.claims.map((c) => c.id));
        unresolved += res.unresolved.length;
      }
      const final = parser.finish();
      got.push(...final.claims.map((c) => c.id));
      unresolved += final.unresolved.length;
      expect(got).toEqual(["c1", "c2"]);
      expect(unresolved).toBe(1);
    }
  });

  it("emits the first claim before the second is complete", () => {
    const parser = new ClaimStreamParser();
    const cut = full.indexOf('"c2"'); // mid-way through claim 2
    const res = parser.push(full.slice(0, cut));
    expect(res.claims.map((c) => c.id)).toEqual(["c1"]);
  });
});
