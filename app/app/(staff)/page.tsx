import Link from "next/link";
import { connection } from "next/server";
import { ArrowRight, AudioLines, TriangleAlert } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { ButtonLink } from "@/components/ui/Button";
import { PageHeading } from "@/components/ui/Card";
import { requirePageUser } from "@/lib/auth";
import { openFlags } from "@/lib/flags";
import { formatDate, formatMoney, formatSeconds, STATUS_LABELS, totalCost, transcriptStatus } from "@/lib/format";
import { languageLabel } from "@/lib/languages";
import { listProviders, listTranscripts } from "@/lib/store";
import type { Transcript } from "@/lib/types";

export default async function HomePage() {
  await connection();
  const user = await requirePageUser();
  const isAdmin = user.role === "admin";
  const all = await listTranscripts();
  // Clinicians see only their own transcripts; the admin sees everyone's (read only).
  const list = isAdmin ? all : all.filter((d) => d.provider.id === user.id);
  const activeIds = new Set((await listProviders()).map((p) => p.id));

  return (
    <div className="flex flex-col">
      <section className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 px-6 pt-10 pb-12 md:flex-row md:items-end md:justify-between">
        <PageHeading before={isAdmin ? "All" : "Your"} highlight="transcripts">
          Upload or record a visit and get a transcript with speakers and word times. Plain-code checks point you to what to listen to: speech with no words, speaker changes mid-sentence, medicine names and doses, and words Sully was unsure of.
        </PageHeading>
        {isAdmin ? null : <ButtonLink href="/transcripts/new">New transcript</ButtonLink>}
      </section>

      <section className="bg-cream">
        <div className="mx-auto w-full max-w-[1200px] px-6 py-12">{list.length === 0 ? <EmptyState isAdmin={isAdmin} /> : <List items={list} activeIds={activeIds} />}</div>
      </section>
    </div>
  );
}

function List({ items, activeIds }: { items: Transcript[]; activeIds: Set<string> }) {
  return (
    <ul className="flex flex-col gap-3" aria-label="Transcripts">
      {items.map((d) => {
        const status = transcriptStatus(d);
        const open = openFlags(d.flags).length;
        return (
          <li key={d.id}>
            <Link href={`/transcripts/${d.id}`} className="group grid grid-cols-1 gap-3 rounded-[16px] border border-fog bg-paper p-5 hover:border-silver md:grid-cols-[1.4fr_1fr_1.6fr_auto] md:items-center md:gap-6 md:px-6">
              <div className="flex flex-col gap-1">
                <span className="text-[16px] font-medium">{d.title}</span>
                <span className="text-[14px] text-graphite">
                  {languageLabel(d.language)} · {formatSeconds(d.seconds)} · {formatDate(d.createdAt)}
                </span>
              </div>
              <div className="flex flex-col gap-1 text-[14px]">
                <span>{d.provider.name}</span>
                <span className="text-graphite">{activeIds.has(d.provider.id) ? d.provider.specialty : "Former clinician"}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={status === "reviewed" ? "fog" : "outline"}>{STATUS_LABELS[status]}</Badge>
                <Badge tone="outline">
                  {d.speakers.length} voice{d.speakers.length === 1 ? "" : "s"}
                </Badge>
                {open ? (
                  <Badge tone="sky">
                    <TriangleAlert aria-hidden className="h-3.5 w-3.5" strokeWidth={1.5} />
                    {open} to check
                  </Badge>
                ) : null}
                <Badge tone="outline">{formatMoney(totalCost(d))}</Badge>
                {d.demo ? <Badge>Demo</Badge> : null}
              </div>
              <ArrowRight aria-hidden className="hidden h-5 w-5 text-graphite transition group-hover:translate-x-0.5 md:block" strokeWidth={1.5} />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function EmptyState({ isAdmin }: { isAdmin: boolean }) {
  return (
    <div className="flex flex-col items-center gap-4 rounded-[16px] bg-paper px-6 py-16 text-center">
      <AudioLines aria-hidden className="h-8 w-8 text-graphite" strokeWidth={1.5} />
      <h2 className="text-[24px] font-medium tracking-[-0.02em]">No transcripts yet</h2>
      {isAdmin ? null : (
        <>
          <p className="max-w-md text-graphite">Record a visit in the browser, upload a recording, or open one of the eight sample recordings.</p>
          <ButtonLink href="/transcripts/new">Make your first transcript</ButtonLink>
        </>
      )}
    </div>
  );
}
