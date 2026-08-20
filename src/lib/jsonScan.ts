/**
 * String-aware scanning of a *partial* JSON buffer.
 *
 * Both structured passes stream: the claim board paints in as pass-B tokens
 * arrive (§2.3), and the walkthrough spine fills in as the explain pass
 * arrives. Neither can wait for a parseable document, so both rescan their
 * buffer on every delta and pull out whatever has newly completed.
 *
 * Constrained decoding guarantees the *final* text is valid JSON matching the
 * schema; mid-stream we only ever hold a prefix of it. These helpers are
 * therefore written to find complete values and ignore incomplete ones —
 * never to guess. Buffers are a few KB, so rescanning is trivially cheap.
 *
 * Extracted from the R1 claim parser when the R2 explanation contract needed
 * the same machinery (plan.md §9.2 — "a second schema through the same
 * pipeline").
 */

/**
 * Index of `token` in `buf` where it occurs as an object *key* rather than
 * inside a string value — good enough here: we accept the first occurrence
 * whose preceding non-whitespace character is `{` or `,`.
 */
export function findKeyOutsideStrings(buf: string, token: string): number {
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

/**
 * Every *balanced* top-level object inside the array at `key`, as raw JSON
 * text. An object still being streamed is not returned — it will be, on a
 * later call, once its closing brace arrives.
 */
export function extractArrayObjects(buf: string, key: string): string[] {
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

/**
 * The string value at `key`, but only once its closing quote has arrived —
 * null while it is still streaming, so a half-written summary is never shown.
 * Escapes are handled by round-tripping the raw slice through JSON.parse.
 */
export function extractCompleteString(buf: string, key: string): string | null {
  const keyToken = `"${key}"`;
  const at = findKeyOutsideStrings(buf, keyToken);
  if (at === -1) return null;

  // step past `"key"` and its colon to the opening quote of the value
  let p = at + keyToken.length;
  while (p < buf.length && /\s/.test(buf[p])) p++;
  if (buf[p] !== ":") return null;
  p++;
  while (p < buf.length && /\s/.test(buf[p])) p++;
  if (buf[p] !== '"') return null;

  const start = p;
  let escape = false;
  for (p = start + 1; p < buf.length; p++) {
    const ch = buf[p];
    if (escape) escape = false;
    else if (ch === "\\") escape = true;
    else if (ch === '"') {
      try {
        return JSON.parse(buf.slice(start, p + 1)) as string;
      } catch {
        return null;
      }
    }
  }
  return null; // closing quote hasn't arrived yet
}

/**
 * The boolean at `key`, or null if it is absent or still incomplete. A
 * truncated `tru` simply doesn't match and is picked up on the next chunk.
 */
export function extractBoolean(buf: string, key: string): boolean | null {
  const keyToken = `"${key}"`;
  const at = findKeyOutsideStrings(buf, keyToken);
  if (at === -1) return null;
  const rest = buf.slice(at + keyToken.length);
  const m = /^\s*:\s*(true|false)/.exec(rest);
  return m ? m[1] === "true" : null;
}
