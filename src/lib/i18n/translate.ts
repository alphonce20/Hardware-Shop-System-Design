import { sw, swPatterns } from "./sw";

export type Language = "en" | "sw";

// Translates English UI text, keeping surrounding whitespace. Unknown text is returned unchanged.
export function translateText(text: string, language: Language): string {
  if (language === "en") return text;
  const core = text.trim();
  if (!core) return text;
  let out = sw[core];
  if (out === undefined) {
    for (const [pattern, replacement] of swPatterns) {
      if (pattern.test(core)) {
        out = core.replace(pattern, replacement);
        break;
      }
    }
  }
  if (out === undefined) return text;
  const lead = text.slice(0, text.length - text.trimStart().length);
  const trail = text.slice(text.trimEnd().length);
  return lead + out + trail;
}
