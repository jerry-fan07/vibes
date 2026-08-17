/**
 * Sentence inspector — the slide-over that opens when a claim is selected,
 * either from a BOARD card or from an underline in READ.
 *
 * It answers four questions in order: what was said, how sure the model is,
 * what the claim *depends on*, and what would break it. Evidence sits at the
 * bottom because it is the thing you click through to.
 */

import { useEffect, useMemo, useRef } from "react";
import type { Citation, Claim, ClaimSet, ClaimStatus } from "../lib/types";

export interface InspectorProps {
  claim: Claim;
  claimSet: ClaimSet;
  onClose(): void;
  onSelectClaim(hash: string): void;
  onOpenCitation(c: Citation): void;
}

const STATUS_LABEL: Record<ClaimStatus, string> = {
  documented: "documented",
  inferred: "inferred",
  speculative: "speculative",
};

function pageLabel(startPage: number, endPage: number): string {
  return startPage === endPage ? `p.${startPage}` : `p.${startPage}–${endPage}`;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function Quoted({ text }: { text: string }) {
  return <span className="insp-quote">“{text}”</span>;
}

function CitationRow({
  c,
  onOpenCitation,
}: {
  c: Citation;
  onOpenCitation(c: Citation): void;
}) {
  if (c.kind === "web") {
    return (
      <li className="insp-cite insp-cite--web">
        <a className="insp-cite-link" href={c.url} target="_blank" rel="noreferrer">
          {c.title || c.url}
        </a>
        {c.citedText ? <Quoted text={c.citedText} /> : null}
        <span className="insp-cite-meta mono">↗ {hostOf(c.url)}</span>
      </li>
    );
  }

  const meta =
    c.kind === "page"
      ? `${c.documentTitle} · ${pageLabel(c.startPage, c.endPage)}`
      : `${c.documentTitle} · chars ${c.startChar}–${c.endChar}`;

  return (
    <li className={`insp-cite insp-cite--${c.kind}`}>
      <button type="button" className="insp-cite-open" onClick={() => onOpenCitation(c)}>
        {c.citedText ? <Quoted text={c.citedText} /> : null}
        <span className="insp-cite-meta mono">{meta}</span>
      </button>
    </li>
  );
}

export function Inspector({
  claim,
  claimSet,
  onClose,
  onSelectClaim,
  onOpenCitation,
}: InspectorProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // The citation viewer sits above us — let it take the Escape first.
      if (document.querySelector(".pdfview")) return;
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    panelRef.current?.focus();
  }, []);

  // Following a `rests on` link swaps the claim without remounting; start the
  // new one at the top.
  useEffect(() => {
    panelRef.current?.querySelector(".insp-body")?.scrollTo({ top: 0 });
  }, [claim.hash]);

  const restsOn = useMemo(() => {
    if (claim.rests_on.length === 0) return [];
    const byId = new Map(claimSet.claims.map((c) => [c.id, c]));
    const out: Claim[] = [];
    for (const id of claim.rests_on) {
      const found = byId.get(id);
      if (found && found.hash !== claim.hash) out.push(found);
    }
    return out;
  }, [claim, claimSet]);

  const status = claim.effectiveStatus;

  return (
    <aside
      className="inspector"
      role="complementary"
      aria-label="claim inspector"
      tabIndex={-1}
      ref={panelRef}
    >
      <header className="insp-head">
        <span className="insp-head-label mono">claim</span>
        <button type="button" className="insp-close" onClick={onClose} aria-label="close inspector">
          ×
        </button>
      </header>

      <div className="insp-body">
        <p className={`insp-text insp-text--${status}`}>{claim.text}</p>

        <p className="insp-status mono">
          {STATUS_LABEL[status]} · {claim.confidence} confidence
        </p>
        {claim.downgraded ? (
          <p className="insp-downgrade mono">
            model said {STATUS_LABEL[claim.status]} — no citation covers this span, shown as
            inferred
          </p>
        ) : null}

        {claim.basis ? (
          <section className="insp-section">
            <h4 className="insp-section-title mono">basis</h4>
            <p className="insp-prose">{claim.basis}</p>
          </section>
        ) : null}

        {claim.breaks_if ? (
          <section className="insp-section">
            <h4 className="insp-section-title mono">breaks if</h4>
            <p className="insp-prose insp-prose--breaks">breaks if — {claim.breaks_if}</p>
          </section>
        ) : null}

        {restsOn.length > 0 ? (
          <section className="insp-section">
            <h4 className="insp-section-title mono">
              rests on {restsOn.length} claim{restsOn.length === 1 ? "" : "s"}
            </h4>
            <ul className="insp-rests">
              {restsOn.map((r) => (
                <li key={r.hash}>
                  <button
                    type="button"
                    className={`insp-rest-card insp-rest-card--${r.effectiveStatus}`}
                    onClick={() => onSelectClaim(r.hash)}
                  >
                    <span className="insp-rest-text">{r.text}</span>
                    <span className="insp-rest-meta mono">
                      {STATUS_LABEL[r.effectiveStatus]} · {r.confidence}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className="insp-section">
          <h4 className="insp-section-title mono">evidence</h4>
          {claim.citationBacking.length > 0 ? (
            <ul className="insp-cites">
              {claim.citationBacking.map((c, i) => (
                <CitationRow key={i} c={c} onOpenCitation={onOpenCitation} />
              ))}
            </ul>
          ) : (
            <p className="insp-empty mono">no citation attached to this span</p>
          )}
        </section>

        {claim.sources.length > 0 ? (
          <section className="insp-section">
            <h4 className="insp-section-title mono">sources named</h4>
            <p className="insp-chips">
              {claim.sources.map((s, i) => (
                <span className="claim-chip mono" key={`${s}-${i}`}>
                  {s}
                </span>
              ))}
            </p>
          </section>
        ) : null}
      </div>
    </aside>
  );
}

export default Inspector;
