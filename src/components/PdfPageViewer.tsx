/**
 * PDF citation viewer — a single page, opened from a citation.
 *
 * pdf.js is heavy, so it is imported lazily inside the effect: nobody who
 * never clicks a page citation pays for it. R1 renders the page to a canvas
 * and reprints the cited passage beneath it; an in-canvas text-layer highlight
 * is deliberately out of scope.
 */

import { useEffect, useRef, useState } from "react";
import type { PDFDocumentLoadingTask, RenderTask } from "pdfjs-dist";
// Vite emits the worker as an asset and hands us its URL — no CDN, no CSP hole.
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

export interface PdfPageViewerProps {
  blob: Blob;
  page: number;
  citedText?: string;
  title: string;
  onClose(): void;
}

const MAX_SCALE = 1.5;

export function PdfPageViewer({ blob, page, citedText, title, onClose }: PdfPageViewerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const holderRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    sheetRef.current?.focus();
  }, []);

  useEffect(() => {
    let cancelled = false;
    // In pdf.js v6 `destroy()` lives on the loading task, not on the document
    // proxy — that is the handle we have to keep in order to tear down.
    let loading: PDFDocumentLoadingTask | null = null;
    let task: RenderTask | null = null;

    setError(null);
    setReady(false);

    (async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

        const data = await blob.arrayBuffer();
        if (cancelled) return;

        loading = pdfjs.getDocument({ data });
        const doc = await loading.promise;
        if (cancelled) return;

        const clamped = Math.min(Math.max(1, Math.round(page)), doc.numPages);
        const p = await doc.getPage(clamped);
        if (cancelled) return;

        const canvas = canvasRef.current;
        if (!canvas) return;

        const base = p.getViewport({ scale: 1 });
        const avail = holderRef.current?.clientWidth ?? 720;
        const fit = avail > 0 ? avail / base.width : MAX_SCALE;
        const scale = Math.max(0.3, Math.min(MAX_SCALE, fit));
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = p.getViewport({ scale: scale * dpr });

        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
        canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;

        task = p.render({ canvas, viewport });
        await task.promise;
        if (cancelled) return;
        setReady(true);
      } catch (err) {
        if (cancelled) return;
        const name = (err as { name?: string } | null)?.name;
        if (name === "RenderingCancelledException" || name === "AbortException") return;
        setError((err as Error)?.message ?? "could not render this page");
      }
    })();

    return () => {
      cancelled = true;
      try {
        task?.cancel();
      } catch {
        /* already finished */
      }
      void loading?.destroy().catch(() => {});
    };
  }, [blob, page]);

  return (
    <div
      className="pdfview"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="pdfview-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={`${title}, page ${page}`}
        tabIndex={-1}
        ref={sheetRef}
      >
        <header className="pdfview-head">
          <span className="pdfview-title">{title}</span>
          <span className="pdfview-page mono">p.{page}</span>
          <button
            type="button"
            className="pdfview-close"
            onClick={onClose}
            aria-label="close document viewer"
          >
            ×
          </button>
        </header>

        <div className="pdfview-canvas-holder" ref={holderRef}>
          {error ? (
            <p className="pdfview-error mono">could not render this page — {error}</p>
          ) : null}
          {!error && !ready ? <p className="pdfview-loading mono">opening page…</p> : null}
          <canvas
            className={"pdfview-canvas" + (ready ? " is-ready" : "")}
            ref={canvasRef}
            aria-label={`${title} page ${page}`}
          />
        </div>

        {citedText ? (
          <figure className="pdfview-cited">
            <blockquote className="pdfview-cited-text">“{citedText}”</blockquote>
            <figcaption className="pdfview-cited-cap mono">cited passage</figcaption>
          </figure>
        ) : null}
      </div>
    </div>
  );
}

export default PdfPageViewer;
