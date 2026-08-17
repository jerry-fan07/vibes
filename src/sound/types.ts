/**
 * Sound engine public contract (plan.md §6). Implementation in
 * src/sound/engine.ts, lazy-loaded on first user gesture via
 * src/sound/index.ts — it must not be in the first-paint bundle.
 *
 * Vocabulary (from the mock, kept for R1):
 *  - pentatonic strikes: four sine partials with per-partial decay envelopes
 *  - per-state chord voicings: Am7 open (listening) / Dsus unresolved
 *    (thinking) / Cadd9 resolved (settled)
 *  - an arpeggio while thinking
 *  - a held four-oscillator drone through a lowpass
 *  - an AnalyserNode feeding {level, centroid} for the aura's reactive path
 *    (single level + centroid — the mock's 7-band mapping is deliberately
 *    collapsed, §6 "trim")
 */

import type { AuraState } from "../lib/types";
import type { AuraSignal } from "../aura/types";

export interface SoundEngine {
  /** Create/resume the AudioContext. Must be called from a user gesture. */
  unlock(): Promise<void>;
  /** Drive state transitions: plays the voicing for the state, starts/stops
   * the thinking arpeggio, adjusts the drone. */
  setState(state: AuraState): void;
  /** A soft strike, called sparsely during streaming (e.g. per flushed
   * paragraph) — NOT per token. */
  strike(): void;
  setMuted(muted: boolean): void;
  isMuted(): boolean;
  /** Analyser-derived signal for the aura; returns null until unlocked. */
  getSignal(): AuraSignal;
  dispose(): void;
}
