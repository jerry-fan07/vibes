/**
 * One finished answer, in READ mode.
 *
 * The answer is flowing serif prose — no bubble, no avatar, no header. The
 * only ornament is the claim underline: documented is solid, inferred dashed,
 * speculative dotted, so the three statuses survive greyscale, colour-blind
 * vision and a bad projector (§8).
 *
 * The control row underneath carries the two structure affordances: BOARD
 * (the claim x-ray, R1) and WALK (the walkthrough, R2).
 *
 * Anchors are character offsets into `message.text`, which is rendered as a
 * sequence of paragraphs. So the work here is a coordinate transform: walk the
 * paragraphs carrying their global start offset, and for each one emit the
 * plain/claim/plain runs that fall inside it. Claims never overlap each other,
 * but one may in theory straddle a paragraph break — it is clipped to each
 * paragraph and simply underlines twice.
 */

import type { AssistantMessage, Claim } from "../lib/types";

interface AnswerViewProps {
  message: AssistantMessage;
  selectedClaim: string | null;
  onSelectClaim(hash: string | null): void;
  boardOpen: boolean;
  onToggleBoard(): void;
  onAnnotate(): void;
  walkOpen: boolean;
  onToggleWalk(): void;
  onExplain(): void;
}

interface Para {
  start: number;
  end: number; // exclusive
  text: string;
}

/** Split on blank lines, keeping each paragraph's offset into the source. */
function splitParagraphs(text: string): Para[] {
  const paras: Para[] = [];
  const sep = /\n{2,}/g;
  let cursor = 0;
  let m: RegExpExecArray | null;
  while ((m = sep.exec(text)) !== null) {
    paras.push({ start: cursor, end: m.index, text: text.slice(cursor, m.index) });
    cursor = m.index + m[0].length;
  }
  paras.push({ start: cursor, end: text.length, text: text.slice(cursor) });
  return paras.filter((p) => p.text.length > 0);
}

/** Single newlines inside a paragraph are line breaks, not new paragraphs. */
function withBreaks(text: string, keyPrefix: string) {
  const lines = text.split("\n");
  return lines.map((line, i) => (
    <span key={`${keyPrefix}-l${i}`}>
      {i > 0 ? <br /> : null}
      {line}
    </span>
  ));
}

type Run =
  | { kind: "text"; text: string }
  | { kind: "claim"; text: string; claim: Claim };

/** Cut one paragraph into plain runs and claim runs, in reading order. */
function runsForParagraph(para: Para, claims: Claim[]): Run[] {
  const hits = claims
    .filter(
      (c) => c.anchor !== null && c.anchor.start < para.end && c.anchor.end > para.start,
    )
    .map((c) => ({
      claim: c,
      start: Math.max(c.anchor!.start, para.start),
      end: Math.min(c.anchor!.end, para.end),
    }))
    .filter((h) => h.end > h.start)
    .sort((a, b) => a.start - b.start);

  const runs: Run[] = [];
  let cursor = para.start;
  for (const hit of hits) {
    // Defensive: skip anything that would overlap an already-emitted run.
    if (hit.start < cursor) continue;
    if (hit.start > cursor) {
      runs.push({
        kind: "text",
        text: para.text.slice(cursor - para.start, hit.start - para.start),
      });
    }
    runs.push({
      kind: "claim",
      text: para.text.slice(hit.start - para.start, hit.end - para.start),
      claim: hit.claim,
    });
    cursor = hit.end;
  }
  if (cursor < para.end) {
    runs.push({ kind: "text", text: para.text.slice(cursor - para.start) });
  }
  return runs;
}

const STATUS_LABEL = {
  documented: "documented",
  inferred: "inferred",
  speculative: "speculative",
} as const;

export function AnswerView({
  message,
  selectedClaim,
  onSelectClaim,
  boardOpen,
  onToggleBoard,
  onAnnotate,
  walkOpen,
  onToggleWalk,
  onExplain,
}: AnswerViewProps) {
  const refused = message.stop.reason === "refusal";
  const claims = message.claimSet?.claims ?? [];
  const paras = splitParagraphs(message.text);

  return (
    <article className="answer">
      {refused ? (
        <p className="mono answer-note">
          the model declined this request
          {message.stop.reason === "refusal" && message.stop.explanation
            ? ` — ${message.stop.explanation}`
            : null}
        </p>
      ) : null}

      {paras.map((para) => (
        <p className="answer-para" key={`p${para.start}`}>
          {runsForParagraph(para, claims).map((run, i) =>
            run.kind === "text" ? (
              withBreaks(run.text, `p${para.start}-r${i}`)
            ) : (
              <button
                type="button"
                key={`p${para.start}-r${i}`}
                className={`claim-mark claim-${run.claim.effectiveStatus}${
                  selectedClaim === run.claim.hash ? " is-selected" : ""
                }`}
                data-hash={run.claim.hash}
                aria-pressed={selectedClaim === run.claim.hash}
                aria-label={`${STATUS_LABEL[run.claim.effectiveStatus]} claim: ${run.claim.text}`}
                onClick={() =>
                  onSelectClaim(selectedClaim === run.claim.hash ? null : run.claim.hash)
                }
              >
                {withBreaks(run.text, `p${para.start}-r${i}`)}
              </button>
            ),
          )}
        </p>
      ))}

      <div className="control-row mono">
        {refused ? null : message.annotation === "none" ? (
          <button type="button" className="control-affordance" onClick={onAnnotate}>
            x-ray available
          </button>
        ) : message.annotation === "running" ? (
          <span className="control-affordance is-quiet">x-raying…</span>
        ) : message.annotation === "done" ? (
          <button
            type="button"
            className="control-affordance control-toggle"
            aria-pressed={boardOpen}
            onClick={onToggleBoard}
          >
            {boardOpen ? "READ" : "BOARD"}
          </button>
        ) : (
          <button type="button" className="control-affordance" onClick={onAnnotate}>
            x-ray unavailable · retry
          </button>
        )}

        {/* WALK is available on every substantive answer and *promoted* when
            pass B flagged it explanatory — §15.2 resolved as "both"
            (docs/walkthrough-spike.md §3). A model-gated affordance would be
            invisible exactly when the model's judgment is wrong. */}
        {refused || message.text.length === 0 ? null : message.explanation ===
          "none" ? (
          <button
            type="button"
            className={
              "control-affordance" +
              (message.claimSet?.isExplanatory ? " is-promoted" : "")
            }
            onClick={onExplain}
          >
            walk me through
          </button>
        ) : message.explanation === "running" ? (
          <span className="control-affordance is-quiet">assembling…</span>
        ) : message.explanation === "done" ? (
          <button
            type="button"
            className="control-affordance control-toggle"
            aria-pressed={walkOpen}
            onClick={onToggleWalk}
          >
            {walkOpen ? "READ" : "WALK"}
          </button>
        ) : (
          <button type="button" className="control-affordance" onClick={onExplain}>
            walkthrough unavailable · retry
          </button>
        )}

        {message.stop.reason === "max_tokens" ? (
          <span className="stop-marker">· truncated</span>
        ) : null}
        {message.stop.reason === "research_incomplete" ? (
          <span className="stop-marker">· research incomplete</span>
        ) : null}
      </div>
    </article>
  );
}
