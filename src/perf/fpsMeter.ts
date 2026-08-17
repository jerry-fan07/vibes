/**
 * Perf harness runtime (plan.md §5.4). Activated with `?perf` on the URL:
 * records requestAnimationFrame deltas while you drive a scenario (e.g. the
 * lease fixture end-to-end), then reports frame statistics against the
 * budget. Results land on window.__vibesPerf and in the console, so a
 * headless run can page-evaluate them (see perf/README.md).
 */

interface PerfReport {
  frames: number;
  seconds: number;
  fps: number;
  p95FrameMs: number;
  worstFrameMs: number;
  /** frames over the 16.7ms budget */
  dropped: number;
  droppedPct: number;
}

declare global {
  interface Window {
    __vibesPerf?: PerfReport & { stop: () => PerfReport };
  }
}

export function startFpsMeter(): void {
  const deltas: number[] = [];
  let last = performance.now();
  let running = true;

  const tick = (now: number) => {
    deltas.push(now - last);
    last = now;
    if (running) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  const report = (): PerfReport => {
    const sorted = [...deltas].sort((a, b) => a - b);
    const total = deltas.reduce((a, b) => a + b, 0);
    const dropped = deltas.filter((d) => d > 16.7 * 1.5).length;
    return {
      frames: deltas.length,
      seconds: total / 1000,
      fps: deltas.length / (total / 1000),
      p95FrameMs: sorted[Math.floor(sorted.length * 0.95)] ?? 0,
      worstFrameMs: sorted[sorted.length - 1] ?? 0,
      dropped,
      droppedPct: (dropped / Math.max(deltas.length, 1)) * 100,
    };
  };

  window.__vibesPerf = {
    ...report(),
    stop() {
      running = false;
      const r = report();
      Object.assign(window.__vibesPerf!, r);
      // eslint-disable-next-line no-console
      console.info(
        `[vibes:perf] ${r.frames} frames over ${r.seconds.toFixed(1)}s — ` +
          `${r.fps.toFixed(1)} fps, p95 ${r.p95FrameMs.toFixed(1)}ms, ` +
          `worst ${r.worstFrameMs.toFixed(1)}ms, dropped ${r.dropped} (${r.droppedPct.toFixed(1)}%)`,
      );
      return r;
    },
  };
  // eslint-disable-next-line no-console
  console.info(
    "[vibes:perf] meter running — drive a scenario, then window.__vibesPerf.stop()",
  );
}
