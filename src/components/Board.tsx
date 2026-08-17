/**
 * BOARD — the claim x-ray of one answer (plan.md §4).
 *
 * Three columns: what the answer *documented*, what it *inferred* (with the
 * speculative tail folded in beneath), and what it left *unresolved*. The
 * board replaces the reading column when toggled; the app owns the mounting,
 * this component owns the anatomy.
 *
 * Nothing here is decorative. A card is a claim you can interrogate; an
 * unresolved question is a message you can send.
 */

import { useMemo } from "react";
import type { Claim, ClaimSet, ClaimStatus, UnresolvedQuestion } from "../lib/types";

export interface BoardProps {
  claimSet: ClaimSet;
  streamingIn: boolean;
  selectedClaim: string | null;
  onSelectClaim(hash: string | null): void;
  sourceFilter: string | null;
  onAskUnresolved(question: string): void;
}

const STATUS_LABEL: Record<ClaimStatus, string> = {
  documented: "documented",
  inferred: "inferred",
  speculative: "speculative",
};

/** Loose two-way substring match: the rail's key is a document title or a URL,
 * while a claim's `sources` are whatever the model wrote down. Either may be a
 * fragment of the other. */
function sourceMatches(sources: string[], filter: string): boolean {
  const f = filter.trim().toLowerCase();
  if (!f) return true;
  return sources.some((s) => {
    const v = s.trim().toLowerCase();
    return v.length > 0 && (v.includes(f) || f.includes(v));
  });
}

function ClaimCard({
  claim,
  index,
  selected,
  dimmed,
  onSelectClaim,
}: {
  claim: Claim;
  index: number;
  selected: boolean;
  dimmed: boolean;
  onSelectClaim(hash: string | null): void;
}) {
  const status = claim.effectiveStatus;
  return (
    <button
      type="button"
      className={
        "claim-card" +
        ` claim-card--${status}` +
        (selected ? " is-selected" : "") +
        (dimmed ? " is-dimmed" : "")
      }
      style={{ animationDelay: `${Math.min(index * 28, 320)}ms` }}
      aria-pressed={selected}
      onClick={() => onSelectClaim(selected ? null : claim.hash)}
    >
      <span className="claim-card-text">{claim.text}</span>
      <span className="claim-card-meta mono">
        {STATUS_LABEL[status]} · {claim.confidence} confidence
      </span>
      {claim.basis ? <span className="claim-card-basis">{claim.basis}</span> : null}
      {claim.sources.length > 0 ? (
        <span className="claim-card-chips">
          {claim.sources.map((s, i) => (
            <span className="claim-chip mono" key={`${s}-${i}`}>
              {s}
            </span>
          ))}
        </span>
      ) : null}
      {claim.downgraded ? (
        <span className="claim-card-badge mono">no citation — shown as inferred</span>
      ) : null}
    </button>
  );
}

function UnresolvedCard({
  q,
  index,
  onAskUnresolved,
}: {
  q: UnresolvedQuestion;
  index: number;
  onAskUnresolved(question: string): void;
}) {
  return (
    <button
      type="button"
      className="unresolved-card"
      style={{ animationDelay: `${Math.min(index * 28, 320)}ms` }}
      onClick={() => onAskUnresolved(q.question)}
    >
      <span className="unresolved-card-q">{q.question}</span>
      {q.why_it_matters ? (
        <span className="unresolved-card-why">{q.why_it_matters}</span>
      ) : null}
      <span className="unresolved-card-ask mono" aria-hidden="true">
        ask →
      </span>
    </button>
  );
}

function ColumnHead({ status, count }: { status: ClaimStatus | "unresolved"; count: number }) {
  return (
    <header className={`board-col-head board-col-head--${status}`}>
      <h3 className="board-col-title mono">{status}</h3>
      <span className="board-col-count mono">{count}</span>
    </header>
  );
}

export function Board({
  claimSet,
  streamingIn,
  selectedClaim,
  onSelectClaim,
  sourceFilter,
  onAskUnresolved,
}: BoardProps) {
  const { documented, inferred, speculative } = useMemo(() => {
    const buckets: Record<ClaimStatus, Claim[]> = {
      documented: [],
      inferred: [],
      speculative: [],
    };
    for (const c of claimSet.claims) buckets[c.effectiveStatus].push(c);
    return {
      documented: buckets.documented,
      inferred: buckets.inferred,
      speculative: buckets.speculative,
    };
  }, [claimSet]);

  const unresolved = claimSet.unresolved;

  const isDimmed = (c: Claim) => sourceFilter != null && !sourceMatches(c.sources, sourceFilter);

  const renderCards = (list: Claim[], offset = 0) =>
    list.map((c, i) => (
      <ClaimCard
        key={c.hash}
        claim={c}
        index={offset + i}
        selected={selectedClaim === c.hash}
        dimmed={isDimmed(c)}
        onSelectClaim={onSelectClaim}
      />
    ));

  return (
    <section className="board" aria-label="claim x-ray">
      {streamingIn ? (
        <p className="board-note mono" role="status">
          x-raying…
        </p>
      ) : null}

      <div className="board-col board-col--documented">
        <ColumnHead status="documented" count={documented.length} />
        <div className="board-col-body">
          {documented.length > 0 ? (
            renderCards(documented)
          ) : (
            <p className="board-empty mono">nothing cited</p>
          )}
        </div>
      </div>

      <div className="board-col board-col--inferred">
        <ColumnHead status="inferred" count={inferred.length + speculative.length} />
        <div className="board-col-body">
          {inferred.length > 0 ? (
            renderCards(inferred)
          ) : (
            <p className="board-empty mono">nothing inferred</p>
          )}
          {speculative.length > 0 ? (
            <div className="board-sub board-sub--speculative">
              <h4 className="board-sub-title mono">speculative</h4>
              {renderCards(speculative, inferred.length)}
            </div>
          ) : null}
        </div>
      </div>

      <div className="board-col board-col--unresolved">
        <ColumnHead status="unresolved" count={unresolved.length} />
        <div className="board-col-body">
          {unresolved.length > 0 ? (
            unresolved.map((q, i) => (
              <UnresolvedCard
                key={`${q.question}-${i}`}
                q={q}
                index={i}
                onAskUnresolved={onAskUnresolved}
              />
            ))
          ) : (
            <p className="board-empty mono">nothing open</p>
          )}
        </div>
      </div>
    </section>
  );
}

export default Board;
