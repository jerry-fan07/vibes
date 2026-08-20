/**
 * Record wrapper (plan.md §2.3): wraps any live transport and captures real
 * streams *with token timing* to FixtureScript JSON, so fixtures replay
 * genuine pacing — including real multi-search research turns — instead of
 * hand-authored approximations.
 *
 * Usage (dev console): enable via localStorage.setItem("vibes:record", "1"),
 * run a turn, then copy the JSON logged on completion (also kept on
 * window.__vibesRecordings).
 */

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
import { newId } from "../lib/types";

declare global {
  interface Window {
    __vibesRecordings?: FixtureScript[];
  }
}

export function createRecordingTransport(inner: ModelTransport): ModelTransport {
  let current: FixtureScript | null = null;

  function begin(req: AnswerRequest): FixtureScript {
    const lastUser = [...req.messages].reverse().find((m) => m.role === "user");
    current = {
      id: newId("rec"),
      match: lastUser ? [lastUser.text.toLowerCase().slice(0, 40)] : [],
      documents: req.documents.map((d) => ({
        title: d.title,
        filename: d.fileRef.filename,
        mimeType: d.fileRef.mimeType,
      })),
      answer: [],
      annotation: [],
      walkthrough: [],
    };
    return current;
  }

  function publish(script: FixtureScript): void {
    window.__vibesRecordings = window.__vibesRecordings ?? [];
    window.__vibesRecordings.push(script);
    // eslint-disable-next-line no-console
    console.info(
      `[vibes:record] captured "${script.id}" (${script.answer.length} answer events, ${script.annotation.length} annotation events, ${script.walkthrough?.length ?? 0} walkthrough events) — window.__vibesRecordings`,
      JSON.stringify(script),
    );
  }

  return {
    name: `record(${inner.name})`,

    async *stream(req: AnswerRequest): AsyncIterable<StreamEvent> {
      const script = begin(req);
      let lastAt = performance.now();
      for await (const event of inner.stream(req)) {
        const now = performance.now();
        script.answer.push({ delayMs: Math.round(now - lastAt), event });
        lastAt = now;
        yield event;
      }
    },

    async *annotate(req: AnnotateRequest): AsyncIterable<ClaimEvent> {
      const script = current;
      let lastAt = performance.now();
      for await (const event of inner.annotate(req)) {
        const now = performance.now();
        script?.annotation.push({ delayMs: Math.round(now - lastAt), event });
        lastAt = now;
        yield event;
      }
      if (script) publish(script);
    },

    async *explain(req: ExplainRequest): AsyncIterable<ExplainEvent> {
      // Explain is captured onto whichever script is current, and republishes
      // it: annotate() has usually already published a walkthrough-less copy,
      // and the second publish is the one worth keeping.
      const script = current;
      let lastAt = performance.now();
      for await (const event of inner.explain(req)) {
        const now = performance.now();
        script?.walkthrough?.push({ delayMs: Math.round(now - lastAt), event });
        lastAt = now;
        yield event;
      }
      if (script) publish(script);
    },

    upload: (f) => inner.upload(f),
    countTokens: (r) => inner.countTokens(r),
    deleteFile: (r) => inner.deleteFile(r),
    listFiles: () => inner.listFiles(),
    prewarm: inner.prewarm ? (r) => inner.prewarm!(r) : undefined,
  };
}
