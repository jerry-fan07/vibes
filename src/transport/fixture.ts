/**
 * Fixture transport (plan.md §2.3): canned transcripts with realistic token
 * timing. Not throwaway scaffolding — it is how the app demos to someone
 * without an Anthropic key, which is the biggest limitation of BYOK. The
 * aura and sound are timing-sensitive by design, so playback honours the
 * recorded delays.
 */

import type { FileRef, Usage } from "../lib/types";
import type {
  AnnotateRequest,
  AnswerRequest,
  ClaimEvent,
  ExplainEvent,
  ExplainRequest,
  FixtureScript,
  ModelTransport,
  StreamEvent,
} from "./types";
import { FIXTURES, pickFixture } from "../fixtures";
import { newId } from "../lib/types";

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException("aborted", "AbortError"));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        reject(new DOMException("aborted", "AbortError"));
      },
      { once: true },
    );
  });
}

/** Playback speed multiplier — 1 is real pacing. Exposed for the perf
 * harness, which replays at high speed. */
export let fixtureSpeed = 1;
export function setFixtureSpeed(x: number): void {
  fixtureSpeed = x;
}

/** Replays of a *finished* answer (annotate, explain) have to find the script
 * that answer came from — the user may have scrolled back to an earlier turn.
 * Match on a distinctive chunk of the answer text; fall back to the script
 * most recently streamed. */
function matchScript(answerText: string): FixtureScript | null {
  return (
    FIXTURES.find((f) =>
      f.answer.some(
        (e) =>
          e.event.type === "text" &&
          e.event.text.trim().length > 10 &&
          answerText.includes(e.event.text.trim()),
      ),
    ) ?? null
  );
}

export function createFixtureTransport(): ModelTransport & {
  /** The documents the picked script expects — the app shell surfaces these
   * in the evidence rail when a fixture conversation starts. */
  lastScript: () => FixtureScript | null;
} {
  let last: FixtureScript | null = null;

  return {
    name: "fixture",
    lastScript: () => last,

    async *stream(req: AnswerRequest): AsyncIterable<StreamEvent> {
      const lastUser = [...req.messages].reverse().find((m) => m.role === "user");
      last = pickFixture(lastUser?.text ?? "");
      for (const { delayMs, event } of last.answer) {
        await sleep(delayMs / fixtureSpeed, req.signal);
        yield event;
      }
    },

    async *annotate(req: AnnotateRequest): AsyncIterable<ClaimEvent> {
      const match = matchScript(req.answerText) ?? last ?? FIXTURES[0];
      for (const { delayMs, event } of match.annotation) {
        await sleep(delayMs / fixtureSpeed, req.signal);
        yield event;
      }
    },

    async *explain(req: ExplainRequest): AsyncIterable<ExplainEvent> {
      const script = matchScript(req.answerText) ?? last;
      if (!script?.walkthrough) {
        // Honest unavailability rather than a fabricated walkthrough: the
        // WALK affordance then shows "unavailable · retry", which is a real
        // state the live path can reach too (§4.4).
        yield { type: "start" };
        yield { type: "done", outcome: "error", message: "no fixture walkthrough" };
        return;
      }
      for (const { delayMs, event } of script.walkthrough) {
        await sleep(delayMs / fixtureSpeed, req.signal);
        yield event;
      }
    },

    async upload(file: File): Promise<FileRef> {
      return {
        id: newId("local"),
        filename: file.name,
        mimeType: file.type || "application/octet-stream",
        sizeBytes: file.size,
      };
    },

    async countTokens(): Promise<number | null> {
      return null;
    },

    async deleteFile(): Promise<void> {
      /* nothing uploaded anywhere */
    },

    async listFiles(): Promise<FileRef[]> {
      return [];
    },

    async prewarm(): Promise<Usage | null> {
      return null;
    },
  };
}
