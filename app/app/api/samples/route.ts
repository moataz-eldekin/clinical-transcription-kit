import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import { listSamples } from "@/lib/samples";

export async function GET() {
  const user = await requireApiUser();
  if (user instanceof NextResponse) return user;
  return NextResponse.json({ samples: await listSamples() });
}
