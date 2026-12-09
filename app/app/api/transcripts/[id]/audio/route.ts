import { NextResponse } from "next/server";
import { requireTranscriptAccess } from "@/lib/auth";
import { sampleAudio } from "@/lib/samples";
import { readAudio } from "@/lib/store";

/**
 * GET /api/transcripts/<id>/audio: the recording, for the review player. Supports Range requests so the
 * player can jump to any word. Samples play their shipped file; uploads play the kept copy.
 */
export async function GET(request: Request, ctx: RouteContext<"/api/transcripts/[id]/audio">) {
  const access = await requireTranscriptAccess((await ctx.params).id);
  if (access instanceof NextResponse) return access;
  const t = access.transcript;
  const buf = t.audio ? await readAudio(t.audio.file) : t.sample ? await sampleAudio(t.sample) : undefined;
  if (!buf) return NextResponse.json({ error: { title: "No audio", message: "The recording was deleted. The transcript is still here." } }, { status: 404 });
  const type = t.audio ? t.audio.mime.split(";")[0] || "audio/wav" : "audio/mpeg";
  const range = request.headers.get("range")?.match(/bytes=(\d*)-(\d*)/);
  if (range) {
    const start = range[1] ? Number(range[1]) : Math.max(0, buf.length - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(buf.length - 1, Number(range[2])) : buf.length - 1;
    if (start >= buf.length || start > end) return new NextResponse(null, { status: 416, headers: { "Content-Range": `bytes */${buf.length}` } });
    return new NextResponse(new Uint8Array(buf.subarray(start, end + 1)), {
      status: 206,
      headers: { "Content-Type": type, "Accept-Ranges": "bytes", "Content-Range": `bytes ${start}-${end}/${buf.length}`, "Content-Length": String(end - start + 1), "Cache-Control": "private, no-store" },
    });
  }
  return new NextResponse(new Uint8Array(buf), { headers: { "Content-Type": type, "Accept-Ranges": "bytes", "Content-Length": String(buf.length), "Cache-Control": "private, no-store" } });
}
