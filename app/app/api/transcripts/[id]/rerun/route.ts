import { NextResponse } from "next/server";
import { requireTranscriptAccess } from "@/lib/auth";
import { isDemoMode } from "@/lib/config";
import { build, savedCall, transcribe } from "@/lib/create";
import { errorResponse, readJsonBody } from "@/lib/http";
import { isLanguage, languageLabel } from "@/lib/languages";
import { sampleAudio, sampleTranscript } from "@/lib/samples";
import { readAudio, updateTranscript } from "@/lib/store";
import { SullyError } from "@/lib/sully";

export const maxDuration = 300;

/**
 * POST /api/transcripts/<id>/rerun {language}: transcribe the same recording again in another language
 * (for example English and Spanish after the missing-speech flag). Words, speakers and flags are rebuilt;
 * earlier fixes are dropped and the change is logged.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/transcripts/[id]/rerun">) {
  const { id } = await ctx.params;
  const access = await requireTranscriptAccess(id, true);
  if (access instanceof NextResponse) return access;
  const t = access.transcript;
  const body = await readJsonBody(request);
  const language = body?.language;
  if (!isLanguage(language)) return errorResponse({ title: "Pick a language", message: "Choose the language that was spoken." });
  // A saved sample result has its second language saved too ($0, works in demo mode).
  const saved = t.source === "saved" && t.sample ? await sampleTranscript(t.sample, language) : undefined;
  if (!saved && isDemoMode()) return errorResponse({ title: "Demo mode", message: `Transcribing again needs your Sully keys in .env.local. This recording has no saved ${languageLabel(language)} result.` }, 400);
  const buf = saved ? undefined : t.audio ? await readAudio(t.audio.file) : t.sample ? await sampleAudio(t.sample) : undefined;
  if (!saved && !buf) return errorResponse({ title: "No audio", message: "The recording was deleted, so it cannot be transcribed again." }, 404);
  try {
    const done = saved ? { words: saved.words, seconds: saved.seconds, calls: [savedCall(t.sample!, language, saved.words, saved.seconds)] } : await transcribe(buf!, t.audio?.file ?? `${t.sample}.mp3`, t.audio?.mime ?? "audio/mpeg", language);
    if (!done.words.length) return errorResponse({ title: "Nothing heard", message: `Sully heard no words as ${languageLabel(language)}.` });
    const analysis = await build(done.words, done.seconds, language, t.envelope);
    const now = new Date().toISOString();
    const next = await updateTranscript(id, (d) => ({
      ...d,
      language,
      words: done.words,
      seconds: done.seconds,
      speakers: analysis.speakers,
      flags: analysis.flags,
      medicines: analysis.medicines,
      reviewed: undefined,
      edits: [{ at: now, by: access.user.name, kind: "word", from: `Transcript in ${languageLabel(d.language)} (${d.edits.length} earlier change${d.edits.length === 1 ? "" : "s"} dropped)`, to: `Transcribed again in ${languageLabel(language)}` }],
      calls: [...d.calls, ...done.calls.map((c) => ({ ...c, label: `${c.label} (again, ${languageLabel(language)})` }))],
    }));
    return NextResponse.json({ transcript: next });
  } catch (err) {
    if (err instanceof SullyError) return NextResponse.json({ error: err.appError, call: err.call }, { status: 502 });
    throw err;
  }
}
