import { describe, expect, it } from "vitest";
import { FIXTURES, pickFixture } from "./index";
import type { FixtureScript } from "../transport/types";
import type { RawClaim, RawStep } from "../lib/types";
import { buildClaimSet } from "../claims/process";
import { buildWalkthrough } from "../explain/process";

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

/** The R2 walkthrough's step list, and the prose (if any) its source spans
 * are supposed to anchor into. Mirrors what the app assembles at runtime:
 * prose when the evidence path ran, the answer itself otherwise. */
function stepsOf(script: FixtureScript): RawStep[] {
  return (script.walkthrough ?? [])
    .map((e) => e.event)
    .filter((e): e is Extract<typeof e, { type: "step" }> => e.type === "step")
    .map((e) => e.step);
}

function walkProseOf(script: FixtureScript): string {
  let text = "";
  for (const { event } of script.walkthrough ?? []) {
    if (event.type === "prose") text += event.text;
  }
  return text;
}

function walkBlocksOf(script: FixtureScript) {
  return (script.walkthrough ?? [])
    .map((e) => e.event)
    .filter(
      (e): e is Extract<typeof e, { type: "prose_block" }> =>
        e.type === "prose_block",
    )
    .map((e) => ({ start: e.start, end: e.end, citations: e.citations }));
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
        for (const { delayMs } of script.walkthrough ?? []) {
          expect(delayMs).toBeGreaterThanOrEqual(0);
        }
      });

      // ---------------------------------------------------------- R2 §9.2

      describe("walkthrough", () => {
        const steps = stepsOf(script);
        const walkProse = walkProseOf(script);
        const fromEvidence = walkProse.length > 0;
        const anchorBase = fromEvidence ? walkProse : answerText;

        it("has one, ending with usage + done", () => {
          expect(script.walkthrough).toBeDefined();
          const types = script.walkthrough!.map((e) => e.event.type);
          expect(types[0]).toBe("start");
          expect(types[types.length - 2]).toBe("usage");
          expect(types[types.length - 1]).toBe("done");
        });

        it("has a summary, for the degradation path", () => {
          const summary = script.walkthrough!.find(
            (e) => e.event.type === "summary",
          );
          expect(summary).toBeDefined();
        });

        it("has enough steps to be worth walking, and at least one check", () => {
          expect(steps.length).toBeGreaterThanOrEqual(6);
          expect(steps.some((s) => s.kind === "check")).toBe(true);
        });

        it("every source_span is verbatim in the source text, or empty", () => {
          for (const s of steps) {
            if (s.source_span.length === 0) continue;
            expect(anchorBase.includes(s.source_span)).toBe(true);
          }
        });

        it("every builds_on edge survives client-side validation", () => {
          // ie. no forward references and no danglers — the client would
          // silently drop them, leaving orphan steps in the spine.
          const w = buildWalkthrough(
            "answer",
            anchorBase,
            fromEvidence ? walkBlocksOf(script) : blocks,
            steps,
            "",
            undefined,
            fromEvidence,
          );
          for (let i = 0; i < steps.length; i++) {
            expect(w.steps[i].buildsOn).toEqual(steps[i].builds_on);
          }
        });

        it("every claim_ref resolves against this script's claims", () => {
          const claimSet = buildClaimSet(
            "answer",
            answerText,
            blocks,
            claims,
            [],
          );
          const w = buildWalkthrough(
            "answer",
            anchorBase,
            fromEvidence ? walkBlocksOf(script) : blocks,
            steps,
            "",
            claimSet,
            fromEvidence,
          );
          for (let i = 0; i < steps.length; i++) {
            expect(w.steps[i].claimHashes).toHaveLength(
              steps[i].claim_refs.length,
            );
          }
        });

        it("every check is gradable", () => {
          const w = buildWalkthrough(
            "answer",
            anchorBase,
            fromEvidence ? walkBlocksOf(script) : blocks,
            steps,
            "",
            undefined,
            fromEvidence,
          );
          for (const s of w.steps.filter((x) => x.kind === "check")) {
            expect(s.answerIndex).toBeGreaterThanOrEqual(0);
            expect(s.choices.length).toBeGreaterThanOrEqual(2);
          }
        });

        it("declares is_explanatory in its annotation stream", () => {
          const flag = script.annotation.find(
            (e) => e.event.type === "explanatory",
          );
          expect(flag).toBeDefined();
        });
      });
    });
  }

  it("lease takes the evidence path — fresh cited prose, contiguous blocks", () => {
    // Two documents are attached, so the live transport would run two passes.
    const lease = FIXTURES.find((f) => f.id === "lease")!;
    const prose = walkProseOf(lease);
    expect(prose.length).toBeGreaterThan(0);

    const walkBlocks = walkBlocksOf(lease);
    let cursor = 0;
    for (const b of walkBlocks) {
      expect(b.start).toBe(cursor);
      cursor = b.end;
    }
    expect(cursor).toBe(prose.length);
    expect(walkBlocks.filter((b) => b.citations.length > 0).length).toBeGreaterThanOrEqual(3);

    // and the structuring pass is announced between the two
    expect(lease.walkthrough!.some((e) => e.event.type === "structuring")).toBe(true);
  });

  it("quick and research take the single-call path — no prose, no structuring", () => {
    for (const id of ["quick", "research"]) {
      const script = FIXTURES.find((f) => f.id === id)!;
      expect(walkProseOf(script)).toBe("");
      expect(script.walkthrough!.some((e) => e.event.type === "structuring")).toBe(
        false,
      );
    }
  });

  it("demos both affordance states — one explanatory answer and one not", () => {
    const flags = FIXTURES.map((f) => {
      const e = f.annotation.find((x) => x.event.type === "explanatory");
      return e && e.event.type === "explanatory" ? e.event.value : undefined;
    });
    expect(flags).toContain(true);
    expect(flags).toContain(false);
  });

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
