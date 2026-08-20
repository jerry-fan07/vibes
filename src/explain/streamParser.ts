/**
 * Incremental extraction of walkthrough steps from a streaming JSON response,
 * so the spine fills in as the explain pass arrives rather than appearing all
 * at once at the end (§9.2 — same pipeline as the claim contract).
 *
 * Scanning lives in src/lib/jsonScan.ts; this file is the step-shaped half.
 *
 * One asymmetry with the claim parser: `summary` is a top-level string, not
 * an array, and it is deliberately withheld until its closing quote arrives.
 * A half-streamed summary is exactly the text we would show if the structure
 * failed, so showing a truncated one would turn a working degradation path
 * into a broken-looking one.
 */

import type { RawStep, StepKind } from "../lib/types";
import { extractArrayObjects, extractCompleteString } from "../lib/jsonScan";

interface Extracted {
  steps: RawStep[];
  /** Present only on the chunk that completes it. */
  summary?: string;
}

const KINDS: StepKind[] = ["concept", "example", "contrast", "check"];

function isRawStep(v: unknown): v is RawStep {
  const s = v as RawStep;
  return (
    !!s &&
    typeof s.id === "string" &&
    typeof s.text === "string" &&
    KINDS.includes(s.kind) &&
    Array.isArray(s.builds_on) &&
    Array.isArray(s.claim_refs) &&
    typeof s.source_span === "string" &&
    Array.isArray(s.choices) &&
    typeof s.answer_index === "number"
  );
}

export class ExplainStreamParser {
  private buffer = "";
  private emittedSteps = 0;
  private emittedSummary = false;

  /** Feed a text delta; returns items newly completed by this chunk. */
  push(chunk: string): Extracted {
    this.buffer += chunk;
    return this.drain();
  }

  /** Final drain — call at stream end. On a truncated response this is where
   * the summary usually fails to appear, which is what leaves the walkthrough
   * to fall back to the source prose (docs/walkthrough-spike.md §4.4). */
  finish(): Extracted {
    return this.drain();
  }

  private drain(): Extracted {
    const out: Extracted = { steps: [] };

    const stepJsons = extractArrayObjects(this.buffer, "steps");
    for (let i = this.emittedSteps; i < stepJsons.length; i++) {
      const parsed = tryParse(stepJsons[i]);
      if (isRawStep(parsed)) out.steps.push(parsed);
      this.emittedSteps = i + 1;
    }

    if (!this.emittedSummary) {
      const summary = extractCompleteString(this.buffer, "summary");
      if (summary !== null) {
        out.summary = summary;
        this.emittedSummary = true;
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
