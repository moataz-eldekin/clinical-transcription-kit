/**
 * Recording a Sully Streaming session as an ApiCall for the panel. The browser streams straight to
 * Sully (with a short-lived token), so the server only sees what the browser reports afterwards.
 */
import { randomUUID } from "node:crypto";
import { getSullyConfig, PRICES } from "./config";
import { maskAccount, STREAM_PATH } from "./sully";
import type { ApiCall } from "./types";

export type StreamSession = {
  connectedMs?: number;
  closeCode?: number;
  wordBoost?: string[];
  messages?: number;
  partials?: number;
  firstFinalMs?: number;
};

export function streamCost(seconds: number): number {
  return (seconds / 3600) * PRICES.streamingPerHour;
}

export type StreamFinal = { text: string; words: Array<{ w: string; start?: number; end?: number; c?: number }> };

export function streamCall(label: string, seconds: number, segments: StreamFinal[], session: StreamSession & { language?: string }, demo: boolean): ApiCall {
  const params = { sample_rate: 16000, encoding: "linear16", language: session.language ?? "en", word_boost: session.wordBoost ?? [] };
  const example = segments.find((s) => s.words?.length) ?? segments[0];
  return {
    id: randomUUID(),
    label,
    method: "WS",
    path: STREAM_PATH,
    requestHeaders: { account_id: demo ? "(not set)" : maskAccount(getSullyConfig().accountId), api_token: "[short-lived token from /stream/token]" },
    requestBody: JSON.stringify({ query: params, send: '{"audio": "<base64 of 100 ms of 16 kHz 16-bit mono PCM>"} every 100 ms, then 2 s of silence' }, null, 2),
    status: demo ? 200 : 101,
    ok: true,
    latencyMs: session.connectedMs ?? Math.round(seconds * 1000),
    responsePreview: JSON.stringify(
      {
        finals: segments.length,
        partials: session.partials ?? null,
        first_final_after_ms: session.firstFinalMs ?? null,
        close_code: session.closeCode ?? null,
        example_final: example ? { type: "transcript", is_final: true, text: example.text, words: example.words.slice(0, 3).map((w) => ({ word: w.w, start: w.start, end: w.end, confidence: w.c })) } : null,
      },
      null,
      2,
    ),
    curl: [
      "// Node 22+ or the browser. Get a token on your server first (POST /v1/audio/transcriptions/stream/token).",
      `const url = new URL("wss://api.sully.ai${STREAM_PATH}");`,
      'url.searchParams.set("account_id", ACCOUNT_ID);',
      'url.searchParams.set("api_token", token);',
      'url.searchParams.set("sample_rate", "16000");',
      'url.searchParams.set("encoding", "linear16");',
      `url.searchParams.set("language", "${params.language}");`,
      "const ws = new WebSocket(url);",
      'ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.type === "status" && m.status === "connected") startSendingAudio(); if (m.type === "transcript" && m.is_final) console.log(m.text); };',
      'function startSendingAudio() { /* every 100 ms: ws.send(JSON.stringify({ audio: base64Of3200Bytes })) */ }',
    ].join("\n"),
    demo,
    note: demo ? "Demo mode: not sent." : `Streamed from the browser for the live text. ${seconds.toFixed(1)} s of audio at $${PRICES.streamingPerHour} per hour.`,
    cost: demo ? 0 : streamCost(seconds),
    audioSeconds: seconds,
    at: new Date().toISOString(),
  };
}
