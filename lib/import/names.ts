// Smart import: which names in a sales file mean the same item. Pure code (tests in import.test.ts).

/** The name tidied for showing: no double spaces, no spaces at the ends. */
export const tidyName = (name: string) => name.replace(/\s+/g, " ").trim();

/**
 * Two names with the same key are the same item. Ignores capital letters, spaces, hyphens and other punctuation, and a
 * plural "s": "Parle-G Biscuits", "parle g  biscuit" and "Parle G Biscuit" share one key. A decimal point inside a number
 * is kept, so "1.5L" and "15L" stay different, and pack sizes are part of the name.
 */
export function matchKey(name: string): string {
  return name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{M}\p{N}.]+/gu, " ")
    .replace(/(?<!\p{N})\.|\.(?!\p{N})/gu, " ")
    .split(" ")
    .filter(Boolean)
    .map((word) => (word.length > 3 && /^\p{L}+$/u.test(word) && /[^s]s$/.test(word) ? word.slice(0, -1) : word))
    .join("");
}

export interface NameGroup { key: string; name: string; variants: string[] }

/** Groups spellings of one item. The group is shown under its most used spelling (the first seen when they tie). */
export function groupNames(names: string[]): NameGroup[] {
  const groups = new Map<string, Map<string, number>>();
  for (const raw of names) {
    const name = tidyName(raw);
    const key = matchKey(name);
    if (!key) continue;
    const spellings = groups.get(key) ?? new Map<string, number>();
    spellings.set(name, (spellings.get(name) ?? 0) + 1);
    groups.set(key, spellings);
  }
  return [...groups].map(([key, spellings]) => {
    const variants = [...spellings.keys()];
    const name = variants.reduce((best, v) => (spellings.get(v)! > spellings.get(best)! ? v : best), variants[0]);
    return { key, name, variants };
  });
}
