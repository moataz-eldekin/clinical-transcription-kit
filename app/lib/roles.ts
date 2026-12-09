/**
 * Who is who (plain code, no model). Sully numbers the voices (0, 1, 2 ...); this guesses each one's role
 * from what they say. The reviewer can change any role or add a name.
 *
 *   Clinician    asks most of the questions and gives the plan ("I'd like to", "let's", "milligrams once a day")
 *   Interpreter  relays in the third person ("she says", "he asks") or speaks two languages
 *   Family       talks about the patient ("mom", "my mother", "she fell")
 *   Patient      the rest: speaks in the first person about symptoms
 */
import type { Speaker, SpeakerRole, Turn, Word } from "./types";

const CLINICIAN = [
  /\?/g,
  /¿/g,
  /\bwhat brings you\b/g,
  /\bhow (are|have|has|did|do|is|was) (you|things|he|she|the)\b/g,
  /\b(any|do you have) (headaches?|fever|pain|questions|allergies|chest pain|shortness)\b/g,
  /\b(i'?d like to|i'?ll (start|order|send|put|also|see|add)|let'?s|we'?ll (repeat|work|keep|see)|i want to)\b/g,
  /\b(your (blood pressure|a1c|weight|test|temperature|first|last)|you weigh)\b/g,
  /\b(once|twice|three times) a day\b/g,
  /\b(see you|i'?ll see you|come back|follow up)\b/g,
  /\b(on a scale of|tell me about|let me look)\b/g,
  /\b(this is \w+, one of the|i'?m dr\.?|i'?m doctor)\b/g,
  /\b(vamos a|quiero verla|quiero verlo|¿cómo ha|le voy a)\b/g,
  /\b(call us|let me (look|listen|check|see|examine)|the dose is|(he|she) weighs|fever free|if (he|she|you)'?s? (is |are )?not better|that'?s (a|an) \w+ infection|the (right|left) \w+ is)\b/g,
];
const INTERPRETER = [/\b(she|he) (says|said|asks|asked|wants to know|is asking)\b/g, /\b(she|he) (says|asks)\b/g, /\b(dice que|pregunta)\b/g];
const FAMILY = [/\b(mom|mum|dad|my (mother|father|mom|dad|wife|husband|son|daughter|grandmother|grandfather))\b/g, /\bi'?m (her|his) (daughter|son|wife|husband|caregiver)\b/g, /\bwe found (her|him)\b/g];
const PATIENT = [
  /\b(do we need|can (he|she|i) (go|take|eat|have)|will (the|it|this) |am i|is it (a|an)|i knew it|my (son|daughter|kid|baby|child))\b/g,/\b(i feel|i have|i've been|i take|i need|my (pain|stomach|chest|ankles|sugar|pills|medicines?))\b/g, /\b(tengo|me duele|me sale)\b/g];

function count(text: string, cues: RegExp[]): number {
  const t = text.toLowerCase();
  return cues.reduce((n, re) => n + (t.match(re)?.length ?? 0), 0);
}

/** Up to k of the phrases that matched, quoted, for the "why" line. Question marks are not phrases. */
function examples(text: string, cues: RegExp[], k = 2): string {
  const t = text.toLowerCase();
  const found = new Set<string>();
  for (const re of cues) for (const m of t.match(re) ?? []) if (/\w/.test(m)) found.add(m.trim());
  const list = [...found].slice(0, k);
  return list.length ? ` (${list.map((x) => `"${x}"`).join(", ")})` : "";
}

export function detectSpeakers(turns: Turn[], words: Word[]): Speaker[] {
  const nums = [...new Set(turns.map((t) => t.speaker))].sort((a, b) => a - b);
  if (!nums.length) return [];
  const info = nums.map((n) => {
    const own = turns.filter((t) => t.speaker === n);
    const text = own.map((t) => t.text).join(" ");
    const wc = own.reduce((k, t) => k + (t.to - t.from), 0) || 1;
    const langs = new Set(words.filter((w) => (w.s ?? 0) === n && w.lang).map((w) => w.lang));
    return {
      n,
      text,
      words: wc,
      clinician: (count(text, CLINICIAN) - count(text, PATIENT)) / Math.sqrt(wc),
      interpreter: count(text, INTERPRETER),
      family: count(text, FAMILY),
      patient: count(text, PATIENT),
      questions: (text.match(/\?/g) ?? []).length,
      langs: langs.size,
    };
  });
  if (nums.length === 1) {
    return [{ n: nums[0], role: "Clinician", how: "Sully heard one voice only. If more than one person spoke, see the flag above the transcript.", sure: false, words: info[0].words }];
  }
  const out = new Map<number, Speaker>();
  const left = [...info];
  const take = (pick: (typeof info)[number], role: SpeakerRole, how: string, sure: boolean) => {
    out.set(pick.n, { n: pick.n, role, how, sure, words: pick.words });
    left.splice(left.indexOf(pick), 1);
  };

  // Clinician: the most clinician cues per word.
  const byClin = [...left].sort((a, b) => b.clinician - a.clinician);
  const [c1, c2] = byClin;
  take(c1, "Clinician", `Asked ${c1.questions} question${c1.questions === 1 ? "" : "s"} and talked like the clinician${examples(c1.text, CLINICIAN.slice(2))}.`, c1.clinician - c2.clinician > 0.15);

  if (left.length >= 2) {
    // A third voice: an interpreter relays ("she says"), a family member talks about the patient.
    const interp = [...left].sort((a, b) => b.interpreter - a.interpreter)[0];
    if (interp.interpreter >= 2) take(interp, "Interpreter", `Relays in the third person ${interp.interpreter} times${examples(interp.text, INTERPRETER)}.`, interp.interpreter >= 3);
  }
  if (left.length >= 2) {
    const fam = [...left].sort((a, b) => b.family - b.patient - (a.family - a.patient))[0];
    if (fam.family >= 1) take(fam, "Family", `Talks about the patient rather than about themself${examples(fam.text, FAMILY)}.`, fam.family >= 2);
  }
  // The patient: the voice with the most words left.
  if (left.length) {
    const pat = [...left].sort((a, b) => b.words - a.words)[0];
    take(pat, "Patient", `Answers the questions in the first person${examples(pat.text, PATIENT)}.`, true);
  }
  for (const rest of [...left]) take(rest, "Other", "A voice the app could not place. Set the role if you know it.", false);
  return nums.map((n) => out.get(n)!);
}

export function roleLabel(s: Speaker | undefined, n: number): string {
  if (!s) return `Speaker ${n + 1}`;
  return s.name ? `${s.role} (${s.name})` : s.role;
}
