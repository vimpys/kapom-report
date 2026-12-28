/** the option names a type accepts — declare as `Record<KeyOf<X>, true>` and the compiler keeps the list complete */
export type KeyOf<T> = T extends unknown ? keyof T : never;
export type KnownOptions<T> = Readonly<Record<KeyOf<T>, true>>;

/** where an option people reach for in the wrong place really goes */
export type OptionHints = Readonly<Record<string, string>>;

/** a server prints the same report over and over: say each thing once */
const alreadyWarned = new Set<string>();

/** whether one name is the other with a single letter added, dropped, changed or swapped with its neighbour */
function isNearMiss(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || a.length < 3) return false;

  let start = 0;
  while (start < a.length && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < Math.min(a.length, b.length) - start && a.at(-1 - end) === b.at(-1 - end)) end += 1;
  const [left, right] = [a.slice(start, a.length - end), b.slice(start, b.length - end)];

  return Math.max(left.length, right.length) <= 1 || (left.length === 2 && left === [...right].reverse().join(''));
}

/**
 * Warns about options that nothing reads. TypeScript catches these in an object literal, but plain
 * JavaScript doesn't, and there a misspelt or misplaced option changed nothing without a word. A
 * warning rather than an error: rows of config often carry extra fields on purpose.
 */
export function warnUnknownOptions(where: string, options: unknown, known: Readonly<Record<string, true>>, hints: OptionHints = {}): void {
  if (typeof options !== 'object' || options === null) return;

  for (const [name, value] of Object.entries(options)) {
    if (value === undefined || Object.hasOwn(known, name)) continue;

    const similar = Object.keys(known).find((candidate) => isNearMiss(name.toLowerCase(), candidate.toLowerCase()));
    const advice = Object.hasOwn(hints, name) ? ` — ${hints[name]}` : similar ? ` — did you mean '${similar}'?` : '';
    const message = `kapom-report: '${name}' is not an option of ${where} and has no effect${advice}`;
    if (alreadyWarned.has(message)) continue;

    alreadyWarned.add(message);
    console.warn(message);
  }
}
