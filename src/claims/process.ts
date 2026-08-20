/**
 * The full client-side claim pipeline (§4.3): anchor → overlap-merge →
 * citation→claim join → downgrade rule → stable hashes.
 *
 * Pure and cheap enough to re-run on every streamed claim event, so the
 * board paints in incrementally without a separate incremental code path.
 */

import {
  CONTRACT_VERSION,
  type AnswerBlock,
  type Citation,
  type Claim,
  type ClaimAnchor,
  type ClaimSet,
  type RawClaim,
  type UnresolvedQuestion,
} from "../lib/types";
import { anchorAll } from "./anchor";
import { claimHash } from "./hash";
import { normalizePlain } from "./normalize";

function overlaps(a: ClaimAnchor, b: ClaimAnchor): boolean {
  return a.start < b.end && b.start < a.end;
}

interface Working {
  raw: RawClaim;
  anchor: ClaimAnchor | null;
  /** ids of raw claims merged into this one */
  absorbed: string[];
}

/**
 * The schema instructs the model that spans must not overlap; overlaps that
 * slip through are merged client-side — keep the larger span, union the
 * metadata — so READ underlines stay unambiguous (§4.2).
 */
function mergeOverlaps(items: Working[]): Working[] {
  const kept: Working[] = [];
  for (const item of items) {
    if (!item.anchor) {
      kept.push(item);
      continue;
    }
    const clash = kept.find((k) => k.anchor && overlaps(k.anchor, item.anchor!));
    if (!clash) {
      kept.push(item);
      continue;
    }
    const clashLen = clash.anchor!.end - clash.anchor!.start;
    const itemLen = item.anchor.end - item.anchor.start;
    const [winner, loser] = itemLen > clashLen ? [item, clash] : [clash, item];
    // union metadata onto the winner
    winner.raw = {
      ...winner.raw,
      sources: uniq([...winner.raw.sources, ...loser.raw.sources]),
      rests_on: uniq(
        [...winner.raw.rests_on, ...loser.raw.rests_on].filter(
          (id) => id !== winner.raw.id && id !== loser.raw.id,
        ),
      ),
    };
    winner.absorbed = [...winner.absorbed, loser.raw.id, ...loser.absorbed];
    if (winner !== clash) {
      kept[kept.indexOf(clash)] = winner;
    }
  }
  return kept;
}

function uniq<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}

/** Citations whose block ranges overlap the claim's anchored span (§4.3
 * step 4). Anchors and blocks are both in original answer coordinates. */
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

export function buildClaimSet(
  answerId: string,
  answerText: string,
  blocks: AnswerBlock[],
  rawClaims: RawClaim[],
  unresolved: UnresolvedQuestion[],
  isExplanatory?: boolean,
): ClaimSet {
  const anchors = anchorAll(
    answerText,
    rawClaims.map((c) => c.text),
  );
  let working: Working[] = rawClaims.map((raw, i) => ({
    raw,
    anchor: anchors[i],
    absorbed: [],
  }));
  working = mergeOverlaps(working);

  // absorbed ids must keep resolving in rests_on: remap loser → winner
  const remap = new Map<string, string>();
  for (const w of working) {
    for (const id of w.absorbed) remap.set(id, w.raw.id);
  }

  const claims: Claim[] = working.map((w) => {
    const citationBacking = backingFor(w.anchor, blocks);
    const downgraded =
      w.raw.status === "documented" && citationBacking.length === 0;
    return {
      ...w.raw,
      rests_on: uniq(
        w.raw.rests_on
          .map((id) => remap.get(id) ?? id)
          .filter((id) => id !== w.raw.id),
      ),
      hash: claimHash(normalizePlain(w.raw.text), answerId),
      anchor: w.anchor,
      citationBacking,
      downgraded,
      effectiveStatus: downgraded ? "inferred" : w.raw.status,
      absorbedIds: w.absorbed,
    };
  });

  return {
    contractVersion: CONTRACT_VERSION,
    answerId,
    claims,
    unresolved,
    isExplanatory,
  };
}
