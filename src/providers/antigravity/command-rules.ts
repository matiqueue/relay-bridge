/**
 * Antigravity's `command(regex:…)` rules as the CLI really evaluates them (1.5.19, confirmed with probe runs; the
 * documentation describes the same): the pattern is split on spaces, each part is an anchored regular expression
 * (`^(?:part)$`) for one word of the command, the parts match a prefix of the command's words, and backslash escapes
 * are not applied — `\s`, `\S` or `\b` make a rule that never matches. Use `.` and character classes instead (`[+]`,
 * `[$]`). A chain (`a && b`, `a | b`, `a; b`) is checked command by command.
 *
 * A pattern cannot say "this word anywhere among the arguments", so such rules are spelled out per position. Rules
 * here always start with the literal command name: a first word written as a pattern was not confirmed to match.
 */

/** How many argument positions an "anywhere" rule covers; a word placed later is out of its reach. */
export const ARGUMENT_POSITIONS = 12;

/** One rule from the patterns of consecutive words. */
export function wordsRule(...words: readonly string[]): string {
  for (const word of words) {
    if (word === "" || /\s/.test(word) || word.includes("\\")) {
      throw new Error(`"${word}" is not a word pattern the CLI can evaluate (no spaces, no backslashes)`);
    }
  }
  return `command(regex:${words.join(" ")})`;
}

/** `head` followed by `word` at any of the next `positions` argument positions. */
export function wordAnywhereAfter(
  head: readonly string[],
  word: string,
  positions: number = ARGUMENT_POSITIONS,
): string[] {
  return Array.from({ length: positions }, (_, skipped) =>
    wordsRule(...head, ...Array<string>(skipped).fill(".*"), word),
  );
}

/** One of several literal words, as a group. The words must not contain regex syntax. */
export function oneOf(words: readonly string[]): string {
  return `(${words.join("|")})`;
}
