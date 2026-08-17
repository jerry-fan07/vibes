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

## Scripted scenario

1. `npm run dev`, open `http://localhost:5173/?perf` → "explore without a key".
2. Send the demo prompt (`can my landlord raise my rent…`) — the lease fixture
   streams with real pacing; unmute so the reactive canvas path runs.
3. When the board finishes painting in, run `window.__vibesPerf.stop()` in the
   console. It reports fps, p95 frame time, worst frame, and dropped-frame %.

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
```

## What to verify when the aura changes

- No `filter` mutation after first paint (inspect: the baseline layers'
  computed `filter` must be constant; only `transform`/`opacity` animate).
- The reactive path touches one 240×160 canvas; DevTools Performance panel
  should show compositor-only frames while text streams.
- `prefers-reduced-motion` freezes drift but keeps colour.
