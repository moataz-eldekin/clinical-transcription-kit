import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import { getSullyConfig } from "@/lib/config";
import { errorResponse } from "@/lib/http";
import { STREAM_PATH, streamToken, SullyError } from "@/lib/sully";

/**
 * POST /api/stream/token: a 5-minute Sully Streaming token for the browser (clinicians only).
 * The API key stays on the server. The browser also needs the account ID for the WebSocket URL,
 * as the Sully docs describe for browser clients.
 */
export async function POST() {
  const user = await requireApiUser("provider");
  if (user instanceof NextResponse) return user;
  const config = getSullyConfig();
  if (config.demo) return errorResponse({ title: "Demo mode", message: "Live recording needs SULLY_ACCOUNT_ID and SULLY_API_KEY in .env.local. In demo mode, open a sample's saved result instead." }, 400);
  try {
    const { token, call } = await streamToken();
    const ws = new URL(STREAM_PATH, config.baseUrl);
    ws.protocol = "wss:";
    return NextResponse.json({ token, accountId: config.accountId, url: ws.toString(), call });
  } catch (err) {
    if (err instanceof SullyError) return NextResponse.json({ error: err.appError, call: err.call }, { status: 502 });
    throw err;
  }
}
