/**
 * Aura public contract (plan.md §5.2). The implementation lives in
 * src/aura/auraController.ts + src/styles/aura.css.
 *
 * Two paths:
 *  - Baseline: three pre-composed CSS layers, zero JS per frame. Used when
 *    sound is off.
 *  - Reactive: one 240×160 canvas, CSS-scaled to fill; 4–6 radial-gradient
 *    fills per frame driven by audio level/centroid. Used when sound is on.
 */

import type { AuraState } from "../lib/types";

/** Supplied by the sound engine when audio is live. Values 0..1. */
export type AuraSignal = () => { level: number; centroid: number } | null;

export interface AuraController {
  /** Mount into a container that sits behind the transcript (position:fixed,
   * inset:0, pointer-events:none is applied by the controller). */
  mount(container: HTMLElement): void;
  unmount(): void;
  setState(state: AuraState): void;
  /** Switch to the reactive canvas path; pass null to fall back to the
   * zero-JS baseline layers. */
  setSignal(signal: AuraSignal | null): void;
}
