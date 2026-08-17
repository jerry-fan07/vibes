/**
 * Screen-reader mirror of the streaming answer.
 *
 * A polite live region that received every token would be unusable — assistive
 * tech would either queue thousands of interruptions or drop them. So we hold
 * the accumulated text and flush at most once every 2.5s. The last flush is a
 * trailing one: whatever timer was pending when growth stopped still fires, so
 * the region always ends up holding the complete text.
 */

import { useEffect, useRef, useState } from "react";

const FLUSH_MS = 2500;

export function LiveRegion({ text }: { text: string }) {
  const [flushed, setFlushed] = useState("");
  const lastFlushAt = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const now = Date.now();
    const elapsed = now - lastFlushAt.current;

    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }

    if (elapsed >= FLUSH_MS) {
      lastFlushAt.current = now;
      setFlushed(text);
      return;
    }

    timer.current = setTimeout(() => {
      timer.current = null;
      lastFlushAt.current = Date.now();
      setFlushed(text);
    }, FLUSH_MS - elapsed);

    return () => {
      if (timer.current !== null) {
        clearTimeout(timer.current);
        timer.current = null;
      }
    };
  }, [text]);

  return (
    <div className="visually-hidden" aria-live="polite" aria-atomic="false">
      {flushed}
    </div>
  );
}
