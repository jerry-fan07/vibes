/**
 * Web Audio engine — plan.md §6. Hand-rolled, zero dependencies.
 *
 * Graph:
 *
 *   notes / arpeggio / drone → master (GainNode)
 *                                 ↓
 *                             analyser (AnalyserNode)   ← getSignal() reads here
 *                                 ↓
 *                              out (GainNode)           ← setMuted() ramps this
 *                                 ↓
 *                             destination
 *
 * Muting happens *after* the analyser on purpose: the aura keeps breathing to
 * the music even when the room is silent.
 *
 * This module must never be statically imported — see src/sound/index.ts.
 */

import type { AuraState } from "../lib/types";
import type { AuraSignal } from "../aura/types";
import type { SoundEngine } from "./types";

// ---------------------------------------------------------------------------
// Pitch material
// ---------------------------------------------------------------------------

const midi = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);

/** Per-state chord voicings (§6). idle stays silent — it is the calm before. */
const VOICINGS: Record<AuraState, number[] | null> = {
  idle: null,
  // Am7, open: A2 E3 G3 C4 E4
  listening: [45, 52, 55, 60, 64],
  // Dsus, unresolved: D3 A3 D4 G4
  thinking: [50, 57, 62, 67],
  // Cadd9, resolved: C3 G3 D4 E4
  settled: [48, 55, 62, 64],
};

/** Scale degrees `strike()` draws from, per state. */
const SCALES: Record<AuraState, number[]> = {
  // A minor pentatonic
  idle: [69, 72, 74, 76, 79, 81],
  listening: [69, 72, 74, 76, 79, 81],
  // D suspended colour
  thinking: [62, 67, 69, 74, 76, 79],
  // C major pentatonic
  settled: [60, 62, 64, 67, 69, 72],
};

/** A minor pentatonic, the arpeggio's home. */
const ARP = [57, 60, 62, 64, 67, 69, 72, 74];

/**
 * Walkthrough figures (§6, designed in the phase-8 spike). Notes only — they
 * run through `playNote` exactly as strikes do, so this adds no nodes, no
 * scheduling machinery, and nothing to tear down.
 *
 * Written against C major pentatonic rather than the current state's scale:
 * a walkthrough is its own small key, and it should not change colour
 * underneath the reader when the aura settles mid-step.
 */
const FIGURES: Record<"advance" | "resolve" | "wrong", number[]> = {
  // C4 → G4: rising, open, unfinished
  advance: [60, 67],
  // G4 → E4 → C3: the same shape turning home, an octave down
  resolve: [67, 64, 48],
  // a single major second, unresolved and quiet
  wrong: [62],
};

/** Per-figure note spacing and peak velocity. `wrong` is deliberately the
 * quietest thing the engine can say. */
const FIGURE_SHAPE: Record<
  "advance" | "resolve" | "wrong",
  { gapS: number; velocity: number }
> = {
  advance: { gapS: 0.085, velocity: 0.55 },
  resolve: { gapS: 0.13, velocity: 0.7 },
  wrong: { gapS: 0, velocity: 0.32 },
};

/** Drone root (midi) + lowpass cutoff per state: darker idle, open thinking. */
const DRONE: Record<AuraState, { root: number; cutoff: number }> = {
  idle: { root: 45, cutoff: 400 },
  listening: { root: 45, cutoff: 560 },
  thinking: { root: 50, cutoff: 800 },
  settled: { root: 48, cutoff: 620 },
};

/** Intervals above the drone root — fifths and octaves only, so the drone sits
 * under every voicing without implying a third. */
const DRONE_INTERVALS = [0, 7, 12, 19];
const DRONE_DETUNE = [-7, 5, -3, 9];
const DRONE_GAIN = 0.02;

/** Four sine partials with independent decays; upper partials decay faster and
 * are slightly detuned so the strike reads as struck metal, not a beep. */
const PARTIALS = [
  { ratio: 1, amp: 1.0, decay: 1.4 },
  { ratio: 2.001, amp: 0.42, decay: 0.9 },
  { ratio: 3.004, amp: 0.22, decay: 0.6 },
  { ratio: 4.009, amp: 0.12, decay: 0.4 },
];
const PARTIAL_SUM = PARTIALS.reduce((s, p) => s + p.amp, 0);
/** Total peak gain of one strike. */
const STRIKE_PEAK = 0.08;

const SILENT = 0.0001;

function pick<T>(arr: T[]): T {
  return arr[(Math.random() * arr.length) | 0];
}

// ---------------------------------------------------------------------------

export function createSoundEngine(): SoundEngine {
  let ctx: AudioContext | null = null;
  let master: GainNode | null = null;
  let analyser: AnalyserNode | null = null;
  let out: GainNode | null = null;

  let droneGain: GainNode | null = null;
  let droneFilter: BiquadFilterNode | null = null;
  let droneOscs: OscillatorNode[] = [];

  let state: AuraState = "idle";
  let muted = false;
  let disposed = false;

  let arpTimer: ReturnType<typeof setTimeout> | null = null;

  // Analyser scratch — allocated once.
  let timeBuf: Uint8Array<ArrayBuffer> | null = null;
  let freqBuf: Uint8Array<ArrayBuffer> | null = null;
  let signalCalls = 0;
  let cachedCentroid = 0.5;

  // -------------------------------------------------------------------------
  // Voice
  // -------------------------------------------------------------------------

  function playNote(freq: number, when: number, velocity: number): void {
    if (!ctx || !master) return;
    const scale = (STRIKE_PEAK / PARTIAL_SUM) * velocity;
    for (let i = 0; i < PARTIALS.length; i++) {
      const p = PARTIALS[i];
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq * p.ratio, when);
      // A touch of detune on the upper partials — inharmonicity, cheaply.
      if (i > 0) osc.detune.setValueAtTime((i - 1.5) * 4, when);

      const g = ctx.createGain();
      const peak = Math.max(SILENT * 2, scale * p.amp);
      g.gain.setValueAtTime(SILENT, when);
      g.gain.exponentialRampToValueAtTime(peak, when + 0.005);
      g.gain.exponentialRampToValueAtTime(SILENT, when + p.decay);

      osc.connect(g);
      g.connect(master);
      osc.start(when);
      osc.stop(when + p.decay + 0.05);
      osc.onended = () => {
        try {
          osc.disconnect();
          g.disconnect();
        } catch {
          /* already torn down */
        }
      };
    }
  }

  /** A gentle roll: notes staggered ~60ms, slightly softer as they climb. */
  function roll(notes: number[]): void {
    if (!ctx) return;
    const t0 = ctx.currentTime + 0.02;
    for (let i = 0; i < notes.length; i++) {
      playNote(midi(notes[i]), t0 + i * 0.06, 0.85 - i * 0.06);
    }
  }

  // -------------------------------------------------------------------------
  // Drone
  // -------------------------------------------------------------------------

  function buildDrone(): void {
    if (!ctx || !master) return;
    droneFilter = ctx.createBiquadFilter();
    droneFilter.type = "lowpass";
    droneFilter.Q.value = 0.6;
    droneFilter.frequency.setValueAtTime(DRONE[state].cutoff, ctx.currentTime);

    droneGain = ctx.createGain();
    droneGain.gain.setValueAtTime(SILENT, ctx.currentTime);
    droneGain.gain.exponentialRampToValueAtTime(DRONE_GAIN, ctx.currentTime + 2.5);

    droneFilter.connect(droneGain);
    droneGain.connect(master);

    const root = DRONE[state].root;
    droneOscs = DRONE_INTERVALS.map((iv, i) => {
      const osc = ctx!.createOscillator();
      osc.type = i % 2 === 0 ? "sine" : "triangle";
      osc.frequency.setValueAtTime(midi(root + iv), ctx!.currentTime);
      osc.detune.setValueAtTime(DRONE_DETUNE[i], ctx!.currentTime);
      osc.connect(droneFilter!);
      osc.start();
      return osc;
    });
  }

  function retuneDrone(): void {
    if (!ctx || !droneFilter) return;
    const now = ctx.currentTime;
    const { root, cutoff } = DRONE[state];
    droneFilter.frequency.cancelScheduledValues(now);
    droneFilter.frequency.setValueAtTime(droneFilter.frequency.value, now);
    droneFilter.frequency.linearRampToValueAtTime(cutoff, now + 1.6);
    droneOscs.forEach((osc, i) => {
      const target = midi(root + DRONE_INTERVALS[i]);
      osc.frequency.cancelScheduledValues(now);
      osc.frequency.setValueAtTime(osc.frequency.value, now);
      osc.frequency.exponentialRampToValueAtTime(target, now + 1.2);
    });
  }

  // -------------------------------------------------------------------------
  // Thinking arpeggio
  // -------------------------------------------------------------------------

  function stopArp(): void {
    if (arpTimer !== null) {
      clearTimeout(arpTimer);
      arpTimer = null;
    }
  }

  function startArp(): void {
    stopArp();
    const step = (): void => {
      if (disposed || state !== "thinking" || !ctx) {
        arpTimer = null;
        return;
      }
      const octave = Math.random() < 0.22 ? 12 : Math.random() < 0.18 ? -12 : 0;
      playNote(midi(pick(ARP) + octave), ctx.currentTime + 0.01, 0.34);
      arpTimer = setTimeout(step, 500 + Math.random() * 200);
    };
    arpTimer = setTimeout(step, 260);
  }

  // -------------------------------------------------------------------------
  // Signal (one stable closure — null until unlocked)
  // -------------------------------------------------------------------------

  const signal: AuraSignal = () => {
    if (!analyser || !ctx || !timeBuf || !freqBuf) return null;

    analyser.getByteTimeDomainData(timeBuf);
    let sum = 0;
    for (let i = 0; i < timeBuf.length; i++) {
      const v = (timeBuf[i] - 128) / 128;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / timeBuf.length);
    // Curve chosen so ordinary playback (rms ~0.02–0.09) lands ~0.3–0.7.
    const level = Math.min(1, Math.sqrt(rms) * 2.2);

    // Spectral centroid is comparatively expensive — every third call only.
    if (signalCalls % 3 === 0) {
      analyser.getByteFrequencyData(freqBuf);
      const binHz = ctx.sampleRate / (analyser.fftSize || 1024);
      let num = 0;
      let den = 0;
      for (let i = 1; i < freqBuf.length; i++) {
        const m = freqBuf[i];
        if (m === 0) continue;
        num += i * binHz * m;
        den += m;
      }
      if (den > 0) {
        const hz = num / den;
        // Log-map 80Hz…4kHz onto 0..1.
        const norm = (Math.log2(Math.max(80, Math.min(4000, hz))) - Math.log2(80)) /
          (Math.log2(4000) - Math.log2(80));
        cachedCentroid = Math.max(0, Math.min(1, norm));
      }
    }
    signalCalls++;

    return { level, centroid: cachedCentroid };
  };

  // -------------------------------------------------------------------------
  // Public surface
  // -------------------------------------------------------------------------

  async function unlock(): Promise<void> {
    if (disposed) return;

    if (!ctx) {
      const Ctor: typeof AudioContext | undefined =
        typeof window === "undefined"
          ? undefined
          : window.AudioContext ??
            (window as unknown as { webkitAudioContext?: typeof AudioContext })
              .webkitAudioContext;
      if (!Ctor) return;

      ctx = new Ctor();

      master = ctx.createGain();
      master.gain.value = 1;

      analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.8;

      out = ctx.createGain();
      // Honour a mute set before unlock.
      out.gain.value = muted ? 0 : 1;

      master.connect(analyser);
      analyser.connect(out);
      out.connect(ctx.destination);

      timeBuf = new Uint8Array(new ArrayBuffer(analyser.fftSize));
      freqBuf = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));

      buildDrone();
      if (state === "thinking") startArp();
    }

    if (ctx.state === "suspended") {
      try {
        await ctx.resume();
      } catch {
        /* the gesture was not trusted; the next unlock() will retry */
      }
    }
  }

  return {
    unlock,

    setState(next: AuraState) {
      if (next === state) return;
      state = next;
      if (!ctx) return; // pre-unlock: intent recorded, nothing to sound yet

      retuneDrone();
      stopArp();

      const voicing = VOICINGS[state];
      if (voicing) roll(voicing);
      if (state === "thinking") startArp();
    },

    strike() {
      if (!ctx) return;
      playNote(midi(pick(SCALES[state])), ctx.currentTime + 0.01, 0.7);
    },

    figure(kind) {
      if (!ctx) return;
      const notes = FIGURES[kind];
      const { gapS, velocity } = FIGURE_SHAPE[kind];
      const t0 = ctx.currentTime + 0.01;
      for (let i = 0; i < notes.length; i++) {
        playNote(midi(notes[i]), t0 + i * gapS, velocity - i * 0.05);
      }
    },

    setMuted(next: boolean) {
      muted = next;
      if (!ctx || !out) return; // applied at graph build
      const now = ctx.currentTime;
      out.gain.cancelScheduledValues(now);
      out.gain.setValueAtTime(out.gain.value, now);
      out.gain.linearRampToValueAtTime(muted ? 0 : 1, now + 0.08);
    },

    isMuted() {
      return muted;
    },

    getSignal() {
      return signal;
    },

    dispose() {
      disposed = true;
      stopArp();
      droneOscs.forEach((osc) => {
        try {
          osc.stop();
          osc.disconnect();
        } catch {
          /* already stopped */
        }
      });
      droneOscs = [];
      droneGain = null;
      droneFilter = null;
      const dying = ctx;
      ctx = null;
      master = null;
      analyser = null;
      out = null;
      timeBuf = null;
      freqBuf = null;
      if (dying) void dying.close().catch(() => undefined);
    },
  };
}
