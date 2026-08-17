import { describe, expect, it } from "vitest";
import { FIXTURES, pickFixture } from "./index";
import type { FixtureScript } from "../transport/types";
import type { RawClaim } from "../lib/types";

/** Reconstructs the concatenated answer text from a script's text events —
 * the same way the real transport would build it while streaming. */
function answerTextOf(script: FixtureScript): string {
  let text = "";
  for (const { event } of script.answer) {
    if (event.type === "text") text += event.text;
  }
  return text;
}

function blocksOf(script: FixtureScript) {
  return script.answer
    .map((e) => e.event)
    .filter((e): e is Extract<typeof e, { type: "block" }> => e.type === "block");
}

function claimsOf(script: FixtureScript): RawClaim[] {
  return script.annotation
    .map((e) => e.event)
    .filter((e): e is Extract<typeof e, { type: "claim" }> => e.type === "claim")
    .map((e) => e.claim);
}

/** Number of "documented" claims per fixture whose span deliberately falls
 * outside any cited block — ie. claims the client-side join is expected to
 * downgrade to inferred. Only lease.ts authors one, on purpose (§3.2 demo). */
const EXPECTED_DOWNGRADE_COUNT: Record<string, number> = {
  lease: 1,
  research: 0,
  quick: 0,
};

describe("fixtures", () => {
  for (const script of FIXTURES) {
    describe(script.id, () => {
      const answerText = answerTextOf(script);
      const blocks = blocksOf(script);
      const claims = claimsOf(script);

      it("has contiguous, ascending block ranges spanning the whole answer", () => {
        expect(blocks.length).toBeGreaterThan(0);
        let cursor = 0;
        for (const block of blocks) {
          expect(block.start).toBe(cursor);
          expect(block.end).toBeGreaterThanOrEqual(block.start);
          cursor = block.end;
        }
        expect(cursor).toBe(answerText.length);
      });

      it("every claim's text is a verbatim substring of the answer", () => {
        for (const claim of claims) {
          expect(answerText.includes(claim.text)).toBe(true);
        }
      });

      it("rests_on edges only reference claim ids that exist in this script", () => {
        const ids = new Set(claims.map((c) => c.id));
        for (const claim of claims) {
          for (const dep of claim.rests_on) {
            expect(ids.has(dep)).toBe(true);
          }
        }
      });

      it("documented claims overlap a cited block, except the intentional downgrade demo", () => {
        const citedRanges = blocks
          .filter((b) => b.citations.length > 0)
          .map((b) => ({ start: b.start, end: b.end }));

        const documented = claims.filter((c) => c.status === "documented");
        let orphanCount = 0;
        for (const claim of documented) {
          const start = answerText.indexOf(claim.text);
          expect(start).toBeGreaterThanOrEqual(0);
          const end = start + claim.text.length;
          const overlaps = citedRanges.some((r) => start < r.end && end > r.start);
          if (!overlaps) orphanCount++;
        }
        expect(orphanCount).toBe(EXPECTED_DOWNGRADE_COUNT[script.id] ?? 0);
      });

      it("has at least one unresolved question", () => {
        const unresolvedCount = script.annotation.filter(
          (e) => e.event.type === "unresolved",
        ).length;
        expect(unresolvedCount).toBeGreaterThanOrEqual(1);
      });

      it("ends the answer and annotation streams with usage + done", () => {
        const answerTypes = script.answer.map((e) => e.event.type);
        expect(answerTypes[answerTypes.length - 2]).toBe("usage");
        expect(answerTypes[answerTypes.length - 1]).toBe("done");

        const annotationTypes = script.annotation.map((e) => e.event.type);
        expect(annotationTypes[annotationTypes.length - 2]).toBe("usage");
        expect(annotationTypes[annotationTypes.length - 1]).toBe("done");
      });

      it("every delayMs is a non-negative number", () => {
        for (const { delayMs } of script.answer) {
          expect(delayMs).toBeGreaterThanOrEqual(0);
        }
        for (const { delayMs } of script.annotation) {
          expect(delayMs).toBeGreaterThanOrEqual(0);
        }
      });
    });
  }

  it("lease has at least 3 cited blocks and one char citation into emails.txt", () => {
    const lease = FIXTURES.find((f) => f.id === "lease")!;
    const blocks = blocksOf(lease);
    const cited = blocks.filter((b) => b.citations.length > 0);
    expect(cited.length).toBeGreaterThanOrEqual(3);
    const hasCharCitation = blocks.some((b) =>
      b.citations.some((c) => c.kind === "char" && c.documentTitle === "emails.txt"),
    );
    expect(hasCharCitation).toBe(true);
  });

  it("research has web citations and two web searches counted in usage", () => {
    const research = FIXTURES.find((f) => f.id === "research")!;
    const blocks = blocksOf(research);
    const webCited = blocks.filter((b) => b.citations.some((c) => c.kind === "web"));
    expect(webCited.length).toBeGreaterThanOrEqual(2);

    const usageEvent = research.answer.find((e) => e.event.type === "usage");
    expect(usageEvent && usageEvent.event.type === "usage" && usageEvent.event.usage.webSearchRequests).toBe(2);
  });

  it("quick has no citations anywhere and only inferred/speculative claims", () => {
    const quick = FIXTURES.find((f) => f.id === "quick")!;
    const blocks = blocksOf(quick);
    for (const block of blocks) {
      expect(block.citations.length).toBe(0);
    }
    const claims = claimsOf(quick);
    for (const claim of claims) {
      expect(claim.status).not.toBe("documented");
    }
  });

  describe("pickFixture", () => {
    it("matches lease terms", () => {
      expect(pickFixture("Can my landlord raise my rent in March?").id).toBe("lease");
    });

    it("matches research terms", () => {
      expect(pickFixture("What changed in the EU AI Act this year?").id).toBe("research");
    });

    it("matches quick terms", () => {
      expect(pickFixture("Why do we say o'clock?").id).toBe("quick");
    });

    it("defaults to lease when nothing matches", () => {
      expect(pickFixture("completely unrelated gibberish prompt").id).toBe("lease");
    });
  });
});
