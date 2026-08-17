/** Transport selection: BYOK when a key exists, fixture mode otherwise.
 * The live transport (and the Anthropic SDK with it) is loaded lazily so
 * fixture mode and first paint never pay for it. The Record wrapper attaches
 * when localStorage vibes:record is set. */

import type { ModelTransport } from "./types";
import { createFixtureTransport } from "./fixture";

export type { ModelTransport } from "./types";

export async function createTransport(
  apiKey: string | null,
): Promise<ModelTransport> {
  if (!apiKey) return createFixtureTransport();
  const { createBrowserByokTransport } = await import("./browserByok");
  const base = createBrowserByokTransport(apiKey);
  if (
    typeof localStorage !== "undefined" &&
    localStorage.getItem("vibes:record") === "1"
  ) {
    const { createRecordingTransport } = await import("./record");
    return createRecordingTransport(base);
  }
  return base;
}

export function isFixtureMode(t: ModelTransport): boolean {
  return t.name === "fixture";
}
