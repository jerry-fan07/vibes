/**
 * The lowercase status word — the accessible twin of the aura wash.
 *
 * Colour is never the only channel (§8): whenever the machine is doing
 * something, the word itself says what. `idle` renders a single quiet dot so
 * the status slot never collapses and reflows the composer above it.
 */

import type { AuraState } from "../lib/types";

const WORD: Record<Exclude<AuraState, "idle">, string> = {
  listening: "listening",
  thinking: "thinking",
  settled: "settled",
};

export function StatusWord({ state }: { state: AuraState }) {
  if (state === "idle") {
    return (
      <span className="mono status-word status-word--idle" aria-hidden="true">
        ·
      </span>
    );
  }
  return (
    <span className={`mono status-word status-word--${state}`}>
      {WORD[state]}
    </span>
  );
}
