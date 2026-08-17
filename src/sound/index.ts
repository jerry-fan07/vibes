/**
 * Lazy entry point for the sound engine (plan.md §6).
 *
 * The engine is code-split behind a dynamic `import()` so that none of the
 * Web Audio machinery lands in the first-paint bundle. Nothing in this file
 * may statically import `./engine` — only `import type` is allowed, which is
 * erased at compile time.
 *
 * Call this from a real user gesture (first send / first click), then call
 * `unlock()` on the returned engine within that same gesture.
 */

import type { SoundEngine } from "./types";

export type { SoundEngine };

export async function loadSoundEngine(): Promise<SoundEngine> {
  const mod = await import("./engine");
  return mod.createSoundEngine();
}
