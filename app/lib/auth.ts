/**
 * Who is logged in, and what they may do.
 *   admin:    manages clinician accounts, sees every transcript (read-only)
 *   provider: a clinician or transcriptionist: makes and reviews transcripts, and sees only their own
 */
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { readSessionToken, SESSION_COOKIE } from "./session";
import { getTranscript, getUser } from "./store";
import type { Role, Transcript, User } from "./types";

export async function getCurrentUser(): Promise<User | null> {
  const id = readSessionToken((await cookies()).get(SESSION_COOKIE)?.value);
  return id ? ((await getUser(id)) ?? null) : null;
}

/** For pages: redirect to /login (or home) unless the user has the role. */
export async function requirePageUser(role?: Role): Promise<User> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (role && user.role !== role) redirect("/");
  return user;
}

/** For API routes: returns the user, or a 401/403 response to send back. */
export async function requireApiUser(role?: Role): Promise<User | NextResponse> {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: { title: "Please log in", message: "Your session has ended. Log in again." } }, { status: 401 });
  }
  if (role && user.role !== role) {
    return NextResponse.json(
      { error: { title: "Not allowed", message: role === "admin" ? "Only the admin can do this." : "Only clinicians can make transcripts." } },
      { status: 403 },
    );
  }
  return user;
}

export function canView(user: User, d: Transcript): boolean {
  return user.role === "admin" || d.provider.id === user.id;
}

/**
 * Loads a transcript for an API route. Someone else's transcript is reported as not found.
 * With `write`, only the clinician who made it may continue (the admin is read-only).
 */
export async function requireTranscriptAccess(id: string, write = false): Promise<{ user: User; transcript: Transcript } | NextResponse> {
  const user = await requireApiUser();
  if (user instanceof NextResponse) return user;
  const transcript = await getTranscript(id);
  if (!transcript || !canView(user, transcript)) {
    return NextResponse.json({ error: { title: "Not found", message: "That transcript does not exist." } }, { status: 404 });
  }
  if (write && transcript.provider.id !== user.id) {
    return NextResponse.json({ error: { title: "Read only", message: "Only the clinician who made this transcript can change it." } }, { status: 403 });
  }
  return { user, transcript };
}
