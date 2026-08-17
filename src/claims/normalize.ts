/**
 * Text normalisation with an offset map back to original positions (§4.3
 * step 1). The map is load-bearing: the citation→claim join is impossible
 * without it — anchors are found in normalised space but must be reported in
 * original coordinates so READ-view underlines and block-range overlaps line
 * up with the rendered text.
 */

export interface Normalized {
  text: string;
  /** map[i] = index in the original string of normalised character i. */
  map: number[];
}

const CHAR_MAP: Record<string, string> = {
  "‘": "'", // ‘
  "’": "'", // ’
  "‚": "'",
  "“": '"', // “
  "”": '"', // ”
  "„": '"',
  "–": "-", // –
  "—": "-", // —
  "−": "-", // minus
  " ": " ", // nbsp
  "…": "...", // … (expands; handled specially)
};

const WS = /\s/;

/** Collapse whitespace runs to a single space, unify quotes/dashes, trim.
 * Produces the normalised text and a per-character map to original indices. */
export function normalizeWithMap(input: string): Normalized {
  const out: string[] = [];
  const map: number[] = [];
  let pendingSpace = false;
  let started = false;

  for (let i = 0; i < input.length; i++) {
    let ch = input[i];
    if (ch === " " || WS.test(ch)) {
      pendingSpace = started;
      continue;
    }
    if (pendingSpace) {
      // The collapsed space maps to the position of the char that follows it,
      // so spans that start on a space still land inside the original run.
      out.push(" ");
      map.push(i);
      pendingSpace = false;
    }
    const replacement = CHAR_MAP[ch];
    if (replacement !== undefined) {
      for (const rc of replacement) {
        out.push(rc);
        map.push(i);
      }
    } else {
      out.push(ch);
      map.push(i);
    }
    started = true;
  }

  return { text: out.join(""), map };
}

/** Normalise without a map — for the claim-side string. */
export function normalizePlain(input: string): string {
  return normalizeWithMap(input).text;
}

/** Convert a [start,end) span in normalised space back to original
 * coordinates. End is derived from the last covered character so trailing
 * collapse never overshoots. */
export function toOriginalSpan(
  norm: Normalized,
  start: number,
  end: number,
): { start: number; end: number } {
  if (norm.map.length === 0 || end <= start) return { start: 0, end: 0 };
  const s = norm.map[Math.min(start, norm.map.length - 1)];
  const e = norm.map[Math.min(end - 1, norm.map.length - 1)] + 1;
  return { start: s, end: e };
}
