import { openFlags } from "./flags";
import type { Transcript } from "./types";

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

export function formatSeconds(s: number): string {
  const total = Math.round(s);
  const m = Math.floor(total / 60);
  const r = total % 60;
  return m ? (r ? `${m} min ${r} s` : `${m} min`) : `${r} s`;
}

export function formatMoney(n: number): string {
  return n < 0.01 && n > 0 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`;
}

export type TranscriptStatus = "check" | "ready" | "reviewed";

export function transcriptStatus(d: Pick<Transcript, "flags" | "reviewed">): TranscriptStatus {
  if (d.reviewed) return "reviewed";
  return openFlags(d.flags).length ? "check" : "ready";
}

export const STATUS_LABELS: Record<TranscriptStatus, string> = {
  check: "To check",
  ready: "Ready to mark reviewed",
  reviewed: "Reviewed",
};

/** Total Sully cost of a transcript, from the recorded calls. */
export function totalCost(d: Pick<Transcript, "calls">): number {
  return d.calls.reduce((n, c) => n + (c.cost ?? 0), 0);
}
