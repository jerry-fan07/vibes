/**
 * BrowserBYOK — the live transport (plan.md §2.3). Anthropic SDK directly in
 * the browser with the user's own key (`dangerouslyAllowBrowser`), which
 * requires the `anthropic-dangerous-direct-browser-access` CORS opt-in the
 * SDK sets for us.
 *
 * Pass A  (stream):   documents + citations + web search, plain prose,
 *                     pause_turn continuation loop (max 5). No schema —
 *                     citations and output_config.format are mutually
 *                     exclusive (§3.3, verified against current docs).
 * Pass B  (annotate): strict JSON schema, low effort, no documents.
 * Explain (explain):  R2 (§9.2). With no documents attached it is a single
 *                     structured call over the answer. With documents it is
 *                     two passes for the same §3.3 reason as above — and its
 *                     first pass is literally `stream()`, so the cached
 *                     document prefix still hits.
 *
 * Caching (§3.5): byte-stable system prompt (breakpoint), documents in the
 * stable prefix of the first user turn with a 1-hour-TTL breakpoint, and a
 * conversation-tail breakpoint on the newest turn. Never interpolate
 * anything volatile ahead of the documents.
 */

import Anthropic from "@anthropic-ai/sdk";
import type {
  AttachedDocument,
  Citation,
  FileRef,
  Message,
  StopInfo,
  Usage,
} from "../lib/types";
import { ANNOTATE_SYSTEM, ANSWER_SYSTEM, CLAIM_SCHEMA } from "../claims/schema";
import { ClaimStreamParser } from "../claims/streamParser";
import {
  EXPLAIN_PROSE_INSTRUCTION,
  EXPLAIN_SCHEMA,
  EXPLAIN_SYSTEM,
} from "../explain/schema";
import { ExplainStreamParser } from "../explain/streamParser";
import type {
  AnnotateRequest,
  AnswerRequest,
  ClaimEvent,
  ExplainEvent,
  ExplainRequest,
  ModelTransport,
  StreamEvent,
} from "./types";

const FILES_BETA = "files-api-2025-04-14";
const FALLBACK_BETA = "server-side-fallback-2026-07-01";
const MAX_CONTINUATIONS = 5;
const ANSWER_MAX_TOKENS = 32_000;
const ANNOTATE_MAX_TOKENS = 16_000;
const EXPLAIN_MAX_TOKENS = 16_000;

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function emptyUsage(): Usage {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: 0,
    webSearchRequests: 0,
  };
}

function addUsage(into: Usage, u: unknown): void {
  const raw = u as Record<string, unknown> | null | undefined;
  if (!raw) return;
  into.inputTokens += num(raw.input_tokens);
  into.outputTokens += num(raw.output_tokens);
  into.cacheReadInputTokens += num(raw.cache_read_input_tokens);
  into.cacheCreationInputTokens += num(raw.cache_creation_input_tokens);
  const st = raw.server_tool_use as Record<string, unknown> | undefined;
  if (st) into.webSearchRequests += num(st.web_search_requests);
}

/** Add one already-normalised Usage into another — the explain pass sums a
 * `stream()` call's usage with its own structuring call's. */
function mergeUsage(into: Usage, u: Usage): void {
  into.inputTokens += u.inputTokens;
  into.outputTokens += u.outputTokens;
  into.cacheReadInputTokens += u.cacheReadInputTokens;
  into.cacheCreationInputTokens += u.cacheCreationInputTokens;
  into.webSearchRequests += u.webSearchRequests;
}

function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

/** Map an SDK citation object onto our Citation union. Returns null for
 * shapes we don't recognise (kept, not thrown — provenance degrades softly). */
function toCitation(c: Record<string, unknown>): Citation | null {
  switch (c.type) {
    case "page_location":
      return {
        kind: "page",
        documentTitle: String(c.document_title ?? "document"),
        documentIndex: num(c.document_index),
        citedText: String(c.cited_text ?? ""),
        startPage: num(c.start_page_number),
        endPage: num(c.end_page_number),
      };
    case "char_location":
      return {
        kind: "char",
        documentTitle: String(c.document_title ?? "document"),
        documentIndex: num(c.document_index),
        citedText: String(c.cited_text ?? ""),
        startChar: num(c.start_char_index),
        endChar: num(c.end_char_index),
      };
    case "web_search_result_location":
      return {
        kind: "web",
        url: String(c.url ?? ""),
        title: String(c.title ?? c.url ?? "web result"),
        citedText: c.cited_text ? String(c.cited_text) : undefined,
      };
    default:
      return null;
  }
}

/** Document content blocks for the stable prefix. citations enabled on every
 * block — the rule is all-or-none across document blocks in one request
 * (§3.2 verify note; enabling all satisfies either reading). */
function documentBlocks(documents: AttachedDocument[]): unknown[] {
  // sort by title so the prefix is byte-stable regardless of attach order
  const sorted = [...documents].sort((a, b) => a.title.localeCompare(b.title));
  return sorted.map((d, i) => ({
    type: "document",
    source: { type: "file", file_id: d.fileRef.id },
    title: d.title,
    citations: { enabled: true },
    ...(i === sorted.length - 1
      ? { cache_control: { type: "ephemeral", ttl: "1h" } }
      : {}),
  }));
}

/** Build the pass-A messages array. Documents ride at the head of the first
 * user turn so every later request shares the same cached prefix. */
function buildMessages(
  messages: Message[],
  documents: AttachedDocument[],
  withTailBreakpoint: boolean,
): unknown[] {
  const out: unknown[] = [];
  let documentsPlaced = false;
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.role === "user") {
      const content: unknown[] = [];
      if (!documentsPlaced && documents.length > 0) {
        content.push(...documentBlocks(documents));
        documentsPlaced = true;
      }
      const isLast = i === messages.length - 1;
      content.push({
        type: "text",
        text: m.text,
        ...(isLast && withTailBreakpoint
          ? { cache_control: { type: "ephemeral" } }
          : {}),
      });
      out.push({ role: "user", content });
    } else {
      // Echo raw blocks when we have them so search-turn history round-trips
      // (encrypted result blocks included); degrade to plain text otherwise.
      out.push({
        role: "assistant",
        content:
          m.raw && m.raw.length > 0 ? m.raw : [{ type: "text", text: m.text }],
      });
    }
  }
  return out;
}

function passAParams(req: AnswerRequest): Record<string, unknown> {
  const tools = req.webSearch
    ? [
        {
          type: "web_search_20260209",
          name: "web_search",
          max_uses: req.maxSearches,
          // user_location deliberately NOT sent — it sharpens results but
          // leaks location; opt-in only (§3.6 defaults).
        },
      ]
    : [];
  return {
    model: req.model,
    max_tokens: ANSWER_MAX_TOKENS,
    system: [
      {
        type: "text",
        text: ANSWER_SYSTEM,
        cache_control: { type: "ephemeral", ttl: "1h" },
      },
    ],
    tools,
    messages: buildMessages(req.messages, req.documents, true),
    // Server-side refusal fallbacks (§7): a benign-but-flagged question is
    // re-served by the recommended fallback model instead of dead-ending.
    fallbacks: "default",
  };
}

/** Render pass-A citations as the flat list both structured passes classify
 * against. They never re-read the documents (§3.3) — this is all the
 * provenance they get. */
function citationLines(citations: Citation[]): string[] {
  return citations.map((c) => {
    if (c.kind === "page") {
      return `- [${c.documentTitle} p.${c.startPage}${c.endPage !== c.startPage ? `-${c.endPage}` : ""}] "${c.citedText}"`;
    }
    if (c.kind === "char") {
      return `- [${c.documentTitle}] "${c.citedText}"`;
    }
    return `- [web: ${c.title} — ${c.url}]${c.citedText ? ` "${c.citedText}"` : ""}`;
  });
}

function hasUserTurn(messages: Message[]): boolean {
  return messages.some((m) => m.role === "user");
}

/** Prefix-only request body for attach-time prewarm/count: the document
 * blocks plus a placeholder user text placed AFTER the 1h breakpoint on the
 * last document block, so the real first message still cache-hits the
 * document prefix (§3.5 "cache-warm on attach"). */
function warmupMessages(documents: AttachedDocument[]): unknown[] {
  return [
    {
      role: "user",
      content: [...documentBlocks(documents), { type: "text", text: "warmup" }],
    },
  ];
}

function stopFromReason(
  reason: string | null | undefined,
  stopDetails: unknown,
): StopInfo {
  if (reason === "refusal") {
    const d = stopDetails as { category?: string; explanation?: string } | null;
    return {
      reason: "refusal",
      category: d?.category ?? null,
      explanation: d?.explanation ?? null,
    };
  }
  if (reason === "max_tokens") return { reason: "max_tokens" };
  return { reason: "end_turn" };
}

// ---------------------------------------------------------------------------
// the transport
// ---------------------------------------------------------------------------

export function createBrowserByokTransport(apiKey: string): ModelTransport {
  const client = new Anthropic({
    apiKey,
    dangerouslyAllowBrowser: true,
    maxRetries: 2,
  });

  // Named so `explain()` can reuse `stream()` verbatim on the evidence path.
  // That reuse is load-bearing, not tidiness: a bespoke prompt or message
  // shape there would miss the cached document prefix, which is the §14
  // "document cost surprises the user on their own key" risk
  // (docs/walkthrough-spike.md §4.3).
  const transport: ModelTransport = {
    name: "browser-byok",

    async *stream(req: AnswerRequest): AsyncIterable<StreamEvent> {
      yield { type: "start" };
      const params = passAParams(req);
      const messages = params.messages as unknown[];
      const usage = emptyUsage();
      const betas = [FILES_BETA, FALLBACK_BETA];

      let totalLength = 0; // running length of concatenated answer text
      let continuations = 0;
      const rawContents: unknown[] = [];

      for (;;) {
        const stream = client.beta.messages.stream(
          { ...(params as object), messages, betas } as never,
          { signal: req.signal },
        );

        // per-block accumulation
        const blockTypes = new Map<number, string>();
        const blockText = new Map<number, string>();
        const blockCitations = new Map<number, Citation[]>();
        const blockToolInput = new Map<number, string>();
        let blockStartOffset = 0;

        for await (const event of stream as AsyncIterable<
          Record<string, never>
        >) {
          const e = event as unknown as {
            type: string;
            index?: number;
            content_block?: Record<string, unknown>;
            delta?: Record<string, unknown>;
            usage?: unknown;
          };
          switch (e.type) {
            case "content_block_start": {
              const idx = e.index ?? 0;
              const cb = e.content_block ?? {};
              const t = String(cb.type ?? "");
              blockTypes.set(idx, t);
              if (t === "thinking") {
                yield { type: "thinking_start" };
              } else if (t === "text") {
                blockStartOffset = totalLength;
                blockText.set(idx, "");
                blockCitations.set(idx, []);
              } else if (t === "server_tool_use") {
                blockToolInput.set(idx, "");
              } else if (t === "web_search_tool_result") {
                const content = cb.content;
                if (Array.isArray(content)) {
                  yield {
                    type: "search_results",
                    results: content.slice(0, 8).map((r) => ({
                      url: String((r as Record<string, unknown>).url ?? ""),
                      title: String(
                        (r as Record<string, unknown>).title ?? "result",
                      ),
                    })),
                  };
                } else if (content && typeof content === "object") {
                  // error path: content is an error object, not a list (§3.6)
                  const err = content as Record<string, unknown>;
                  yield {
                    type: "search_error",
                    message: String(err.error_code ?? "search failed"),
                  };
                }
              }
              break;
            }
            case "content_block_delta": {
              const idx = e.index ?? 0;
              const d = e.delta ?? {};
              if (d.type === "text_delta") {
                const text = String(d.text ?? "");
                if (text) {
                  totalLength += text.length;
                  blockText.set(idx, (blockText.get(idx) ?? "") + text);
                  yield { type: "text", text };
                }
              } else if (d.type === "citations_delta") {
                const c = toCitation(
                  (d.citation ?? {}) as Record<string, unknown>,
                );
                if (c) blockCitations.get(idx)?.push(c);
              } else if (d.type === "input_json_delta") {
                blockToolInput.set(
                  idx,
                  (blockToolInput.get(idx) ?? "") + String(d.partial_json ?? ""),
                );
              }
              break;
            }
            case "content_block_stop": {
              const idx = e.index ?? 0;
              const t = blockTypes.get(idx);
              if (t === "thinking") {
                yield { type: "thinking_stop" };
              } else if (t === "text") {
                const text = blockText.get(idx) ?? "";
                yield {
                  type: "block",
                  start: blockStartOffset,
                  end: blockStartOffset + text.length,
                  citations: blockCitations.get(idx) ?? [],
                };
              } else if (t === "server_tool_use") {
                try {
                  const input = JSON.parse(blockToolInput.get(idx) || "{}");
                  if (typeof input.query === "string") {
                    yield { type: "search_query", query: input.query };
                  }
                } catch {
                  /* partial tool input — ignore */
                }
              }
              break;
            }
            case "message_delta": {
              addUsage(usage, e.usage);
              break;
            }
            default:
              break;
          }
        }

        const final = await stream.finalMessage();
        // append the assistant turn (raw blocks) for either a continuation
        // or the caller's history
        messages.push({ role: "assistant", content: final.content });
        rawContents.push(...(final.content as unknown[]));

        if (final.stop_reason === "pause_turn") {
          if (continuations >= MAX_CONTINUATIONS) {
            yield { type: "raw", content: rawContents };
            yield { type: "usage", usage };
            yield { type: "done", stop: { reason: "research_incomplete" } };
            return;
          }
          continuations++;
          // Re-send with the partial assistant turn appended — never a
          // "Continue." message (§3.6 sharp edge 1).
          yield { type: "continuing" };
          continue;
        }

        yield { type: "raw", content: rawContents };
        yield { type: "usage", usage };
        yield {
          type: "done",
          stop: stopFromReason(
            final.stop_reason,
            (final as unknown as { stop_details?: unknown }).stop_details,
          ),
        };
        return;
      }
    },

    async *annotate(req: AnnotateRequest): AsyncIterable<ClaimEvent> {
      yield { type: "start" };
      const lines = citationLines(req.citations);

      const userText = [
        `<question>\n${req.question}\n</question>`,
        `<answer>\n${req.answerText}\n</answer>`,
        `<citations>\n${lines.length > 0 ? lines.join("\n") : "(none — the answer carried no citations)"}\n</citations>`,
      ].join("\n\n");

      const usage = emptyUsage();

      // A fresh parser per attempt: the retry regenerates the whole document,
      // so feeding its tokens into the truncated attempt's buffer would leave
      // the scanner reading one response's opening brace against another's.
      const attempt = async function* (
        maxTokens: number,
      ): AsyncGenerator<ClaimEvent, "ok" | "truncated" | "refused" | "error"> {
        const parser = new ClaimStreamParser();
        const stream = client.messages.stream(
          {
            model: req.model,
            max_tokens: maxTokens,
            system: [
              {
                type: "text",
                text: ANNOTATE_SYSTEM,
                cache_control: { type: "ephemeral" },
              },
            ],
            messages: [{ role: "user", content: userText }],
            output_config: {
              format: { type: "json_schema", schema: CLAIM_SCHEMA },
              effort: "low",
            },
          } as never,
          { signal: req.signal },
        );
        for await (const event of stream as AsyncIterable<{
          type: string;
          delta?: { type?: string; text?: string };
          usage?: unknown;
        }>) {
          if (
            event.type === "content_block_delta" &&
            event.delta?.type === "text_delta"
          ) {
            const items = parser.push(event.delta.text ?? "");
            for (const c of items.claims) yield { type: "claim", claim: c };
            for (const u of items.unresolved)
              yield { type: "unresolved", item: u };
            if (items.isExplanatory !== undefined) {
              yield { type: "explanatory", value: items.isExplanatory };
            }
          } else if (event.type === "message_delta") {
            addUsage(usage, (event as { usage?: unknown }).usage);
          }
        }
        const final = await stream.finalMessage();
        const tail = parser.finish();
        for (const c of tail.claims) yield { type: "claim", claim: c };
        for (const u of tail.unresolved) yield { type: "unresolved", item: u };
        if (tail.isExplanatory !== undefined) {
          yield { type: "explanatory", value: tail.isExplanatory };
        }
        if (final.stop_reason === "max_tokens") return "truncated";
        if (final.stop_reason === "refusal") return "refused";
        return "ok";
      };

      try {
        let outcome = yield* attempt(ANNOTATE_MAX_TOKENS);
        if (outcome === "truncated") {
          // One retry with more room (§4.4) — realistic pass-B failures are
          // truncation/refusal, not malformed JSON (constrained decoding).
          yield { type: "restart" };
          outcome = yield* attempt(ANNOTATE_MAX_TOKENS * 2);
        }
        yield { type: "usage", usage };
        yield { type: "done", outcome };
      } catch (err) {
        yield { type: "usage", usage };
        yield {
          type: "done",
          outcome: "error",
          message: err instanceof Error ? err.message : String(err),
        };
      }
    },

    async *explain(req: ExplainRequest): AsyncIterable<ExplainEvent> {
      yield { type: "start" };
      const usage = emptyUsage();
      // Which path applies is a property of the evidence, not of the caller
      // (§9.2): with nothing attached there is nothing new to cite, so one
      // structured call over the answer suffices.
      const fromEvidence = req.documents.length > 0;
      let prose = req.answerText;

      try {
        if (fromEvidence) {
          // ---- Pass A: fresh, cited explanatory prose --------------------
          // Deliberately an ordinary stream() call: same ANSWER_SYSTEM, same
          // document prefix, same history, plus one byte-stable instruction
          // turn. Anything bespoke here would miss the 1h document cache and
          // charge the user full price for re-reading their own lease
          // (docs/walkthrough-spike.md §4.3).
          const instruction: Message = {
            id: `${req.answerId}-explain`,
            role: "user",
            text: EXPLAIN_PROSE_INSTRUCTION,
            createdAt: 0,
          };
          let text = "";
          let stop: StopInfo = { reason: "end_turn" };
          for await (const ev of transport.stream({
            messages: [...req.messages, instruction],
            documents: req.documents,
            model: req.model,
            // No searching. The job is to re-read what is attached, not to go
            // and find more — and the user did not ask a question here, so an
            // unbounded research turn would be spending their money on a
            // button press.
            webSearch: false,
            maxSearches: 0,
            signal: req.signal,
          })) {
            switch (ev.type) {
              case "text":
                text += ev.text;
                yield { type: "prose", text: ev.text };
                break;
              case "block":
                yield {
                  type: "prose_block",
                  start: ev.start,
                  end: ev.end,
                  citations: ev.citations,
                };
                break;
              case "usage":
                mergeUsage(usage, ev.usage);
                break;
              case "done":
                stop = ev.stop;
                break;
              default:
                break;
            }
          }

          if (stop.reason === "refusal") {
            yield { type: "usage", usage };
            yield { type: "done", outcome: "refused" };
            return;
          }
          if (stop.reason === "error") {
            yield { type: "usage", usage };
            yield { type: "done", outcome: "error", message: stop.message };
            return;
          }
          if (text.trim().length === 0) {
            yield { type: "usage", usage };
            yield {
              type: "done",
              outcome: "error",
              message: "the explanation pass returned no prose",
            };
            return;
          }
          // A truncated explanation is still worth structuring — the steps
          // simply cover less of it, and the prose is on screen either way.
          prose = text;
          yield { type: "structuring" };
        }

        // ---- Structuring pass: the schema, over whichever prose we hold ---
        const lines = citationLines(req.citations);
        const claimLines = req.claims.map((c) => `- [${c.id}] ${c.text}`);
        const userText = [
          `<question>\n${req.question}\n</question>`,
          `<source_text>\n${prose}\n</source_text>`,
          `<citations>\n${lines.length > 0 ? lines.join("\n") : "(none — this answer carried no citations)"}\n</citations>`,
          `<claims>\n${claimLines.length > 0 ? claimLines.join("\n") : "(none — this answer has not been annotated)"}\n</claims>`,
        ].join("\n\n");

        const attempt = async function* (
          maxTokens: number,
        ): AsyncGenerator<ExplainEvent, "ok" | "truncated" | "refused" | "error"> {
          const parser = new ExplainStreamParser();
          const stream = client.messages.stream(
            {
              model: req.model,
              max_tokens: maxTokens,
              system: [
                {
                  type: "text",
                  text: EXPLAIN_SYSTEM,
                  cache_control: { type: "ephemeral" },
                },
              ],
              messages: [{ role: "user", content: userText }],
              output_config: {
                format: { type: "json_schema", schema: EXPLAIN_SCHEMA },
                // Shares pass B's profile (§7): mechanical structuring over
                // text that already exists.
                effort: "low",
              },
            } as never,
            { signal: req.signal },
          );
          for await (const event of stream as AsyncIterable<{
            type: string;
            delta?: { type?: string; text?: string };
            usage?: unknown;
          }>) {
            if (
              event.type === "content_block_delta" &&
              event.delta?.type === "text_delta"
            ) {
              const items = parser.push(event.delta.text ?? "");
              for (const step of items.steps) yield { type: "step", step };
              if (items.summary !== undefined) {
                yield { type: "summary", text: items.summary };
              }
            } else if (event.type === "message_delta") {
              addUsage(usage, (event as { usage?: unknown }).usage);
            }
          }
          const final = await stream.finalMessage();
          const tail = parser.finish();
          for (const step of tail.steps) yield { type: "step", step };
          if (tail.summary !== undefined) {
            yield { type: "summary", text: tail.summary };
          }
          if (final.stop_reason === "max_tokens") return "truncated";
          if (final.stop_reason === "refusal") return "refused";
          return "ok";
        };

        let outcome = yield* attempt(EXPLAIN_MAX_TOKENS);
        if (outcome === "truncated") {
          yield { type: "restart" };
          outcome = yield* attempt(EXPLAIN_MAX_TOKENS * 2);
        }
        yield { type: "usage", usage };
        yield { type: "done", outcome };
      } catch (err) {
        yield { type: "usage", usage };
        yield {
          type: "done",
          outcome: "error",
          message: err instanceof Error ? err.message : String(err),
        };
      }
    },

    async upload(file: File): Promise<FileRef> {
      const meta = await client.beta.files.upload({
        file,
        betas: [FILES_BETA],
      } as never);
      return {
        id: meta.id,
        filename: meta.filename ?? file.name,
        mimeType: meta.mime_type ?? file.type,
        sizeBytes: meta.size_bytes ?? file.size,
      };
    },

    async countTokens(req: AnswerRequest): Promise<number | null> {
      // Verify-at-implementation-time item (§3.5): count_tokens with file_id
      // document blocks. Treat failure as "estimate unavailable", never as an
      // error the user sees.
      try {
        const params = passAParams(req);
        const res = await client.beta.messages.countTokens({
          model: params.model,
          system: params.system,
          tools: params.tools,
          // at attach time there may be no user turn yet — count the
          // document prefix with a placeholder instead of sending an empty
          // messages array (which would 400)
          messages: hasUserTurn(req.messages)
            ? params.messages
            : warmupMessages(req.documents),
          betas: [FILES_BETA],
        } as never);
        return (res as { input_tokens?: number }).input_tokens ?? null;
      } catch {
        return null;
      }
    },

    async deleteFile(ref: FileRef): Promise<void> {
      await client.beta.files.delete(ref.id, { betas: [FILES_BETA] } as never);
    },

    async listFiles(): Promise<FileRef[]> {
      const out: FileRef[] = [];
      const page = await client.beta.files.list({
        betas: [FILES_BETA],
      } as never);
      for await (const f of page as AsyncIterable<{
        id: string;
        filename?: string;
        mime_type?: string;
        size_bytes?: number;
      }>) {
        out.push({
          id: f.id,
          filename: f.filename ?? f.id,
          mimeType: f.mime_type ?? "application/octet-stream",
          sizeBytes: f.size_bytes ?? 0,
        });
      }
      return out;
    },

    async prewarm(req: AnswerRequest): Promise<Usage | null> {
      // "Cache-warm on attach": a max_tokens:0 request runs prefill, writes
      // the cache at the document breakpoint, returns immediately (§3.5).
      // Must be non-streaming and carry no output_config.format — both true
      // of the pass-A prefix shape.
      try {
        // no `fallbacks` here: the beta param would need its beta header, and
        // a prefill-only warm call has nothing to fall back from
        const { fallbacks: _fallbacks, ...params } = passAParams(req);
        const res = await client.beta.messages.create({
          ...(params as object),
          messages: hasUserTurn(req.messages)
            ? params.messages
            : warmupMessages(req.documents),
          max_tokens: 0,
          betas: [FILES_BETA],
        } as never);
        const usage = emptyUsage();
        addUsage(usage, (res as { usage?: unknown }).usage);
        return usage;
      } catch {
        return null;
      }
    },
  };

  return transport;
}
