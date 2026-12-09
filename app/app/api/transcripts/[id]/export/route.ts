import { NextResponse } from "next/server";
import { requireTranscriptAccess } from "@/lib/auth";
import { toJson, toText, toVtt } from "@/lib/export";

/** GET /api/transcripts/<id>/export?format=txt|vtt|json: a download of the transcript. */
export async function GET(request: Request, ctx: RouteContext<"/api/transcripts/[id]/export">) {
  const access = await requireTranscriptAccess((await ctx.params).id);
  if (access instanceof NextResponse) return access;
  const t = access.transcript;
  const format = new URL(request.url).searchParams.get("format") ?? "txt";
  const base = t.title.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "transcript";
  const [body, type, ext] =
    format === "vtt" ? [toVtt(t), "text/vtt", "vtt"] : format === "json" ? [toJson(t), "application/json", "json"] : [toText(t), "text/plain", "txt"];
  return new NextResponse(body, { headers: { "Content-Type": `${type}; charset=utf-8`, "Content-Disposition": `attachment; filename="${base}.${ext}"`, "Cache-Control": "private, no-store" } });
}
