/**
 * Evidence rail — the left column (plan.md §3).
 *
 * Everything the answer could have drawn on, how much of it actually got used,
 * what the next turn will cost to send, and what the conversation has cost so
 * far. In a BYOK app the ledger is the trust surface: it is small and quiet,
 * but it is never approximate-looking and never decorative.
 */

import { useMemo, useState } from "react";
import type { AttachedDocument, EvidenceSource, LedgerEntry } from "../lib/types";

export interface EvidenceRailProps {
  documents: AttachedDocument[];
  sources: EvidenceSource[];
  ledger: LedgerEntry[];
  nextTurnTokenEstimate: number | null;
  sourceFilter: string | null;
  onFilterSource(key: string | null): void;
  onOpenDocument(d: AttachedDocument): void;
  onRemoveDocument(d: AttachedDocument): void;
}

const LEDGER_PREVIEW = 6;

function fmtTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(Math.round(n));
}

/** $0.0000 at small amounts, $0.00 once it is worth rounding. */
function fmtUsd(v: number): string {
  const n = Number.isFinite(v) ? v : 0;
  return n >= 0.1 ? `$${n.toFixed(2)}` : `$${n.toFixed(4)}`;
}

function isPdf(d: AttachedDocument): boolean {
  return (
    d.fileRef.mimeType === "application/pdf" ||
    d.fileRef.filename.toLowerCase().endsWith(".pdf")
  );
}

function fileGlyph(d: AttachedDocument | undefined): string {
  if (!d) return "▤";
  if (isPdf(d)) return "▤";
  if (d.fileRef.mimeType.startsWith("text/")) return "txt";
  if (d.fileRef.mimeType.startsWith("image/")) return "▤";
  return "▤";
}

interface Row {
  key: string;
  kind: "file" | "web";
  title: string;
  url?: string;
  claimCount: number;
  doc?: AttachedDocument;
}

function SourceRow({
  row,
  active,
  onFilterSource,
  onOpenDocument,
  onRemoveDocument,
}: {
  row: Row;
  active: boolean;
  onFilterSource(key: string | null): void;
  onOpenDocument(d: AttachedDocument): void;
  onRemoveDocument(d: AttachedDocument): void;
}) {
  const marker = row.kind === "web" ? "↗" : fileGlyph(row.doc);
  const openable = row.doc != null && isPdf(row.doc) && row.doc.blob != null;

  let titleNode;
  if (row.kind === "web" && row.url) {
    titleNode = (
      <a
        className="rail-title rail-title--link"
        href={row.url}
        target="_blank"
        rel="noreferrer"
        title={row.url}
      >
        {row.title}
      </a>
    );
  } else if (openable && row.doc) {
    const doc = row.doc;
    titleNode = (
      <button
        type="button"
        className="rail-title rail-title--open"
        onClick={() => onOpenDocument(doc)}
        title={`open ${row.title}`}
      >
        {row.title}
      </button>
    );
  } else {
    titleNode = <span className="rail-title">{row.title}</span>;
  }

  return (
    <li className={"rail-row" + (active ? " is-active" : "")}>
      <button
        type="button"
        className="rail-row-hit"
        aria-pressed={active}
        aria-label={active ? `clear filter ${row.title}` : `filter by ${row.title}`}
        onClick={() => onFilterSource(active ? null : row.key)}
      />
      <div className="rail-row-body">
        <span className="rail-marker mono" aria-hidden="true">
          {marker}
        </span>
        {titleNode}
        <span
          className={"rail-count mono" + (row.claimCount === 0 ? " is-unused" : "")}
        >
          {row.claimCount === 0
            ? "unused"
            : `${row.claimCount} claim${row.claimCount === 1 ? "" : "s"}`}
        </span>
        {row.doc ? (
          <button
            type="button"
            className="rail-remove"
            aria-label={`remove ${row.title}`}
            onClick={() => onRemoveDocument(row.doc!)}
          >
            ×
          </button>
        ) : null}
      </div>
    </li>
  );
}

function LedgerLine({ e }: { e: LedgerEntry }) {
  const cached = e.usage.cacheReadInputTokens;
  return (
    <li className="rail-ledger-line mono">
      <span className="rail-ledger-kind">{e.kind}</span>
      <span aria-hidden="true"> · </span>
      <span>
        {fmtTokens(e.usage.inputTokens)} in / {fmtTokens(e.usage.outputTokens)} out
      </span>
      {cached > 0 ? <span className="rail-ledger-cache"> · ⚡{fmtTokens(cached)} cached</span> : null}
      <span aria-hidden="true"> · </span>
      <span className="rail-ledger-usd">{fmtUsd(e.estimatedUsd)}</span>
    </li>
  );
}

export function EvidenceRail({
  documents,
  sources,
  ledger,
  nextTurnTokenEstimate,
  sourceFilter,
  onFilterSource,
  onOpenDocument,
  onRemoveDocument,
}: EvidenceRailProps) {
  const [openLedger, setOpenLedger] = useState(false);

  const rows = useMemo<Row[]>(() => {
    const byTitle = new Map(documents.map((d) => [d.title, d]));
    const seen = new Set<string>();
    const out: Row[] = [];

    for (const s of sources) {
      seen.add(s.key);
      out.push({
        key: s.key,
        kind: s.kind,
        title: s.title,
        url: s.url,
        claimCount: s.claimCount,
        doc: s.kind === "file" ? byTitle.get(s.key) ?? byTitle.get(s.title) : undefined,
      });
    }
    // A freshly attached document that no claim has touched yet still belongs
    // in the rail — it is in the context window and it is costing tokens.
    for (const d of documents) {
      if (seen.has(d.title)) continue;
      seen.add(d.title);
      out.push({ key: d.title, kind: "file", title: d.title, claimCount: 0, doc: d });
    }
    return out;
  }, [documents, sources]);

  const total = useMemo(
    () => ledger.reduce((sum, e) => sum + (Number.isFinite(e.estimatedUsd) ? e.estimatedUsd : 0), 0),
    [ledger],
  );

  const recent = useMemo(() => ledger.slice(-LEDGER_PREVIEW).reverse(), [ledger]);

  return (
    <aside className="rail" aria-label="evidence">
      <header className="rail-head">
        <h2 className="rail-head-title mono">evidence</h2>
        {sourceFilter ? (
          <button type="button" className="rail-clear mono" onClick={() => onFilterSource(null)}>
            clear filter ×
          </button>
        ) : null}
      </header>

      {rows.length > 0 ? (
        <ul className="rail-rows">
          {rows.map((row) => (
            <SourceRow
              key={`${row.kind}:${row.key}`}
              row={row}
              active={sourceFilter === row.key}
              onFilterSource={onFilterSource}
              onOpenDocument={onOpenDocument}
              onRemoveDocument={onRemoveDocument}
            />
          ))}
        </ul>
      ) : (
        <p className="rail-empty mono">nothing attached</p>
      )}

      {nextTurnTokenEstimate != null ? (
        <p className="rail-context mono">next turn ≈ {fmtTokens(nextTurnTokenEstimate)} tokens</p>
      ) : null}

      <div className="rail-spacer" />

      <section className="rail-ledger" aria-label="cost ledger">
        <div className="rail-ledger-total mono">
          <span>this conversation</span>
          <span className="rail-ledger-total-usd">{fmtUsd(total)}</span>
        </div>
        {ledger.length > 0 ? (
          <>
            <button
              type="button"
              className="rail-ledger-toggle mono"
              aria-expanded={openLedger}
              onClick={() => setOpenLedger((v) => !v)}
            >
              {openLedger ? "▾" : "▸"} {ledger.length} request{ledger.length === 1 ? "" : "s"}
            </button>
            {openLedger ? (
              <ul className="rail-ledger-list">
                {recent.map((e, i) => (
                  <LedgerLine key={`${e.at}-${i}`} e={e} />
                ))}
              </ul>
            ) : null}
          </>
        ) : null}
      </section>
    </aside>
  );
}

export default EvidenceRail;
