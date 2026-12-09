// Shared types used by the server and the browser.

export type Credential = "MD" | "DO" | "NP" | "PA" | "RN" | "Scribe" | "Other";

/** admin manages accounts; provider = a clinician or transcriptionist who makes and reviews transcripts. */
export type Role = "admin" | "provider";

export type ProviderProfile = {
  credentials: Credential;
  specialty: string;
  npi?: string;
};

/** A logged-in account as the app sees it (never includes the password hash). */
export type User = {
  id: string;
  role: Role;
  email: string;
  name: string;
  createdAt: string;
} & Partial<ProviderProfile>;

export type Provider = User & ProviderProfile & { role: "provider" };

/** What is saved in data/accounts.json. */
export type StoredAccount = User & { passwordHash: string };

/** A friendly error that is safe to show in the UI. */
export type AppError = {
  title: string;
  message: string;
  status?: number | null;
  code?: string;
  requestId?: string;
};

/** One request made to Sully, recorded for the developer panel. */
export type ApiCall = {
  id: string;
  label: string;
  method: string;
  path: string;
  requestHeaders: Record<string, string>;
  requestBody?: string; // truncated for display
  status: number | null;
  ok: boolean;
  latencyMs: number;
  requestId?: string;
  responsePreview?: string;
  error?: string;
  curl: string;
  demo: boolean;
  note?: string;
  /** What this call cost in US dollars, from the Sully price list. */
  cost?: number;
  /** Seconds of audio, for Streaming and Transcription. */
  audioSeconds?: number;
  at: string;
};

// ---------- Transcript ----------

/**
 * One word as Sully heard it. c = confidence 0-1, s = speaker number, lang = the language Sully tagged.
 * When the reviewer fixes a word, `w` is the fixed text and `o` keeps what Sully heard. An empty `w`
 * means the word was folded into the fix before it.
 */
export type Word = { w: string; c?: number; start?: number; end?: number; s?: number; lang?: string; o?: string };

/** A run of words by one speaker. from/to index into the transcript's words (to is exclusive). */
export type Turn = { id: string; speaker: number; start: number; end: number; from: number; to: number; text: string };

export type SpeakerRole = "Clinician" | "Patient" | "Family" | "Interpreter" | "Other";

/** One voice in the recording: Sully's speaker number, the role the app guessed, and why. */
export type Speaker = { n: number; role: SpeakerRole; name?: string; how: string; sure: boolean; words: number };

export type FlagKind = "missing_speech" | "one_speaker" | "speaker_switch" | "medicine" | "number" | "low_confidence";

/**
 * Something for the reviewer to check, found by plain code. from/to index into words (to exclusive).
 * suggestion: text to put in place of the flagged words. move: words to give to another speaker.
 */
export type Flag = {
  id: string;
  kind: FlagKind;
  at: number;
  until?: number;
  from?: number;
  to?: number;
  heard: string;
  message: string;
  suggestion?: string;
  move?: { from: number; to: number; speaker: number };
  /** For a whole-recording flag: try again with this language. */
  language?: string;
  resolved?: { how: "fixed" | "kept" | "moved" | "rerun"; by: string; at: string; text?: string };
};

/** One change the reviewer made, kept for the audit trail and the export. */
export type Edit = {
  at: string;
  by: string;
  kind: "word" | "speaker" | "role";
  from: string;
  to: string;
  /** Where in the recording (seconds). */
  time?: number;
};

/** What the browser heard live from Sully Streaming while recording (before the final transcript). */
export type LiveResult = { text: string; finals: number; seconds: number; firstFinalMs?: number };

/** A medicine the app found in the transcript, with the dose words after it. */
export type MedicineMention = { name: string; heard: string; dose?: string; at: number; from: number; to: number; known: boolean };

export type Transcript = {
  id: string;
  createdAt: string;
  updatedAt: string;
  demo: boolean;
  provider: Pick<Provider, "id" | "name" | "credentials" | "specialty">;
  title: string;
  /** The language code sent to Sully (en, es-419, es ...). */
  language: string;
  /** The people in the room agreed to the recording. Required. */
  consent: { by: string; at: string };
  /** sample = a sample recording, upload = a file, record = recorded here, saved = a sample's saved result ($0). */
  source: "sample" | "upload" | "record" | "saved";
  sourceName: string;
  sample?: string;
  /** Kept audio for playback: data/audio/<file>. Delete it any time; the transcript stays. */
  audio?: { file: string; mime: string; bytes: number };
  /** Seconds of audio Sully heard. */
  seconds: number;
  words: Word[];
  speakers: Speaker[];
  flags: Flag[];
  medicines: MedicineMention[];
  /** Loudness of the recording, one value per 100 ms (dBFS), measured in the browser. Used to find speech with no words. */
  envelope?: number[];
  live?: LiveResult;
  edits: Edit[];
  reviewed?: { by: string; at: string; flags: number; edits: number };
  calls: ApiCall[];
};
