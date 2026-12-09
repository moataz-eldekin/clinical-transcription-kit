/**
 * Exports (pure functions): plain text with speakers and times, WebVTT captions, and JSON with every
 * word's time, speaker and confidence plus the reviewer's changes.
 */
import { languageLabel } from "./languages";
import { roleLabel } from "./roles";
import type { Transcript } from "./types";
import { clock, endsSentence, turnsFromWords, vttTime } from "./words";

export function toText(t: Transcript): string {
  const turns = turnsFromWords(t.words).filter((x) => x.text);
  const head = [
    t.title,
    `${languageLabel(t.language)} · ${clock(t.seconds)} · transcribed by Sully${t.reviewed ? ` · reviewed by ${t.reviewed.by} on ${t.reviewed.at.slice(0, 10)}` : " · NOT REVIEWED"}`,
    "",
  ];
  return head.concat(turns.map((x) => `[${clock(x.start)}] ${roleLabel(t.speakers.find((s) => s.n === x.speaker), x.speaker)}: ${x.text}`)).join("\n") + "\n";
}

/** Captions: one cue per turn, split at a full stop after 5+ words or at 14 words, so cues stay readable. */
export function toVtt(t: Transcript): string {
  const cues: string[] = ["WEBVTT", ""];
  let n = 1;
  for (const turn of turnsFromWords(t.words)) {
    const ws = t.words.slice(turn.from, turn.to).filter((w) => w.w);
    const who = roleLabel(t.speakers.find((s) => s.n === turn.speaker), turn.speaker);
    let part: typeof ws = [];
    const flush = () => {
      if (!part.length) return;
      const start = part[0].start ?? turn.start;
      const end = part[part.length - 1].end ?? turn.end;
      cues.push(String(n++), `${vttTime(start)} --> ${vttTime(end)}`, `<v ${who}>${part.map((w) => w.w).join(" ").replace(/\s+([,.?!;:])/g, "$1")}`, "");
      part = [];
    };
    ws.forEach((w, i) => {
      part.push(w);
      const last = i === ws.length - 1;
      // Keep a lone word or two with the cue before it.
      if (part.length >= 14 || (part.length >= 5 && endsSentence(w.w) && ws.length - i - 1 >= 3)) flush();
      if (last) flush();
    });
  }
  return cues.join("\n");
}

export function toJson(t: Transcript): string {
  const speakers = t.speakers.map((s) => ({ speaker: s.n, role: s.role, name: s.name ?? null }));
  return JSON.stringify(
    {
      title: t.title,
      language: t.language,
      seconds: t.seconds,
      created_at: t.createdAt,
      reviewed: t.reviewed ?? null,
      speakers,
      turns: turnsFromWords(t.words)
        .filter((x) => x.text)
        .map((x) => ({ speaker: x.speaker, role: roleLabel(t.speakers.find((s) => s.n === x.speaker), x.speaker), start: x.start, end: x.end, text: x.text })),
      words: t.words.filter((w) => w.w || w.o).map((w) => ({ word: w.w, start: w.start ?? null, end: w.end ?? null, speaker: w.s ?? 0, confidence: w.c ?? null, ...(w.o !== undefined ? { heard_by_sully: w.o } : {}) })),
      flags: t.flags.map((f) => ({ kind: f.kind, at: f.at, heard: f.heard, message: f.message, resolved: f.resolved ?? null })),
      edits: t.edits,
    },
    null,
    2,
  );
}
