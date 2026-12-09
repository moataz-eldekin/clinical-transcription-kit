/** Transcribe audio with Sully and build the transcript record. Shared by the create and re-run routes. */
import { analyze } from "./analyze";
import { PRICES, TRANSCRIBE_WAIT_MS } from "./config";
import { randomUUID } from "node:crypto";
import { transcribeUpload, TRANSCRIPTIONS_PATH } from "./sully";
import type { ApiCall, Word } from "./types";
import { wordsFromSully } from "./words";

export async function transcribe(audio: Buffer, name: string, mime: string, language: string): Promise<{ words: Word[]; seconds: number; calls: ApiCall[] }> {
  const { result, calls } = await transcribeUpload(audio, name, mime, language, TRANSCRIBE_WAIT_MS);
  const words = wordsFromSully(result.result?.channels?.[0]?.words ?? []);
  const seconds = words.length ? Math.max(...words.map((w) => w.end ?? 0)) : 0;
  // The paid call is the create; the cost is by audio length.
  calls[0].cost = (seconds / 3600) * PRICES.transcriptionPerHour;
  calls[0].audioSeconds = seconds;
  return { words, seconds, calls };
}

export async function build(words: Word[], seconds: number, language: string, envelope?: number[]) {
  return analyze(words, { envelope, language, seconds });
}

/** A loudness envelope from the browser: numbers only, at most 6 hours of 100 ms frames. */
export function parseEnvelope(raw: unknown): number[] | undefined {
  try {
    const v = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!Array.isArray(v) || v.length > 216_000) return undefined;
    const out = v.map((x) => (typeof x === "number" && Number.isFinite(x) ? Math.max(-200, Math.min(0, x)) : -200));
    return out.length ? out : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The panel entry for a sample's saved result: the same request the eval sent to Sully Transcription,
 * with the first words of what came back. Nothing is sent, so it costs $0.
 */
export function savedCall(slug: string, language: string, words: Word[], seconds: number): ApiCall {
  const file = `${slug}.mp3`;
  const sample = words.slice(0, 4).map((w) => ({ word: w.w.toLowerCase().replace(/[^\p{L}\p{N}.'-]/gu, ""), punctuated_word: w.w, start: w.start, end: w.end, confidence: w.c, speaker: w.s }));
  return {
    id: randomUUID(),
    label: `Transcribe ${file} (saved result)`,
    method: "POST",
    path: TRANSCRIPTIONS_PATH,
    requestHeaders: { "X-Account-Id": "[your account id]", "X-Api-Key": "[redacted]" },
    requestBody: `multipart/form-data: audio=@${file}, language=${language}, dictation=false`,
    curl: [
      `curl "$SULLY_API_BASE_URL${TRANSCRIPTIONS_PATH}"`,
      `  --header "X-Account-Id: $SULLY_ACCOUNT_ID"`,
      `  --header "X-Api-Key: $SULLY_API_KEY"`,
      `  --form "audio=@${file}"`,
      `  --form "language=${language}"`,
      `  --form "dictation=false"`,
    ].join(" \\\n"),
    demo: true,
    status: 200,
    ok: true,
    latencyMs: 0,
    responsePreview: JSON.stringify({ data: { status: "completed", result: { channels: [{ words: [...sample, `... ${words.length - sample.length} more words`] }] } } }, null, 2),
    note: `Saved result: what Sully Transcription returned when the eval sent this sample (${seconds.toFixed(0)} s of audio). Not sent again, so $0. With your keys, "Transcribe the sample" sends it live (create, poll, delete).`,
    cost: 0,
    audioSeconds: seconds,
    at: new Date().toISOString(),
  };
}
