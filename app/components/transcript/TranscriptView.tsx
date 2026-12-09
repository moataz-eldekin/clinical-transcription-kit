"use client";

import { Check, CircleCheck, Download, LoaderCircle, Pencil, Play, Printer, RotateCcw, Trash2, UserRound } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { ApiCallsPanel } from "@/components/transcript/ApiCallsPanel";
import { Badge } from "@/components/ui/Badge";
import { Button, buttonClass } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { Input, Select } from "@/components/ui/Field";
import { api, asAppError } from "@/lib/client";
import { describeFlagTime, type Action } from "@/lib/edits";
import { FLAG_LABELS } from "@/lib/flags";
import { formatMoney, formatSeconds, totalCost } from "@/lib/format";
import { languageLabel, LANGUAGES } from "@/lib/languages";
import { roleLabel } from "@/lib/roles";
import type { AppError, Flag, SpeakerRole, Transcript } from "@/lib/types";
import { clock, turnsFromWords } from "@/lib/words";

const ROLES: SpeakerRole[] = ["Clinician", "Patient", "Family", "Interpreter", "Other"];
const SPEAKER_TONES = ["bg-sage", "bg-sky", "bg-fog", "bg-silver", "bg-cream border border-silver"];
const tone = (n: number) => SPEAKER_TONES[n % SPEAKER_TONES.length];

export function TranscriptView({ initial, readOnly }: { initial: Transcript; readOnly: boolean }) {
  const router = useRouter();
  const [t, setT] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const [now, setNow] = useState(0);
  const [editing, setEditing] = useState<{ from: number; to: number; text: string; flagId?: string } | null>(null);
  const [activeFlag, setActiveFlag] = useState<string | null>(null);
  const [rerunLang, setRerunLang] = useState(t.language === "en" ? "es" : "en");
  const audio = useRef<HTMLAudioElement | null>(null);
  const stopAt = useRef<number | null>(null);

  const turns = useMemo(() => turnsFromWords(t.words), [t.words]);
  const open = t.flags.filter((f) => !f.resolved);
  const hasAudio = Boolean(t.audio || t.sample);

  // Word index -> the open flag that covers it.
  const flagByWord = useMemo(() => {
    const m = new Map<number, Flag>();
    for (const f of t.flags) if (!f.resolved && f.from !== undefined && f.to !== undefined) for (let i = f.from; i < f.to; i++) if (!m.has(i)) m.set(i, f);
    return m;
  }, [t.flags]);

  useEffect(() => {
    const el = audio.current;
    if (!el) return;
    const tick = () => {
      setNow(el.currentTime);
      if (stopAt.current !== null && el.currentTime >= stopAt.current) {
        el.pause();
        stopAt.current = null;
      }
    };
    el.addEventListener("timeupdate", tick);
    return () => el.removeEventListener("timeupdate", tick);
  }, []);

  function play(from: number, until?: number) {
    const el = audio.current;
    if (!el) return;
    el.currentTime = Math.max(0, from);
    stopAt.current = until ?? null;
    void el.play().catch(() => undefined);
  }

  async function act(action: Action | { type: "deleteAudio" }, label: string) {
    setBusy(label);
    setError(null);
    try {
      const res = await api<{ transcript: Transcript }>(`/api/transcripts/${t.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(action) });
      setT(res.transcript);
      setEditing(null);
    } catch (err) {
      setError(asAppError(err));
    } finally {
      setBusy(null);
    }
  }

  async function rerun(language: string) {
    if (!window.confirm(`Transcribe this recording again as ${languageLabel(language)}? Your fixes so far are dropped (the change is logged).`)) return;
    setBusy("rerun");
    setError(null);
    try {
      const res = await api<{ transcript: Transcript }>(`/api/transcripts/${t.id}/rerun`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ language }) });
      setT(res.transcript);
    } catch (err) {
      setError(asAppError(err));
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!window.confirm("Delete this transcript and its kept recording? This cannot be undone.")) return;
    try {
      await api(`/api/transcripts/${t.id}`, { method: "DELETE" });
      router.push("/");
    } catch (err) {
      setError(asAppError(err));
    }
  }

  function focusFlag(f: Flag) {
    setActiveFlag(f.id);
    play(Math.max(0, f.at - 0.6), (f.until ?? (f.to !== undefined ? (t.words[f.to - 1]?.end ?? f.at + 2) : f.at + 3)) + 0.6);
    document.getElementById(`w${f.from ?? 0}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  const speakerName = (n: number) => roleLabel(t.speakers.find((s) => s.n === n), n);
  const timeline = Math.max(t.seconds, 1);

  return (
    <div className="flex flex-col">
      {/* Header */}
      <section className="mx-auto flex w-full max-w-[1280px] flex-col gap-4 px-6 pt-8 pb-6">
        <div className="flex flex-wrap items-center gap-2 text-[14px] text-graphite">
          <Link href="/" className="hover:underline">
            Transcripts
          </Link>
          <span>/</span>
          <span className="text-ink">{t.title}</span>
        </div>
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="flex flex-col gap-2">
            <h1 className="text-[32px] leading-tight font-medium tracking-[-0.03em]">{t.title}</h1>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="outline">{languageLabel(t.language)}</Badge>
              <Badge tone="outline">{formatSeconds(t.seconds)}</Badge>
              <Badge tone="outline">
                {t.speakers.length} voice{t.speakers.length === 1 ? "" : "s"}
              </Badge>
              <Badge tone="outline">{formatMoney(totalCost(t))}</Badge>
              {t.reviewed ? (
                <Badge tone="sky">
                  <CircleCheck aria-hidden className="h-3.5 w-3.5" strokeWidth={1.5} />
                  Reviewed by {t.reviewed.by}
                </Badge>
              ) : (
                <Badge tone={open.length ? "sky" : "fog"}>{open.length ? `${open.length} to check` : "Nothing left to check"}</Badge>
              )}
              {t.demo ? <Badge>Demo</Badge> : null}
            </div>
            <p className="text-[13px] text-graphite">{t.sourceName}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {(["txt", "vtt", "json"] as const).map((f) => (
              <a key={f} href={`/api/transcripts/${t.id}/export?format=${f}`} className={buttonClass("secondary", "sm")}>
                <Download aria-hidden className="h-4 w-4" strokeWidth={1.5} />
                {f.toUpperCase()}
              </a>
            ))}
            <Link href={`/print/${t.id}`} className={buttonClass("secondary", "sm")}>
              <Printer aria-hidden className="h-4 w-4" strokeWidth={1.5} />
              Print
            </Link>
            {!readOnly && !t.reviewed ? (
              <Button size="sm" disabled={Boolean(busy) || open.length > 0} onClick={() => void act({ type: "reviewed" }, "reviewed")} title={open.length ? "Fix or keep every flag first" : undefined}>
                {busy === "reviewed" ? <LoaderCircle aria-hidden className="h-4 w-4 animate-spin" strokeWidth={1.5} /> : <Check aria-hidden className="h-4 w-4" strokeWidth={1.5} />}
                Mark reviewed
              </Button>
            ) : null}
          </div>
        </div>
        {error ? <ErrorNotice error={error} /> : null}
      </section>

      {/* Player and timeline */}
      <section className="sticky top-0 z-10 border-y border-fog bg-paper/95 backdrop-blur print:hidden">
        <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-2 px-6 py-3">
          {hasAudio ? (
            <audio ref={audio} controls preload="metadata" src={`/api/transcripts/${t.id}/audio`} className="h-10 w-full" aria-label="The recording" />
          ) : (
            <p className="text-[14px] text-graphite">The recording was deleted. The transcript stays.</p>
          )}
          <div className="relative h-6 w-full overflow-hidden rounded-[4px] bg-cream" aria-hidden>
            {turns.map((x) => (
              <span key={x.id} className={`absolute top-1 h-2 ${tone(x.speaker)}`} style={{ left: `${(x.start / timeline) * 100}%`, width: `${Math.max(0.3, ((x.end - x.start) / timeline) * 100)}%` }} />
            ))}
            {open.map((f) => (
              <button
                key={f.id}
                type="button"
                tabIndex={-1}
                onClick={() => focusFlag(f)}
                className={`absolute top-3.5 h-2 rounded-[2px] ${f.kind === "missing_speech" ? "bg-ink" : "bg-graphite"}`}
                style={{ left: `${(f.at / timeline) * 100}%`, width: f.until ? `${((f.until - f.at) / timeline) * 100}%` : "4px" }}
              />
            ))}
            <span className="absolute top-0 h-full w-[2px] bg-ink" style={{ left: `${(now / timeline) * 100}%` }} />
          </div>
          <div className="flex flex-wrap gap-3 text-[12px] text-graphite">
            {t.speakers.map((s) => (
              <span key={s.n} className="flex items-center gap-1.5">
                <span className={`h-2 w-4 rounded-[2px] ${tone(s.n)}`} />
                {roleLabel(s, s.n)}
              </span>
            ))}
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-4 rounded-[2px] bg-ink" />
              Flag
            </span>
          </div>
        </div>
      </section>

      <section className="mx-auto grid w-full max-w-[1280px] grid-cols-1 gap-6 px-6 py-8 lg:grid-cols-[1fr_400px]">
        {/* Transcript */}
        <div className="flex flex-col gap-1 rounded-[16px] border border-fog bg-paper p-4 md:p-6">
          <h2 className="px-2 pb-2 text-[20px] font-medium tracking-[-0.02em]">Transcript</h2>
          {!readOnly ? <p className="px-2 pb-3 text-[13px] text-graphite">Click a word to hear it. Double-click a word to fix it. Use the speaker menu on a line to give the whole line to someone else.</p> : null}
          {turns.map((x) => (
            <div key={x.id} className="grid grid-cols-[52px_1fr] gap-3 rounded-[12px] px-2 py-2 hover:bg-cream/60">
              <button type="button" className="self-start pt-0.5 text-left text-[12px] text-graphite tabular-nums hover:underline" onClick={() => play(x.start)}>
                {clock(x.start)}
              </button>
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-2">
                  <span className={`rounded-[30px] px-2.5 py-0.5 text-[12px] font-medium ${tone(x.speaker)}`}>{speakerName(x.speaker)}</span>
                  {!readOnly && t.speakers.length > 1 ? (
                    <select
                      aria-label="Give this line to"
                      className="rounded-[8px] border border-transparent bg-transparent text-[12px] text-graphite hover:border-fog"
                      value=""
                      disabled={Boolean(busy)}
                      onChange={(e) => e.target.value && void act({ type: "move", from: x.from, to: x.to, speaker: Number(e.target.value) }, "move")}
                    >
                      <option value="">Give line to…</option>
                      {t.speakers
                        .filter((s) => s.n !== x.speaker)
                        .map((s) => (
                          <option key={s.n} value={s.n}>
                            {roleLabel(s, s.n)}
                          </option>
                        ))}
                    </select>
                  ) : null}
                </div>
                <p className="text-[16px] leading-[1.75]">
                  {t.words.slice(x.from, x.to).map((w, k) => {
                    const i = x.from + k;
                    if (!w.w) return null;
                    const f = flagByWord.get(i);
                    const current = w.start !== undefined && now >= w.start && now < (w.end ?? w.start) + 0.05;
                    if (editing && i === editing.from) {
                      return (
                        <span key={i} className="inline-flex items-center gap-1 align-middle">
                          <Input
                            autoFocus
                            aria-label="Fixed words"
                            className="!h-8 !w-auto min-w-[160px] !py-1 !text-[15px]"
                            value={editing.text}
                            onChange={(e) => setEditing({ ...editing, text: e.target.value })}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") void act({ type: "fix", from: editing.from, to: editing.to, text: editing.text, flagId: editing.flagId }, "fix");
                              if (e.key === "Escape") setEditing(null);
                            }}
                          />
                          <Button size="sm" onClick={() => void act({ type: "fix", from: editing.from, to: editing.to, text: editing.text, flagId: editing.flagId }, "fix")} disabled={Boolean(busy)}>
                            Save
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                            Cancel
                          </Button>{" "}
                        </span>
                      );
                    }
                    if (editing && i > editing.from && i < editing.to) return null;
                    return (
                      <span key={i}>
                        <span
                          id={`w${i}`}
                          role="button"
                          tabIndex={-1}
                          title={w.o !== undefined ? `Sully heard: ${w.o}` : w.c !== undefined ? `${Math.round(w.c * 100)}% sure` : undefined}
                          onClick={() => {
                            if (f) setActiveFlag(f.id);
                            if (w.start !== undefined) play(Math.max(0, w.start - 0.15));
                          }}
                          onDoubleClick={() => !readOnly && setEditing({ from: f?.from ?? i, to: f?.to ?? i + 1, text: f ? f.heard : w.w, flagId: f?.id })}
                          className={`cursor-pointer rounded-[4px] px-[1px] ${current ? "bg-ink text-paper" : f ? (activeFlag === f.id ? "bg-sky ring-2 ring-ink" : "bg-sky") : w.o !== undefined ? "underline decoration-dotted underline-offset-4" : "hover:bg-cream"}`}
                        >
                          {w.w}
                        </span>{" "}
                      </span>
                    );
                  })}
                </p>
              </div>
            </div>
          ))}
        </div>

        {/* Side: flags, speakers, medicines */}
        <aside className="flex flex-col gap-6">
          <div className="flex flex-col gap-3 rounded-[16px] border border-fog bg-paper p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-[20px] font-medium tracking-[-0.02em]">To check</h2>
              <span className="text-[13px] text-graphite">
                {open.length} open of {t.flags.length}
              </span>
            </div>
            {t.flags.length === 0 ? <p className="text-[14px] text-graphite">The checks found nothing. Listen to a few lines, then mark it reviewed.</p> : null}
            <ul className="flex flex-col gap-2">
              {[...open, ...t.flags.filter((f) => f.resolved)].map((f) => (
                <li key={f.id} className={`flex flex-col gap-2 rounded-[12px] border p-3 text-[14px] ${f.resolved ? "border-fog bg-cream/50 text-graphite" : activeFlag === f.id ? "border-ink" : "border-fog"}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{FLAG_LABELS[f.kind]}</span>
                    <button type="button" className="flex items-center gap-1 text-[12px] text-graphite tabular-nums hover:underline" onClick={() => focusFlag(f)} disabled={!hasAudio}>
                      <Play aria-hidden className="h-3 w-3" strokeWidth={1.5} />
                      {describeFlagTime(f)}
                    </button>
                  </div>
                  <p>{f.message}</p>
                  {f.resolved ? (
                    <p className="text-[12px]">
                      {f.resolved.how === "fixed" ? `Fixed to "${f.resolved.text}"` : f.resolved.how === "kept" ? "Kept as heard" : f.resolved.how === "moved" ? "Moved to the right speaker" : "Transcribed again"} by {f.resolved.by}
                    </p>
                  ) : readOnly ? null : (
                    <div className="flex flex-wrap gap-2">
                      {f.suggestion && f.from !== undefined && f.to !== undefined ? (
                        <Button size="sm" disabled={Boolean(busy)} onClick={() => void act({ type: "fix", from: f.from!, to: f.to!, text: f.suggestion!, flagId: f.id }, "fix")}>
                          Use &ldquo;{f.suggestion}&rdquo;
                        </Button>
                      ) : null}
                      {f.move ? (
                        <Button size="sm" disabled={Boolean(busy)} onClick={() => void act({ type: "move", from: f.move!.from, to: f.move!.to, speaker: f.move!.speaker, flagId: f.id }, "move")}>
                          <UserRound aria-hidden className="h-4 w-4" strokeWidth={1.5} />
                          Give to {speakerName(f.move.speaker)}
                        </Button>
                      ) : null}
                      {f.language && hasAudio ? (
                        <Button size="sm" disabled={Boolean(busy)} onClick={() => void rerun(f.language!)}>
                          {busy === "rerun" ? <LoaderCircle aria-hidden className="h-4 w-4 animate-spin" strokeWidth={1.5} /> : <RotateCcw aria-hidden className="h-4 w-4" strokeWidth={1.5} />}
                          Transcribe as {languageLabel(f.language)}
                        </Button>
                      ) : null}
                      {f.from !== undefined && f.to !== undefined ? (
                        <Button size="sm" variant="secondary" disabled={Boolean(busy)} onClick={() => setEditing({ from: f.from!, to: f.to!, text: f.suggestion ?? f.heard.replace(/ \| /, " "), flagId: f.id })}>
                          <Pencil aria-hidden className="h-4 w-4" strokeWidth={1.5} />
                          Fix
                        </Button>
                      ) : null}
                      <Button size="sm" variant="secondary" disabled={Boolean(busy)} onClick={() => void act({ type: "keep", flagId: f.id }, "keep")}>
                        {f.from === undefined ? "Checked" : "Keep as heard"}
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </div>

          <div className="flex flex-col gap-3 rounded-[16px] border border-fog bg-paper p-5">
            <h2 className="text-[20px] font-medium tracking-[-0.02em]">Speakers</h2>
            {t.speakers.map((s) => (
              <SpeakerRow key={`${s.n}-${s.role}-${s.name ?? ""}`} speaker={s} readOnly={readOnly} busy={Boolean(busy)} tone={tone(s.n)} onSave={(role, name) => void act({ type: "role", speaker: s.n, role, name }, "role")} />
            ))}
            {!readOnly ? (
              <div className="flex flex-wrap items-center gap-2 border-t border-fog pt-3 text-[13px] text-graphite">
                <span>Wrong language?</span>
                <Select aria-label="Language" className="!h-9 !w-auto !py-1 !text-[13px]" value={rerunLang} onChange={(e) => setRerunLang(e.target.value)}>
                  {LANGUAGES.filter((l) => l.code !== t.language).map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label}
                    </option>
                  ))}
                </Select>
                <Button size="sm" variant="secondary" disabled={Boolean(busy) || !hasAudio} onClick={() => void rerun(rerunLang)}>
                  Transcribe again
                </Button>
              </div>
            ) : null}
          </div>

          <div className="flex flex-col gap-3 rounded-[16px] border border-fog bg-paper p-5">
            <h2 className="text-[20px] font-medium tracking-[-0.02em]">Medicines heard</h2>
            {t.medicines.length === 0 ? <p className="text-[14px] text-graphite">No medicine names found.</p> : null}
            <ul className="flex flex-col gap-1 text-[14px]">
              {t.medicines.map((m, k) => (
                <li key={k}>
                  <button type="button" className="flex w-full items-baseline justify-between gap-3 rounded-[8px] px-2 py-1 text-left hover:bg-cream" onClick={() => play(Math.max(0, m.at - 0.3), m.at + 4)}>
                    <span>
                      <span className="font-medium">{m.heard}</span>
                      {m.heard.toLowerCase() !== m.name ? <span className="text-graphite"> ({m.name})</span> : null}
                      {m.dose ? <span className="text-graphite"> · {m.dose}</span> : null}
                    </span>
                    <span className="text-[12px] text-graphite tabular-nums">{clock(m.at)}</span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="text-[12px] text-graphite">Names on the app&apos;s list, or confirmed in RxNorm. This list is for checking the words, not a medication list.</p>
          </div>

          {t.live ? (
            <details className="rounded-[16px] border border-fog bg-paper p-5">
              <summary className="cursor-pointer text-[16px] font-medium">Live text while recording</summary>
              <p className="mt-3 text-[14px] leading-relaxed text-graphite">{t.live.text || "No words arrived live."}</p>
              <p className="mt-2 text-[12px] text-graphite">
                {t.live.finals} final results from Sully Streaming{t.live.firstFinalMs ? `, first after ${(t.live.firstFinalMs / 1000).toFixed(1)} s` : ""}. The transcript above comes from Sully Transcription of the whole recording.
              </p>
            </details>
          ) : null}

          {t.edits.length ? (
            <div className="flex flex-col gap-2 rounded-[16px] border border-fog bg-paper p-5">
              <h2 className="text-[16px] font-medium">Changes ({t.edits.length})</h2>
              <ul className="flex flex-col gap-1.5 text-[13px] text-graphite">
                {t.edits.map((e, k) => (
                  <li key={k}>
                    {e.time !== undefined ? <span className="tabular-nums">{clock(e.time)} </span> : null}
                    {e.kind === "word" ? (e.to.startsWith("Transcribed again") ? "Re-run" : "Words") : e.kind === "speaker" ? "Speaker" : "Role"}: <span className="line-through">{e.from}</span> → <span className="text-ink">{e.to}</span> ({e.by})
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {!readOnly ? (
            <div className="flex flex-wrap gap-2">
              {t.audio ? (
                <Button size="sm" variant="secondary" disabled={Boolean(busy)} onClick={() => window.confirm("Delete the kept recording? The transcript stays, but you cannot play or re-run it.") && void act({ type: "deleteAudio" }, "audio")}>
                  Delete the recording
                </Button>
              ) : null}
              <Button size="sm" variant="ghost" onClick={() => void remove()}>
                <Trash2 aria-hidden className="h-4 w-4" strokeWidth={1.5} />
                Delete transcript
              </Button>
            </div>
          ) : null}
        </aside>
      </section>

      <section className="mx-auto w-full max-w-[1280px] px-6 pb-12">
        <ApiCallsPanel calls={t.calls} />
      </section>
    </div>
  );
}

function SpeakerRow({ speaker, readOnly, busy, tone, onSave }: { speaker: Transcript["speakers"][number]; readOnly: boolean; busy: boolean; tone: string; onSave: (role: SpeakerRole, name?: string) => void }) {
  const [role, setRole] = useState<SpeakerRole>(speaker.role);
  const [name, setName] = useState(speaker.name ?? "");
  const changed = role !== speaker.role || name !== (speaker.name ?? "");
  return (
    <div className="flex flex-col gap-2 rounded-[12px] bg-cream/60 p-3">
      <div className="flex items-center justify-between gap-2 text-[13px]">
        <span className="flex items-center gap-2 font-medium">
          <span className={`h-3 w-3 rounded-full ${tone}`} />
          Speaker {speaker.n + 1}
        </span>
        <span className="text-graphite">
          {speaker.words} words{speaker.sure ? "" : " · check"}
        </span>
      </div>
      {readOnly ? (
        <p className="text-[14px]">{roleLabel(speaker, speaker.n)}</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Select aria-label={`Role of speaker ${speaker.n + 1}`} className="!h-9 !w-auto !py-1 !text-[14px]" value={role} onChange={(e) => setRole(e.target.value as SpeakerRole)}>
            {ROLES.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </Select>
          <Input aria-label={`Name of speaker ${speaker.n + 1}`} className="!h-9 !w-[140px] !py-1 !text-[14px]" placeholder="Name (optional)" value={name} onChange={(e) => setName(e.target.value)} />
          {changed ? (
            <Button size="sm" disabled={busy} onClick={() => onSave(role, name)}>
              Save
            </Button>
          ) : null}
        </div>
      )}
      <p className="text-[12px] text-graphite">{speaker.how}</p>
    </div>
  );
}
