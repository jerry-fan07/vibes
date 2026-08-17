/**
 * Fixture registry — picks a canned FixtureScript for a user prompt so the
 * Fixture transport (src/transport/fixture.ts) never needs a live key.
 */

import type { FixtureScript } from "../transport/types";
import { leaseFixture } from "./lease";
import { researchFixture } from "./research";
import { quickFixture } from "./quick";

export const FIXTURES: FixtureScript[] = [leaseFixture, researchFixture, quickFixture];

/** Lowercase substring match against each script's `match` list; first match
 * wins. Defaults to the lease fixture (the flagship demo) when nothing in
 * the prompt matches anything — so an empty or off-topic prompt still shows
 * the full citation → claim → downgrade story. */
export function pickFixture(prompt: string): FixtureScript {
  const lower = prompt.toLowerCase();
  for (const fixture of FIXTURES) {
    if (fixture.match.some((term) => lower.includes(term))) {
      return fixture;
    }
  }
  return leaseFixture;
}
