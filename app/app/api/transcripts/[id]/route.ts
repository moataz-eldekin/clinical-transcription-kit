import { NextResponse } from "next/server";
import { requireTranscriptAccess } from "@/lib/auth";
import { applyAction, type Action } from "@/lib/edits";
import { errorResponse, readJsonBody } from "@/lib/http";
import { deleteAudioFile, deleteTranscript, updateTranscript } from "@/lib/store";

export async function GET(_request: Request, ctx: RouteContext<"/api/transcripts/[id]">) {
  const access = await requireTranscriptAccess((await ctx.params).id);
  if (access instanceof NextResponse) return access;
  return NextResponse.json({ transcript: access.transcript });
}

/**
 * PATCH /api/transcripts/<id>: one review action.
 *   {type:"fix", from, to, text, flagId?}     replace words (what Sully heard is kept for the audit trail)
 *   {type:"move", from, to, speaker, flagId?} give words to another speaker
 *   {type:"role", speaker, role, name?}       set a speaker's role and name
 *   {type:"keep", flagId}                     the words were right as heard
 *   {type:"reviewed"}                         every flag is settled
 *   {type:"deleteAudio"}                      remove the kept recording (the transcript stays)
 */
export async function PATCH(request: Request, ctx: RouteContext<"/api/transcripts/[id]">) {
  const { id } = await ctx.params;
  const access = await requireTranscriptAccess(id, true);
  if (access instanceof NextResponse) return access;
  const body = (await readJsonBody(request)) as (Action | { type: "deleteAudio" }) | null;
  if (!body || typeof body.type !== "string") return errorResponse({ title: "Bad request", message: "Send one action as JSON." });
  if (body.type === "deleteAudio") {
    if (access.transcript.audio) await deleteAudioFile(access.transcript.audio.file);
    const t = await updateTranscript(id, (d) => ({ ...d, audio: undefined }));
    return NextResponse.json({ transcript: t });
  }
  let failure: string | null = null;
  const t = await updateTranscript(id, (d) => {
    const next = applyAction(d, body, access.user.name);
    if ("error" in next) {
      failure = next.error;
      return d;
    }
    return next;
  });
  if (failure) return errorResponse({ title: "Not changed", message: failure });
  return NextResponse.json({ transcript: t });
}

export async function DELETE(_request: Request, ctx: RouteContext<"/api/transcripts/[id]">) {
  const { id } = await ctx.params;
  const access = await requireTranscriptAccess(id, true);
  if (access instanceof NextResponse) return access;
  await deleteTranscript(id);
  return new NextResponse(null, { status: 204 });
}
