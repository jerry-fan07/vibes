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
      const script =
        last ??
        FIXTURES.find((f) => req.answerText.startsWith("")) ??
        FIXTURES[0];
      // Annotation replays the script the answer came from; if the app asks
      // to annotate a different fixture answer, match it by answer text.
      const match =
        FIXTURES.find((f) =>
          f.answer.some(
            (e) =>
              e.event.type === "text" &&
              req.answerText.includes(e.event.text.trim()) &&
              e.event.text.trim().length > 10,
          ),
        ) ?? script;
      for (const { delayMs, event } of match.annotation) {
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
