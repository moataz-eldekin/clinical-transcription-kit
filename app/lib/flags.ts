/**
 * What to check (plain code, no model). Every flag points at a time in the recording; the reviewer
 * listens there and fixes the words, keeps them, or moves them to the right speaker.
 *
 *   missing_speech   speech in the audio with no words in the transcript (another language, noise)
 *   one_speaker      Sully returned a single voice for a long recording
 *   speaker_switch   the speaker changes in the middle of a sentence; suggests where it really changed.
 *                    Also: with an interpreter, a "patient" line right after the clinician is probably
 *                    the interpreter relaying (Sully tends to group voices by language)
 *   medicine         a word that looks like a medicine but is not one; closest names from RxNorm
 *   number           a number said in a way that can be read two ways ("two twelve"), or an unsure dose
 *   low_confidence   any other word Sully was unsure of
 */
import { findUncoveredSpeech, pauseAt, speechThreshold } from "./envelope";
import { bare, type MedicineCandidate } from "./medicines";
import type { CheckRules } from "./rules";
import type { Flag, Speaker, Turn, Word } from "./types";
import { endsSentence, joinWords } from "./words";

/** RxNav and list suggestions for one medicine candidate. null = RxNav could not be reached. */
export type CandidateResult = { candidate: MedicineCandidate; suggestions: string[]; rxnav: boolean; isReal: boolean; from?: number };

export type FlagInput = {
  words: Word[];
  turns: Turn[];
  speakers: Speaker[];
  envelope?: number[];
  language: string;
  seconds: number;
  rules: CheckRules;
  medicines: CandidateResult[];
};

const ONES: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
const TEENS: Record<string, number> = { ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const UNIT = /^(mg|mgs|milligrams?|mcg|micrograms?|units?|ml|mls|milliliters?|grams?|miligramos?|microgramos?|unidades|mililitros?)$/;
const NUMBER = /^(\d+([.,:]\d+)?|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|point)$/;

export function buildFlags(input: FlagInput): Flag[] {
  const { words, turns, speakers, rules } = input;
  const flags: Flag[] = [];
  const taken = new Set<number>();
  const add = (f: Omit<Flag, "id">) => {
    flags.push({ ...f, id: "" });
    if (f.from !== undefined && f.to !== undefined) for (let i = f.from; i < f.to; i++) taken.add(i);
  };
  const span = (from: number, to: number) => joinWords(words.slice(from, to));
  const at = (i: number) => words[i]?.start ?? 0;

  // 1. Speech with no words.
  if (input.envelope?.length) {
    const check = findUncoveredSpeech(input.envelope, words, { aboveFloor: rules.missingSpeech.aboveFloorDb, minGap: rules.missingSpeech.minSeconds });
    const share = check.speechSeconds ? check.uncoveredSeconds / check.speechSeconds : 0;
    if (share >= rules.missingSpeech.rerunShare) {
      const pct = Math.round(share * 100);
      const mixed = input.language.startsWith("en");
      add({
        kind: "missing_speech",
        at: check.uncovered[0]?.start ?? 0,
        heard: "",
        message: `${pct}% of the speech in this recording has no words in the transcript (${check.uncoveredSeconds.toFixed(1)} s). This usually means people spoke another language. ${mixed ? "If English and Spanish were both spoken, transcribe it again as English and Spanish." : "Transcribe it again with the language that was spoken."}`,
        language: mixed ? "es" : undefined,
      });
    }
    for (const g of check.uncovered) {
      add({ kind: "missing_speech", at: g.start, until: g.end, heard: "", message: `${g.seconds.toFixed(1)} s of speech here has no words in the transcript. Listen: it may be another language, two people at once, or words lost in noise.` });
    }
  }

  // 2. One voice for a long recording.
  if (speakers.length === 1 && input.seconds >= rules.oneSpeakerMinSeconds) {
    const es = input.language === "es";
    add({
      kind: "one_speaker",
      at: 0,
      heard: "",
      message: `Sully returned one voice for the whole recording. If more than one person spoke, set the speakers by moving words. ${es ? "In our tests, a Spanish visit sent as \"es\" came back with one voice and as \"es-419\" (Spanish, Latin America) with two." : ""}`.trim(),
      language: es ? "es-419" : undefined,
    });
  }

  // 3a. Interpreter lines under the patient's voice. In our tests Sully grouped an interpreter's Spanish
  // with the patient's Spanish. The line right after the clinician is the interpreter relaying it, up to
  // the longest pause at a full stop (where the patient starts to answer), or the whole line.
  const interpreter = speakers.find((s) => s.role === "Interpreter");
  if (interpreter) {
    const threshold = input.envelope?.length ? speechThreshold(input.envelope, rules.missingSpeech.aboveFloorDb) : 0;
    const pause = (p: number) => (input.envelope?.length ? pauseAt(input.envelope, ((words[p - 1].end ?? 0) + (words[p].start ?? 0)) / 2, threshold) : gapBefore(words, p));
    const roleOf = (n: number) => speakers.find((s) => s.n === n)?.role;
    for (let t = 1; t < turns.length; t++) {
      const b = turns[t];
      if (roleOf(turns[t - 1].speaker) !== "Clinician" || !["Patient", "Family", "Other"].includes(roleOf(b.speaker) ?? "")) continue;
      let split = b.to;
      let longest = rules.relayPauseSeconds;
      for (let p = b.from + 1; p < b.to; p++) {
        if (!endsSentence(words[p - 1].w)) continue;
        const q = pause(p);
        if (q >= longest) {
          longest = q;
          split = p;
        }
      }
      const said = span(b.from, split);
      add({
        kind: "speaker_switch",
        at: at(b.from),
        until: words[split - 1]?.end,
        from: b.from,
        to: split,
        heard: said,
        message: `This comes right after the clinician, so "${said.length > 90 ? `${said.slice(0, 90)}…` : said}" is probably the interpreter relaying, not the ${roleOf(b.speaker)?.toLowerCase()}. Sully can group an interpreter's lines with the other person who speaks that language.`,
        move: { from: b.from, to: split, speaker: interpreter.n },
      });
    }
  }

  // 3. Speaker changes in the middle of a sentence.
  for (let t = 1; t < turns.length; t++) {
    const a = turns[t - 1];
    const b = turns[t];
    const firstB = words[b.from]?.w ?? "";
    const continues = !endsSentence(a.text) && /^[a-záéíóúñ]/.test(firstB);
    const short = t + 1 < turns.length && b.to - b.from <= 2 && turns[t + 1].speaker === a.speaker && !endsSentence(a.text);
    if (!continues && !short) continue;
    if (taken.has(b.from)) continue;
    // Where did it really change? The biggest pause after a full stop near the boundary.
    let best = b.from;
    let bestScore = gapBefore(words, b.from);
    for (let p = Math.max(a.from + 1, b.from - 14); p <= Math.min(b.to - 1, b.from + 6); p++) {
      if (p === b.from) continue;
      const gap = gapBefore(words, p);
      const sentence = endsSentence(words[p - 1].w);
      if (!sentence && gap < 0.35) continue;
      // Sully's speaker labels tended to switch late in our tests, so an earlier boundary is preferred.
      const score = gap + (sentence ? 0.25 : 0) - (p > b.from ? 0.5 : 0);
      if (score > bestScore + 0.1) {
        best = p;
        bestScore = score;
      }
    }
    const move =
      best < b.from
        ? { from: best, to: b.from, speaker: b.speaker }
        : best > b.from
          ? { from: b.from, to: best, speaker: a.speaker }
          : undefined;
    const name = (n: number) => speakers.find((s) => s.n === n)?.role ?? `Speaker ${n + 1}`;
    add({
      kind: "speaker_switch",
      at: at(Math.max(a.from, b.from - 3)),
      from: move ? move.from : b.from,
      to: move ? move.to : Math.min(b.to, b.from + 3),
      heard: move ? span(move.from, move.to) : `${span(Math.max(a.from, b.from - 3), b.from)} | ${span(b.from, Math.min(b.to, b.from + 3))}`,
      message: move
        ? `The speaker changes in the middle of a sentence. The pause suggests "${span(move.from, move.to)}" was said by the ${name(move.speaker)}.`
        : `The speaker changes in the middle of a sentence. Listen and move the words if the change is in the wrong place.`,
      move,
    });
  }

  // 4. Medicines that are not medicine names.
  for (const r of input.medicines) {
    if (r.isReal) continue;
    const c = r.candidate;
    if ([...range(c.from, c.to)].some((i) => taken.has(i))) continue;
    if (!r.suggestions.length && c.source === "suffix") continue; // an ordinary word with a medicine-like ending
    const from = r.from ?? c.from;
    const heard = span(from, c.to).replace(/[,.;?]$/, "");
    add({
      kind: "medicine",
      at: words[from]?.start ?? c.at,
      from,
      to: c.to,
      heard,
      message: r.suggestions.length
        ? `"${heard}" is not a medicine name${r.rxnav ? " in RxNorm" : ""}. Closest: ${r.suggestions.join(", ")}.`
        : `"${heard}" sits where a medicine name should be (just before a dose) but is not one. Listen and type the name.`,
      suggestion: r.suggestions[0],
    });
  }

  // 5. Numbers: "two twelve" (212 or 2 and 12?) and doses Sully was unsure of.
  const tokens = words.map((w) => bare(w.w));
  for (let i = 0; i + 1 < tokens.length; i++) {
    if (!(tokens[i] in ONES) || !(tokens[i + 1] in TEENS) || /[,.;?]$/.test(words[i].w)) continue;
    if (i > 0 && NUMBER.test(tokens[i - 1])) continue;
    if (taken.has(i)) continue;
    const value = ONES[tokens[i]] * 100 + TEENS[tokens[i + 1]];
    add({ kind: "number", at: at(i), from: i, to: i + 2, heard: span(i, i + 2), message: `"${span(i, i + 2)}" can be read two ways. Did they say ${value}?`, suggestion: String(value) });
    i++;
  }
  for (let i = 0; i < tokens.length; i++) {
    if (!NUMBER.test(tokens[i]) || (i > 0 && NUMBER.test(tokens[i - 1]))) continue;
    let j = i;
    while (j < tokens.length && NUMBER.test(tokens[j])) j++;
    if (j >= tokens.length || !UNIT.test(tokens[j])) continue;
    const lowest = Math.min(...words.slice(i, j + 1).map((w) => w.c ?? 1));
    if (lowest >= rules.doseConfidence || [...range(i, j + 1)].some((k) => taken.has(k))) continue;
    add({ kind: "number", at: at(i), from: i, to: j + 1, heard: span(i, j + 1), message: `Check the dose: Sully was ${Math.round(lowest * 100)}% sure of "${span(i, j + 1)}".` });
    i = j;
  }

  // 6. Any other word Sully was unsure of (runs of low words become one flag).
  for (let i = 0; i < words.length; i++) {
    if ((words[i].c ?? 1) >= rules.lowConfidence || taken.has(i) || !words[i].w) continue;
    let j = i;
    while (j + 1 < words.length && (words[j + 1].c ?? 1) < rules.lowConfidence && !taken.has(j + 1)) j++;
    const lowest = Math.min(...words.slice(i, j + 1).map((w) => w.c ?? 1));
    add({ kind: "low_confidence", at: at(i), from: i, to: j + 1, heard: span(i, j + 1), message: `Sully was ${Math.round(lowest * 100)}% sure of "${span(i, j + 1)}".` });
    i = j;
  }

  return flags.sort((x, y) => x.at - y.at || order(x) - order(y)).map((f, k) => ({ ...f, id: `f${k + 1}` }));
}

const ORDER = ["missing_speech", "one_speaker", "speaker_switch", "medicine", "number", "low_confidence"];
const order = (f: Flag) => (f.kind === "missing_speech" && f.language !== undefined ? -1 : ORDER.indexOf(f.kind));

function gapBefore(words: Word[], p: number): number {
  const prev = words[p - 1];
  const cur = words[p];
  if (!prev || !cur || prev.end === undefined || cur.start === undefined) return 0;
  return cur.start - prev.end;
}

function* range(a: number, b: number) {
  for (let i = a; i < b; i++) yield i;
}

export const FLAG_LABELS: Record<Flag["kind"], string> = {
  missing_speech: "Speech with no words",
  one_speaker: "One voice only",
  speaker_switch: "Speaker change",
  medicine: "Medicine name",
  number: "Number or dose",
  low_confidence: "Unsure word",
};

export function openFlags(flags: Flag[]): Flag[] {
  return flags.filter((f) => !f.resolved);
}
