import { notFound } from "next/navigation";
import { connection } from "next/server";
import { TranscriptView } from "@/components/transcript/TranscriptView";
import { canView, requirePageUser } from "@/lib/auth";
import { getTranscript } from "@/lib/store";

export default async function TranscriptPage({ params }: PageProps<"/transcripts/[id]">) {
  await connection();
  const user = await requirePageUser();
  const { id } = await params;
  const t = await getTranscript(id);
  // Another clinician's transcript looks exactly like a missing one.
  if (!t || !canView(user, t)) notFound();
  // The envelope is only for the server-side check; leave it out of the page.
  return <TranscriptView initial={{ ...t, envelope: undefined }} readOnly={t.provider.id !== user.id} />;
}
