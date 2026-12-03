/**
 * Instagram usernames: up to 30 characters, letters, numbers, periods and
 * underscores. Matching is case-insensitive, so handles are stored lowercased.
 */
const HANDLE = /^[a-z0-9._]{1,30}$/;

export function normalizeHandle(input: string): string | null {
  const handle = input.trim().replace(/^@/, '').toLowerCase();
  return HANDLE.test(handle) ? handle : null;
}

// An @ that isn't part of a word or an email address ("hi@x.com" is not a tag).
const MENTION = /(?<![A-Za-z0-9._@])@([A-Za-z0-9._]{1,30})(?![A-Za-z0-9_])/g;

/** Distinct handles tagged in a comment, lowercased. Trailing periods (end of a sentence) are dropped. */
export function extractMentions(text: string): Set<string> {
  const found = new Set<string>();
  for (const match of text.matchAll(MENTION)) {
    const handle = normalizeHandle((match[1] ?? '').replace(/\.+$/, ''));
    if (handle) found.add(handle);
  }
  return found;
}

/** "@julia_k" → "j•••••••" for the slot-machine roll, so only the winner is ever shown in full. */
export function maskHandle(handle: string): string {
  return handle.slice(0, 1) + '•'.repeat(Math.max(handle.length - 1, 2));
}
