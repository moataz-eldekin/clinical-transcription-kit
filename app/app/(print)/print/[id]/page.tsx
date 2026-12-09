import { notFound } from "next/navigation";
import { connection } from "next/server";
import { ApiCallsPanel } from "@/components/transcript/ApiCallsPanel";
import { PrintBar } from "@/components/transcript/PrintBar";
import { canView, requirePageUser } from "@/lib/auth";
import { getClinic } from "@/lib/clinic";
import { toText } from "@/lib/export";
import { openFlags } from "@/lib/flags";
import { formatDate, formatSeconds } from "@/lib/format";
import { languageLabel } from "@/lib/languages";
import { roleLabel } from "@/lib/roles";
import { getTranscript } from "@/lib/store";
import { clock, turnsFromWords } from "@/lib/words";

/** The transcript, print-ready (Print, or Save as PDF in the print dialog). */
export default async function PrintPage({ params }: PageProps<"/print/[id]">) {
  await connection();
  const user = await requirePageUser();
  const { id } = await params;
  const t = await getTranscript(id);
  if (!t || !canView(user, t)) notFound();
  const clinic = getClinic();
  const turns = turnsFromWords(t.words).filter((x) => x.text);
  const open = openFlags(t.flags).length;

  return (
    <div className="mx-auto flex w-full max-w-[820px] flex-col gap-6 px-6 py-10 print:max-w-none print:px-0 print:py-0">
      <PrintBar text={toText(t)} approved backHref={`/transcripts/${t.id}`} />
      {!t.reviewed ? <p className="rounded-[16px] border border-ink p-4 text-[15px] font-medium">Not reviewed yet{open ? ` (${open} flag${open === 1 ? "" : "s"} open)` : ""}. Check it against the recording before anyone relies on it.</p> : null}
      <section className="flex flex-col gap-3">
        <div className="flex flex-col text-[13px] text-graphite">
          <span className="font-medium text-ink">{clinic.name}</span>
          {[clinic.address, clinic.phone ? `Phone ${clinic.phone}` : null].filter(Boolean).join(" · ")}
        </div>
        <h1 className="text-[28px] font-medium tracking-[-0.02em]">Transcript: {t.title}</h1>
        <dl className="grid grid-cols-[140px_1fr] gap-y-1 text-[14px]">
          <dt className="text-graphite">Recorded</dt>
          <dd>
            {formatDate(t.createdAt)}, {formatSeconds(t.seconds)}, {languageLabel(t.language)}
          </dd>
          <dt className="text-graphite">Speakers</dt>
          <dd>{t.speakers.map((s) => roleLabel(s, s.n)).join(", ")}</dd>
          <dt className="text-graphite">Transcribed by</dt>
          <dd>Sully Transcription, for {t.provider.name}</dd>
        </dl>
      </section>
      <section className="flex flex-col gap-3 border-t border-ink pt-5">
        {turns.map((x) => (
          <p key={x.id} className="grid grid-cols-[48px_120px_1fr] gap-3 text-[15px] leading-relaxed">
            <span className="text-[12px] text-graphite tabular-nums">{clock(x.start)}</span>
            <span className="font-medium">{roleLabel(t.speakers.find((s) => s.n === x.speaker), x.speaker)}</span>
            <span className="font-serif">{x.text}</span>
          </p>
        ))}
      </section>
      <section className="border-t border-fog pt-4 text-[13px] text-graphite">
        {t.reviewed
          ? `Reviewed against the recording by ${t.reviewed.by} on ${formatDate(t.reviewed.at)}: ${t.reviewed.flags} flag${t.reviewed.flags === 1 ? "" : "s"} checked, ${t.reviewed.edits} change${t.reviewed.edits === 1 ? "" : "s"} made.`
          : "Not reviewed. Transcribed by Sully; plain-code checks flagged what to listen to."}
      </section>
      <section className="print:break-before-page">
        <ApiCallsPanel calls={t.calls} />
      </section>
    </div>
  );
}
