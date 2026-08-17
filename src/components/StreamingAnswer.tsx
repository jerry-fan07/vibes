/**
 * The live streaming region. Tokens bypass React entirely: they buffer and
 * flush once per animation frame into a text node (§5.3 — no re-render per
 * token). The annotated AnswerView swaps in after the turn completes.
 */

import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
} from "react";

export interface StreamingAnswerHandle {
  append(text: string): void;
  /** Show the pre-text phase note (searching / thinking). */
  setNote(note: string | null): void;
  clear(): void;
}

export const StreamingAnswer = forwardRef<StreamingAnswerHandle, object>(
  function StreamingAnswer(_props, ref) {
    const textRef = useRef<HTMLDivElement | null>(null);
    const noteRef = useRef<HTMLDivElement | null>(null);
    const buffer = useRef("");
    const raf = useRef<number | null>(null);

    const flush = () => {
      raf.current = null;
      if (buffer.current && textRef.current) {
        textRef.current.append(buffer.current);
        buffer.current = "";
      }
    };

    useImperativeHandle(ref, () => ({
      append(text: string) {
        buffer.current += text;
        if (raf.current === null) {
          raf.current = requestAnimationFrame(flush);
        }
      },
      setNote(note: string | null) {
        if (noteRef.current) {
          noteRef.current.textContent = note ?? "";
          noteRef.current.style.display = note ? "block" : "none";
        }
      },
      clear() {
        buffer.current = "";
        if (raf.current !== null) cancelAnimationFrame(raf.current);
        raf.current = null;
        if (textRef.current) textRef.current.textContent = "";
        if (noteRef.current) noteRef.current.textContent = "";
      },
    }));

    useEffect(
      () => () => {
        if (raf.current !== null) cancelAnimationFrame(raf.current);
      },
      [],
    );

    return (
      <div className="streaming-answer" aria-hidden="true">
        <div ref={noteRef} className="mono streaming-note" />
        <div ref={textRef} className="streaming-text" />
      </div>
    );
  },
);
