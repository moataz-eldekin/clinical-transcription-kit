/**
 * Live eval: sends every sample recording to Sully Transcription, runs the plain-code checks
 * (who is who, missing speech, speaker changes, medicines via RxNorm, numbers, low confidence),
 * and grades the result against the answer key in test-data/recordings/<slug>/.
 *
 * With your Sully keys in .env.local:
 *   npm run eval                     all 8 samples (about $0.05)
 *   npm run eval -- --only 01,05     some of them (prefixes)
 *   npm run eval -- --saved          reuse the saved transcript.json files ($0)
 *   npm run eval -- --record-demo    save transcript.json and envelope.json for demo mode
 *
 * Graded per sample:
 *   words      word error rate against the script, after both sides are normalized (numbers as digits)
 *   speakers   share of words given to the right role (Clinician, Patient, Family, Interpreter),
 *              by matching each word's time to the script turn it falls in
 *   medicines  every medicine in the script is heard right, or flagged with the right name suggested
 *   numbers    every number in the script is heard right, or a flag points at it
 *   language   (03 only) sent as English, the Spanish turns must be flagged as speech with no words;
 *              then it is sent again as English and Spanish and graded on all turns
 *
 * The same team wrote the scripts and the answer keys, and the voices are synthetic,
 * so this is a smoke test, not validation.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";

const APP = path.resolve(__dirname, "..");
process.chdir(APP);
for (const line of existsSync(".env.local") ? readFileSync(".env.local", "utf8").split("\n") : []) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
}

const DIR = path.join(APP, "test-data/recordings");
const arg = (name: string, def = "") => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? (process.argv[i + 1] ?? "") : def;
};
const ONLY = arg("only").split(",").filter(Boolean);
const SAVED = process.argv.includes("--saved");
const RECORD = process.argv.includes("--record-demo");
const SPEAKER_MIN = 0.85;

type Grade = { pass: boolean; detail: string };
type Row = { slug: string; language: string; seconds: number; wer: Grade; speakers: Grade; medicines: Grade; numbers: Grade; language2?: Grade; flags: number; cost: number; ms: number; pass: boolean };

function wer(ref: string[], hyp: string[]): number {
  const d = Array.from({ length: ref.length + 1 }, (_, i) => [i, ...Array(hyp.length).fill(0)] as number[]);
  for (let j = 1; j <= hyp.length; j++) d[0][j] = j;
  for (let i = 1; i <= ref.length; i++)
    for (let j = 1; j <= hyp.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (ref[i - 1] === hyp[j - 1] ? 0 : 1));
  return ref.length ? d[ref.length][hyp.length] / ref.length : 0;
}

/** Spanish and English spellings both count ("metformina" = "metformin"). */
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

async function main() {
  const { PRICES } = await import("../lib/config");
  const { analyze } = await import("../lib/analyze");
  const { computeEnvelope } = await import("../lib/envelope");
  const { knownName } = await import("../lib/medicines");
  const { normWords } = await import("../lib/normalize");
  const { getRules } = await import("../lib/rules");
  const { transcribeUpload } = await import("../lib/sully");
  const { joinWords, wordsFromSully } = await import("../lib/words");
  type SampleMeta = import("../lib/samples").SampleMeta;
  type ScriptTurn = import("../lib/samples").ScriptTurn;
  type Word = import("../lib/types").Word;
  type Analysis = import("../lib/analyze").Analysis;

  if (!SAVED && !process.env.SULLY_API_KEY) throw new Error("Add your Sully keys to .env.local first (the eval makes real, billable calls), or run with --saved.");
  const rules = getRules();
  const slugs = readdirSync(DIR).filter((s) => !ONLY.length || ONLY.some((o) => s.startsWith(o))).sort();
  const rows: Row[] = [];

  async function transcribe(slug: string, language: string): Promise<{ words: Word[]; seconds: number; cost: number }> {
    const main = path.join(DIR, slug, "transcript.json");
    const alt = path.join(DIR, slug, `transcript.${language}.json`);
    for (const f of [main, alt]) {
      if (!SAVED || !existsSync(f)) continue;
      const saved = JSON.parse(readFileSync(f, "utf8")) as { words: Word[]; seconds: number; language: string };
      if (saved.language === language) return { ...saved, cost: 0 };
    }
    if (SAVED) throw new Error(`no saved ${language} transcript for ${slug}`);
    const audio = readFileSync(path.join(DIR, slug, "audio.mp3"));
    const { result } = await transcribeUpload(audio, `${slug}.mp3`, "audio/mpeg", language, 300_000);
    const words = wordsFromSully(result.result?.channels?.[0]?.words ?? []);
    const seconds = words.length ? Math.max(...words.map((w) => w.end ?? 0)) : 0;
    return { words, seconds, cost: (seconds / 3600) * PRICES.transcriptionPerHour };
  }

  function gradeWords(script: ScriptTurn[], words: Word[], max: number, english = false): Grade {
    const ref = normWords(script.filter((t) => !english || !t.lang).map((t) => t.text).join(" "));
    const hyp = normWords(joinWords(words));
    const r = wer(ref, hyp);
    return { pass: r <= max, detail: `${(r * 100).toFixed(1)}% (max ${(max * 100).toFixed(0)}%)` };
  }

  /** Share of words whose speaker has the script's role. */
  function speakerShare(script: ScriptTurn[], words: Word[], a: Analysis): number {
    let right = 0;
    let total = 0;
    for (const w of words) {
      if (!w.w || w.start === undefined) continue;
      const mid = (w.start + (w.end ?? w.start)) / 2;
      // The script turn this word falls in (or the nearest one: TTS timings are a little loose).
      const turn = script.reduce((best, t) => {
        const dist = mid < t.start ? t.start - mid : mid > t.end ? mid - t.end : 0;
        const bd = mid < best.start ? best.start - mid : mid > best.end ? mid - best.end : 0;
        return dist < bd ? t : best;
      }, script[0]);
      total++;
      if (a.speakers.find((s) => s.n === (w.s ?? 0))?.role === turn.speaker) right++;
    }
    return total ? right / total : 0;
  }

  /** Graded after the reviewer accepts the app's speaker suggestions (the "Give to ..." buttons); Sully's own labels are shown too. */
  function gradeSpeakers(script: ScriptTurn[], words: Word[], a: Analysis, expected: string[]): Grade {
    const raw = speakerShare(script, words, a);
    const moves = a.flags.filter((f) => f.move);
    const moved = words.map((w) => ({ ...w }));
    for (const f of moves) for (let i = f.move!.from; i < f.move!.to; i++) moved[i].s = f.move!.speaker;
    const after = speakerShare(script, moved, a);
    const roles = [...new Set(a.speakers.filter((s) => s.words >= 3).map((s) => s.role))];
    const missing = expected.filter((r) => !roles.includes(r as never));
    const pass = after >= SPEAKER_MIN && missing.length === 0;
    const pct = (n: number) => `${(n * 100).toFixed(0)}%`;
    return {
      pass,
      detail: `${moves.length ? `${pct(raw)} as Sully labeled them, ${pct(after)} after the app's ${moves.length} speaker suggestion${moves.length === 1 ? "" : "s"}` : `${pct(raw)} of words`} · ${a.speakers.map((s) => `${s.role}${s.sure ? "" : "?"}`).join(", ")}${missing.length ? ` · missing ${missing.join(", ")}` : ""}`,
    };
  }


  function gradeMedicines(expected: string[], a: Analysis): Grade {
    // "insulin glargine" counts for "glargine".
    const heard = new Set(a.medicines.flatMap((m) => [fold(m.name), ...fold(m.name).split(/\s+/)]));
    const flagged = a.flags.filter((f) => f.kind === "medicine").map((f) => fold(f.suggestion ?? ""));
    const out: string[] = [];
    let ok = true;
    for (const e of expected) {
      const name = knownName(fold(e), rules) ?? fold(e);
      if (heard.has(name)) out.push(`${e} ✓`);
      else if (flagged.includes(name)) out.push(`${e} flagged → ${name}`);
      else {
        ok = false;
        out.push(`${e} MISSED`);
      }
    }
    return { pass: ok, detail: out.join(", ") || "none in script" };
  }

  function gradeNumbers(expected: string[], script: ScriptTurn[], words: Word[], a: Analysis): Grade {
    const hyp = normWords(joinWords(words));
    const out: string[] = [];
    let ok = true;
    for (const e of expected) {
      const want = normWords(e).join(" ");
      if (hyp.join(" ").includes(want) && new RegExp(`(^| )${want.replace(/[.]/g, "\\.")}( |$)`).test(hyp.join(" "))) {
        out.push(`${e} ✓`);
        continue;
      }
      // Not heard as written: is there an open flag near where the script says it?
      const turn = script.find((t) => normWords(t.text).join(" ").includes(want));
      const near = turn ? a.flags.filter((f) => f.at <= turn.end + 1 && (f.until ?? f.at) >= turn.start - 1 && f.kind !== "missing_speech" && f.kind !== "one_speaker") : [];
      const exact = near.find((f) => f.suggestion && normWords(f.suggestion).join(" ").includes(want));
      if (exact) out.push(`${e} flagged → ${exact.suggestion}`);
      else if (near.length) out.push(`${e} flagged (${near[0].kind}: "${near[0].heard}")`);
      else {
        ok = false;
        out.push(`${e} MISSED`);
      }
    }
    return { pass: ok, detail: out.join(", ") || "none in script" };
  }

  for (const slug of slugs) {
    const meta = JSON.parse(readFileSync(path.join(DIR, slug, "meta.json"), "utf8")) as SampleMeta;
    const script = (JSON.parse(readFileSync(path.join(DIR, slug, "script.json"), "utf8")) as { turns: ScriptTurn[] }).turns;
    const t0 = Date.now();
    process.stdout.write(`${slug} ... `);

    // Loudness every 100 ms, as the browser measures it for uploads.
    const raw = execFileSync("ffmpeg", ["-v", "error", "-i", path.join(DIR, slug, "audio.mp3"), "-f", "f32le", "-ac", "1", "-ar", "16000", "-"], { maxBuffer: 1e9 });
    const envelope = computeEnvelope(new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4), 16000).map((v) => Math.round(v * 10) / 10);

    const first = await transcribe(slug, meta.language);
    let cost = first.cost;
    let a = await analyze(first.words, { envelope, language: meta.language, seconds: first.seconds });
    let words = first.words;
    let language2: Grade | undefined;
    let secondSave: { words: Word[]; seconds: number; language: string } | undefined;

    if (meta.expect.otherLanguageTurns) {
      // Sent as English, the Spanish turns must show up as speech with no words.
      const other = script.filter((t) => t.lang);
      const gaps = a.flags.filter((f) => f.kind === "missing_speech" && f.until !== undefined);
      const whole = a.flags.find((f) => f.kind === "missing_speech" && f.language);
      const covered = other.filter((t) => gaps.some((g) => g.at < t.end && (g.until ?? g.at) > t.start)).length;
      const share = other.length ? covered / other.length : 1;
      language2 = { pass: Boolean(whole) && share >= 0.8, detail: `as ${meta.language}: ${covered}/${other.length} ${whole?.language ?? "other-language"} turns flagged${whole ? `, re-run as ${whole.language} offered` : ", NO re-run offered"}` };
      // Then the app re-runs it in the language the flag suggests; that is the transcript graded below.
      const lang2 = whole?.language ?? "es";
      const second = await transcribe(slug, lang2);
      cost += second.cost;
      secondSave = { words: second.words, seconds: second.seconds, language: lang2 };
      a = await analyze(second.words, { envelope, language: lang2, seconds: second.seconds });
      words = second.words;
      language2.detail += `; re-run as ${lang2}: ${a.flags.filter((f) => f.kind === "missing_speech").length} missing-speech flags left`;
    }

    const row: Row = {
      slug,
      language: secondSave ? `${meta.language} → ${secondSave.language}` : meta.language,
      seconds: first.seconds,
      wer: gradeWords(script, words, meta.expect.maxWer),
      speakers: gradeSpeakers(script, words, a, meta.expect.speakers),
      medicines: gradeMedicines(meta.expect.medicines, a),
      numbers: gradeNumbers(meta.expect.numbers, script, words, a),
      language2,
      flags: a.flags.length,
      cost,
      ms: Date.now() - t0,
      pass: false,
    };
    row.pass = [row.wer, row.speakers, row.medicines, row.numbers, row.language2].every((g) => !g || g.pass);
    rows.push(row);
    console.log(row.pass ? "PASS" : "FAIL");
    for (const [k, g] of Object.entries({ words: row.wer, speakers: row.speakers, medicines: row.medicines, numbers: row.numbers, language: row.language2 }))
      if (g) console.log(`   ${g.pass ? "ok  " : "FAIL"} ${k.padEnd(9)} ${g.detail}`);

    if (RECORD) {
      writeFileSync(path.join(DIR, slug, "envelope.json"), JSON.stringify(envelope));
      writeFileSync(path.join(DIR, slug, "transcript.json"), JSON.stringify({ seconds: first.seconds, language: meta.language, words: first.words }));
      if (secondSave) writeFileSync(path.join(DIR, slug, `transcript.${secondSave.language}.json`), JSON.stringify(secondSave));
    }
  }

  const passed = rows.filter((r) => r.pass).length;
  const cost = rows.reduce((n, r) => n + r.cost, 0);
  console.log(`\n${passed}/${rows.length} samples pass · Sully cost $${cost.toFixed(3)}`);

  if (!ONLY.length) {
    mkdirSync("eval", { recursive: true });
    const cell = (g?: Grade) => (g ? `${g.pass ? "✅" : "❌"} ${g.detail}` : "");
    const md = [
      "# Eval results",
      "",
      `Run ${new Date().toISOString().slice(0, 10)} with \`npm run eval${SAVED ? " -- --saved" : ""}\`: **${passed}/${rows.length} samples pass**. Sully Transcription cost for this run: $${cost.toFixed(3)}.`,
      "",
      "Each sample is a synthetic recording (ElevenLabs voices) made by `scripts/make-samples.py` from the script in `test-data/recordings/<slug>/script.json`. The same team wrote the scripts and the answer keys, so this is a smoke test, not validation.",
      "",
      "| Sample | Language | Length | Word error rate | Speakers (role per word) | Medicines | Numbers | Flags |",
      "| --- | --- | --- | --- | --- | --- | --- | --- |",
      ...rows.map((r) => `| ${r.slug} | ${r.language} | ${Math.round(r.seconds)} s | ${cell(r.wer)} | ${cell(r.speakers)} | ${cell(r.medicines)} | ${cell(r.numbers)} | ${r.flags} |`),
      "",
      ...rows.filter((r) => r.language2).map((r) => `**${r.slug}, other language:** ${cell(r.language2)}`),
      "",
      "## What each column means",
      "",
      "- **Word error rate**: words Sully got wrong, missed or added, divided by the words in the script. Both sides are normalized first (lower case, no punctuation, numbers as digits).",
      "- **Speakers**: each word is matched by time to the script line it falls in, then the role the app gave its speaker is compared with the script. Graded after the reviewer clicks the app's speaker suggestions (\"Give to ...\"); the share before that, as Sully labeled the voices, is shown first. Passes at 85% and when every role in the script was found. A `?` means the app marked that role as a guess.",
      "- **Medicines**: each medicine in the script must be in the app's \"Medicines heard\" list, or have a flag that suggests the right name (checked against RxNorm).",
      "- **Numbers**: each number in the script must be in the transcript as said, or have a flag near where it was said (for example \"two twelve\" flagged with 212 suggested).",
      "- **Flags**: how many things the app asks a person to check. Fewer is better as long as nothing is missed.",
      "",
    ].join("\n");
    writeFileSync("eval/RESULTS.md", md);
    writeFileSync("eval/results.json", JSON.stringify(rows, null, 1));
    console.log("Wrote eval/RESULTS.md");
  }
  process.exit(passed === rows.length ? 0 : 1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
