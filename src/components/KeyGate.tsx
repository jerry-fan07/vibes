/**
 * First run. One word, one sentence, one field.
 *
 * BYOK is a trust moment, so the footnote states plainly where the key goes
 * and where it does not. The key-shape check is a courtesy, not a gate: a
 * malformed-looking key still submits (Anthropic may change the prefix, and
 * being locked out by our own regex would be worse than a failed request).
 */

import { useState } from "react";

interface KeyGateProps {
  onUseKey(key: string): void;
  onUseFixtures(): void;
}

export function KeyGate({ onUseKey, onUseFixtures }: KeyGateProps) {
  const [key, setKey] = useState("");
  const trimmed = key.trim();
  const looksRight = /^sk-ant-/.test(trimmed);
  const showWarning = trimmed.length > 0 && !looksRight;

  return (
    <main className="gate">
      <div className="gate-column">
        <h1 className="gate-word">vibes</h1>
        <p className="gate-line">
          a reader for answers — see what's documented, inferred, and guessed
        </p>

        <form
          className="gate-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!trimmed) return;
            onUseKey(trimmed);
          }}
        >
          <label className="visually-hidden" htmlFor="gate-key">
            Anthropic API key
          </label>
          <input
            id="gate-key"
            className="gate-input mono"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder="sk-ant-…"
            value={key}
            aria-describedby="gate-footnote"
            aria-invalid={showWarning}
            onChange={(e) => setKey(e.target.value)}
          />

          <button
            type="submit"
            className="gate-begin"
            disabled={trimmed.length === 0}
          >
            begin
          </button>

          <p
            className="mono gate-warning"
            role="status"
            hidden={!showWarning}
          >
            {showWarning ? "that doesn't look like an sk-ant-… key — you can still try" : ""}
          </p>
        </form>

        <button type="button" className="gate-secondary" onClick={onUseFixtures}>
          or explore without a key
        </button>

        <p className="mono gate-footnote" id="gate-footnote">
          key stays in this browser, sent only to api.anthropic.com
        </p>
      </div>
    </main>
  );
}
