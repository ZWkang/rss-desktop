export type NormalizedTagName = {
  name: string;
  normalizedName: string;
};

const UNICODE_WHITESPACE_PATTERN = /\s+/gu;

export function normalizeTagName(input: string): NormalizedTagName {
  const name = input.normalize('NFKC').trim().replace(UNICODE_WHITESPACE_PATTERN, ' ');
  if (name.length === 0) {
    throw new Error('Tag name must not be empty');
  }
  return {
    name,
    normalizedName: name.toLowerCase(),
  };
}
