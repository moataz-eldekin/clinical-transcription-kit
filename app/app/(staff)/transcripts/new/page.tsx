import { connection } from "next/server";
import { NewTranscript } from "@/components/transcript/NewTranscript";
import { PageHeading } from "@/components/ui/Card";
import { requirePageUser } from "@/lib/auth";
import { isDemoMode, MAX_RECORD_SECONDS } from "@/lib/config";
import { listSamples } from "@/lib/samples";

export default async function NewTranscriptPage() {
  await connection();
  await requirePageUser("provider");
  const samples = await listSamples();
  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-8 px-6 pt-10 pb-16">
      <PageHeading before="New" highlight="transcript">
        Pick a sample, upload a recording, or record here. Sully Transcription returns every word with its time and speaker; plain code finds what to check.
      </PageHeading>
      <NewTranscript samples={samples.map((s) => ({ slug: s.slug, title: s.title, language: s.language, trap: s.trap, hasAudio: s.hasAudio, hasTranscript: s.hasTranscript, seconds: s.seconds }))} demo={isDemoMode()} maxSeconds={MAX_RECORD_SECONDS} />
    </div>
  );
}
