import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import { sampleAudio } from "@/lib/samples";

/** GET /api/samples/<slug>/audio: the sample recording (synthetic voices), for the player. */
export async function GET(_request: Request, ctx: RouteContext<"/api/samples/[slug]/audio">) {
  const user = await requireApiUser();
  if (user instanceof NextResponse) return user;
  const audio = await sampleAudio((await ctx.params).slug);
  if (!audio) return NextResponse.json({ error: { title: "Not found", message: "No recording for that sample." } }, { status: 404 });
  return new NextResponse(new Uint8Array(audio), { headers: { "Content-Type": "audio/mpeg", "Cache-Control": "private, max-age=3600" } });
}
