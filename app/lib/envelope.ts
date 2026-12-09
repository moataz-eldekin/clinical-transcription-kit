/**
 * Speech with no words (plain code). The browser measures how loud the recording is every 100 ms
 * (the "envelope"). Where the recording is clearly louder than its quiet parts for a second or more
 * and Sully returned no words there, someone probably spoke and the transcript left it out: another
 * language, cross-talk, or a word lost in noise.
 */
import type { Word } from "./types";

export const FRAME_SECONDS = 0.1;

/** Loudness per 100 ms frame in dBFS (rounded to 0.1 dB). Works on any sample rate. */
export function computeEnvelope(samples: Float32Array, rate: number): number[] {
  const size = Math.max(1, Math.round(rate * FRAME_SECONDS));
  const out: number[] = [];
  for (let i = 0; i < samples.length; i += size) {
    let sum = 0;
    const end = Math.min(samples.length, i + size);
    for (let k = i; k < end; k++) sum += samples[k] * samples[k];
    const rms = Math.sqrt(sum / Math.max(1, end - i));
    out.push(Math.round(20 * Math.log10(rms + 1e-9) * 10) / 10);
  }
  return out;
}

export type Gap = { start: number; end: number; seconds: number };

export type SpeechCheck = { speechSeconds: number; uncovered: Gap[]; uncoveredSeconds: number; floor: number; threshold: number };

/**
 * Speech frames = frames at least `aboveFloor` dB louder than the quiet floor (the 15th percentile).
 * Short dips are bridged (0.3 s); a run must last 0.4 s. Words cover their own time plus 0.35 s each side.
 */
export function findUncoveredSpeech(envelope: number[], words: Word[], opts: { aboveFloor?: number; minGap?: number } = {}): SpeechCheck {
  const aboveFloor = opts.aboveFloor ?? 12;
  const minGap = opts.minGap ?? 1.0;
  if (envelope.length < 10) return { speechSeconds: 0, uncovered: [], uncoveredSeconds: 0, floor: 0, threshold: 0 };
  const sorted = [...envelope].sort((a, b) => a - b);
  const floor = sorted[Math.floor(sorted.length * 0.15)];
  const peak = sorted[Math.floor(sorted.length * 0.95)];
  // Never ask for more than halfway between the floor and the loud parts (noisy rooms have a high floor).
  const threshold = Math.min(floor + aboveFloor, floor + (peak - floor) / 2);
  const active = envelope.map((db) => db >= threshold);
  // Bridge short dips between syllables.
  const bridge = Math.round(0.3 / FRAME_SECONDS);
  for (let i = 0; i < active.length; i++) {
    if (active[i]) continue;
    let j = i;
    while (j < active.length && !active[j]) j++;
    if (i > 0 && j < active.length && j - i <= bridge) for (let k = i; k < j; k++) active[k] = true;
    i = j;
  }
  const covered = new Array<boolean>(envelope.length).fill(false);
  for (const w of words) {
    if (w.start === undefined) continue;
    const a = Math.max(0, Math.floor((w.start - 0.35) / FRAME_SECONDS));
    const b = Math.min(envelope.length, Math.ceil(((w.end ?? w.start) + 0.35) / FRAME_SECONDS));
    for (let k = a; k < b; k++) covered[k] = true;
  }
  let speech = 0;
  const gaps: Gap[] = [];
  let runStart = -1;
  for (let i = 0; i <= active.length; i++) {
    if (i < active.length && active[i]) speech++;
    const open = i < active.length && active[i] && !covered[i];
    if (open && runStart < 0) runStart = i;
    if (!open && runStart >= 0) {
      const g = { start: runStart * FRAME_SECONDS, end: i * FRAME_SECONDS, seconds: (i - runStart) * FRAME_SECONDS };
      if (g.seconds >= minGap) gaps.push({ start: round(g.start), end: round(g.end), seconds: round(g.seconds) });
      runStart = -1;
    }
  }
  return { speechSeconds: round(speech * FRAME_SECONDS), uncovered: gaps, uncoveredSeconds: round(gaps.reduce((n, g) => n + g.seconds, 0)), floor, threshold };
}

const round = (n: number) => Math.round(n * 10) / 10;

/** The loudness above which a frame counts as speech (same rule as findUncoveredSpeech). */
export function speechThreshold(envelope: number[], aboveFloor = 12): number {
  const sorted = [...envelope].sort((a, b) => a - b);
  const floor = sorted[Math.floor(sorted.length * 0.15)];
  const peak = sorted[Math.floor(sorted.length * 0.95)];
  return Math.min(floor + aboveFloor, floor + (peak - floor) / 2);
}

/** The longest quiet stretch (seconds) that touches the half second around `time`. */
export function pauseAt(envelope: number[], time: number, threshold: number): number {
  let best = 0;
  const a = Math.max(0, Math.floor((time - 0.5) / FRAME_SECONDS));
  const b = Math.min(envelope.length, Math.ceil((time + 0.5) / FRAME_SECONDS));
  for (let i = a; i < b; i++) {
    if (envelope[i] >= threshold) continue;
    let j = i;
    while (j < envelope.length && envelope[j] < threshold) j++;
    let k = i;
    while (k > 0 && envelope[k - 1] < threshold) k--;
    best = Math.max(best, (j - k) * FRAME_SECONDS);
    i = j;
  }
  return round(best);
}
