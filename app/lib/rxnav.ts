/**
 * RxNorm spelling suggestions from RxNav (US National Library of Medicine; free, no key).
 *   GET https://rxnav.nlm.nih.gov/REST/spellingsuggestions.json?name=glipicide  ->  ["glipizide"]
 * Server only. Answers are cached in memory and in data/rxnav-cache.json, so each word is looked up once.
 * If RxNav cannot be reached, the check still flags the word, with suggestions from config/medicines.txt only.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./config";

const FILE = path.join(DATA_DIR, "rxnav-cache.json");
const holder = globalThis as unknown as { __rxnav?: Record<string, string[]> };

async function cache(): Promise<Record<string, string[]>> {
  if (holder.__rxnav) return holder.__rxnav;
  try {
    holder.__rxnav = JSON.parse(await fs.readFile(FILE, "utf8")) as Record<string, string[]>;
  } catch {
    holder.__rxnav = {};
  }
  return holder.__rxnav;
}

export async function rxnavSuggestions(query: string): Promise<string[] | null> {
  const q = query.toLowerCase();
  const c = await cache();
  if (c[q]) return c[q];
  try {
    const res = await fetch(`https://rxnav.nlm.nih.gov/REST/spellingsuggestions.json?name=${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(8000), cache: "no-store" });
    if (!res.ok) return null;
    const body = (await res.json()) as { suggestionGroup?: { suggestionList?: { suggestion?: string[] } | null } };
    const list = (body.suggestionGroup?.suggestionList?.suggestion ?? []).filter((s) => /^[a-z][a-z \-]+$/i.test(s)).map((s) => s.toLowerCase()).slice(0, 3);
    c[q] = list;
    await fs.mkdir(DATA_DIR, { recursive: true }).catch(() => undefined);
    await fs.writeFile(FILE, JSON.stringify(c, null, 1)).catch(() => undefined);
    return list;
  } catch {
    return null;
  }
}
