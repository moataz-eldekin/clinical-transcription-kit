/**
 * Text normalization for the checks: lower case, number words to digits, units to one spelling.
 * "Twenty five milligrams" and "25mg" both become "25 mg". Pure functions (server and browser).
 */

const UNITS: Record<string, number> = {
  zero: 0, oh: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const SCALES: Record<string, number> = { hundred: 100, thousand: 1000 };

const UNIT_WORDS: Record<string, string> = {
  milligram: "mg", milligrams: "mg", mgs: "mg", mg: "mg",
  microgram: "mcg", micrograms: "mcg", mcg: "mcg", ug: "mcg",
  gram: "g", grams: "g", gm: "g", g: "g",
  kilogram: "kg", kilograms: "kg", kgs: "kg", kg: "kg",
  milliliter: "ml", milliliters: "ml", millilitre: "ml", millilitres: "ml", mls: "ml", ml: "ml", cc: "ml", ccs: "ml",
  liter: "l", liters: "l", litre: "l", litres: "l",
  centimeter: "cm", centimeters: "cm", centimetre: "cm", centimetres: "cm", cm: "cm",
  millimeter: "mm", millimeters: "mm", millimetre: "mm", millimetres: "mm", mm: "mm",
  percent: "%", "%": "%",
  unit: "units", units: "units",
};

const isNumWord = (w: string) => w in UNITS || w in TENS || w in SCALES;

/** Splits text into lower-case words, keeping decimals, "/" and "%" as their own tokens. */
export function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/(\d),(\d{3})/g, "$1$2")
    .replace(/(\d)([a-z%]+)/g, "$1 $2")
    .replace(/([a-z])(\d)/g, "$1 $2")
    .replace(/\//g, " / ")
    .replace(/%/g, " % ")
    .replace(/(\d)\.(?=\d)/g, "$1\u0000")
    .replace(/[^a-z0-9\u0000%/'\- ]+/g, " ")
    .replace(/\u0000/g, ".")
    .replace(/-/g, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^'+|'+$/g, ""))
    .filter(Boolean);
}

/** Turns runs of number words into digits: ["twenty","five"] -> ["25"], ["two","point","three"] -> ["2.3"]. */
export function numberWordsToDigits(ws: string[]): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < ws.length) {
    if (!isNumWord(ws[i]) || (ws[i] === "oh" && !(i > 0 && /^\d/.test(out[out.length - 1] ?? "")))) {
      out.push(ws[i]);
      i++;
      continue;
    }
    // Read one number.
    let total = 0;
    let current = 0;
    let j = i;
    let lastKind: "unit" | "tens" | "scale" | null = null;
    while (j < ws.length && (isNumWord(ws[j]) || (ws[j] === "and" && lastKind === "scale" && isNumWord(ws[j + 1] ?? "") && !(ws[j + 1] in SCALES)))) {
      const w = ws[j];
      if (w === "and") {
        j++;
        continue;
      }
      if (w in UNITS) {
        if (lastKind === "unit") break; // "two three" = two numbers
        current += UNITS[w];
        lastKind = "unit";
      } else if (w in TENS) {
        if (lastKind === "tens") break;
        if (lastKind === "unit" && current > 0 && current < 10 && total === 0) {
          // "one thirty eight" said for 138
          current = current * 100 + TENS[w];
        } else if (lastKind === "unit") break;
        else current += TENS[w];
        lastKind = "tens";
      } else {
        const scale = SCALES[w];
        if (scale === 100) current = (current || 1) * 100;
        else {
          total += (current || 1) * scale;
          current = 0;
        }
        lastKind = "scale";
      }
      j++;
    }
    let value = String(total + current);
    // Decimal part: "point two five"
    if (ws[j] === "point" && j + 1 < ws.length && ws[j + 1] in UNITS && UNITS[ws[j + 1]] < 10) {
      let dec = "";
      j++;
      while (j < ws.length && ws[j] in UNITS && UNITS[ws[j]] < 10) {
        dec += String(UNITS[ws[j]]);
        j++;
      }
      value = `${value}.${dec}`;
    }
    out.push(value);
    i = j;
  }
  // "2 . 3" never happens (decimals stay joined); "0.25" stays.
  return out;
}

/** Normalized words: digits for numbers, one spelling per unit. */
export function normWords(text: string): string[] {
  // "08:30" and "8:30" are the same time.
  const ws = numberWordsToDigits(words(text)).map((w) => UNIT_WORDS[w] ?? w.replace(/^0+(?=\d)/, ""));
  // "138 over 86" -> "138 / 86"
  return ws.map((w, i) => (w === "over" && /^\d/.test(ws[i - 1] ?? "") && /^\d/.test(ws[i + 1] ?? "") ? "/" : w));
}

export function normText(text: string): string {
  return normWords(text).join(" ");
}

/** A crude stem so "tears"/"tear" and "measured"/"measures" match. */
export function stem(w: string): string {
  if (/^\d/.test(w) || w.length <= 3) return w;
  return w.replace(/(ies)$/, "y").replace(/(ing|ed|es|s)$/, "");
}

export const STOP_WORDS = new Set(
  "a an the and or but of to in on at for with by from as is are was were be been being this that these those it its there here which who whom whose what when where how than then so such into onto over under about after before during per via also very has have had do does did will would shall should can could may might must he she they we you i his her their our your him them us me my".split(" "),
);

/** Words worth comparing: no stop words, stemmed. */
export function contentWords(text: string): string[] {
  return normWords(text).filter((w) => !STOP_WORDS.has(w)).map(stem);
}
