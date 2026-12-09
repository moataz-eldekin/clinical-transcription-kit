/**
 * Medicines in the transcript (plain code). Pure functions; the RxNorm lookup is in rxnav.ts.
 *
 *   known      a word on config/medicines.txt (or its Spanish form: metformina -> metformin)
 *   candidate  a word that looks like a medicine but is not on the list: a medicine ending (-pril,
 *              -gliflozin ...), or the words just before a dose ("Adam a gliflozin ten milligrams").
 *              Candidates are checked against RxNorm and flagged with the closest names.
 */
import { numberWordsToDigits, STOP_WORDS } from "./normalize";
import type { CheckRules } from "./rules";
import type { MedicineMention, Word } from "./types";

const UNIT = /^(mg|mgs|milligrams?|mcg|micrograms?|units?|ml|mls|milliliters?|millilitres?|grams?|g|puffs?|tablets?|capsules?|drops?|miligramos?|microgramos?|unidades|mililitros?)$/;
const NUMBER_WORD = /^(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|point|half|uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|veinte|treinta|cuarenta|cincuenta|cien|ciento|doscientos|quinientos|mil)$/;

export const bare = (w: string) => w.toLowerCase().replace(/[^a-záéíóúñü0-9.\-]/g, "").replace(/^[.\-]+|[.\-]+$/g, "");
const isNumber = (t: string) => /^\d+([.,]\d+)?$/.test(t) || NUMBER_WORD.test(t);

/** The English list name for a word, or undefined. Handles Spanish endings. */
export function knownName(token: string, rules: CheckRules): string | undefined {
  const t = token.normalize("NFD").replace(/[̀-ͯ]/g, "");
  if (t.length < 4) return undefined;
  const list = new Set(rules.medicines);
  if (list.has(t)) return t;
  for (const [es, en] of rules.spanishToEnglish) {
    if (t.endsWith(es)) {
      const guess = t.slice(0, t.length - es.length) + en;
      if (list.has(guess)) return guess;
    }
  }
  return undefined;
}

function looksLikeMedicine(token: string, rules: CheckRules): boolean {
  if (token.length < 6 || /\d/.test(token) || rules.notMedicines.includes(token)) return false;
  return rules.medicineSuffixes.some((s) => token.endsWith(s));
}

/** Is there a dose (number + unit) starting within `look` tokens after index i? Returns its end index. */
function doseAfter(tokens: string[], i: number, look = 5): { from: number; to: number } | undefined {
  for (let k = i; k < Math.min(tokens.length, i + look); k++) {
    if (!isNumber(tokens[k])) continue;
    let j = k;
    while (j < tokens.length && (isNumber(tokens[j]) || tokens[j] === "and")) j++;
    if (j < tokens.length && UNIT.test(tokens[j])) return { from: k, to: j + 1 };
    // "insulin glargine, 24 units" or "tamsulosin zero point four milligrams" handled above; a bare number is not a dose.
    return undefined;
  }
  return undefined;
}

/** suffix = a word with a medicine ending; dose = the words just before a dose. */
export type MedicineCandidate = { from: number; to: number; heard: string; queries: Array<{ q: string; from: number }>; at: number; source: "suffix" | "dose" };

export function findMedicines(words: Word[], rules: CheckRules): { mentions: MedicineMention[]; candidates: MedicineCandidate[] } {
  const tokens = words.map((w) => bare(w.w));
  const mentions: MedicineMention[] = [];
  const candidates: MedicineCandidate[] = [];
  const used = new Set<number>();
  const doseText = (i: number) => {
    if (knownName(tokens[i + 1] ?? "", rules)) return undefined; // the next word is a medicine too
    const d = doseAfter(tokens, i + 1);
    return d ? { text: words.slice(d.from, d.to).map((w) => w.w.replace(/[,.;]$/, "")).join(" "), to: d.to } : undefined;
  };

  // 1. Known medicines and medicine-looking words.
  tokens.forEach((t, i) => {
    if (!t) return;
    const name = knownName(t, rules);
    if (name) {
      const prev = mentions[mentions.length - 1];
      if (prev && prev.to === i && prev.known && !prev.dose) {
        // "insulin glargine": two list words in a row are one medicine.
        const dose = doseText(i);
        prev.name = `${prev.name} ${name}`;
        prev.heard = `${prev.heard} ${words[i].w.replace(/[,.;?]$/, "")}`;
        prev.dose = dose?.text;
        prev.to = dose?.to ?? i + 1;
        used.add(i);
        return;
      }
      const dose = doseText(i);
      mentions.push({ name, heard: words[i].w.replace(/[,.;?]$/, ""), dose: dose?.text, at: words[i].start ?? 0, from: i, to: dose?.to ?? i + 1, known: true });
      used.add(i);
    } else if (looksLikeMedicine(t, rules)) {
      candidates.push({ from: i, to: i + 1, heard: words[i].w.replace(/[,.;?]$/, ""), queries: [{ q: t, from: i }], at: words[i].start ?? 0, source: "suffix" });
      used.add(i);
    }
  });

  // 2. A dose with no medicine in front of it: the words before the number are probably a misheard name.
  tokens.forEach((t, i) => {
    if (!isNumber(t) || (i > 0 && isNumber(tokens[i - 1]))) return;
    const d = doseAfter(tokens, i, 1);
    if (!d) return;
    const window: number[] = [];
    for (let k = i - 1; k >= Math.max(0, i - 4); k--) {
      if (used.has(k)) return; // a medicine is right there
      if (/[.?!]$/.test(words[k].w)) break; // sentence boundary
      window.unshift(k);
    }
    // Keep the words after the last stop word ("the", "take", "at" ...): the name sits right before the dose.
    let start = window.length;
    while (start > 0 && !STOP_WORDS.has(tokens[window[start - 1]]) && !COMMON.has(tokens[window[start - 1]]) && !SPANISH.has(tokens[window[start - 1]]) && !isNumber(tokens[window[start - 1]])) start--;
    const picked = window.slice(start);
    if (!picked.length) return;
    const letters = picked.map((k) => tokens[k]).join("");
    if (letters.length < 6) return;
    const heard = picked.map((k) => words[k].w.replace(/[,.;]$/, "")).join(" ");
    // Longest first: "Adam a gliflozin" is tried as one word before "gliflozin" alone.
    const queries = picked
      .map((_, n) => ({ q: picked.slice(n).map((k) => tokens[k]).join(""), from: picked[n] }))
      .filter((x) => x.q.length >= 6);
    if (!queries.length) return;
    candidates.push({ from: picked[0], to: picked[picked.length - 1] + 1, heard, queries, at: words[picked[0]].start ?? 0, source: "dose" });
  });
  return { mentions, candidates };
}

/** Spanish words that sit before a dose and are not medicine names. */
const SPANISH = new Set(
  "el la los las un una unos unas de del al a en y o con sin por para que se le lo me mi su sus es son está están tomar toma tomando tomo agregar agregue vamos va voy dar dé darle subir bajar dosis pastilla pastillas tableta tabletas cada día días semana semanas mañana noche sí no ya más menos también solo".split(" "),
);

/** Common words that sit before a dose and are not medicine names. */
const COMMON = new Set(
  "take takes taking took start started starting keep stop stopped add added dose doses pill pills tablet tablets capsule capsules daily morning night bedtime once twice about weigh weighs weighed pounds kilos units supply give gave given gets get send sending prescribe prescribed refill refills vitamin supplement supplements extra another new old same usual blood pressure sugar glucose level levels number around maybe only just also still now then again up down every each one ones yes okay so its it's that's this these those here there today yesterday tomorrow week weeks month months year years day days hour hours minute minutes milligram milligrams increase decrease change switch drop lower higher raise raised cut".split(" "),
);

/** Edit distance, for local suggestions from the medicine list. */
export function distance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}

/** Up to 3 names from the list within about a third of the word's length. */
export function localSuggestions(query: string, rules: CheckRules): string[] {
  return rules.medicines
    .map((m) => ({ m, d: distance(query, m) }))
    .filter((x) => x.d <= Math.max(2, Math.round(x.m.length * 0.34)))
    .sort((a, b) => a.d - b.d)
    .slice(0, 3)
    .map((x) => x.m);
}

export { numberWordsToDigits };
