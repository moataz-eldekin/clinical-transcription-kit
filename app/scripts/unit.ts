/**
 * Unit tests for the plain-code parts (no network, no keys): `npm run test:unit`.
 */
import assert from "node:assert/strict";
import { applyAction } from "../lib/edits";
import { computeEnvelope, findUncoveredSpeech } from "../lib/envelope";
import { toJson, toText, toVtt } from "../lib/export";
import { buildFlags } from "../lib/flags";
import { findMedicines, knownName, localSuggestions } from "../lib/medicines";
import { normWords } from "../lib/normalize";
import { detectSpeakers } from "../lib/roles";
import { getRules } from "../lib/rules";
import type { Transcript, Word } from "../lib/types";
import { clock, joinWords, turnsFromWords, vttTime } from "../lib/words";

let passed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
  } catch (err) {
    console.error(`FAIL ${name}\n  ${err instanceof Error ? err.message : err}`);
    process.exitCode = 1;
  }
}

/** Words from "S0: text | S1: text", 0.3 s each, with a 0.6 s pause between turns. */
function say(script: string, confidence = 0.99): Word[] {
  const out: Word[] = [];
  let t = 0;
  for (const part of script.split("|")) {
    const m = part.trim().match(/^S(\d): (.*)$/);
    if (!m) continue;
    for (const w of m[2].split(/\s+/)) {
      out.push({ w, c: confidence, start: t, end: t + 0.3, s: Number(m[1]) });
      t += 0.3;
    }
    t += 0.6;
  }
  return out;
}

const rules = getRules();

test("turns follow speaker changes", () => {
  const words = say("S0: How are you? | S1: Fine, thanks. | S0: Good.");
  const turns = turnsFromWords(words);
  assert.equal(turns.length, 3);
  assert.equal(turns[1].text, "Fine, thanks.");
  assert.equal(turns[1].from, 3);
  assert.equal(turns[1].to, 5);
  assert.equal(joinWords(words.slice(0, 3)), "How are you?");
});

test("clock and caption times", () => {
  assert.equal(clock(75.4), "1:15");
  assert.equal(vttTime(3725.25), "01:02:05.250");
});

test("roles: clinician asks and plans, patient answers", () => {
  const words = say(
    "S0: Hello, what brings you in today? How long has it been going on? | S1: I have had a headache for three days and my neck hurts. | S0: Let's start ibuprofen and I'd like to see you in two weeks. | S1: Okay, I will.",
  );
  const sp = detectSpeakers(turnsFromWords(words), words);
  assert.equal(sp.find((s) => s.n === 0)?.role, "Clinician");
  assert.equal(sp.find((s) => s.n === 1)?.role, "Patient");
});

test("roles: a voice that relays is the interpreter", () => {
  const words = say(
    "S0: Can you ask her how long the pain has lasted? | S2: Ella dice que el dolor empezó hace dos días. | S1: She says the pain started two days ago. | S0: Ask her if she has a fever. | S1: She says she has no fever.",
  );
  const sp = detectSpeakers(turnsFromWords(words), words);
  assert.equal(sp.find((s) => s.n === 1)?.role, "Interpreter");
});

test("medicines: list names, Spanish endings and misspellings", () => {
  assert.equal(knownName("metformina", rules), "metformin");
  assert.equal(knownName("omeprazol", rules), "omeprazole");
  assert.ok(localSuggestions("lisinoprill", rules).includes("lisinopril"));
  const { mentions, candidates } = findMedicines(say("S0: Take lisinopril 20 milligrams and amlodipene 5 milligrams daily."), rules);
  assert.deepEqual(
    mentions.map((m) => m.name),
    ["lisinopril"],
  );
  assert.equal(mentions[0].dose, "20 milligrams");
  assert.ok(candidates.some((c) => c.heard.toLowerCase().includes("amlodipene")));
});

test("numbers: number words become digits for grading", () => {
  assert.deepEqual(normWords("one forty eight over ninety two"), ["148", "/", "92"]);
  assert.deepEqual(normWords("six point eight"), ["6.8"]);
  assert.deepEqual(normWords("Tuesday at 08:30"), normWords("Tuesday at 8:30"));
});

test("flags: 'two twelve' suggests 212", () => {
  const words = say("S0: Your sugar was two twelve this morning.");
  const flags = buildFlags({ words, turns: turnsFromWords(words), speakers: detectSpeakers(turnsFromWords(words), words), language: "en", seconds: 10, rules, medicines: [] });
  const f = flags.find((x) => x.kind === "number");
  assert.equal(f?.suggestion, "212");
});

test("flags: low confidence words", () => {
  const words = say("S0: Please take the tablet nightly.");
  words[4].c = 0.3;
  const flags = buildFlags({ words, turns: turnsFromWords(words), speakers: detectSpeakers(turnsFromWords(words), words), language: "en", seconds: 5, rules, medicines: [] });
  assert.ok(flags.some((f) => f.kind === "low_confidence" && f.heard.includes("nightly")));
});

test("flags: a speaker change mid-sentence", () => {
  const words = say("S0: I think we should start | S1: the new medicine today. Is that okay?");
  const turns = turnsFromWords(words);
  const flags = buildFlags({ words, turns, speakers: detectSpeakers(turns, words), language: "en", seconds: 6, rules, medicines: [] });
  assert.ok(flags.some((f) => f.kind === "speaker_switch"));
});

test("envelope: loud audio with no words is missing speech", () => {
  const rate = 16000;
  const samples = new Float32Array(rate * 10);
  // Quiet room, then 3 s of tone (speech) from 4 s to 7 s.
  for (let i = 0; i < samples.length; i++) samples[i] = (Math.random() - 0.5) * 0.001 + (i >= rate * 4 && i < rate * 7 ? 0.3 * Math.sin(i / 8) : 0);
  const env = computeEnvelope(samples, rate);
  assert.equal(env.length, 100);
  const none = findUncoveredSpeech(env, []);
  assert.ok(none.uncovered.length === 1 && none.uncoveredSeconds >= 2.5, JSON.stringify(none.uncovered));
  const covered = findUncoveredSpeech(env, [{ w: "hello", start: 4, end: 7, s: 0 }]);
  assert.equal(covered.uncovered.length, 0);
});

function fakeTranscript(words: Word[]): Transcript {
  const turns = turnsFromWords(words);
  const speakers = detectSpeakers(turns, words);
  return {
    id: "t1",
    createdAt: "2026-12-09T10:00:00.000Z",
    updatedAt: "2026-12-09T10:00:00.000Z",
    demo: true,
    provider: { id: "p1", name: "Maya Hale", credentials: "MD", specialty: "Family medicine" },
    title: "Test",
    language: "en",
    consent: { by: "Maya Hale", at: "2026-12-09T10:00:00.000Z" },
    source: "saved",
    sourceName: "test",
    seconds: 10,
    words,
    speakers,
    flags: buildFlags({ words, turns, speakers, language: "en", seconds: 10, rules, medicines: [] }),
    medicines: [],
    edits: [],
    calls: [],
  };
}

test("edits: fix keeps what Sully heard and settles the flag", () => {
  const t = fakeTranscript(say("S0: Your sugar was two twelve this morning. | S1: Okay."));
  const flag = t.flags.find((f) => f.kind === "number")!;
  const next = applyAction(t, { type: "fix", from: flag.from!, to: flag.to!, text: "212", flagId: flag.id }, "Maya Hale");
  assert.ok(!("error" in next));
  if ("error" in next) return;
  assert.ok(joinWords(next.words).includes("was 212 this"));
  const end = applyAction(fakeTranscript(say("S0: It was two eighteen.")), { type: "fix", from: 2, to: 4, text: "218" }, "Maya Hale");
  assert.ok(!("error" in end) && joinWords(end.words) === "It was 218.");
  assert.equal(next.words[flag.from!].o, "two");
  assert.equal(next.flags.find((f) => f.id === flag.id)?.resolved?.how, "fixed");
  assert.equal(next.edits.length, 1);
});

test("edits: reviewed needs every flag settled, and any change clears it", () => {
  const t = fakeTranscript(say("S0: Your sugar was two twelve this morning. | S1: Okay."));
  assert.ok("error" in applyAction(t, { type: "reviewed" }, "Maya Hale"));
  let next = t;
  for (const f of t.flags) {
    const r = applyAction(next, { type: "keep", flagId: f.id }, "Maya Hale");
    assert.ok(!("error" in r));
    if (!("error" in r)) next = r;
  }
  const done = applyAction(next, { type: "reviewed" }, "Maya Hale");
  assert.ok(!("error" in done) && done.reviewed);
  if ("error" in done) return;
  const moved = applyAction(done, { type: "move", from: 0, to: 2, speaker: 1 }, "Maya Hale");
  assert.ok(!("error" in moved) && !moved.reviewed);
});

test("exports: text, captions and JSON", () => {
  const t = fakeTranscript(say("S0: Hello there. | S1: Hi doctor."));
  assert.match(toText(t), /Clinician.*Hello there\./);
  const vtt = toVtt(t);
  assert.ok(vtt.startsWith("WEBVTT"));
  assert.match(vtt, /<v Clinician>Hello there\./);
  const json = JSON.parse(toJson(t)) as { words: unknown[] };
  assert.equal(json.words.length, 4);
});

console.log(`${passed} unit tests passed${process.exitCode ? " (some failed)" : ""}`);
