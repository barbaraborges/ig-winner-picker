import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { drawWinner, qualifyCommenters } from '../src/draw.ts';
import type { IgComment } from '../src/instagram.ts';

const c = (username: string, text: string): IgComment => ({ id: username + text, username, text, timestamp: '', isReply: false });
const rules = { minMentions: 2, excludedHandles: new Set(['staff']), organiserHandle: 'belongi' };

describe('qualifyCommenters', () => {
  it('counts each person once and keeps their best comment', () => {
    const result = qualifyCommenters(
      [
        c('anna', 'love it'),
        c('anna', '@bob @carl'),
        c('bob', '@anna'),
        c('dana', '@dana @belongi @eve'), // self and organiser tags don't count: 1 real tag
        c('staff', '@a @b'),
        c('belongi', '@a @b'),
      ],
      rules,
    );
    assert.deepEqual(result.handles, ['anna']);
    assert.deepEqual(result.stats, {
      totalComments: 6,
      uniqueCommenters: 5,
      excluded: 2,
      notEnoughTags: 2,
      qualifying: 1,
    });
  });

  it('accepts everyone when minMentions is 0', () => {
    const result = qualifyCommenters([c('anna', 'hi'), c('bob', 'yo')], { ...rules, minMentions: 0 });
    assert.deepEqual(result.handles, ['anna', 'bob']);
  });
});

describe('drawWinner', () => {
  it('passes over unregistered commenters and earlier winners', () => {
    const order = ['anna', 'bob', 'carl', 'dana'];
    // random() always returns the top index, so the shuffle leaves the order unchanged.
    const keepOrder = (max: number) => max - 1;
    const result = drawWinner(order, new Set(['bob', 'carl', 'dana']), new Set(['bob']), keepOrder);
    assert.equal(result.winner, 'carl');
    assert.equal(result.skippedUnregistered, 1);
    assert.equal(result.alreadyDrawn, 1);
  });

  it('returns no winner when nobody registered', () => {
    const result = drawWinner(['anna', 'bob'], new Set(), new Set());
    assert.equal(result.winner, null);
    assert.equal(result.skippedUnregistered, 2);
  });

  it('never shows a real handle in the roll', () => {
    const qualifying = Array.from({ length: 40 }, (_, i) => `person${i}`);
    const result = drawWinner(qualifying, new Set(qualifying), new Set());
    assert.ok(result.roll.length > 0 && result.roll.length <= 24);
    for (const item of result.roll) {
      assert.match(item, /^p•+$/);
    }
  });

  it('pads the roll when there are few entries', () => {
    const result = drawWinner(['anna', 'bob'], new Set(['anna', 'bob']), new Set());
    assert.equal(result.roll.length, 8);
  });

  it('is uniform across registered commenters', () => {
    const qualifying = ['a', 'b', 'c', 'x', 'y', 'z'];
    const registered = new Set(['a', 'b', 'c']);
    const counts: Record<string, number> = { a: 0, b: 0, c: 0 };
    const runs = 9000;
    for (let i = 0; i < runs; i++) {
      const w = drawWinner(qualifying, registered, new Set()).winner as string;
      counts[w] = (counts[w] ?? 0) + 1;
    }
    for (const handle of ['a', 'b', 'c']) {
      const share = (counts[handle] ?? 0) / runs;
      assert.ok(Math.abs(share - 1 / 3) < 0.03, `${handle} won ${share}`);
    }
  });
});
