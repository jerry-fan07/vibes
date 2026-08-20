/**
 * WALK — the walkthrough player (plan.md §9.3), built to the phase-8 spike's
 * decision (docs/walkthrough-spike.md §3): **the stepper, with the build-up's
 * dependency graph folded into the spine.**
 *
 * One atom fills the stage, so the format survives any number of steps — that
 * is structural, not lucky. The spine to its left is not a progress bar: it is
 * the same `builds_on` graph the build-up direction drew on a canvas, read
 * vertically, with indentation for depth and a distinct state for *ancestors
 * of the current step*. Standing on step twelve you can see the four steps it
 * actually rests on.
 *
 * Everything here is keyboard-first (§8): →/space advance, ← back, 1–9 answer
 * a check, `e` expand into what the step builds on, Esc exit.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  Citation,
  ClaimSet,
  StepKind,
  WalkStep,
  Walkthrough,
} from "../lib/types";

export type WalkFigure = "advance" | "resolve" | "wrong";

export interface WalkProps {
  walkthrough: Walkthrough;
  /** The answer's claims, for resolving each step's `claimHashes`. */
  claimSet?: ClaimSet;
  /** True while steps are still arriving. */
  streamingIn: boolean;
  onExit(): void;
  onSelectClaim(hash: string): void;
  onOpenCitation(c: Citation): void;
  /** Sound vocabulary (§6, designed in the spike) — the app owns the engine. */
  onFigure(figure: WalkFigure): void;
  /** Routed to the existing aria-live region rather than a second one. */
  onAnnounce(text: string): void;
}

/** Paired with the kind's word, never carrying meaning alone (§8). */
const GLYPH: Record<StepKind, string> = {
  concept: "◆",
  example: "▸",
  contrast: "⁄",
  check: "?",
};

/** Depth 12 is a real thing an explanation reaches, and honest indentation at
 * that depth eats the whole spine. Capping was a spike finding. */
const MAX_INDENT_LEVELS = 4;
const INDENT_PX = 9;

/** Scroll `box` so `el` is visible inside it — deliberately not
 * `el.scrollIntoView()`, which walks *every* scrollable ancestor and yanks
 * the page along with it. */
function scrollWithin(box: HTMLElement | null, el: HTMLElement | null): void {
  if (!box || !el) return;
  const top = el.offsetTop - box.offsetTop;
  const bottom = top + el.offsetHeight;
  if (top < box.scrollTop) box.scrollTop = top - 8;
  else if (bottom > box.scrollTop + box.clientHeight) {
    box.scrollTop = bottom - box.clientHeight + 8;
  }
}

function stub(text: string): string {
  return text.replace(/[“”"]/g, "").slice(0, 42);
}

export function Walk({
  walkthrough,
  claimSet,
  streamingIn,
  onExit,
  onSelectClaim,
  onOpenCitation,
  onFigure,
  onAnnounce,
}: WalkProps) {
  const steps = walkthrough.steps;
  const [index, setIndex] = useState(0);
  /** Check answers are session-only, never persisted (§9.4). */
  const [answers, setAnswers] = useState<Record<string, number>>({});

  const spineRef = useRef<HTMLElement | null>(null);
  const currentRowRef = useRef<HTMLButtonElement | null>(null);

  const safeIndex = Math.min(index, Math.max(steps.length - 1, 0));
  const current: WalkStep | undefined = steps[safeIndex];

  const byId = useMemo(() => {
    const m = new Map<string, WalkStep>();
    for (const s of steps) m.set(s.id, s);
    return m;
  }, [steps]);

  const indexOfId = useCallback(
    (id: string) => steps.findIndex((s) => s.id === id),
    [steps],
  );

  /** Transitive ancestors of the current step — what makes the spine a graph
   * rather than a list. */
  const ancestors = useMemo(() => {
    const out = new Set<string>();
    if (!current) return out;
    const walk = (id: string) => {
      for (const parent of byId.get(id)?.buildsOn ?? []) {
        if (out.has(parent)) continue;
        out.add(parent);
        walk(parent);
      }
    };
    walk(current.id);
    return out;
  }, [current, byId]);

  const claimsFor = useCallback(
    (step: WalkStep) =>
      step.claimHashes
        .map((h) => claimSet?.claims.find((c) => c.hash === h))
        .filter((c): c is NonNullable<typeof c> => !!c),
    [claimSet],
  );

  // ------------------------------------------------------------ navigation
  const go = useCallback(
    (next: number) => {
      const clamped = Math.max(0, Math.min(next, steps.length - 1));
      if (clamped === safeIndex) return;
      // The figure is a side effect, so it must fire *outside* the updater:
      // StrictMode double-invokes updaters in dev, and a sound played from
      // inside one plays twice.
      onFigure(clamped === steps.length - 1 ? "resolve" : "advance");
      setIndex(clamped);
    },
    [steps.length, safeIndex, onFigure],
  );

  /** `e` / the "builds on" links: jump to what this step rests on. */
  const expand = useCallback(() => {
    const parent = current?.buildsOn[0];
    if (parent) {
      const i = indexOfId(parent);
      if (i >= 0) go(i);
    }
  }, [current, indexOfId, go]);

  const answer = useCallback(
    (choice: number) => {
      if (!current || current.answerIndex < 0) return;
      if (answers[current.id] !== undefined) return; // answered; don't re-grade
      if (choice < 0 || choice >= current.choices.length) return;
      setAnswers((a) => ({ ...a, [current.id]: choice }));
      const right = choice === current.answerIndex;
      onFigure(right ? "advance" : "wrong");
      onAnnounce(
        right
          ? "Correct."
          : `Not quite. The answer is: ${current.choices[current.answerIndex]}`,
      );
    },
    [current, answers, onFigure, onAnnounce],
  );

  // ------------------------------------------------------- keyboard (§9.3)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      // Never steal keys from the composer.
      if (
        t &&
        (t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA" ||
          t.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === "ArrowRight" || e.key === " " || e.key === "Enter") {
        // Enter on a focused button is that button's job, not ours.
        if (e.key !== "ArrowRight" && t?.tagName === "BUTTON") return;
        go(safeIndex + 1);
      } else if (e.key === "ArrowLeft") {
        go(safeIndex - 1);
      } else if (e.key === "Escape") {
        onExit();
      } else if (e.key === "e" || e.key === "E") {
        expand();
      } else if (/^[1-9]$/.test(e.key)) {
        answer(Number(e.key) - 1);
      } else {
        return;
      }
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [safeIndex, go, onExit, expand, answer]);

  // Keep the current spine row visible, and announce the step (§9.3).
  useEffect(() => {
    scrollWithin(spineRef.current, currentRowRef.current);
  }, [safeIndex, steps.length]);

  useEffect(() => {
    if (!current) return;
    onAnnounce(
      `Step ${safeIndex + 1} of ${steps.length}, ${current.kind}. ${current.text}`,
    );
    // onAnnounce is stable enough; announcing on every render would spam.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.hash, steps.length]);

  // ---------------------------------------------------------- degradation
  // Structure failed but prose did not: show the prose (or the summary), in
  // the same frame, rather than an empty player (§4.4, §9.2).
  if (steps.length === 0) {
    const fallback = walkthrough.fromEvidence
      ? walkthrough.prose
      : walkthrough.summary || walkthrough.prose;
    return (
      <section className="walk walk--degraded" aria-label="walkthrough">
        <div className="walk-degraded">
          <p className="walk-degraded-note mono" role="status">
            {streamingIn
              ? "assembling…"
              : "step-by-step unavailable — showing the explanation as prose"}
          </p>
          {fallback
            .split(/\n{2,}/)
            .filter((p) => p.trim().length > 0)
            .map((p, i) => (
              <p className="walk-degraded-prose" key={i}>
                {p}
              </p>
            ))}
        </div>
      </section>
    );
  }

  const given = current ? answers[current.id] : undefined;
  const isCheck = !!current && current.kind === "check" && current.choices.length > 0;
  const gradable = !!current && current.answerIndex >= 0;
  const wrong = given !== undefined && gradable && given !== current!.answerIndex;

  return (
    <section className="walk" aria-label="walkthrough">
      <nav className="walk-spine" ref={spineRef} aria-label="steps">
        <p className="walk-spine-title mono">spine</p>
        {steps.map((s, i) => {
          const state =
            i === safeIndex
              ? "current"
              : ancestors.has(s.id)
                ? "ancestor"
                : i < safeIndex
                  ? "done"
                  : "ahead";
          return (
            <button
              type="button"
              key={s.hash}
              ref={i === safeIndex ? currentRowRef : undefined}
              className={`walk-spine-row walk-spine-row--${state} walk-spine-row--${s.kind}`}
              style={{
                paddingLeft: Math.min(s.depth, MAX_INDENT_LEVELS) * INDENT_PX,
              }}
              aria-current={i === safeIndex ? "step" : undefined}
              onClick={() => go(i)}
            >
              <span className="walk-glyph" aria-hidden="true">
                {GLYPH[s.kind]}
              </span>
              <span className="walk-stub">{stub(s.text)}</span>
            </button>
          );
        })}
        {streamingIn ? (
          <p className="walk-spine-more mono" role="status">
            assembling…
          </p>
        ) : null}
      </nav>

      <div className="walk-stage">
        <p className="walk-kind mono">
          {current?.kind} · {safeIndex + 1} of {steps.length}
        </p>

        <div className="walk-body">
          <p className="walk-text">{current?.text}</p>

          {isCheck ? (
            <div className="walk-choices" role="group" aria-label="answers">
              {current!.choices.map((c, i) => {
                const marked =
                  given === undefined || !gradable
                    ? ""
                    : i === current!.answerIndex
                      ? " is-right"
                      : i === given
                        ? " is-wrong"
                        : "";
                return (
                  <button
                    type="button"
                    key={i}
                    className={`walk-choice${marked}`}
                    disabled={given !== undefined}
                    onClick={() => answer(i)}
                  >
                    <span className="walk-choice-num mono">{i + 1}</span>
                    <span>{c}</span>
                  </button>
                );
              })}
              {!gradable ? (
                <p className="walk-choice-note mono">
                  something to think about — there's no marked answer here
                </p>
              ) : null}
            </div>
          ) : null}

          {wrong && current!.buildsOn.length > 0 ? (
            <p className="walk-after">
              Not quite — that turns on{" "}
              <button
                type="button"
                className="walk-link"
                onClick={() => go(indexOfId(current!.buildsOn[0]))}
              >
                the step this checks
              </button>
              .
            </p>
          ) : null}

          {!isCheck && current && current.buildsOn.length > 0 ? (
            <p className="walk-builds mono">
              <span className="walk-builds-label">builds on</span>
              {current.buildsOn.map((id) => {
                const parent = byId.get(id);
                if (!parent) return null;
                return (
                  <button
                    type="button"
                    key={id}
                    className="walk-link"
                    onClick={() => go(indexOfId(id))}
                  >
                    {stub(parent.text)}…
                  </button>
                );
              })}
            </p>
          ) : null}

          {current && claimsFor(current).length > 0 ? (
            <p className="walk-claims mono">
              <span className="walk-builds-label">claims</span>
              {claimsFor(current).map((c) => (
                <button
                  type="button"
                  key={c.hash}
                  className={`walk-claim-chip walk-claim-chip--${c.effectiveStatus}`}
                  onClick={() => onSelectClaim(c.hash)}
                  title={c.text}
                >
                  {c.effectiveStatus} · {stub(c.text)}…
                </button>
              ))}
            </p>
          ) : null}

          {current && current.citationBacking.length > 0 ? (
            <p className="walk-cites mono">
              <span className="walk-builds-label">from</span>
              {dedupeCitations(current.citationBacking).map((c, i) => (
                <button
                  type="button"
                  key={i}
                  className="walk-cite-chip"
                  onClick={() => onOpenCitation(c)}
                >
                  {c.kind === "web"
                    ? c.title || c.url
                    : c.kind === "page"
                      ? `${c.documentTitle} p.${c.startPage}`
                      : c.documentTitle}
                </button>
              ))}
            </p>
          ) : null}
        </div>

        <div className="walk-foot mono">
          <button
            type="button"
            onClick={() => go(safeIndex - 1)}
            disabled={safeIndex === 0}
          >
            ← back
          </button>
          <span className="walk-foot-hint">
            ← → to step · {isCheck ? "1–3 to answer · " : ""}e to expand · esc to
            read
          </span>
          <button
            type="button"
            onClick={() => go(safeIndex + 1)}
            disabled={safeIndex >= steps.length - 1}
          >
            next →
          </button>
        </div>
      </div>
    </section>
  );
}

/** Citations arrive per prose block, so a step spanning one block often
 * carries the same source several times over. */
function dedupeCitations(cites: Citation[]): Citation[] {
  const seen = new Set<string>();
  const out: Citation[] = [];
  for (const c of cites) {
    const key =
      c.kind === "web"
        ? `w:${c.url}`
        : c.kind === "page"
          ? `p:${c.documentTitle}:${c.startPage}`
          : `c:${c.documentTitle}:${c.startChar}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(c);
  }
  return out;
}

export default Walk;
