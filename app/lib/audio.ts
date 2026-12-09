/**
 * Browser audio for Sully Streaming: 16 kHz, 16-bit, mono PCM ("linear16"), sent as base64 JSON
 * messages of 100 ms (3,200 bytes) each, as the Sully docs recommend (50 to 200 ms per message).
 */
export const SAMPLE_RATE = 16_000;
export const CHUNK_SAMPLES = 1_600; // 100 ms

/** Float samples at any rate -> 16 kHz Int16 (simple averaging downsampler). */
export function downsample(input: Float32Array, fromRate: number): Int16Array {
  const ratio = fromRate / SAMPLE_RATE;
  const length = Math.floor(input.length / ratio);
  const out = new Int16Array(length);
  for (let i = 0; i < length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let k = start; k < end; k++) sum += input[k];
    const v = Math.max(-1, Math.min(1, sum / Math.max(1, end - start)));
    out[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }
  return out;
}

export function toBase64(samples: Int16Array): string {
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** An AudioWorklet that hands each block of microphone samples to the page. */
export const TAP_WORKLET = `class Tap extends AudioWorkletProcessor {
  process(inputs) { const ch = inputs[0] && inputs[0][0]; if (ch) this.port.postMessage(ch.slice(0)); return true; }
}
registerProcessor("tap", Tap);`;

/** Decodes a recording and resamples it to 16 kHz mono floats (OfflineAudioContext does the resampling). */
export async function decodeTo16k(data: ArrayBuffer): Promise<{ pcm: Int16Array; buffer: AudioBuffer }> {
  const ctx = new AudioContext();
  const buffer = await ctx.decodeAudioData(data.slice(0));
  await ctx.close();
  const offline = new OfflineAudioContext(1, Math.ceil(buffer.duration * SAMPLE_RATE), SAMPLE_RATE);
  const src = offline.createBufferSource();
  src.buffer = buffer;
  src.connect(offline.destination);
  src.start();
  const rendered = await offline.startRendering();
  const f = rendered.getChannelData(0);
  const pcm = new Int16Array(f.length);
  for (let i = 0; i < f.length; i++) {
    const v = Math.max(-1, Math.min(1, f[i]));
    pcm[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }
  return { pcm, buffer };
}

/** Plain-language meaning of a Sully Streaming close code. */
export function closeMessage(code: number, reason: string): { title: string; message: string } | null {
  switch (code) {
    case 1000:
    case 1005:
      return null;
    case 4001:
      return { title: "Sully did not accept the stream", message: `Missing, expired or mismatched credentials, or an invalid setting (code 4001). ${reason}`.trim() };
    case 4002:
      return { title: "Out of Sully credits", message: "Add credits in the Sully dashboard, then dictate again (code 4002)." };
    case 4000:
      return { title: "Transcription service failed", message: "Sully's transcription service failed (code 4000). Wait a moment and dictate again." };
    case 1013:
      return { title: "Sully is busy", message: `Temporary service interruption (code 1013). ${reason}`.trim() };
    default:
      return { title: "The stream closed", message: `The connection closed with code ${code}. ${reason}`.trim() };
  }
}
