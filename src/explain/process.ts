/**
 * The client-side walkthrough pipeline: graph validation → depth → claim-ref
 * resolution → anchoring → citation join → stable hashes.
 *
 * The R1 claim pipeline's sibling (src/claims/process.ts), and deliberately
 * shaped like it: pure, cheap enough to re-run on every streamed step so the
 * spine fills in incrementally without a separate incremental code path.
 *
 * plan.md §9.2; deviations from that sketch are recorded in
 * docs/walkthrough-spike.md §4.
 */

import {
  EXPLAIN_CONTRACT_VERSION,
  type AnswerBlock,
  type Citation,
  type ClaimAnchor,
  type ClaimSet,
  type RawStep,
  type WalkStep,
  type Walkthrough,
} from "../lib/types";
import { anchorAll } from "../claims/anchor";
import { stepHash } from "../claims/hash";
import { normalizePlain } from "../claims/normalize";

/**
 * Map every request-scoped claim id the model could legitimately name onto
 * the hash of the claim that now carries it.
 *
 * Includes ids absorbed by the overlap merge (§4.2): the annotate pass
 * emitted "c5", the merge folded c5 into c4, and a `claim_refs: ["c5"]` from
 * the explain pass is still a *correct* reference — it should land on c4
 * rather than dangle.
 */
function claimIdIndex(claimSet: ClaimSet | undefined): Map<string, string> {
  const index = new Map<string, string>();
  for (const c of claimSet?.claims ?? []) {
    index.set(c.id, c.hash);
    for (const absorbed of c.absorbedIds) index.set(absorbed, c.hash);
  }
  return index;
}

/**
 * Keep only edges pointing at a step that exists *and* appears earlier in the
 * emitted order. That is a cheap total guarantee of acyclicity, and it is
 * what the prompt asks the model for ("order steps so that everything a step
 * builds on comes earlier"). A forward reference is dropped rather than
 * repaired: an explanation that depends on something not yet said is a bug in
 * the explanation, and the spine would render it as a jump backwards into
 * nothing.
 */
function validEdges(steps: RawStep[]): Map<string, string[]> {
  const seen = new Set<string>();
  const out = new Map<string, string[]>();
  for (const s of steps) {
    out.set(
      s.id,
      uniq(s.builds_on.filter((p) => p !== s.id && seen.has(p))),
    );
    seen.add(s.id);
  }
  return out;
}

/** Longest path from a root. Single forward pass — edges only ever point
 * backwards, so every parent's depth is already known. */
function depths(steps: RawStep[], edges: Map<string, string[]>): Map<string, number> {
  const depth = new Map<string, number>();
  for (const s of steps) {
    const parents = edges.get(s.id) ?? [];
    depth.set(
      s.id,
      parents.length === 0
        ? 0
        : 1 + Math.max(...parents.map((p) => depth.get(p) ?? 0)),
    );
  }
  return depth;
}

/** Citations whose prose-block ranges overlap the step's anchored span — the
 * §4.3 step-4 join, pointed at the explanation instead of the answer. */
function backingFor(
  anchor: ClaimAnchor | null,
  blocks: AnswerBlock[],
): Citation[] {
  if (!anchor) return [];
  const out: Citation[] = [];
  for (const block of blocks) {
    if (block.citations.length === 0) continue;
    if (anchor.start < block.end && block.start < anchor.end) {
      out.push(...block.citations);
    }
  }
  return out;
}

/**
 * A check is gradable only if it has at least two choices and names a real
 * one as correct. Anything else becomes a reflection prompt the reader can
 * read and skip — never a question that silently marks every answer wrong.
 */
function gradableIndex(step: RawStep): number {
  if (step.kind !== "check") return -1;
  if (!Array.isArray(step.choices) || step.choices.length < 2) return -1;
  const i = Math.trunc(step.answer_index);
  return Number.isFinite(i) && i >= 0 && i < step.choices.length ? i : -1;
}

function uniq<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}

export function buildWalkthrough(
  answerId: string,
  /** The prose the steps were distilled from: the explanation on the evidence
   * path, the answer itself on the single-call path. */
  prose: string,
  /** That prose's cited blocks, in the same coordinate space. */
  proseBlocks: AnswerBlock[],
  rawSteps: RawStep[],
  summary: string,
  claimSet: ClaimSet | undefined,
  fromEvidence: boolean,
): Walkthrough {
  const edges = validEdges(rawSteps);
  const depth = depths(rawSteps, edges);
  const claimIds = claimIdIndex(claimSet);

  // `source_span` is what anchors, not `text` — step text is rewritten prose
  // and would miss almost always (docs/walkthrough-spike.md §4.2). Empty
  // spans anchor to null by way of anchorSpan's empty-needle guard.
  const anchors = anchorAll(
    prose,
    rawSteps.map((s) => s.source_span),
  );

  const steps: WalkStep[] = rawSteps.map((raw, i) => {
    const anchor = anchors[i];
    return {
      ...raw,
      hash: stepHash(normalizePlain(raw.text), answerId),
      buildsOn: edges.get(raw.id) ?? [],
      depth: depth.get(raw.id) ?? 0,
      claimHashes: uniq(
        raw.claim_refs
          .map((id) => claimIds.get(id))
          .filter((h): h is string => !!h),
      ),
      anchor,
      citationBacking: backingFor(anchor, proseBlocks),
      answerIndex: gradableIndex(raw),
    };
  });

  return {
    contractVersion: EXPLAIN_CONTRACT_VERSION,
    answerId,
    prose,
    steps,
    summary,
    fromEvidence,
  };
}
