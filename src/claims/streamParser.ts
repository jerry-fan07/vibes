/**
 * Incremental extraction of claim/unresolved objects from a streaming JSON
 * response, so underlines and the board paint in as pass-B tokens arrive
 * (§2.3 — annotate() streams; a Promise<ClaimSet> can't do that).
 *
 * Constrained decoding means the final text is guaranteed-valid JSON matching
 * CLAIM_SCHEMA; mid-stream we only ever see a *prefix* of it. Strategy: on
 * each push, rescan the buffer with a small string-aware scanner, find the
 * "claims" and "unresolved" arrays, extract each balanced top-level object
 * inside them, and emit the ones not yet emitted. Buffers are a few KB, so
 * the rescan is trivially cheap.
 */

import type { RawClaim, UnresolvedQuestion } from "../lib/types";

interface Extracted {
  claims: RawClaim[];
  unresolved: UnresolvedQuestion[];
}

function extractArrayObjects(buf: string, key: string): string[] {
  // find `"key"` at some depth, then its `[`
  const keyToken = `"${key}"`;
  let i = findKeyOutsideStrings(buf, keyToken);
  if (i === -1) return [];
  i = buf.indexOf("[", i + keyToken.length);
  if (i === -1) return [];

  const items: string[] = [];
  let depth = 0;
  let inString = false;
  let escape = false;
  let objStart = -1;
  for (let p = i + 1; p < buf.length; p++) {
    const ch = buf[p];
    if (inString) {
      if (escape) escape = false;
      else if (ch === "\\") escape = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{") {
      if (depth === 0) objStart = p;
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0 && objStart !== -1) {
        items.push(buf.slice(objStart, p + 1));
        objStart = -1;
      }
    } else if (ch === "]" && depth === 0) {
      break; // end of this array
    }
  }
  return items;
}

/** Index of `token` in `buf` occurring outside any JSON string *value* — good
 * enough here: we look for the first occurrence where the preceding
 * non-whitespace context makes it a key ( `{` or `,` before it). */
function findKeyOutsideStrings(buf: string, token: string): number {
  let from = 0;
  for (;;) {
    const i = buf.indexOf(token, from);
    if (i === -1) return -1;
    let j = i - 1;
    while (j >= 0 && /\s/.test(buf[j])) j--;
    if (j < 0 || buf[j] === "{" || buf[j] === ",") return i;
    from = i + token.length;
  }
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
