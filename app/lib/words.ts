/**
 * From Sully's words to turns (plain code, no model). Pure functions: the server and the browser use them.
 */
import type { Turn, Word } from "./types";

type SullyWord = { word: string; punctuated_word?: string; start?: number; end?: number; confidence?: number; speaker?: number; language?: string };

/** Sully's word objects to the app's (speaker and language kept). */
export function wordsFromSully(raw: SullyWord[]): Word[] {
  return raw.map((w) => ({ w: w.punctuated_word ?? w.word, c: w.confidence, start: w.start, end: w.end, s: w.speaker ?? 0, ...(w.language ? { lang: w.language } : {}) }));
}

/** Joins words into readable text (skips words folded into a fix). */
export function joinWords(words: Word[]): string {
  return words
    .filter((w) => w.w)
    .map((w) => w.w)
    .join(" ")
    .replace(/\s+([,.?!;:])/g, "$1");
}

/** Consecutive words with the same speaker become one turn. */
export function turnsFromWords(words: Word[]): Turn[] {
  const turns: Turn[] = [];
  let from = 0;
  for (let i = 1; i <= words.length; i++) {
    if (i < words.length && (words[i].s ?? 0) === (words[from].s ?? 0)) continue;
    if (i > from) {
      const ws = words.slice(from, i);
      turns.push({ id: `t${turns.length + 1}`, speaker: words[from].s ?? 0, start: ws[0].start ?? 0, end: ws[ws.length - 1].end ?? ws[0].start ?? 0, from, to: i, text: joinWords(ws) });
    }
    from = i;
  }
  return turns;
}

/** True when the text ends a sentence. */
export function endsSentence(text: string): boolean {
  return /[.?!]["')\]]*$/.test(text.trim());
}

export function clock(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** 00:01:02.300 for captions. */
export function vttTime(seconds: number): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(ms % 1000).padStart(3, "0")}`;
}
