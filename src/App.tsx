/**
 * The Vibes app shell — wires transport → aura/sound → transcript → claims →
 * board → evidence. Hot paths (streaming text, aura frames) bypass React;
 * everything else is ordinary state.
 */

import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  DEFAULT_SETTINGS,
  estimateUsd,
  newId,
  type AnswerBlock,
  type AssistantMessage,
  type AttachedDocument,
  type AuraState,
  type Citation,
  type Conversation,
  type FileRef,
  type LedgerEntry,
  type Message,
  type RawClaim,
  type RawStep,
  type Settings,
  type StopInfo,
  type UnresolvedQuestion,
  type Usage,
} from "./lib/types";
import type { ModelTransport } from "./transport";
import { createTransport, isFixtureMode } from "./transport";
import { createFixtureTransport } from "./transport/fixture";
import type { VibesStorage } from "./storage/types";
import { openStorage } from "./storage/indexeddb";
import { memoryStorage } from "./storage/memory";
import { buildClaimSet } from "./claims/process";
import { buildWalkthrough } from "./explain/process";
import { computeSources, validateUpload } from "./app/evidence";
import { createAuraController } from "./aura/auraController";
import type { AuraController } from "./aura/types";
import type { SoundEngine } from "./sound/types";

import { StatusWord } from "./components/StatusWord";
import { Composer } from "./components/Composer";
import { KeyGate } from "./components/KeyGate";
import { AnswerView } from "./components/AnswerView";
import { Transcript } from "./components/Transcript";
import { LiveRegion } from "./components/LiveRegion";
import {
  StreamingAnswer,
  type StreamingAnswerHandle,
} from "./components/StreamingAnswer";
import { EvidenceRail } from "./components/EvidenceRail";

// BOARD, inspector and the PDF viewer are not needed for first paint —
// code-split them (§5.3).
const Board = lazy(() =>
  import("./components/Board").then((m) => ({ default: m.Board })),
);
const Inspector = lazy(() =>
  import("./components/Inspector").then((m) => ({ default: m.Inspector })),
);
const PdfPageViewer = lazy(() =>
  import("./components/PdfPageViewer").then((m) => ({
    default: m.PdfPageViewer,
  })),
);
// WALK is a third mode alongside READ/BOARD and, like BOARD, is not in first
// paint (§9.3).
const Walk = lazy(() =>
  import("./components/Walk").then((m) => ({ default: m.Walk })),
);

const KEY_STORAGE = "vibes:key";
const FIXTURE_FLAG = "vibes:fixture";
const MUTE_STORAGE = "vibes:muted";

function newConversation(): Conversation {
  return {
    id: newId("conv"),
    title: "untitled",
    messages: [],
    documents: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

export function App() {
  // ------------------------------------------------------------- app phase
  const [phase, setPhase] = useState<"boot" | "gate" | "chat">("boot");
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [conversation, setConversation] = useState<Conversation>(
    newConversation,
  );
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [auraState, setAuraState] = useState<AuraState>("idle");
  const [liveText, setLiveText] = useState("");
  const [boardFor, setBoardFor] = useState<string | null>(null);
  const [walkFor, setWalkFor] = useState<string | null>(null);
  const [selectedClaim, setSelectedClaim] = useState<string | null>(null);
  const [sourceFilter, setSourceFilter] = useState<string | null>(null);
  const [pdfView, setPdfView] = useState<{
    blob: Blob;
    page: number;
    citedText?: string;
    title: string;
  } | null>(null);
  const [prefill, setPrefill] = useState<string>("");
  const [notice, setNotice] = useState<string | null>(null);
  const [orphans, setOrphans] = useState<FileRef[]>([]);
  const [orphansOpen, setOrphansOpen] = useState(false);
  const [railOpen, setRailOpen] = useState(false);
  const [tokenEstimate, setTokenEstimate] = useState<number | null>(null);
  const [muted, setMuted] = useState<boolean>(
    () => localStorage.getItem(MUTE_STORAGE) === "1",
  );

  const storageRef = useRef<VibesStorage | null>(null);
  const transportRef = useRef<ModelTransport | null>(null);
  const auraRef = useRef<AuraController | null>(null);
  const auraContainerRef = useRef<HTMLDivElement | null>(null);
  const soundRef = useRef<SoundEngine | null>(null);
  const streamRef = useRef<StreamingAnswerHandle | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastLiveFlush = useRef(0);
  const lastProseFlush = useRef(0);

  const fixture = transportRef.current
    ? isFixtureMode(transportRef.current)
    : false;

  // ------------------------------------------------------------------ boot
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let storage: VibesStorage;
      try {
        storage = await openStorage();
      } catch {
        storage = memoryStorage();
      }
      if (cancelled) return;
      storageRef.current = storage;

      const stored = await storage.getSettings();
      const apiKey = localStorage.getItem(KEY_STORAGE);
      const merged: Settings = {
        ...DEFAULT_SETTINGS,
        ...(stored ?? {}),
        apiKey,
        soundMuted: localStorage.getItem(MUTE_STORAGE) === "1",
      };
      if (cancelled) return;
      setSettings(merged);

      const fixtureMode = sessionStorage.getItem(FIXTURE_FLAG) === "1";
      if (apiKey || fixtureMode) {
        await enterChat(merged, apiKey);
      } else {
        setPhase("gate");
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const enterChat = useCallback(
    async (s: Settings, apiKey: string | null) => {
      const storage = storageRef.current!;
      const transport = await createTransport(apiKey);
      transportRef.current = transport;

      // resume the latest conversation, or start fresh
      const existing = await storage.listConversations();
      const conv = existing[0] ?? newConversation();
      if (!existing[0]) await storage.saveConversation(conv);
      setConversation(conv);
      setLedger(await storage.getLedger(conv.id));
      setPhase("chat");

      // retry queued file deletions (§3.7 — failure never blocks)
      for (const t of await storage.listTombstones()) {
        try {
          await transport.deleteFile({
            id: t.fileId,
            filename: "",
            mimeType: "",
            sizeBytes: 0,
          });
          await storage.removeTombstone(t.fileId);
        } catch {
          /* keep the tombstone for next launch */
        }
      }

      // orphan reconciliation, conservatively (§3.7): unknown files are only
      // ever *listed* — the same key serves other devices' installs.
      if (apiKey) {
        try {
          const remote = await transport.listFiles();
          const index = await storage.getFileIndex();
          const known = new Set(index.map((e) => e.fileId));
          setOrphans(remote.filter((f) => !known.has(f.id)));
        } catch {
          /* offline is fine */
        }
      }
    },
    [],
  );

  // ------------------------------------------------------------------ aura
  useEffect(() => {
    if (phase !== "chat" || !auraContainerRef.current) return;
    const aura = createAuraController();
    aura.mount(auraContainerRef.current);
    auraRef.current = aura;
    return () => {
      aura.unmount();
      auraRef.current = null;
    };
  }, [phase]);

  useEffect(() => {
    auraRef.current?.setState(auraState);
    soundRef.current?.setState(auraState);
  }, [auraState]);

  // sound: created lazily on the first send gesture, unless muted
  const ensureSound = useCallback(async () => {
    if (muted || soundRef.current) return;
    try {
      const { loadSoundEngine } = await import("./sound");
      const engine = await loadSoundEngine();
      await engine.unlock();
      soundRef.current = engine;
      engine.setMuted(false);
      auraRef.current?.setSignal(engine.getSignal());
    } catch {
      /* audio blocked — visuals carry state alone, as designed */
    }
  }, [muted]);

  const toggleMute = useCallback(() => {
    setMuted((m) => {
      const next = !m;
      localStorage.setItem(MUTE_STORAGE, next ? "1" : "0");
      if (next) {
        soundRef.current?.setMuted(true);
        auraRef.current?.setSignal(null);
      } else if (soundRef.current) {
        soundRef.current.setMuted(false);
        auraRef.current?.setSignal(soundRef.current.getSignal());
      } else {
        // called from a click — a valid gesture to unlock audio
        void (async () => {
          const { loadSoundEngine } = await import("./sound");
          const engine = await loadSoundEngine();
          await engine.unlock();
          soundRef.current = engine;
          engine.setState("idle");
          auraRef.current?.setSignal(engine.getSignal());
        })();
      }
      return next;
    });
  }, []);

  // ------------------------------------------------------------ persistence
  const persist = useCallback((conv: Conversation) => {
    conv.updatedAt = Date.now();
    void storageRef.current?.saveConversation(conv);
  }, []);

  const updateMessage = useCallback(
    (id: string, fn: (m: AssistantMessage) => AssistantMessage) => {
      setConversation((prev) => {
        const next: Conversation = {
          ...prev,
          messages: prev.messages.map((m) =>
            m.id === id && m.role === "assistant" ? fn(m) : m,
          ),
        };
        persist(next);
        return next;
      });
    },
    [persist],
  );

  const appendLedger = useCallback(
    (convId: string, kind: LedgerEntry["kind"], model: string, usage: Usage) => {
      const entry: LedgerEntry = {
        at: Date.now(),
        kind,
        model,
        usage,
        estimatedUsd: estimateUsd(model, usage),
      };
      setLedger((l) => [...l, entry]);
      void storageRef.current?.appendLedger(convId, entry);
    },
    [],
  );

  // ------------------------------------------------------------------ send
  const send = useCallback(
    async (text: string) => {
      const transport = transportRef.current;
      if (!transport || streaming) return;
      setPrefill("");
      setNotice(null);
      void ensureSound();

      const userMsg: Message = {
        id: newId("msg"),
        role: "user",
        text,
        createdAt: Date.now(),
      };
      let conv: Conversation = {
        ...conversation,
        title:
          conversation.messages.length === 0
            ? text.slice(0, 64)
            : conversation.title,
        messages: [...conversation.messages, userMsg],
      };
      setConversation(conv);
      persist(conv);

      setStreaming(true);
      setAuraState("thinking");
      setBoardFor(null);
      setWalkFor(null);
      streamRef.current?.clear();
      streamRef.current?.setNote("thinking");

      const assembler = {
        text: "",
        blocks: [] as AssistantMessage["blocks"],
        searches: [] as AssistantMessage["searches"],
        usage: null as Usage | null,
        raw: undefined as unknown[] | undefined,
        stop: { reason: "end_turn" } as StopInfo,
      };

      abortRef.current = new AbortController();
      try {
        const events = transport.stream({
          messages: conv.messages,
          documents: conv.documents,
          model: settings.answerModel,
          webSearch: settings.webSearchEnabled,
          maxSearches: settings.maxSearches,
          signal: abortRef.current.signal,
        });
        for await (const ev of events) {
          switch (ev.type) {
            case "text": {
              if (assembler.text.length === 0) streamRef.current?.setNote(null);
              assembler.text += ev.text;
              streamRef.current?.append(ev.text);
              if (ev.text.includes("\n\n")) soundRef.current?.strike();
              const now = performance.now();
              if (now - lastLiveFlush.current > 2500) {
                lastLiveFlush.current = now;
                setLiveText(assembler.text);
              }
              break;
            }
            case "thinking_start":
              streamRef.current?.setNote("thinking");
              break;
            case "thinking_stop":
              streamRef.current?.setNote(null);
              break;
            case "search_query":
              assembler.searches.push({ query: ev.query, results: [] });
              streamRef.current?.setNote(`searching — ${ev.query}`);
              break;
            case "search_results": {
              const last = assembler.searches[assembler.searches.length - 1];
              if (last) last.results = ev.results;
              break;
            }
            case "search_error": {
              const last = assembler.searches[assembler.searches.length - 1];
              if (last) last.error = ev.message;
              streamRef.current?.setNote("search unavailable");
              break;
            }
            case "block":
              assembler.blocks.push({
                start: ev.start,
                end: ev.end,
                citations: ev.citations,
              });
              break;
            case "continuing":
              streamRef.current?.setNote("continuing research");
              break;
            case "raw":
              assembler.raw = ev.content;
              break;
            case "usage":
              assembler.usage = ev.usage;
              break;
            case "done":
              assembler.stop = ev.stop;
              break;
            default:
              break;
          }
        }
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          assembler.stop = {
            reason: "error",
            message: err instanceof Error ? err.message : String(err),
          };
        }
      }

      const answer: AssistantMessage = {
        id: newId("msg"),
        role: "assistant",
        text: assembler.text,
        blocks: assembler.blocks,
        searches: assembler.searches,
        stop: assembler.stop,
        usage: assembler.usage,
        raw: assembler.raw,
        createdAt: Date.now(),
        annotation: "none",
        explanation: "none",
      };
      conv = { ...conv, messages: [...conv.messages, answer] };
      setConversation(conv);
      persist(conv);
      if (assembler.usage) {
        appendLedger(conv.id, "answer", settings.answerModel, assembler.usage);
      }
      streamRef.current?.clear();
      setStreaming(false);
      setAuraState("settled");
      setLiveText(assembler.text);
      if (assembler.stop.reason === "error") {
        setNotice(assembler.stop.message);
      }

      // fixture mode demos with auto-annotation — the wow matters and the
      // tokens are free (§4.1); BYOK default is on-demand.
      if (
        (fixture || settings.annotationMode === "auto") &&
        assembler.stop.reason !== "error" &&
        assembler.stop.reason !== "refusal" &&
        assembler.text.length > 0
      ) {
        setTimeout(() => void annotate(answer, conv), 700);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [conversation, settings, streaming, fixture, persist, appendLedger],
  );

  // -------------------------------------------------------------- annotate
  const annotate = useCallback(
    async (message: AssistantMessage, conv?: Conversation) => {
      const transport = transportRef.current;
      if (!transport) return;
      const c = conv ?? conversation;
      const idx = c.messages.findIndex((m) => m.id === message.id);
      const question =
        [...c.messages.slice(0, Math.max(idx, 0))]
          .reverse()
          .find((m) => m.role === "user")?.text ?? "";

      updateMessage(message.id, (m) => ({ ...m, annotation: "running" }));

      let rawClaims: RawClaim[] = [];
      let unresolved: UnresolvedQuestion[] = [];
      let isExplanatory: boolean | undefined;
      const rebuild = () =>
        buildClaimSet(
          message.id,
          message.text,
          message.blocks,
          rawClaims,
          unresolved,
          isExplanatory,
        );

      try {
        const events = transport.annotate({
          question,
          answerText: message.text,
          citations: message.blocks.flatMap((b) => b.citations),
          model: settings.annotateModel,
        });
        for await (const ev of events) {
          switch (ev.type) {
            case "restart":
              // The truncation retry regenerates the whole document, so drop
              // the partial attempt rather than concatenating the two.
              rawClaims = [];
              unresolved = [];
              isExplanatory = undefined;
              updateMessage(message.id, (m) => ({ ...m, claimSet: rebuild() }));
              break;
            case "claim":
              rawClaims.push(ev.claim);
              updateMessage(message.id, (m) => ({ ...m, claimSet: rebuild() }));
              soundRef.current?.strike();
              break;
            case "explanatory":
              isExplanatory = ev.value;
              updateMessage(message.id, (m) => ({ ...m, claimSet: rebuild() }));
              break;
            case "unresolved":
              unresolved.push(ev.item);
              updateMessage(message.id, (m) => ({ ...m, claimSet: rebuild() }));
              break;
            case "usage":
              appendLedger(c.id, "annotate", settings.annotateModel, ev.usage);
              break;
            case "done": {
              const ok = ev.outcome === "ok" && rawClaims.length > 0;
              const set = rebuild();
              updateMessage(message.id, (m) => ({
                ...m,
                claimSet: ok ? set : m.claimSet,
                annotation: ok ? "done" : "unavailable",
              }));
              if (ok) void storageRef.current?.saveClaimSet(c.id, set);
              break;
            }
            default:
              break;
          }
        }
      } catch {
        updateMessage(message.id, (m) => ({ ...m, annotation: "unavailable" }));
      }
    },
    [conversation, settings, updateMessage, appendLedger],
  );

  // --------------------------------------------------------------- explain
  /**
   * The R2 explain pass (§9.2). Structurally annotate()'s sibling — same
   * streamed-structure-into-a-rebuilt-object shape — with one extra wrinkle:
   * on the evidence path the transport first streams *fresh prose*, and the
   * steps then anchor into that rather than into the answer. Which base
   * applies is decided here, by whether any prose arrived.
   */
  const explain = useCallback(
    async (message: AssistantMessage, conv?: Conversation) => {
      const transport = transportRef.current;
      if (!transport) return;
      const c = conv ?? conversation;
      const idx = c.messages.findIndex((m) => m.id === message.id);
      const question =
        [...c.messages.slice(0, Math.max(idx, 0))]
          .reverse()
          .find((m) => m.role === "user")?.text ?? "";

      updateMessage(message.id, (m) => ({ ...m, explanation: "running" }));
      // Open WALK straight away: the prose and then the spine assemble in
      // front of the reader, the same way the board paints in.
      setBoardFor(null);
      setWalkFor(message.id);
      void ensureSound();

      let rawSteps: RawStep[] = [];
      let summary = "";
      let proseText = "";
      let proseBlocks: AnswerBlock[] = [];

      const rebuild = () => {
        const fromEvidence = proseText.length > 0;
        return buildWalkthrough(
          message.id,
          fromEvidence ? proseText : message.text,
          fromEvidence ? proseBlocks : message.blocks,
          rawSteps,
          summary,
          message.claimSet,
          fromEvidence,
        );
      };
      const flush = () =>
        updateMessage(message.id, (m) => ({ ...m, walkthrough: rebuild() }));

      try {
        const events = transport.explain({
          // Only the history up to and including this answer — explaining an
          // older turn must not replay the turns that came after it.
          messages: c.messages.slice(0, idx + 1),
          documents: c.documents,
          answerId: message.id,
          question,
          answerText: message.text,
          citations: message.blocks.flatMap((b) => b.citations),
          claims: (message.claimSet?.claims ?? []).map((cl) => ({
            id: cl.id,
            text: cl.text,
          })),
          model: settings.explainModel,
        });
        for await (const ev of events) {
          switch (ev.type) {
            case "restart":
              rawSteps = [];
              summary = "";
              flush();
              break;
            case "prose": {
              proseText += ev.text;
              // Throttled like the live region: the prose is readable while
              // it arrives without a React update per token.
              const now = performance.now();
              if (now - lastProseFlush.current > 220) {
                lastProseFlush.current = now;
                flush();
              }
              break;
            }
            case "prose_block":
              proseBlocks.push({
                start: ev.start,
                end: ev.end,
                citations: ev.citations,
              });
              break;
            case "structuring":
              flush();
              break;
            case "step":
              rawSteps.push(ev.step);
              flush();
              soundRef.current?.strike();
              break;
            case "summary":
              summary = ev.text;
              flush();
              break;
            case "usage":
              appendLedger(c.id, "explain", settings.explainModel, ev.usage);
              break;
            case "done": {
              const ok = ev.outcome !== "error" && rawSteps.length > 0;
              const built = rebuild();
              updateMessage(message.id, (m) => ({
                ...m,
                // Prose with no structure is still worth keeping — it is the
                // degradation surface, and better than the summary (§4.4).
                walkthrough:
                  ok || proseText.length > 0 ? built : m.walkthrough,
                explanation: ok ? "done" : "unavailable",
              }));
              if (!ok) {
                setNotice(
                  ev.message
                    ? `Walkthrough unavailable — ${ev.message}`
                    : "Walkthrough unavailable.",
                );
              }
              break;
            }
            default:
              break;
          }
        }
      } catch {
        updateMessage(message.id, (m) => ({
          ...m,
          explanation: "unavailable",
        }));
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [conversation, settings, updateMessage, appendLedger, ensureSound],
  );

  /** WALK's sound vocabulary (§6) and its screen-reader announcements both
   * belong to the app: the player stays free of side effects. */
  const walkFigure = useCallback((figure: "advance" | "resolve" | "wrong") => {
    soundRef.current?.figure(figure);
  }, []);

  // ---------------------------------------------------------------- attach
  const attach = useCallback(
    async (files: File[]) => {
      const transport = transportRef.current;
      const storage = storageRef.current;
      if (!transport || !storage) return;
      let conv = conversation;
      for (const file of files) {
        const problem = validateUpload(file);
        if (problem) {
          setNotice(problem);
          continue;
        }
        try {
          const ref = await transport.upload(file);
          await storage.saveBlob(ref.id, file);
          await storage.addFileRef({
            fileId: ref.id,
            filename: ref.filename,
            conversationIds: [conv.id],
            uploadedByThisClient: true,
          });
          const doc: AttachedDocument = {
            fileRef: ref,
            title: file.name,
            tokenEstimate: null,
            blob: file,
          };
          conv = { ...conv, documents: [...conv.documents, doc] };
          setConversation(conv);
          persist(conv);
        } catch (err) {
          setNotice(
            `Upload failed for "${file.name}" — ${err instanceof Error ? err.message : "unknown error"}. The conversation continues without it.`,
          );
        }
      }
      // cache-warm + token estimate for the new prefix (§3.5)
      const req = {
        messages: conv.messages,
        documents: conv.documents,
        model: settings.answerModel,
        webSearch: settings.webSearchEnabled,
        maxSearches: settings.maxSearches,
      };
      void transport.countTokens(req).then(setTokenEstimate);
      if (transport.prewarm) {
        void transport.prewarm(req).then((usage) => {
          if (usage) {
            appendLedger(conv.id, "prewarm", settings.answerModel, usage);
          }
        });
      }
    },
    [conversation, settings, persist, appendLedger],
  );

  // -------------------------------------------------- conversation actions
  const startNewConversation = useCallback(async () => {
    const conv = newConversation();
    await storageRef.current?.saveConversation(conv);
    setConversation(conv);
    setLedger([]);
    setBoardFor(null);
    setWalkFor(null);
    setSelectedClaim(null);
    setSourceFilter(null);
    setTokenEstimate(null);
    setAuraState("idle");
    setLiveText("");
  }, []);

  const deleteConversation = useCallback(async () => {
    const storage = storageRef.current;
    const transport = transportRef.current;
    if (!storage || !transport) return;
    const index = await storage.getFileIndex();
    const sole = index.filter(
      (e) =>
        e.conversationIds.length === 1 &&
        e.conversationIds[0] === conversation.id &&
        e.uploadedByThisClient,
    );
    const suffix =
      sole.length > 0
        ? ` Also removes ${sole.length} uploaded file${sole.length === 1 ? "" : "s"} from your Anthropic account.`
        : "";
    if (!window.confirm(`Delete this conversation?${suffix}`)) return;

    for (const doc of conversation.documents) {
      const entry = await storage.releaseFileRef(
        doc.fileRef.id,
        conversation.id,
      );
      if (entry && entry.conversationIds.length === 0) {
        if (entry.uploadedByThisClient) {
          try {
            await transport.deleteFile(doc.fileRef);
          } catch {
            // queued for retry on next launch; deletion never blocks (§3.7)
            await storage.addTombstone({
              fileId: doc.fileRef.id,
              queuedAt: Date.now(),
            });
          }
        }
        await storage.removeFileEntry(doc.fileRef.id);
        await storage.deleteBlob(doc.fileRef.id);
      }
    }
    await storage.deleteConversation(conversation.id);
    await startNewConversation();
  }, [conversation, startNewConversation]);

  const removeDocument = useCallback(
    async (doc: AttachedDocument) => {
      const conv: Conversation = {
        ...conversation,
        documents: conversation.documents.filter(
          (d) => d.fileRef.id !== doc.fileRef.id,
        ),
      };
      setConversation(conv);
      persist(conv);
      const storage = storageRef.current;
      const transport = transportRef.current;
      if (!storage || !transport) return;
      const entry = await storage.releaseFileRef(doc.fileRef.id, conv.id);
      if (
        entry &&
        entry.conversationIds.length === 0 &&
        entry.uploadedByThisClient
      ) {
        try {
          await transport.deleteFile(doc.fileRef);
        } catch {
          await storage.addTombstone({
            fileId: doc.fileRef.id,
            queuedAt: Date.now(),
          });
        }
        await storage.removeFileEntry(doc.fileRef.id);
        await storage.deleteBlob(doc.fileRef.id);
      }
    },
    [conversation, persist],
  );

  // ------------------------------------------------------------- gate exit
  const useKey = useCallback(
    async (key: string) => {
      localStorage.setItem(KEY_STORAGE, key);
      const s = { ...settings, apiKey: key };
      setSettings(s);
      void storageRef.current?.saveSettings({ ...s, apiKey: null }); // never persist the key in IDB
      await enterChat(s, key);
    },
    [settings, enterChat],
  );

  const useFixtures = useCallback(async () => {
    sessionStorage.setItem(FIXTURE_FLAG, "1");
    await enterChat(settings, null);
  }, [settings, enterChat]);

  // -------------------------------------------------------------- derived
  const claimSets = useMemo(
    () =>
      conversation.messages
        .filter((m): m is AssistantMessage => m.role === "assistant")
        .map((m) => m.claimSet)
        .filter((s): s is NonNullable<typeof s> => !!s),
    [conversation],
  );

  const sources = useMemo(() => {
    // fixture scripts announce their documents so the rail is populated in
    // demo mode without real uploads
    let docs = conversation.documents;
    if (fixture && docs.length === 0) {
      const t = transportRef.current as ReturnType<
        typeof createFixtureTransport
      > | null;
      const script = t?.lastScript?.();
      if (script) {
        docs = script.documents.map((d) => ({
          fileRef: {
            id: `fixture-${d.filename}`,
            filename: d.filename,
            mimeType: d.mimeType,
            sizeBytes: 0,
          },
          title: d.title,
          tokenEstimate: null,
        }));
      }
    }
    return {
      docs,
      list: computeSources(docs, conversation.messages, claimSets),
    };
  }, [conversation, claimSets, fixture, streaming]);

  const walkMessage = useMemo(
    () =>
      walkFor
        ? (conversation.messages.find(
            (m) => m.id === walkFor && m.role === "assistant",
          ) as AssistantMessage | undefined)
        : undefined,
    [walkFor, conversation],
  );

  const boardMessage = useMemo(
    () =>
      boardFor
        ? (conversation.messages.find(
            (m) => m.id === boardFor && m.role === "assistant",
          ) as AssistantMessage | undefined)
        : undefined,
    [boardFor, conversation],
  );

  const selected = useMemo(() => {
    if (!selectedClaim) return null;
    for (const set of claimSets) {
      const claim = set.claims.find((c) => c.hash === selectedClaim);
      if (claim) return { claim, set };
    }
    return null;
  }, [selectedClaim, claimSets]);

  const openCitation = useCallback(
    (c: Citation) => {
      if (c.kind === "web") {
        window.open(c.url, "_blank", "noopener");
        return;
      }
      const doc = conversation.documents.find(
        (d) => d.title === c.documentTitle,
      );
      if (doc?.blob && c.kind === "page") {
        setPdfView({
          blob: doc.blob,
          page: c.startPage,
          citedText: c.citedText,
          title: doc.title,
        });
      } else {
        setNotice(
          doc
            ? `"${c.documentTitle}" — quoted: “${c.citedText}”`
            : `Source "${c.documentTitle}" isn't available on this device.`,
        );
      }
    },
    [conversation],
  );

  const askUnresolved = useCallback((q: string) => {
    setBoardFor(null);
    setWalkFor(null);
    setSelectedClaim(null);
    setPrefill(q);
  }, []);

  // ---- export prose / export board (R1 phase 5) ----
  const download = useCallback((name: string, content: string, mime: string) => {
    const url = URL.createObjectURL(new Blob([content], { type: mime }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  }, []);

  const exportProse = useCallback(
    (m: AssistantMessage) => {
      const idx = conversation.messages.findIndex((x) => x.id === m.id);
      const q = [...conversation.messages.slice(0, Math.max(idx, 0))]
        .reverse()
        .find((x) => x.role === "user")?.text;
      const md = `${q ? `# ${q}\n\n` : ""}${m.text}\n`;
      download(`vibes-answer-${m.id}.md`, md, "text/markdown");
    },
    [conversation, download],
  );

  const exportBoard = useCallback(
    (m: AssistantMessage) => {
      if (!m.claimSet) return;
      download(
        `vibes-claims-${m.id}.json`,
        JSON.stringify(m.claimSet, null, 2),
        "application/json",
      );
    },
    [download],
  );

  // ---- listening state: composer focus while not streaming (§4.1) ----
  const composerFocus = useCallback(() => {
    if (!streaming) setAuraState("listening");
  }, [streaming]);
  const composerBlur = useCallback(() => {
    if (!streaming) {
      setAuraState(conversation.messages.length > 0 ? "settled" : "idle");
    }
  }, [streaming, conversation.messages.length]);

  const deleteOrphan = useCallback(async (f: FileRef) => {
    try {
      await transportRef.current?.deleteFile(f);
      setOrphans((o) => o.filter((x) => x.id !== f.id));
    } catch (err) {
      setNotice(
        `Couldn't delete ${f.filename} — ${err instanceof Error ? err.message : "unknown error"}`,
      );
    }
  }, []);

  // -------------------------------------------------------------- render
  if (phase === "boot") return null;
  if (phase === "gate") {
    return <KeyGate onUseKey={(k) => void useKey(k)} onUseFixtures={() => void useFixtures()} />;
  }

  return (
    <div className="app" data-board-open={boardMessage ? "true" : "false"}>
      <div ref={auraContainerRef} className="aura-root" />

      <header className="topbar">
        <span className="wordmark">vibes</span>
        <StatusWord state={auraState} />
        <span className="topbar-spacer" />
        {fixture && (
          <button
            className="mono topbar-btn"
            onClick={() => {
              sessionStorage.removeItem(FIXTURE_FLAG);
              location.reload();
            }}
            title="Fixture mode — canned answers, no key, no cost"
          >
            demo · add key
          </button>
        )}
        <button
          className="mono topbar-btn rail-toggle"
          onClick={() => setRailOpen((o) => !o)}
          aria-expanded={railOpen}
        >
          evidence
        </button>
        <button className="mono topbar-btn" onClick={() => void startNewConversation()}>
          new
        </button>
        <button className="mono topbar-btn" onClick={() => void deleteConversation()}>
          delete
        </button>
      </header>

      <div className="layout">
        <aside className={`rail ${railOpen ? "rail-open" : ""}`}>
          <EvidenceRail
            documents={sources.docs}
            sources={sources.list}
            ledger={ledger}
            nextTurnTokenEstimate={tokenEstimate}
            sourceFilter={sourceFilter}
            onFilterSource={setSourceFilter}
            onOpenDocument={(d) => {
              if (d.blob && d.fileRef.mimeType === "application/pdf") {
                setPdfView({ blob: d.blob, page: 1, title: d.title });
              }
            }}
            onRemoveDocument={(d) => void removeDocument(d)}
          />
          {orphans.length > 0 && (
            <div className="orphans mono">
              <button onClick={() => setOrphansOpen((o) => !o)}>
                {orphans.length} unrecognised file
                {orphans.length === 1 ? "" : "s"} in your account — review
              </button>
              {orphansOpen && (
                <ul>
                  {orphans.map((f) => (
                    <li key={f.id}>
                      {f.filename || f.id}
                      <button onClick={() => void deleteOrphan(f)}>
                        delete
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </aside>

        <main className="main">
          {walkMessage?.walkthrough ? (
            <div className="board-wrap">
              <div className="board-head mono">
                <button onClick={() => setWalkFor(null)}>← READ</button>
                <span>walkthrough</span>
              </div>
              <Suspense fallback={<div className="mono">…</div>}>
                <Walk
                  walkthrough={walkMessage.walkthrough}
                  claimSet={walkMessage.claimSet}
                  streamingIn={walkMessage.explanation === "running"}
                  onExit={() => setWalkFor(null)}
                  onSelectClaim={setSelectedClaim}
                  onOpenCitation={openCitation}
                  onFigure={walkFigure}
                  onAnnounce={setLiveText}
                />
              </Suspense>
            </div>
          ) : boardMessage?.claimSet ? (
            <div className="board-wrap">
              <div className="board-head mono">
                <button onClick={() => setBoardFor(null)}>← READ</button>
                <span>x-ray</span>
              </div>
              <Suspense fallback={<div className="mono">…</div>}>
                <Board
                  claimSet={boardMessage.claimSet}
                  streamingIn={boardMessage.annotation === "running"}
                  selectedClaim={selectedClaim}
                  onSelectClaim={setSelectedClaim}
                  sourceFilter={sourceFilter}
                  onAskUnresolved={askUnresolved}
                />
              </Suspense>
            </div>
          ) : (
            <Transcript
              messages={conversation.messages}
              renderAnswer={(m) => (
                <div>
                  <AnswerView
                    message={m}
                    selectedClaim={selectedClaim}
                    onSelectClaim={setSelectedClaim}
                    boardOpen={boardFor === m.id}
                    onToggleBoard={() => {
                      setWalkFor(null);
                      setBoardFor((b) => (b === m.id ? null : m.id));
                    }}
                    onAnnotate={() => void annotate(m)}
                    walkOpen={walkFor === m.id}
                    onToggleWalk={() => {
                      setBoardFor(null);
                      setWalkFor((w) => (w === m.id ? null : m.id));
                    }}
                    onExplain={() => void explain(m)}
                  />
                  {m.stop.reason !== "refusal" && m.text.length > 0 && (
                    <div className="export-row mono">
                      <button onClick={() => exportProse(m)}>
                        export prose
                      </button>
                      {m.claimSet && (
                        <button onClick={() => exportBoard(m)}>
                          export board
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            >
              {streaming && <StreamingAnswer ref={streamRef} />}
            </Transcript>
          )}

          <div onFocusCapture={composerFocus} onBlurCapture={composerBlur}>
            <Composer
              disabled={streaming}
              muted={muted}
              onSend={(t) => void send(t)}
              onAttach={(f) => void attach(f)}
              onToggleMute={toggleMute}
              prefill={prefill}
            />
          </div>
        </main>
      </div>

      {selected && (
        <Suspense fallback={null}>
          <Inspector
            claim={selected.claim}
            claimSet={selected.set}
            onClose={() => setSelectedClaim(null)}
            onSelectClaim={setSelectedClaim}
            onOpenCitation={openCitation}
          />
        </Suspense>
      )}

      {pdfView && (
        <Suspense fallback={null}>
          <PdfPageViewer
            blob={pdfView.blob}
            page={pdfView.page}
            citedText={pdfView.citedText}
            title={pdfView.title}
            onClose={() => setPdfView(null)}
          />
        </Suspense>
      )}

      {notice && (
        <div className="notice mono" role="status">
          {notice}
          <button onClick={() => setNotice(null)}>×</button>
        </div>
      )}

      <LiveRegion text={liveText} />
    </div>
  );
}
