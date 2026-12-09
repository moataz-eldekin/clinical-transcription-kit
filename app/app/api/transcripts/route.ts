import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import { isDemoMode, MAX_UPLOAD_BYTES } from "@/lib/config";
import { build, parseEnvelope, savedCall, transcribe } from "@/lib/create";
import { errorResponse } from "@/lib/http";
import { isLanguage } from "@/lib/languages";
import { getSample, sampleAudio, sampleEnvelope, sampleTranscript } from "@/lib/samples";
import { audioExtension, getProvider, saveAudio, saveTranscript } from "@/lib/store";
import { streamCall, type StreamFinal } from "@/lib/stream";
import { SullyError } from "@/lib/sully";
import type { ApiCall, LiveResult, Transcript, Word } from "@/lib/types";

export const maxDuration = 300;

/**
 * POST /api/transcripts: a new transcript (clinicians only). Consent is required.
 *   multipart: audio + title, language, consent=yes, source=upload|record, envelope?, live?, tokenCall?
 *        the recording goes to Sully Transcription (the job is then deleted from Sully) and is kept
 *        here in data/audio/ for playback while you review
 *   JSON {source: "sample", sample, language?, consent}  a sample recording sent to Sully Transcription
 *   JSON {source: "saved", sample, consent}              a sample's saved Transcription result ($0, demo mode)
 */
export async function POST(request: Request) {
  const user = await requireApiUser("provider");
  if (user instanceof NextResponse) return user;
  const provider = await getProvider(user.id);
  if (!provider) return errorResponse({ title: "Not allowed", message: "Only clinicians can make transcripts." }, 403);

  const demo = isDemoMode();
  const id = randomUUID();
  let fields: Record<string, unknown> = {};
  let words: Word[] = [];
  let seconds = 0;
  let source: Transcript["source"] = "upload";
  let sourceName = "";
  let sample: string | undefined;
  let envelope: number[] | undefined;
  let live: LiveResult | undefined;
  let audio: Transcript["audio"];
  let language = "en";
  const calls: ApiCall[] = [];

  try {
    const type = request.headers.get("content-type") ?? "";
    if (type.includes("multipart/form-data")) {
      const form = await request.formData();
      fields = Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === "string"));
      if (fields.consent !== "yes") return errorResponse({ title: "Consent needed", message: "Confirm everyone in the recording agreed before you send it." });
      const file = form.get("audio");
      if (!file || typeof file === "string" || !file.size) return errorResponse({ title: "No recording", message: "Choose or record the audio first." });
      if (file.size > MAX_UPLOAD_BYTES) return errorResponse({ title: "File too large", message: `Recordings can be at most ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.` });
      if (demo) return errorResponse({ title: "Demo mode", message: "Recordings go to Sully Transcription, which needs your keys in .env.local." }, 400);
      if (/\.(m4a|mp4|aac)$/i.test(file.name) || /audio\/(mp4|aac|x-m4a)/i.test(file.type))
        return errorResponse({ title: "Convert the file first", message: "Sully Transcription could not read AAC audio (.m4a, .mp4) in our tests. Convert it to MP3 or WAV and upload that." });
      language = isLanguage(fields.language) ? fields.language : "en";
      source = fields.source === "record" ? "record" : "upload";
      const buf = Buffer.from(await file.arrayBuffer());
      const name = file.name || "recording.wav";
      const done = await transcribe(buf, name, file.type, language);
      ({ words, seconds } = done);
      calls.push(...done.calls);
      envelope = parseEnvelope(fields.envelope);
      sourceName = source === "record" ? "Recorded in the browser" : `Uploaded file: ${name.slice(0, 120)}`;
      audio = { file: await saveAudio(id, buf, audioExtension(name, file.type)), mime: file.type || "audio/wav", bytes: buf.length };
      // Live text from Sully Streaming, reported by the browser after it closed the stream.
      if (source === "record" && typeof fields.live === "string") {
        const l = JSON.parse(fields.live) as { finals?: StreamFinal[]; seconds?: number; firstFinalMs?: number; partials?: number; closeCode?: number; connectedMs?: number };
        const finals = Array.isArray(l.finals) ? l.finals.slice(0, 5000).map((f) => ({ text: String(f.text ?? "").slice(0, 2000), words: [] })) : [];
        const secs = Math.max(0, Math.min(6 * 3600, Number(l.seconds) || 0));
        live = { text: finals.map((f) => f.text).join(" ").trim(), finals: finals.length, seconds: secs, firstFinalMs: Number(l.firstFinalMs) || undefined };
        const tokenCall = typeof fields.tokenCall === "string" ? (JSON.parse(fields.tokenCall) as ApiCall) : undefined;
        if (tokenCall?.path) calls.unshift({ ...tokenCall, requestBody: tokenCall.requestBody?.slice(0, 2000), responsePreview: '{"data":{"token":"[redacted]"}}', cost: 0 });
        calls.splice(tokenCall?.path ? 1 : 0, 0, streamCall("Live text while recording (Streaming)", secs, finals, { connectedMs: Number(l.connectedMs) || undefined, closeCode: Number(l.closeCode) || undefined, partials: Number(l.partials) || undefined, firstFinalMs: live.firstFinalMs, language }, false));
      }
    } else {
      fields = ((await request.json().catch(() => null)) as Record<string, unknown>) ?? {};
      if (fields.consent !== true && fields.consent !== "yes") return errorResponse({ title: "Consent needed", message: "Confirm everyone in the recording agreed before you send it." });
      const meta = await getSample(String(fields.sample ?? ""));
      if (!meta) return errorResponse({ title: "Not found", message: "That sample does not exist." }, 404);
      sample = meta.slug;
      envelope = await sampleEnvelope(meta.slug);
      if (fields.source === "saved") {
        const saved = await sampleTranscript(meta.slug);
        if (!saved) return errorResponse({ title: "Not found", message: "That sample has no saved result yet." }, 404);
        ({ words, seconds } = saved);
        language = saved.language;
        source = "saved";
        sourceName = `Sample: ${meta.title} (saved Transcription result)`;
        calls.push(savedCall(meta.slug, language, words, seconds));
      } else {
        if (demo) return errorResponse({ title: "Demo mode", message: "Transcribing needs your Sully keys. Open the saved result instead." }, 400);
        const buf = await sampleAudio(meta.slug);
        if (!buf) return errorResponse({ title: "No recording", message: "This sample has no recording." }, 404);
        language = isLanguage(fields.language) ? fields.language : meta.language;
        const done = await transcribe(buf, `${meta.slug}.mp3`, "audio/mpeg", language);
        ({ words, seconds } = done);
        calls.push(...done.calls);
        source = "sample";
        sourceName = `Sample: ${meta.title}`;
      }
    }
  } catch (err) {
    if (err instanceof SullyError) return NextResponse.json({ error: err.appError, call: err.call }, { status: 502 });
    return errorResponse({ title: "Could not read the recording", message: err instanceof Error ? err.message : String(err) });
  }

  if (!words.length) return errorResponse({ title: "Nothing heard", message: "Sully did not hear any words in this recording. Check the language and the file." });
  const title = String(fields.title ?? "").trim().slice(0, 120) || (sample ? sourceName.replace(/^Sample: /, "").replace(/ \(saved.*$/, "") : "Untitled recording");
  const now = new Date().toISOString();
  const analysis = await build(words, seconds, language, envelope);
  const transcript: Transcript = {
    id,
    createdAt: now,
    updatedAt: now,
    demo,
    provider: { id: provider.id, name: provider.name, credentials: provider.credentials, specialty: provider.specialty },
    title,
    language,
    consent: { by: provider.name, at: now },
    source,
    sourceName,
    sample,
    audio,
    seconds,
    words,
    speakers: analysis.speakers,
    flags: analysis.flags,
    medicines: analysis.medicines,
    envelope,
    live,
    edits: [],
    calls,
  };
  await saveTranscript(transcript);
  return NextResponse.json({ id }, { status: 201 });
}
