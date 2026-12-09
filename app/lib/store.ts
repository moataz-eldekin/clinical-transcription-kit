/**
 * Tiny JSON file store under app/data/ (gitignored). No database to install.
 *
 *   data/accounts.json          the admin and provider logins (hashed passwords)
 *   data/transcripts/<id>.json  one file per transcript (words, speakers, flags, edits, API calls)
 *   data/audio/<id>.<ext>       the recording, kept for playback while you review. Delete it any time.
 *
 * Sully keeps nothing: the transcription job is deleted from Sully as soon as the words come back.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { DATA_DIR } from "./config";
import { hashPassword } from "./password";
import type { Provider, ProviderProfile, StoredAccount, Transcript, User } from "./types";

const TRANSCRIPTS_DIR = path.join(DATA_DIR, "transcripts");
const AUDIO_DIR = path.join(DATA_DIR, "audio");
const SAFE_ID = /^[a-zA-Z0-9-]+$/;

// One write lock shared by every route in this Node process, so parallel
// requests never overwrite each other's changes.
const globalLock = globalThis as unknown as { __transcriptLock?: Promise<unknown> };
function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = globalLock.__transcriptLock ?? Promise.resolve();
  const next = prev.then(fn, fn);
  globalLock.__transcriptLock = next.catch(() => undefined);
  return next;
}

async function readJson<T>(file: string): Promise<T | undefined> {
  try {
    return JSON.parse(await fs.readFile(file, "utf8")) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
}

async function writeJson(file: string, value: unknown): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomUUID()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(value, null, 2));
  await fs.rename(tmp, file);
}

// ---------- Accounts (admin + providers) ----------

const ACCOUNTS_FILE = path.join(DATA_DIR, "accounts.json");
const DEFAULT_PASSWORD = "change-me";

/** First run: one admin (from ADMIN_EMAIL / ADMIN_PASSWORD) and one demo provider. */
function seedAccounts(): StoredAccount[] {
  const now = new Date().toISOString();
  const adminEmail = (process.env.ADMIN_EMAIL ?? "").trim().toLowerCase() || "admin@example.com";
  const adminPassword = (process.env.ADMIN_PASSWORD ?? "").trim() || DEFAULT_PASSWORD;
  if (!process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD) {
    console.warn(`[auth] ADMIN_EMAIL or ADMIN_PASSWORD is not set. Created admin ${adminEmail} with the default password. Change it.`);
  }
  console.warn("[auth] Created demo clinician dr.hale@example.com with password change-me. Change or delete it in /admin.");
  return [
    { id: randomUUID(), role: "admin", email: adminEmail, name: "Admin", createdAt: now, passwordHash: hashPassword(adminPassword) },
    {
      id: randomUUID(),
      role: "provider",
      email: "dr.hale@example.com",
      name: "Maya Hale",
      credentials: "MD",
      specialty: "Family medicine",
      npi: "1234567893",
      createdAt: now,
      passwordHash: hashPassword(DEFAULT_PASSWORD),
    },
  ];
}

async function readAccounts(): Promise<StoredAccount[]> {
  const existing = await readJson<StoredAccount[]>(ACCOUNTS_FILE);
  if (existing) return existing;
  return withLock(async () => {
    const again = await readJson<StoredAccount[]>(ACCOUNTS_FILE);
    if (again) return again;
    const seeded = seedAccounts();
    await writeJson(ACCOUNTS_FILE, seeded);
    return seeded;
  });
}

function toUser({ passwordHash: _hash, ...user }: StoredAccount): User {
  void _hash;
  return user;
}

export async function findAccountByEmail(email: string): Promise<StoredAccount | undefined> {
  const e = email.trim().toLowerCase();
  return (await readAccounts()).find((a) => a.email === e);
}

export async function getUser(id: string): Promise<User | undefined> {
  const account = (await readAccounts()).find((a) => a.id === id);
  return account ? toUser(account) : undefined;
}

export async function listProviders(): Promise<Provider[]> {
  return (await readAccounts()).filter((a) => a.role === "provider").map((a) => toUser(a) as Provider);
}

export async function getProvider(id: string): Promise<Provider | undefined> {
  return (await listProviders()).find((p) => p.id === id);
}

export type ProviderInput = ProviderProfile & { name: string; email: string };

export async function createProvider(input: ProviderInput, password: string): Promise<Provider | { error: string }> {
  await readAccounts(); // make sure the seed exists first
  return withLock(async () => {
    const accounts = (await readJson<StoredAccount[]>(ACCOUNTS_FILE)) ?? [];
    if (accounts.some((a) => a.email === input.email)) return { error: "An account with that email already exists." };
    const account: StoredAccount = {
      ...input,
      id: randomUUID(),
      role: "provider",
      createdAt: new Date().toISOString(),
      passwordHash: hashPassword(password),
    };
    await writeJson(ACCOUNTS_FILE, [...accounts, account]);
    return toUser(account) as Provider;
  });
}

export async function updateProvider(id: string, input: ProviderInput): Promise<Provider | { error: string } | undefined> {
  return withLock(async () => {
    const accounts = (await readJson<StoredAccount[]>(ACCOUNTS_FILE)) ?? [];
    const index = accounts.findIndex((a) => a.id === id && a.role === "provider");
    if (index === -1) return undefined;
    if (accounts.some((a) => a.email === input.email && a.id !== id)) return { error: "An account with that email already exists." };
    accounts[index] = { ...accounts[index], ...input };
    await writeJson(ACCOUNTS_FILE, accounts);
    return toUser(accounts[index]) as Provider;
  });
}

export async function setPassword(id: string, password: string): Promise<boolean> {
  return withLock(async () => {
    const accounts = (await readJson<StoredAccount[]>(ACCOUNTS_FILE)) ?? [];
    const account = accounts.find((a) => a.id === id);
    if (!account) return false;
    account.passwordHash = hashPassword(password);
    await writeJson(ACCOUNTS_FILE, accounts);
    return true;
  });
}

/** Removes the clinician's login. Their transcripts stay and show as "former clinician". */
export async function deleteProvider(id: string): Promise<boolean> {
  return withLock(async () => {
    const accounts = (await readJson<StoredAccount[]>(ACCOUNTS_FILE)) ?? [];
    const remaining = accounts.filter((a) => !(a.id === id && a.role === "provider"));
    if (remaining.length === accounts.length) return false;
    await writeJson(ACCOUNTS_FILE, remaining);
    return true;
  });
}

// ---------- Transcripts ----------

function transcriptFile(id: string): string {
  if (!SAFE_ID.test(id)) throw new Error("Invalid transcript id");
  return path.join(TRANSCRIPTS_DIR, `${id}.json`);
}

export async function listTranscripts(): Promise<Transcript[]> {
  let files: string[] = [];
  try {
    files = await fs.readdir(TRANSCRIPTS_DIR);
  } catch {
    return [];
  }
  const all = await Promise.all(files.filter((f) => f.endsWith(".json")).map((f) => readJson<Transcript>(path.join(TRANSCRIPTS_DIR, f))));
  return all.filter((d): d is Transcript => Boolean(d)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getTranscript(id: string): Promise<Transcript | undefined> {
  if (!SAFE_ID.test(id)) return undefined;
  return readJson<Transcript>(transcriptFile(id));
}

export async function saveTranscript(d: Transcript): Promise<void> {
  await withLock(() => writeJson(transcriptFile(d.id), d));
}

/** Read-modify-write under the lock. Returns the updated transcript. */
export async function updateTranscript(id: string, change: (d: Transcript) => Transcript | void): Promise<Transcript> {
  return withLock(async () => {
    const d = await readJson<Transcript>(transcriptFile(id));
    if (!d) throw new Error("Transcript not found");
    const next = change(d) ?? d;
    next.updatedAt = new Date().toISOString();
    await writeJson(transcriptFile(id), next);
    return next;
  });
}

export async function deleteTranscript(id: string): Promise<void> {
  const d = await getTranscript(id);
  if (d?.audio) await deleteAudioFile(d.audio.file);
  await withLock(() => fs.rm(transcriptFile(id), { force: true }));
}

// ---------- Kept audio ----------

const SAFE_FILE = /^[a-zA-Z0-9-]+\.(wav|mp3|webm|ogg|m4a|mp4|flac|aac|opus)$/;

export function audioExtension(name: string, mime: string): string {
  const fromName = name.toLowerCase().match(/\.(wav|mp3|webm|ogg|m4a|mp4|flac|aac|opus)$/)?.[1];
  if (fromName) return fromName;
  if (mime.includes("wav")) return "wav";
  if (mime.includes("mpeg") || mime.includes("mp3")) return "mp3";
  if (mime.includes("ogg")) return "ogg";
  if (mime.includes("mp4") || mime.includes("m4a")) return "m4a";
  if (mime.includes("flac")) return "flac";
  return "webm";
}

export async function saveAudio(id: string, audio: Buffer, ext: string): Promise<string> {
  const file = `${id}.${ext}`;
  await fs.mkdir(AUDIO_DIR, { recursive: true });
  await fs.writeFile(path.join(AUDIO_DIR, file), audio);
  return file;
}

export async function readAudio(file: string): Promise<Buffer | undefined> {
  if (!SAFE_FILE.test(file)) return undefined;
  return fs.readFile(path.join(AUDIO_DIR, file)).catch(() => undefined);
}

export async function deleteAudioFile(file: string): Promise<void> {
  if (!SAFE_FILE.test(file)) return;
  await fs.rm(path.join(AUDIO_DIR, file), { force: true });
}
