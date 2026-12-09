import { readFileSync } from "node:fs";
import { CHECK_RULES_FILE, MEDICINES_FILE } from "./config";

export type CheckRules = {
  lowConfidence: number;
  doseConfidence: number;
  missingSpeech: { aboveFloorDb: number; minSeconds: number; rerunShare: number };
  oneSpeakerMinSeconds: number;
  /** With an interpreter: the shortest pause at a full stop that splits a relayed line from the answer. */
  relayPauseSeconds: number;
  medicineSuffixes: string[];
  notMedicines: string[];
  spanishToEnglish: Array<[string, string]>;
  /** From config/medicines.txt */
  medicines: string[];
};

let cached: CheckRules | null = null;

/** Reads config/check-rules.json and config/medicines.txt once per server start. */
export function getRules(): CheckRules {
  if (cached) return cached;
  const rules = JSON.parse(readFileSync(CHECK_RULES_FILE, "utf8")) as Omit<CheckRules, "medicines">;
  const medicines = readFileSync(MEDICINES_FILE, "utf8")
    .split("\n")
    .map((l) => l.trim().toLowerCase())
    .filter((l) => l && !l.startsWith("#"));
  cached = { ...rules, medicines };
  return cached;
}
