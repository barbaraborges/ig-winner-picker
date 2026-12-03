import { randomInt } from 'node:crypto';
import { extractMentions, maskHandle } from './handles.ts';
import type { IgComment } from './instagram.ts';
import type { DrawStats } from './store.ts';

export interface DrawRules {
  minMentions: number;
  /** Handles that can never win (your own account, staff…). */
  excludedHandles: Set<string>;
  /** The account that owns the post: tagging it doesn't count towards minMentions. */
  organiserHandle: string;
}

export interface QualifyResult {
  /** Unique commenters with at least one comment that meets the rules, in first-seen order. */
  handles: string[];
  stats: Pick<DrawStats, 'totalComments' | 'uniqueCommenters' | 'excluded' | 'notEnoughTags' | 'qualifying'>;
}

/**
 * One entry per person: several comments by the same handle count once, and
 * the handle qualifies if any of its comments tags enough other people.
 */
export function qualifyCommenters(comments: IgComment[], rules: DrawRules): QualifyResult {
  const best = new Map<string, number>();
  for (const comment of comments) {
    const mentions = extractMentions(comment.text);
    mentions.delete(comment.username);
    mentions.delete(rules.organiserHandle);
    best.set(comment.username, Math.max(best.get(comment.username) ?? 0, mentions.size));
  }

  const handles: string[] = [];
  let excluded = 0;
  let notEnoughTags = 0;
  for (const [handle, tagged] of best) {
    if (handle === rules.organiserHandle || rules.excludedHandles.has(handle)) excluded++;
    else if (tagged < rules.minMentions) notEnoughTags++;
    else handles.push(handle);
  }

  return {
    handles,
    stats: {
      totalComments: comments.length,
      uniqueCommenters: best.size,
      excluded,
      notEnoughTags,
      qualifying: handles.length,
    },
  };
}

export interface DrawResult {
  winner: string | null;
  alreadyDrawn: number;
  skippedUnregistered: number;
  /** Masked handles for the slot-machine roll. Only the winner is ever shown in full. */
  roll: string[];
}

export type RandomInt = (maxExclusive: number) => number;

/**
 * Shuffles the qualifying commenters (Fisher–Yates with a cryptographic RNG)
 * and walks the order: earlier winners are passed over, and so is anyone who
 * didn't register. The first registered commenter wins. Equivalent to picking
 * uniformly among registered, qualifying commenters.
 */
export function drawWinner(
  qualifying: string[],
  registered: Set<string>,
  previousWinners: Set<string>,
  random: RandomInt = randomInt,
): DrawResult {
  const order = [...qualifying];
  for (let i = order.length - 1; i > 0; i--) {
    const j = random(i + 1);
    [order[i], order[j]] = [order[j] as string, order[i] as string];
  }

  let winner: string | null = null;
  let alreadyDrawn = 0;
  let skippedUnregistered = 0;
  for (const handle of order) {
    if (previousWinners.has(handle)) {
      alreadyDrawn++;
      continue;
    }
    if (!registered.has(handle)) {
      skippedUnregistered++;
      continue;
    }
    winner = handle;
    break;
  }

  const ROLL_SIZE = 24;
  const roll = order.filter((h) => h !== winner).slice(0, ROLL_SIZE).map(maskHandle);
  // Keep the roll lively even with very few entries.
  while (roll.length > 0 && roll.length < 8) roll.push(...roll.slice(0, 8 - roll.length));

  return { winner, alreadyDrawn, skippedUnregistered, roll };
}
