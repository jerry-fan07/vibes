/**
 * The composer — a place to type, not a control panel.
 *
 * Borderless serif textarea sitting directly on the paper ground, so the page
 * reads as one continuous sheet. Enter sends, Shift+Enter breaks. Attachment
 * is a quiet mono word (and a drop target over the whole composer). The mute
 * toggle is always visible and always live, including while the composer is
 * disabled mid-stream — someone who opened this in a meeting needs silence in
 * one click, not one click plus a wait.
 */

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";

const MAX_LINES = 6;
const ACCEPT = ".pdf,.txt,.md,.csv,image/*";

interface ComposerProps {
  disabled: boolean;
  muted: boolean;
  onSend(text: string): void;
  onAttach(files: File[]): void;
  onToggleMute(): void;
  prefill?: string;
}

export function Composer({
  disabled,
  muted,
  onSend,
  onAttach,
  onToggleMute,
  prefill,
}: ComposerProps) {
  const textarea = useRef<HTMLTextAreaElement | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const [value, setValue] = useState("");
  const [dragging, setDragging] = useState(false);

  const resize = useCallback(() => {
    const el = textarea.current;
    if (!el) return;
    el.style.height = "auto";
    const line = parseFloat(getComputedStyle(el).lineHeight) || 26;
    const cap = line * MAX_LINES;
    el.style.height = `${Math.min(el.scrollHeight, cap)}px`;
    el.style.overflowY = el.scrollHeight > cap ? "auto" : "hidden";
  }, []);

  useEffect(() => {
    resize();
  }, [value, resize]);

  // A clicked unresolved question lands here: fill the field and hand over the
  // cursor, so the next gesture is typing or Enter — never hunting for focus.
  useEffect(() => {
    if (!prefill) return;
    setValue(prefill);
    const el = textarea.current;
    if (el) {
      el.focus();
      el.setSelectionRange(prefill.length, prefill.length);
    }
  }, [prefill]);

  function send() {
    const text = value.trim();
    if (!text || disabled) return;
    onSend(text);
    setValue("");
  }

  function onKeyDown(e: ReactKeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  }

  function onFiles(list: FileList | null) {
    const files = list ? Array.from(list) : [];
    if (files.length) onAttach(files);
  }

  return (
    <div className="composer-layer">
      <form
        className={`composer${dragging ? " is-dragging" : ""}`}
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
        onDragOver={(e) => {
          if (disabled) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
          setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (disabled) return;
          onFiles(e.dataTransfer?.files ?? null);
        }}
      >
        <label className="visually-hidden" htmlFor="composer-input">
          Ask something
        </label>
        <textarea
          id="composer-input"
          ref={textarea}
          className="composer-input"
          rows={1}
          value={value}
          disabled={disabled}
          placeholder="ask something"
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={onKeyDown}
        />

        <div className="composer-row mono">
          <button
            type="button"
            className="composer-action"
            disabled={disabled}
            onClick={() => fileInput.current?.click()}
          >
            attach
          </button>

          <input
            ref={fileInput}
            className="visually-hidden"
            type="file"
            accept={ACCEPT}
            multiple
            tabIndex={-1}
            onChange={(e) => {
              onFiles(e.target.files);
              e.target.value = "";
            }}
          />

          <span className="composer-spacer" />

          <button
            type="button"
            className="composer-action composer-mute"
            aria-pressed={muted}
            onClick={onToggleMute}
          >
            {muted ? "muted" : "sound on"}
          </button>

          <button
            type="submit"
            className="composer-action composer-send"
            disabled={disabled || value.trim().length === 0}
          >
            send
          </button>
        </div>

        {dragging ? (
          <p className="mono composer-drop-hint">drop to attach</p>
        ) : null}
      </form>
    </div>
  );
}
