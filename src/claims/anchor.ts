/**
 * Anchoring verbatim claim spans to the rendered answer (§4.3).
 * Models are unreliable at character offsets, so the schema asks for verbatim
 * spans and this module does the matching:
 *   1. normalise both sides (with an offset map on the answer side)
 *   2. exact substring match in normalised space
 *   3. token-overlap fuzzy fallback above a similarity threshold
 *   4. map back to original coordinates
 * A claim that can't be anchored returns null — it stays in BOARD, draws no
 * underline, and never crashes or mis-highlights.
 */

import type { ClaimAnchor } from "../lib/types";
import {
  normalizePlain,
  normalizeWithMap,
  toOriginalSpan,
  type Normalized,
} from "./normalize";

export const FUZZY_THRESHOLD = 0.72;

interface Token {
  text: string;
  start: number; // offset in normalised answer
  end: number;
}

function tokenize(norm: string): Token[] {
  const tokens: Token[] = [];
  const re = /[^\s]+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(norm)) !== null) {
    tokens.push({
      text: m[0].toLowerCase().replace(/^[^\w]+|[^\w]+$/g, ""),
      start: m.index,
      end: m.index + m[0].length,
    });
  }
  return tokens.filter((t) => t.text.length > 0);
}

/** Anchor one claim's verbatim text inside the answer. `searchFrom` biases
 * exact matches to occur at/after that normalised offset when the same span
 * occurs twice (claims arrive roughly in answer order). */
export function anchorSpan(
  answer: Normalized,
  answerTokens: Token[],
  claimText: string,
  searchFrom = 0,
): ClaimAnchor | null {
  const needle = normalizePlain(claimText);
  if (needle.length === 0) return null;

  // 2. exact match in normalised space
  let idx = answer.text.indexOf(needle, searchFrom);
  if (idx === -1) idx = answer.text.indexOf(needle);
  if (idx !== -1) {
    const span = toOriginalSpan(answer, idx, idx + needle.length);
    return { ...span, fuzzy: false };
  }

  // 3. fuzzy: best token-overlap window of the same token length
  const needleTokens = tokenize(needle).map((t) => t.text);
  if (needleTokens.length === 0 || answerTokens.length === 0) return null;
  const window = needleTokens.length;
  if (answerTokens.length < Math.max(2, Math.floor(window * 0.5))) return null;

  const needleBag = new Map<string, number>();
  for (const t of needleTokens) {
    needleBag.set(t, (needleBag.get(t) ?? 0) + 1);
  }

  let best = { score: 0, start: 0 };
  const span = Math.min(window, answerTokens.length);
  // rolling bag-overlap over windows of `span` tokens
  for (let i = 0; i + span <= answerTokens.length; i++) {
    const bag = new Map(needleBag);
    let hit = 0;
    for (let j = i; j < i + span; j++) {
      const w = answerTokens[j].text;
      const remaining = bag.get(w) ?? 0;
      if (remaining > 0) {
        bag.set(w, remaining - 1);
        hit++;
      }
    }
    const score = hit / needleTokens.length;
    if (score > best.score) best = { score, start: i };
  }

  if (best.score < FUZZY_THRESHOLD) return null;
  const startTok = answerTokens[best.start];
  const endTok = answerTokens[Math.min(best.start + span, answerTokens.length) - 1];
  const orig = toOriginalSpan(answer, startTok.start, endTok.end);
  return { ...orig, fuzzy: true };
}

/** Anchor a list of claim texts against the answer, in order. Returns anchors
 * aligned by index (null where unanchorable). */
export function anchorAll(
  answerText: string,
  claimTexts: string[],
): (ClaimAnchor | null)[] {
  const norm = normalizeWithMap(answerText);
  const tokens = tokenize(norm.text);
  const anchors: (ClaimAnchor | null)[] = [];
  let cursor = 0;
  for (const text of claimTexts) {
    const a = anchorSpan(norm, tokens, text, cursor);
    anchors.push(a);
    if (a && !a.fuzzy) {
      // advance the duplicate-span bias only on confident matches
      const normStart = norm.map.findIndex((o) => o >= a.start);
      if (normStart >= 0) cursor = normStart;
    }
  }
  return anchors;
}
