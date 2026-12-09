/**
 * The languages the app offers. The code is sent to Sully as `language`.
 * Found in our tests (December 2026):
 *   es      Spanish words and English words both come through (good for interpreter visits), but a
 *           visit spoken only in Spanish came back as one voice.
 *   es-419  Spanish (Latin America): the Spanish-only visit came back with both voices.
 *   en      English only: Spanish speech in the same recording was dropped without a gap marker.
 */
export const LANGUAGES: Array<{ code: string; label: string; hint?: string }> = [
  { code: "en", label: "English" },
  { code: "es-419", label: "Spanish" },
  { code: "es", label: "English and Spanish", hint: "For interpreter visits: both languages are kept." },
  { code: "fr", label: "French" },
  { code: "de", label: "German" },
  { code: "pt-BR", label: "Portuguese (Brazil)" },
  { code: "zh", label: "Chinese (Mandarin)" },
  { code: "hi", label: "Hindi" },
  { code: "vi", label: "Vietnamese" },
  { code: "ko", label: "Korean" },
  { code: "ru", label: "Russian" },
  { code: "it", label: "Italian" },
];

export function languageLabel(code: string): string {
  return LANGUAGES.find((l) => l.code === code)?.label ?? code;
}

export function isLanguage(code: unknown): code is string {
  return typeof code === "string" && LANGUAGES.some((l) => l.code === code);
}
