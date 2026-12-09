/**
 * Builds everything the review screen shows from Sully's words: turns, speakers and roles, medicines,
 * and the flags. Shared by the create route, the re-run route and the eval. Server only (RxNav lookup).
 */
import { buildFlags, type CandidateResult } from "./flags";
import { findMedicines, localSuggestions } from "./medicines";
import { detectSpeakers } from "./roles";
import { getRules } from "./rules";
import { rxnavSuggestions } from "./rxnav";
import type { Flag, MedicineMention, Speaker, Turn, Word } from "./types";
import { turnsFromWords } from "./words";

export type Analysis = { turns: Turn[]; speakers: Speaker[]; medicines: MedicineMention[]; flags: Flag[] };

export async function analyze(words: Word[], opts: { envelope?: number[]; language: string; seconds: number; offline?: boolean }): Promise<Analysis> {
  const rules = getRules();
  const turns = turnsFromWords(words);
  const speakers = detectSpeakers(turns, words);
  const { mentions, candidates } = findMedicines(words, rules);
  const results: CandidateResult[] = await Promise.all(
    candidates.map(async (candidate) => {
      let rxnav = false;
      // Try the longest query first; keep the first one that gets suggestions.
      for (const { q, from } of candidate.queries) {
        const local = localSuggestions(q, rules);
        const remote = opts.offline ? null : await rxnavSuggestions(q);
        if (remote) rxnav = true;
        const all = [...new Set([...local, ...(remote ?? [])])];
        // RxNorm spells the heard word the same way: it is a real medicine, just not on our list.
        if (candidate.source === "suffix" && remote?.includes(q)) return { candidate, suggestions: [], rxnav, isReal: true, from };
        const suggestions = all.filter((x) => x !== q).slice(0, 3);
        if (suggestions.length) return { candidate, suggestions, rxnav, isReal: false, from };
      }
      return { candidate, suggestions: [], rxnav, isReal: false };
    }),
  );
  const medicines: MedicineMention[] = [
    ...mentions,
    ...results.filter((r) => r.isReal).map((r) => ({ name: r.candidate.queries[0].q, heard: r.candidate.heard, at: r.candidate.at, from: r.candidate.from, to: r.candidate.to, known: false })),
  ].sort((a, b) => a.at - b.at);
  const flags = buildFlags({ words, turns, speakers, envelope: opts.envelope, language: opts.language, seconds: opts.seconds, rules, medicines: results });
  return { turns, speakers, medicines, flags };
}
