/**
 * The reviewer's changes (pure functions). Words are never added or removed, so word positions and
 * flags stay valid: a fix puts the new text on the first word and empties the rest of the span,
 * keeping what Sully heard in `o` for the audit trail and the JSON export.
 */
import { roleLabel } from "./roles";
import type { Edit, Flag, Speaker, SpeakerRole, Transcript } from "./types";
import { clock, joinWords } from "./words";

export type Action =
  | { type: "fix"; from: number; to: number; text: string; flagId?: string }
  | { type: "move"; from: number; to: number; speaker: number; flagId?: string }
  | { type: "role"; speaker: number; role: SpeakerRole; name?: string }
  | { type: "keep"; flagId: string }
  | { type: "reviewed" };

const ROLES: SpeakerRole[] = ["Clinician", "Patient", "Family", "Interpreter", "Other"];

export function applyAction(t: Transcript, a: Action, by: string): Transcript | { error: string } {
  const now = new Date().toISOString();
  const words = t.words.map((w) => ({ ...w }));
  const edits: Edit[] = [...t.edits];
  let flags: Flag[] = t.flags.map((f) => ({ ...f }));
  let speakers: Speaker[] = t.speakers.map((s) => ({ ...s }));
  const resolve = (id: string | undefined, how: NonNullable<Flag["resolved"]>["how"], text?: string) => {
    flags = flags.map((f) => (f.id === id && !f.resolved ? { ...f, resolved: { how, by, at: now, text } } : f));
  };
  const valid = (from: number, to: number) => Number.isInteger(from) && Number.isInteger(to) && from >= 0 && to <= words.length && from < to;

  switch (a.type) {
    case "fix": {
      if (!valid(a.from, a.to)) return { error: "Those words are not in the transcript." };
      let text = a.text.replace(/\s+/g, " ").trim().slice(0, 500);
      const before = joinWords(words.slice(a.from, a.to));
      // Keep the sentence's punctuation: "two eighteen." fixed to "218" becomes "218.".
      const tail = before.match(/[.,?!;:]+$/)?.[0];
      if (text && tail && !/[.,?!;:]$/.test(text)) text += tail;
      if (!text && !a.flagId) return { error: "Type the words you heard." };
      for (let i = a.from; i < a.to; i++) {
        if (words[i].o === undefined) words[i].o = words[i].w;
        words[i].w = i === a.from ? text : "";
      }
      if (before !== text) edits.push({ at: now, by, kind: "word", from: before, to: text || "(removed)", time: words[a.from].start });
      // A fix inside any open flag's words settles it.
      flags = flags.map((f) => (!f.resolved && f.from !== undefined && f.to !== undefined && f.from < a.to && a.from < f.to ? { ...f, resolved: { how: "fixed" as const, by, at: now, text } } : f));
      resolve(a.flagId, "fixed", text);
      break;
    }
    case "move": {
      if (!valid(a.from, a.to)) return { error: "Those words are not in the transcript." };
      if (!speakers.some((s) => s.n === a.speaker)) {
        if (!Number.isInteger(a.speaker) || a.speaker < 0 || a.speaker > 9) return { error: "Unknown speaker." };
        speakers = [...speakers, { n: a.speaker, role: "Other" as const, how: "Added by the reviewer.", sure: true, words: 0 }].sort((x, y) => x.n - y.n);
      }
      const before = new Set(words.slice(a.from, a.to).map((w) => w.s ?? 0));
      for (let i = a.from; i < a.to; i++) words[i].s = a.speaker;
      const fromLabel = [...before].map((n) => roleLabel(speakers.find((s) => s.n === n), n)).join(", ");
      edits.push({ at: now, by, kind: "speaker", from: `${fromLabel}: "${joinWords(words.slice(a.from, a.to))}"`, to: roleLabel(speakers.find((s) => s.n === a.speaker), a.speaker), time: words[a.from].start });
      resolve(a.flagId, "moved");
      break;
    }
    case "role": {
      if (!ROLES.includes(a.role)) return { error: "Unknown role." };
      const s = speakers.find((x) => x.n === a.speaker);
      if (!s) return { error: "Unknown speaker." };
      const name = (a.name ?? "").trim().slice(0, 60) || undefined;
      const before = roleLabel(s, s.n);
      s.role = a.role;
      s.name = name;
      s.sure = true;
      s.how = "Set by the reviewer.";
      edits.push({ at: now, by, kind: "role", from: `Speaker ${s.n + 1}: ${before}`, to: roleLabel(s, s.n) });
      break;
    }
    case "keep": {
      if (!flags.some((f) => f.id === a.flagId)) return { error: "That flag does not exist." };
      resolve(a.flagId, "kept");
      break;
    }
    case "reviewed": {
      const open = flags.filter((f) => !f.resolved).length;
      if (open) return { error: `${open} flag${open === 1 ? " is" : "s are"} still open. Fix or keep each one first.` };
      return { ...t, reviewed: { by, at: now, flags: flags.length, edits: edits.length } };
    }
  }
  // Word counts per speaker follow the moves.
  speakers = speakers.map((s) => ({ ...s, words: words.filter((w) => (w.s ?? 0) === s.n && w.w).length }));
  return { ...t, words, edits, flags, speakers, reviewed: undefined };
}

export function describeFlagTime(f: Flag): string {
  return f.until ? `${clock(f.at)} to ${clock(f.until)}` : clock(f.at);
}
