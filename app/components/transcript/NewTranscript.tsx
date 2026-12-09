"use client";

import { FileAudio, LoaderCircle, Mic, Play, Square, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { Field, Input, Select } from "@/components/ui/Field";
import { CHUNK_SAMPLES, closeMessage, downsample, SAMPLE_RATE, TAP_WORKLET, toBase64 } from "@/lib/audio";
import { api, asAppError, postJson } from "@/lib/client";
import { computeEnvelope } from "@/lib/envelope";
import { formatSeconds } from "@/lib/format";
import { LANGUAGES } from "@/lib/languages";
import type { ApiCall, AppError } from "@/lib/types";

export type SampleOption = { slug: string; title: string; language: string; trap: string; hasAudio: boolean; hasTranscript: boolean; seconds?: number };

type Source = "sample" | "upload" | "record";
type TokenResponse = { token: string; accountId: string; url: string; call: ApiCall };
type Final = { text: string };

const TRANSCRIPTION_PER_HOUR = 0.3;
const STREAMING_PER_HOUR = 0.39;

/** 16 kHz mono 16-bit PCM to a WAV file. */
function toWav(chunks: Int16Array[]): Blob {
  const length = chunks.reduce((n, c) => n + c.length, 0);
  const buf = new ArrayBuffer(44 + length * 2);
  const v = new DataView(buf);
  const str = (o: number, t: string) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + length * 2, true);
  str(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, SAMPLE_RATE, true);
  v.setUint32(28, SAMPLE_RATE * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, length * 2, true);
  let o = 44;
  for (const c of chunks) for (let i = 0; i < c.length; i++, o += 2) v.setInt16(o, c[i], true);
  return new Blob([buf], { type: "audio/wav" });
}

function int16ToFloat(chunks: Int16Array[]): Float32Array {
  const length = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Float32Array(length);
  let o = 0;
  for (const c of chunks) for (let i = 0; i < c.length; i++) out[o++] = c[i] / 0x8000;
  return out;
}

/** Loudness every 100 ms of a file, measured here in the browser (for the missing-speech check). */
async function envelopeOf(file: Blob): Promise<number[] | undefined> {
  try {
    const ctx = new AudioContext();
    const decoded = await ctx.decodeAudioData(await file.arrayBuffer());
    void ctx.close();
    const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * SAMPLE_RATE), SAMPLE_RATE);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start();
    return computeEnvelope((await offline.startRendering()).getChannelData(0), SAMPLE_RATE);
  } catch {
    return undefined; // the browser cannot decode this format: the check is skipped
  }
}

/** New transcript: a sample, an uploaded file, or a recording made here with live text from Sully Streaming. */
export function NewTranscript({ samples, demo, maxSeconds }: { samples: SampleOption[]; demo: boolean; maxSeconds: number }) {
  const router = useRouter();
  const first = samples[0];
  const [source, setSource] = useState<Source>("sample");
  const [sample, setSample] = useState(first?.slug ?? "");
  const [title, setTitle] = useState(first?.title ?? "");
  const [language, setLanguage] = useState(first?.language ?? "en");
  const [consent, setConsent] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<AppError | null>(null);

  // Recording with live text
  const [phase, setPhase] = useState<"idle" | "connecting" | "recording" | "finishing">("idle");
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const [finals, setFinals] = useState<Final[]>([]);
  const [partial, setPartial] = useState("");
  const [liveNote, setLiveNote] = useState<string | null>(null);
  const ws = useRef<WebSocket | null>(null);
  const pcm = useRef<Int16Array[]>([]);
  const finalsRef = useRef<Final[]>([]);
  const stopAudio = useRef<() => void>(() => {});
  const tokenCall = useRef<ApiCall | null>(null);
  const stats = useRef({ connectedAt: 0, partials: 0, firstFinalMs: 0, closeCode: 0 });
  const phaseRef = useRef(phase);
  const quietTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const uploaded = useRef(false);
  const sent = useRef(0);

  const chosen = samples.find((s) => s.slug === sample);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useEffect(() => {
    if (phase !== "recording") return;
    const started = Date.now();
    const t = setInterval(() => {
      const s = (Date.now() - started) / 1000;
      setElapsed(s);
      if (s >= maxSeconds) stopRecording();
    }, 250);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  useEffect(
    () => () => {
      stopAudio.current();
      if (ws.current && ws.current.readyState <= 1) ws.current.close(1000, "Page closed");
    },
    [],
  );

  function pickSample(slug: string) {
    const s = samples.find((x) => x.slug === slug);
    setSample(slug);
    if (!s) return;
    setTitle(s.title);
    setLanguage(s.language);
  }

  function check(): boolean {
    setError(null);
    if (!title.trim()) {
      setError({ title: "Add a title", message: "Name the recording first, for example the visit type and date." });
      return false;
    }
    if (!consent) {
      setError({ title: "Consent needed", message: "Tick the consent box. Record only when everyone in the room has agreed." });
      return false;
    }
    return true;
  }

  async function go(name: string, fn: () => Promise<{ id: string }>) {
    setBusy(name);
    try {
      const { id } = await fn();
      router.push(`/transcripts/${id}`);
    } catch (err) {
      setError(asAppError(err));
      setBusy(null);
    }
  }

  const sendSample = (saved: boolean) => {
    if (!check()) return;
    void go(saved ? "saved" : "sample", () => postJson<{ id: string }>("/api/transcripts", { source: saved ? "saved" : "sample", sample, title, language, consent: true }));
  };

  async function sendFile(blob: Blob, name: string, kind: "upload" | "record", extra: Record<string, string> = {}) {
    setBusy(kind);
    const envelope = kind === "record" ? extra.envelope : JSON.stringify((await envelopeOf(blob)) ?? []);
    const form = new FormData();
    form.append("audio", blob, name);
    form.append("source", kind);
    form.append("title", title);
    form.append("language", language);
    form.append("consent", "yes");
    if (envelope) form.append("envelope", envelope);
    for (const [k, v] of Object.entries(extra)) if (k !== "envelope") form.append(k, v);
    await go(kind, () => api<{ id: string }>("/api/transcripts", { method: "POST", body: form }));
  }

  // ---------- Record: microphone -> Sully Streaming (live text) and a local WAV (final transcript) ----------

  async function startRecording() {
    if (!check()) return;
    pcm.current = [];
    finalsRef.current = [];
    setFinals([]);
    setPartial("");
    setLiveNote(null);
    setElapsed(0);
    uploaded.current = false;
    sent.current = 0;
    stats.current = { connectedAt: 0, partials: 0, firstFinalMs: 0, closeCode: 0 };
    setPhase("connecting");
    let mic: MediaStream;
    try {
      mic = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    } catch (err) {
      setPhase("idle");
      const e = asAppError(err);
      return setError(/Permission|NotAllowed/i.test(e.message) ? { title: "Microphone blocked", message: "Allow the microphone for this site in the browser, then try again." } : e);
    }
    // Record from the first moment; what is said while Streaming connects is sent when it is ready.
    startMic(mic);
    // Live text is a bonus: if Streaming cannot connect, the recording still goes to Transcription.
    try {
      const t = await postJson<TokenResponse>("/api/stream/token", {});
      tokenCall.current = t.call;
      const url = new URL(t.url);
      url.searchParams.set("account_id", t.accountId);
      url.searchParams.set("api_token", t.token);
      url.searchParams.set("sample_rate", String(SAMPLE_RATE));
      url.searchParams.set("encoding", "linear16");
      url.searchParams.set("language", language);
      const socket = new WebSocket(url);
      ws.current = socket;
      socket.onmessage = (ev) => {
        const m = JSON.parse(String(ev.data)) as { type: string; status?: string; text?: string; is_final?: boolean; isFinal?: boolean; error?: string };
        if (m.type === "status" && m.status === "connected" && !stats.current.connectedAt) {
          stats.current.connectedAt = Date.now();
          pump();
        }
        else if (m.type === "transcript") {
          if (m.is_final ?? m.isFinal) {
            if (!stats.current.firstFinalMs && stats.current.connectedAt) stats.current.firstFinalMs = Date.now() - stats.current.connectedAt;
            finalsRef.current = [...finalsRef.current, { text: m.text ?? "" }];
            setFinals(finalsRef.current);
            setPartial("");
          } else {
            stats.current.partials++;
            setPartial(m.text ?? "");
          }
          if (phaseRef.current === "finishing") closeSoon();
        } else if (m.type === "error") setLiveNote(`Live text stopped: ${m.error ?? "Streaming error"}. The recording continues.`);
      };
      socket.onclose = (ev) => {
        stats.current.closeCode = ev.code;
        const problem = closeMessage(ev.code, ev.reason);
        if (problem && phaseRef.current === "recording") setLiveNote(`Live text stopped: ${problem.message} The recording continues.`);
        if (phaseRef.current === "finishing") void upload();
      };
    } catch (err) {
      setLiveNote(`No live text: ${asAppError(err).message} The recording still goes to Sully Transcription when you stop.`);
    }
    setPhase("recording");
  }

  /** Send every recorded chunk Streaming has not had yet. */
  function pump() {
    const socket = ws.current;
    if (socket?.readyState !== WebSocket.OPEN || !stats.current.connectedAt) return;
    for (; sent.current < pcm.current.length; sent.current++) socket.send(JSON.stringify({ audio: toBase64(pcm.current[sent.current]) }));
  }

  function startMic(stream: MediaStream) {
    const ctx = new AudioContext();
    const blobUrl = URL.createObjectURL(new Blob([TAP_WORKLET], { type: "application/javascript" }));
    let pending = new Int16Array(0);
    let stopped = false;
    void ctx.audioWorklet.addModule(blobUrl).then(() => {
      if (stopped) return;
      const node = new AudioWorkletNode(ctx, "tap");
      ctx.createMediaStreamSource(stream).connect(node);
      node.port.onmessage = (e: MessageEvent<Float32Array>) => {
        const f = e.data;
        let peak = 0;
        for (let i = 0; i < f.length; i += 8) peak = Math.max(peak, Math.abs(f[i]));
        setLevel(peak);
        const chunk = downsample(f, ctx.sampleRate);
        const merged = new Int16Array(pending.length + chunk.length);
        merged.set(pending);
        merged.set(chunk, pending.length);
        let o = 0;
        for (; o + CHUNK_SAMPLES <= merged.length; o += CHUNK_SAMPLES) {
          pcm.current.push(merged.slice(o, o + CHUNK_SAMPLES));
        }
        pump();
        pending = merged.slice(o);
      };
    });
    stopAudio.current = () => {
      stopped = true;
      stream.getTracks().forEach((tr) => tr.stop());
      void ctx.close();
      URL.revokeObjectURL(blobUrl);
      setLevel(0);
    };
  }

  function closeSoon() {
    clearTimeout(quietTimer.current);
    quietTimer.current = setTimeout(() => ws.current?.close(1000, "Audio complete"), 2_000);
  }

  /** Stop: two seconds of silence so Streaming finalizes the last words, then send the WAV to Transcription. */
  function stopRecording() {
    if (phaseRef.current !== "recording") return;
    stopAudio.current();
    stopAudio.current = () => {};
    setPhase("finishing");
    phaseRef.current = "finishing";
    const socket = ws.current;
    if (socket?.readyState === WebSocket.OPEN) {
      for (let i = 0; i < 20; i++) socket.send(JSON.stringify({ audio: toBase64(new Int16Array(CHUNK_SAMPLES)) }));
      closeSoon();
      setTimeout(() => (ws.current?.readyState === WebSocket.OPEN ? ws.current.close(1000, "Audio complete") : void upload()), 10_000);
    } else void upload();
  }

  async function upload() {
    if (uploaded.current) return;
    uploaded.current = true;
    setPhase("idle");
    const seconds = pcm.current.reduce((n, c) => n + c.length, 0) / SAMPLE_RATE;
    if (seconds < 1) return setError({ title: "Nothing recorded", message: "The recording is empty. Check the microphone and try again." });
    const streamed = stats.current.connectedAt ? seconds : 0;
    await sendFile(toWav(pcm.current), "recording.wav", "record", {
      envelope: JSON.stringify(computeEnvelope(int16ToFloat(pcm.current), SAMPLE_RATE)),
      ...(streamed
        ? {
            live: JSON.stringify({ finals: finalsRef.current, seconds: streamed, firstFinalMs: stats.current.firstFinalMs, partials: stats.current.partials, closeCode: stats.current.closeCode, connectedMs: Date.now() - stats.current.connectedAt }),
            tokenCall: JSON.stringify(tokenCall.current ?? {}),
          }
        : {}),
    });
  }

  const recording = phase !== "idle";
  const disabled = Boolean(busy) || recording;
  const audioMinutes = chosen?.seconds ? chosen.seconds / 60 : 0;
  const langHint = LANGUAGES.find((l) => l.code === language)?.hint;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[440px_1fr]">
      <div className="flex flex-col gap-5 rounded-[16px] border border-fog bg-paper p-6">
        <div className="flex flex-col gap-2">
          <span className="text-[14px] font-medium">Audio</span>
          <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Audio">
            {(
              [
                ["sample", "Sample", Play],
                ["upload", "Upload", Upload],
                ["record", "Record", Mic],
              ] as const
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={source === key}
                disabled={disabled}
                onClick={() => {
                  setSource(key);
                  if (key === "sample") pickSample(sample);
                  else if (source === "sample") setTitle("");
                }}
                className={`flex flex-col items-center gap-1 rounded-[16px] border px-2 py-3 text-[14px] ${source === key ? "border-ink bg-cream font-medium" : "border-fog hover:border-silver"}`}
              >
                <Icon aria-hidden className="h-4 w-4" strokeWidth={1.5} />
                {label}
              </button>
            ))}
          </div>
        </div>

        {source === "sample" ? (
          <Field label="Sample recording" htmlFor="sample" hint={chosen ? `Tests: ${chosen.trap}` : undefined}>
            <Select id="sample" value={sample} disabled={disabled} onChange={(e) => pickSample(e.target.value)}>
              {samples.map((s) => (
                <option key={s.slug} value={s.slug}>
                  {s.title}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        {source === "sample" && chosen?.hasAudio ? <audio controls preload="none" src={`/api/samples/${chosen.slug}/audio`} className="w-full" aria-label="Play the sample recording" /> : null}

        <Field label="Title" htmlFor="title">
          <Input id="title" value={title} disabled={disabled} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Follow-up visit, Dec 9" autoComplete="off" />
        </Field>
        <Field label="Language spoken" htmlFor="language" hint={langHint}>
          <Select id="language" value={language} disabled={disabled} onChange={(e) => setLanguage(e.target.value)}>
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label} ({l.code})
              </option>
            ))}
          </Select>
        </Field>
        {source === "upload" ? (
          <Field label="Recording" htmlFor="file" hint="WAV, MP3, WebM, FLAC or OGG, up to 50 MB (convert .m4a to MP3 first). Sent to Sully Transcription ($0.30 per audio hour), deleted from Sully when the words come back, and kept here for playback until you delete it.">
            <Input id="file" type="file" accept="audio/*" disabled={disabled} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </Field>
        ) : null}

        <label className="flex items-start gap-3 rounded-[16px] bg-cream p-4 text-[14px]">
          <input type="checkbox" className="mt-1 h-4 w-4" checked={consent} disabled={disabled} onChange={(e) => setConsent(e.target.checked)} />
          <span>Everyone in this recording agreed to it being recorded and sent to Sully for transcription. {source === "sample" ? "(Sample: synthetic voices, no real patient.)" : ""}</span>
        </label>

        <div className="flex flex-col gap-2">
          {source === "sample" ? (
            <>
              <Button onClick={() => sendSample(false)} disabled={disabled || demo || !chosen?.hasAudio}>
                {busy === "sample" ? <LoaderCircle aria-hidden className="h-4 w-4 animate-spin" strokeWidth={1.5} /> : <FileAudio aria-hidden className="h-4 w-4" strokeWidth={1.5} />}
                {busy === "sample" ? "Transcribing" : `Transcribe the sample${audioMinutes ? ` ($${((audioMinutes / 60) * TRANSCRIPTION_PER_HOUR).toFixed(3)})` : ""}`}
              </Button>
              {chosen?.hasTranscript ? (
                <Button variant="secondary" onClick={() => sendSample(true)} disabled={disabled}>
                  {busy === "saved" ? <LoaderCircle aria-hidden className="h-4 w-4 animate-spin" strokeWidth={1.5} /> : null}
                  Open the saved result ($0)
                </Button>
              ) : null}
            </>
          ) : source === "upload" ? (
            <Button onClick={() => (check() && file ? void sendFile(file, file.name, "upload") : !file && setError({ title: "No recording", message: "Choose an audio file first." }))} disabled={disabled || demo}>
              {busy === "upload" ? <LoaderCircle aria-hidden className="h-4 w-4 animate-spin" strokeWidth={1.5} /> : <Upload aria-hidden className="h-4 w-4" strokeWidth={1.5} />}
              {busy === "upload" ? "Transcribing" : "Transcribe and check"}
            </Button>
          ) : phase === "recording" ? (
            <Button onClick={stopRecording}>
              <Square aria-hidden className="h-4 w-4" strokeWidth={1.5} />
              Stop and transcribe
            </Button>
          ) : (
            <Button onClick={() => void startRecording()} disabled={disabled || demo}>
              {busy === "record" || phase !== "idle" ? <LoaderCircle aria-hidden className="h-4 w-4 animate-spin" strokeWidth={1.5} /> : <Mic aria-hidden className="h-4 w-4" strokeWidth={1.5} />}
              {busy === "record" ? "Transcribing" : phase === "connecting" ? "Connecting" : phase === "finishing" ? "Finishing the live text" : "Start recording"}
            </Button>
          )}
          {source === "record" && (phase === "recording" || elapsed > 0) ? (
            <div className="flex items-center gap-3 text-[14px] text-graphite">
              <span>
                {formatSeconds(elapsed)} of {formatSeconds(maxSeconds)}
              </span>
              <span className="h-2 flex-1 overflow-hidden rounded-full bg-fog" aria-hidden>
                <span className="block h-full bg-ink transition-[width] duration-100" style={{ width: `${Math.min(100, level * 160)}%` }} />
              </span>
            </div>
          ) : null}
          {demo ? <p className="text-[12px] text-graphite">Demo mode: transcribing needs your Sully keys. The saved sample results work without them.</p> : null}
        </div>
        {error ? <ErrorNotice error={error} /> : null}
      </div>

      {source === "record" && (recording || finals.length || liveNote) ? (
        <div className="flex flex-col gap-4 rounded-[16px] bg-cream p-6 md:p-8">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-[18px] font-medium">Live text (Sully Streaming)</h2>
            <span className="text-[13px] text-graphite">${STREAMING_PER_HOUR.toFixed(2)} per audio hour</span>
          </div>
          <p className="min-h-[120px] rounded-[16px] bg-paper p-5 text-[16px] leading-relaxed" aria-live="polite">
            {finals.map((f) => f.text).join(" ")} <span className="text-graphite">{partial}</span>
            {!finals.length && !partial ? <span className="text-graphite">Start talking. Words appear here as Sully hears them.</span> : null}
          </p>
          {liveNote ? <p className="text-[14px] text-graphite">{liveNote}</p> : null}
          <p className="text-[13px] text-graphite">The live text is for watching only. When you stop, the whole recording goes to Sully Transcription, which adds speaker labels and timings; that transcript is the one you review.</p>
        </div>
      ) : (
        <div className="flex flex-col gap-5 rounded-[16px] bg-cream p-6 md:p-8">
          <h2 className="text-[18px] font-medium">What happens next</h2>
          <ol className="flex flex-col gap-4 text-[15px]">
            {[
              ["Sully Transcription", `Every word comes back with its time, a speaker number and a confidence score. $${TRANSCRIPTION_PER_HOUR.toFixed(2)} per audio hour, so a 20-minute visit is about $0.10. Recording here also shows live text from Sully Streaming ($${STREAMING_PER_HOUR.toFixed(2)} per hour).`],
              ["Who is who (plain code)", "The voice that asks the questions and gives the plan is the clinician; a voice that relays (\"she says\") is the interpreter; a voice that talks about the patient is family. You can change any of them."],
              ["Checks (plain code)", "Speech with no words in the transcript, speaker changes in the middle of a sentence, words that look like medicines but are not (checked against RxNorm), numbers that read two ways, and words Sully was unsure of."],
              ["You, next to the audio", "Click any word to hear it. Fix it, keep it, or move it to the right speaker. Every change is logged."],
              ["Export", "Plain text, captions (VTT), or JSON with every word's time, speaker and confidence. Print or save as PDF."],
            ].map(([t, d], i) => (
              <li key={t} className="grid grid-cols-[28px_1fr] gap-3">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-paper text-[13px] font-medium">{i + 1}</span>
                <span>
                  <span className="font-medium">{t}.</span> <span className="text-graphite">{d}</span>
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
