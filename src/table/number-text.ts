/**
 * Digits with no letters among them: an amount, a percentage, a date, a phone number. Cut in two, each
 * half reads as a number of its own, which a word cut in two doesn't.
 */
const NUMBER = /^[^\p{L}\s]*\d[^\p{L}\s]*$/u;

const HAS_DIGIT = /\d/;
const HAS_SPACE = /\s/;

/** past this it is a list of numbers without spaces, which is fine to wrap */
const MAX_NUMBER_LENGTH = 30;

const isNumber = (word: string): boolean => word.length <= MAX_NUMBER_LENGTH && NUMBER.test(word);

/** the numbers in a text, as printed */
export function numbersIn(text: string): string[] {
  // most cells hold a single word or no digit at all
  if (!HAS_DIGIT.test(text)) return [];
  if (!HAS_SPACE.test(text)) return isNumber(text) ? [text] : [];

  return text.split(/\s+/).filter(isNumber);
}

/** '' when the text has no number in it */
export function longestNumber(text: string): string {
  return numbersIn(text).reduce((longest, word) => (word.length > longest.length ? word : longest), '');
}

/** the two halves of a number that wrapping cut in the middle, undefined when every number in the text is whole */
export function cutNumber(text: string, lines: readonly string[]): [string, string] | undefined {
  const numbers = numbersIn(text);
  for (const [index, line] of lines.entries()) {
    const before = lines[index - 1]?.trim().split(/\s+/).at(-1) ?? '';
    const after = line.trim().split(/\s+/)[0] ?? '';
    // two numbers a space apart wrap between them, which is fine — only a pair the text has in one piece was cut
    if (before !== '' && after !== '' && numbers.some((number) => number.includes(before + after))) return [before, after];
  }

  return undefined;
}
