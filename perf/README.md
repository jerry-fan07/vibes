# Perf harness

Budgets (plan.md §5.4):

| Metric | Target |
|---|---|
| Sustained frame rate | 60fps on M1 Air **and** 2019 Intel-iGPU laptop at 1440p |
| Main-thread work per frame | ≤8ms |
| INP | <200ms |
| LCP | <1.5s on simulated 4G |
| JS bundle (first load) | ≤150KB gzipped |
| Layout/paint per animation frame | zero — compositor only |

## Scripted scenarios

### A — stream + board (R1)

1. `npm run dev`, open `http://localhost:5173/?perf` → "explore without a key".
2. Send the demo prompt (`can my landlord raise my rent…`) — the lease fixture
   streams with real pacing; unmute so the reactive canvas path runs.
3. When the board finishes painting in, run `window.__vibesPerf.stop()` in the
   console. It reports fps, p95 frame time, worst frame, and dropped-frame %.

### B — walkthrough assembly (R2)

The R2 addition to watch is the **evidence path**, which is the only place in
the app where a second full generation streams while the aura is running. Same
setup as A, then:

1. After the answer settles, hit **walk me through** on the lease answer. This
   is the two-pass path: fresh prose streams for ~15s, then twelve steps
   arrive into the spine.
2. Stop the meter once the spine stops growing.

What to watch, and why each is a real risk rather than a formality:

- **The prose flush is throttled to 220ms** (`App.tsx#explain`). It rebuilds
  the *whole* walkthrough on each flush — cheap at twelve steps, but it is an
  O(steps × prose) re-anchor, so it is the thing that would degrade first on a
  much longer explanation. If p95 frame time climbs during the prose phase
  specifically, that is the cause.
- **Step arrival re-runs `buildWalkthrough` per step**, deliberately (same
  design as the claim board). Twelve rebuilds of a twelve-step graph is
  nothing; a fifty-step walkthrough is 1,275 step-anchorings.
- **WALK must stay out of first paint** — `Walk-*.js` is a separate chunk
  (~2.5 kB gz). If it ever merges into `index-*.js`, the code-split broke.

### C — stepping (R2)

With a finished walkthrough open, hold `→` to run the length of the spine.
Advancing is pure React state plus one `scrollTop` write; there should be no
layout thrash and no frame drops. The spine deliberately scrolls itself rather
than calling `scrollIntoView()`, which would scroll the page as well — if the
page jumps while stepping, that regression is back.

Speed up playback for CI-style runs: `setFixtureSpeed(8)` is exported from
`src/transport/fixture.ts` (import it in a scratch snippet or expose it in
dev tooling as needed).

## CI-checkable trace

Run headless and evaluate `window.__vibesPerf`:

```sh
npm run build && npm run preview &
# with any CDP driver: open /?perf, drive the fixture, then
# page.evaluate(() => window.__vibesPerf.stop())
# assert fps >= 58 && p95FrameMs <= 20
```

Bundle budget check:

```sh
npm run build | grep "dist/assets/index-.*js"   # gz size must be ≤150 kB
npm run build | grep "dist/assets/Walk-.*js"    # must exist as its own chunk
```

Fixtures ship in the main bundle, so authoring walkthroughs moves this number:
R1 was ~79 kB gz, R2 is ~85 kB gz against the 150 kB budget.

## What to verify when the aura changes

- No `filter` mutation after first paint (inspect: the baseline layers'
  computed `filter` must be constant; only `transform`/`opacity` animate).
- The reactive path touches one 240×160 canvas; DevTools Performance panel
  should show compositor-only frames while text streams.
- `prefers-reduced-motion` freezes drift but keeps colour.
