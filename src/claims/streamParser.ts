/**
 * Incremental extraction of claim/unresolved objects from a streaming JSON
 * response, so underlines and the board paint in as pass-B tokens arrive
 * (§2.3 — annotate() streams; a Promise<ClaimSet> can't do that).
 *
 * The buffer scanning itself lives in src/lib/jsonScan.ts, shared with the R2
 * explanation parser — two schemas, one pipeline (§9.2). This file is just
 * the claim-shaped half: what to look for, and how to validate it.
 */

import type { RawClaim, UnresolvedQuestion } from "../lib/types";
import { extractArrayObjects, extractBoolean } from "../lib/jsonScan";

interface Extracted {
  claims: RawClaim[];
  unresolved: UnresolvedQuestion[];
  /** Present only on the chunk that completes the flag (contract v2). */
  isExplanatory?: boolean;
}

function isRawClaim(v: unknown): v is RawClaim {
  const c = v as RawClaim;
  return (
    !!c &&
    typeof c.id === "string" &&
    typeof c.text === "string" &&
    (c.status === "documented" ||
      c.status === "inferred" ||
      c.status === "speculative") &&
    (c.confidence === "high" ||
      c.confidence === "medium" ||
      c.confidence === "low") &&
    typeof c.basis === "string" &&
    Array.isArray(c.sources) &&
    Array.isArray(c.rests_on) &&
    typeof c.breaks_if === "string"
  );
}

function isUnresolved(v: unknown): v is UnresolvedQuestion {
  const u = v as UnresolvedQuestion;
  return (
    !!u && typeof u.question === "string" && typeof u.why_it_matters === "string"
  );
}

export class ClaimStreamParser {
  private buffer = "";
  private emittedClaims = 0;
  private emittedUnresolved = 0;
  private emittedFlag = false;

  /** Feed a text delta; returns items newly completed by this chunk. */
  push(chunk: string): Extracted {
    this.buffer += chunk;
    return this.drain();
  }

  /** Final drain — with constrained decoding there is nothing extra to parse
   * beyond what drain() already saw, but call this at stream end anyway. */
  finish(): Extracted {
    return this.drain();
  }

  private drain(): Extracted {
    const out: Extracted = { claims: [], unresolved: [] };

    const claimJsons = extractArrayObjects(this.buffer, "claims");
    for (let i = this.emittedClaims; i < claimJsons.length; i++) {
      const parsed = tryParse(claimJsons[i]);
      if (isRawClaim(parsed)) out.claims.push(parsed);
      this.emittedClaims = i + 1;
    }

    const unresolvedJsons = extractArrayObjects(this.buffer, "unresolved");
    for (let i = this.emittedUnresolved; i < unresolvedJsons.length; i++) {
      const parsed = tryParse(unresolvedJsons[i]);
      if (isUnresolved(parsed)) out.unresolved.push(parsed);
      this.emittedUnresolved = i + 1;
    }

    if (!this.emittedFlag) {
      const flag = extractBoolean(this.buffer, "is_explanatory");
      if (flag !== null) {
        out.isExplanatory = flag;
        this.emittedFlag = true;
      }
    }

    return out;
  }
}

function tryParse(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}
