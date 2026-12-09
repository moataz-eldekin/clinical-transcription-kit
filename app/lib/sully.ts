/**
 * Sully API client for clinical transcription:
 *   POST /v2/audio/transcriptions + GET + DELETE   Transcription of the recording (words, times, speakers, confidence)
 *   POST /v1/audio/transcriptions/stream/token     a short-lived token so the browser can use Streaming
 *
 * - Server only. API keys never reach the browser.
 * - Plain fetch, so each request maps 1:1 to the curl in the Sully docs.
 * - No automatic retries: every transcription is billable.
 * - Every call is recorded as an ApiCall (redacted headers, truncated body, status, latency,
 *   request ID, cost, curl) for the API calls panel.
 */
import { randomUUID } from "node:crypto";
import { getSullyConfig } from "./config";
import { describeSullyError } from "./errors";
import type { ApiCall, AppError } from "./types";

export const TRANSCRIPTIONS_PATH = "/v2/audio/transcriptions";
export const TOKEN_PATH = "/v1/audio/transcriptions/stream/token";
export const STREAM_PATH = "/v1/audio/transcriptions/stream";

/** Thrown for any failed Sully request. Carries a UI-safe message and the recorded call. */
export class SullyError extends Error {
  appError: AppError;
  call: ApiCall;
  constructor(appError: AppError, call: ApiCall) {
    super(appError.message);
    this.appError = appError;
    this.call = call;
  }
}

const TIMEOUT_MS = 120_000;
const BODY_PREVIEW_LIMIT = 4_000;
const RESPONSE_PREVIEW_LIMIT = 4_000;

/** POST /v1/audio/transcriptions/stream/token: a 5-minute token so the browser can stream (free). */
export async function streamToken(): Promise<{ token: string; call: ApiCall }> {
  const body = { expiresIn: 300 };
  const { res, call, started } = await open(TOKEN_PATH, body, "Streaming token for the browser");
  const parsed = safeJson(await res.text()) as { data?: { token?: string } } | undefined;
  const token = parsed?.data?.token;
  // Never record the token itself.
  const done = finish(call, started, res, { preview: JSON.stringify({ data: { token: "[redacted]" } }, null, 2) });
  if (!token) throw new SullyError({ title: "Unexpected response", message: "Sully returned no streaming token.", status: res.status, requestId: done.requestId }, { ...done, ok: false });
  return { token, call: done };
}

type TranscriptionResult = {
  id: string;
  status: "pending" | "processing" | "completed" | "failed";
  result?: { channels?: Array<{ transcript?: string; confidence?: number; words?: Array<{ word: string; punctuated_word?: string; start?: number; end?: number; confidence?: number; speaker?: number; language?: string }> }> };
  error?: { message?: string };
};

/**
 * Transcription of a recording: create, poll until done, then delete the job from Sully.
 * Sully labels each word with a speaker number (0, 1, ...); the app guesses each speaker's role.
 */
export async function transcribeUpload(audio: Buffer, fileName: string, mime: string, language: string, waitMs: number): Promise<{ result: TranscriptionResult; calls: ApiCall[] }> {
  const config = requireKeys("Transcription");
  const calls: ApiCall[] = [];
  const started = Date.now();
  const form = new FormData();
  form.append("audio", new Blob([new Uint8Array(audio)], { type: mime || "application/octet-stream" }), fileName || "recording.wav");
  form.append("language", language);
  form.append("dictation", "false");
  const createCall = baseCall("POST", TRANSCRIPTIONS_PATH, `Transcribe ${fileName}`, `multipart/form-data: audio=@${fileName} (${(audio.length / 1024 / 1024).toFixed(1)} MB), language=${language}, dictation=false`, [
    `curl "$SULLY_API_BASE_URL${TRANSCRIPTIONS_PATH}"`,
    `  --header "X-Account-Id: $SULLY_ACCOUNT_ID"`,
    `  --header "X-Api-Key: $SULLY_API_KEY"`,
    `  --form "audio=@${fileName}"`,
    `  --form "language=${language}"`,
    `  --form "dictation=false"`,
  ].join(" \\\n"));
  delete createCall.requestHeaders["Content-Type"];
  let res: Response;
  try {
    res = await fetch(`${config.baseUrl}${TRANSCRIPTIONS_PATH}`, { method: "POST", headers: authHeaders(config), body: form, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new SullyError(describeSullyError({ status: null, message }), { ...createCall, latencyMs: Date.now() - started, error: message });
  }
  const created = await readOrThrow<{ data?: { id?: string } }>(res, createCall, started);
  calls.push(created.call);
  const id = created.body.data?.id;
  if (!id) throw new SullyError({ title: "Unexpected response", message: "Transcription returned no job id." }, { ...created.call, ok: false });

  // Poll every 2 seconds. The GET calls are free; only the final one is kept in the panel.
  const deadline = Date.now() + waitMs;
  let polls = 0;
  for (;;) {
    await new Promise((r) => setTimeout(r, 2000));
    polls++;
    const pollStarted = Date.now();
    const pollCall = baseCall("GET", `${TRANSCRIPTIONS_PATH}/${id}`, `Transcription result (after ${polls} check${polls === 1 ? "" : "s"})`, undefined, [
      `curl "$SULLY_API_BASE_URL${TRANSCRIPTIONS_PATH}/${id}"`,
      `  --header "X-Account-Id: $SULLY_ACCOUNT_ID"`,
      `  --header "X-Api-Key: $SULLY_API_KEY"`,
    ].join(" \\\n"));
    delete pollCall.requestHeaders["Content-Type"];
    let r: Response;
    try {
      r = await fetch(`${config.baseUrl}${TRANSCRIPTIONS_PATH}/${id}`, { headers: authHeaders(config), signal: AbortSignal.timeout(30_000), cache: "no-store" });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new SullyError(describeSullyError({ status: null, message }), { ...pollCall, latencyMs: Date.now() - pollStarted, error: message });
    }
    const got = await readOrThrow<{ data?: TranscriptionResult }>(r, pollCall, pollStarted);
    const data = got.body.data;
    if (data?.status === "completed" || data?.status === "failed") {
      calls.push(got.call);
      // Remove the stored job from Sully once the text is saved here.
      const delStarted = Date.now();
      const delCall = baseCall("DELETE", `${TRANSCRIPTIONS_PATH}/${id}`, "Delete the transcription from Sully", undefined, `curl --request DELETE "$SULLY_API_BASE_URL${TRANSCRIPTIONS_PATH}/${id}" \\\n  --header "X-Account-Id: $SULLY_ACCOUNT_ID" \\\n  --header "X-Api-Key: $SULLY_API_KEY"`);
      delete delCall.requestHeaders["Content-Type"];
      const d = await fetch(`${config.baseUrl}${TRANSCRIPTIONS_PATH}/${id}`, { method: "DELETE", headers: authHeaders(config), cache: "no-store" }).catch(() => null);
      calls.push({ ...delCall, status: d?.status ?? null, ok: Boolean(d?.ok), latencyMs: Date.now() - delStarted });
      if (data.status === "failed") throw new SullyError({ title: "Transcription failed", message: data.error?.message ?? "Sully could not transcribe this recording." }, { ...got.call, ok: false });
      return { result: data, calls };
    }
    if (Date.now() > deadline) throw new SullyError({ title: "Still transcribing", message: `Sully is still working on job ${id}. Try a shorter recording.` }, got.call);
  }
}

// ---------- Request plumbing ----------

type Usage = { prompt_tokens?: number; completion_tokens?: number };
export function maskAccount(accountId: string): string {
  return accountId ? `${"*".repeat(Math.max(0, accountId.length - 4))}${accountId.slice(-4)}` : "(not set)";
}

function baseCall(method: string, path: string, label: string, requestBody: string | undefined, curl: string): ApiCall {
  return {
    id: randomUUID(),
    label,
    method,
    path,
    requestHeaders: { "X-Account-Id": maskAccount(getSullyConfig().accountId), "X-Api-Key": "[redacted]", "Content-Type": "application/json" },
    requestBody: requestBody ? truncate(requestBody, BODY_PREVIEW_LIMIT) : undefined,
    curl,
    demo: false,
    status: null,
    ok: false,
    latencyMs: 0,
    at: new Date().toISOString(),
  };
}

function requireKeys(what: string) {
  const config = getSullyConfig();
  if (config.demo || !config.accountId) {
    const appError: AppError = config.demo
      ? { title: "Needs your Sully keys", message: `${what} needs SULLY_ACCOUNT_ID and SULLY_API_KEY in .env.local. Demo mode uses the saved sample results.` }
      : { title: "Missing account ID", message: "SULLY_API_KEY is set but SULLY_ACCOUNT_ID is empty. Add it to .env.local and restart." };
    throw new SullyError(appError, { ...baseCall("POST", "", what, undefined, ""), error: appError.message });
  }
  return config;
}

function authHeaders(config: { accountId: string; apiKey: string }): Record<string, string> {
  return { "X-Account-Id": config.accountId, "X-Api-Key": config.apiKey };
}

async function readOrThrow<T>(res: Response, call: ApiCall, started: number): Promise<{ body: T; call: ApiCall }> {
  const text = await res.text();
  const parsed = safeJson(text);
  const requestId = res.headers.get("x-request-id") ?? undefined;
  const done: ApiCall = { ...call, status: res.status, ok: res.ok, latencyMs: Date.now() - started, requestId, responsePreview: truncate(parsed ? JSON.stringify(parsed, null, 2) : text, RESPONSE_PREVIEW_LIMIT) };
  if (!res.ok) {
    const { code, message } = readErrorBody(parsed, text);
    throw new SullyError(describeSullyError({ status: res.status, code, message, requestId }), { ...done, error: message ?? `HTTP ${res.status}` });
  }
  return { body: (parsed ?? {}) as T, call: done };
}

async function open(path: string, body: object, label: string): Promise<{ res: Response; call: ApiCall; started: number }> {
  const config = requireKeys(label);
  const started = Date.now();
  const call = baseCall("POST", path, label, JSON.stringify(body, null, 2), toCurl(path, body));

  let res: Response;
  try {
    res = await fetch(`${config.baseUrl}${path}`, {
      method: "POST",
      headers: { ...authHeaders(config), "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new SullyError(describeSullyError({ status: null, message }), { ...call, latencyMs: Date.now() - started, error: message });
  }

  if (!res.ok) {
    const text = await res.text();
    const parsed = safeJson(text);
    const { code, message } = readErrorBody(parsed, text);
    const requestId = res.headers.get("x-request-id") ?? undefined;
    const failed: ApiCall = {
      ...call,
      status: res.status,
      latencyMs: Date.now() - started,
      requestId,
      responsePreview: truncate(parsed ? JSON.stringify(parsed, null, 2) : text, RESPONSE_PREVIEW_LIMIT),
      error: message ?? `HTTP ${res.status}`,
    };
    throw new SullyError(describeSullyError({ status: res.status, code, message, requestId }), failed);
  }
  return { res, call, started };
}

function finish(call: ApiCall, started: number, res: Response, extra: { preview?: string; usage?: Usage }): ApiCall {
  return {
    ...call,
    status: res.status,
    ok: res.ok,
    latencyMs: Date.now() - started,
    requestId: res.headers.get("x-request-id") ?? undefined,
    responsePreview: extra.preview ? truncate(extra.preview, RESPONSE_PREVIEW_LIMIT) : undefined,
  };
}

/** OpenAI-style error body: {error:{code,message}}, with fallbacks. */
function readErrorBody(parsed: unknown, text: string): { code?: string; message?: string } {
  if (!isRecord(parsed)) return { message: text ? truncate(text, 300) : undefined };
  const err = parsed.error;
  if (isRecord(err)) return { code: str(err.code) ?? str(err.type), message: str(err.message) };
  return { code: str(parsed.code), message: str(parsed.message) ?? (typeof err === "string" ? err : undefined) };
}

/** A curl command a developer can paste into a terminal (env vars, never the real key). */
function toCurl(path: string, body: unknown): string {
  return [
    `curl "$SULLY_API_BASE_URL${path}"`,
    `  --header "X-Account-Id: $SULLY_ACCOUNT_ID"`,
    `  --header "X-Api-Key: $SULLY_API_KEY"`,
    `  --header "Content-Type: application/json"`,
    `  --data @- <<'JSON'`,
  ].join(" \\\n") + `\n${JSON.stringify(body, null, 2)}\nJSON`;
}

function safeJson(text: string): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v ? v : undefined;
}

function truncate(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max)}\n... (${s.length - max} more characters)` : s;
}

/** A demo-mode ApiCall: the request is built but never sent. */
export function demoCall(label: string, body: unknown, response: unknown, path = TRANSCRIPTIONS_PATH): ApiCall {
  return {
    id: randomUUID(),
    label,
    method: "POST",
    path,
    requestHeaders: { "X-Account-Id": "(not set)", "X-Api-Key": "[redacted]", "Content-Type": "application/json" },
    requestBody: truncate(JSON.stringify(body, null, 2), BODY_PREVIEW_LIMIT),
    curl: toCurl(path, body),
    demo: true,
    status: 200,
    ok: true,
    latencyMs: 0,
    requestId: `demo_${randomUUID().slice(0, 8)}`,
    responsePreview: truncate(JSON.stringify(response, null, 2), RESPONSE_PREVIEW_LIMIT),
    note: "Demo mode: this request was not sent. The response is simulated.",
    at: new Date().toISOString(),
  };
}
