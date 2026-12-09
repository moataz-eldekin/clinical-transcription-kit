/**
 * Sample recordings shipped with the kit (test-data/recordings/<slug>/):
 *   meta.json        title, language, what it tests, and the answer key for the eval
 *   script.json      who says what, with each turn's time in the audio (the reference transcript)
 *   audio.mp3        the recording (synthetic voices; no real patient)
 *   envelope.json    loudness every 100 ms, measured by the eval (what the browser measures for uploads)
 *   transcript.json  what Sully Transcription returned when the eval ran it (demo mode, $0);
 *                    transcript.<language>.json is a second language, for the demo re-run
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { TEST_DATA_DIR } from "./config";
import type { SpeakerRole, Word } from "./types";

export type SampleMeta = {
  slug: string;
  title: string;
  language: string;
  trap: string;
  effect?: "phone" | "noise";
  /** Answer key */
  expect: {
    /** The roles in the recording, in order of first speech. */
    speakers: SpeakerRole[];
    /** Medicines that must be heard right or flagged. */
    medicines: string[];
    /** Numbers that must be heard right or flagged. */
    numbers: string[];
    /** Highest word error rate that passes. */
    maxWer: number;
    /** Some turns are in another language: the app must flag them as speech with no words. */
    otherLanguageTurns?: boolean;
  };
};

export type ScriptTurn = { speaker: SpeakerRole; text: string; lang?: string; start: number; end: number };

export type SampleSummary = SampleMeta & { hasAudio: boolean; hasTranscript: boolean; seconds?: number; savedLanguage?: string };

const DIR = path.join(TEST_DATA_DIR, "recordings");
const SAFE = /^[a-z0-9-]+$/;

export async function listSamples(): Promise<SampleSummary[]> {
  let slugs: string[] = [];
  try {
    slugs = (await fs.readdir(DIR)).filter((s) => SAFE.test(s)).sort();
  } catch {
    return [];
  }
  const out: SampleSummary[] = [];
  for (const slug of slugs) {
    const meta = await readJson<SampleMeta>(path.join(DIR, slug, "meta.json"));
    if (!meta) continue;
    const saved = await readJson<{ seconds?: number; language?: string }>(path.join(DIR, slug, "transcript.json"));
    const hasAudio = await fs.stat(path.join(DIR, slug, "audio.mp3")).then(() => true, () => false);
    out.push({ ...meta, slug, hasAudio, hasTranscript: Boolean(saved), seconds: saved?.seconds, savedLanguage: saved?.language });
  }
  return out;
}

export async function getSample(slug: string): Promise<SampleMeta | undefined> {
  if (!SAFE.test(slug)) return undefined;
  const meta = await readJson<SampleMeta>(path.join(DIR, slug, "meta.json"));
  return meta ? { ...meta, slug } : undefined;
}

export async function sampleAudio(slug: string): Promise<Buffer | undefined> {
  if (!SAFE.test(slug)) return undefined;
  return fs.readFile(path.join(DIR, slug, "audio.mp3")).catch(() => undefined);
}

export async function sampleScript(slug: string): Promise<ScriptTurn[] | undefined> {
  if (!SAFE.test(slug)) return undefined;
  return (await readJson<{ turns: ScriptTurn[] }>(path.join(DIR, slug, "script.json")))?.turns;
}

export async function sampleEnvelope(slug: string): Promise<number[] | undefined> {
  if (!SAFE.test(slug)) return undefined;
  return readJson<number[]>(path.join(DIR, slug, "envelope.json"));
}

/** The saved Transcription result: transcript.json, or transcript.<language>.json for a second language (demo re-runs). */
export async function sampleTranscript(slug: string, language?: string): Promise<{ words: Word[]; seconds: number; language: string } | undefined> {
  if (!SAFE.test(slug) || (language && !/^[a-zA-Z-]+$/.test(language))) return undefined;
  const main = await readJson<{ words: Word[]; seconds: number; language: string }>(path.join(DIR, slug, "transcript.json"));
  if (!language || main?.language === language) return main;
  return readJson(path.join(DIR, slug, `transcript.${language}.json`));
}

export function samplePath(slug: string, file: string): string {
  return path.join(DIR, slug, file);
}

async function readJson<T>(file: string): Promise<T | undefined> {
  try {
    return JSON.parse(await fs.readFile(file, "utf8")) as T;
  } catch {
    return undefined;
  }
}
