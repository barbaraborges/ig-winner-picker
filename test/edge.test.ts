/**
 * Edge cases: empty and tiny draws, redraws, odd comments, Instagram
 * misbehaving, token refresh, deletion, theme and config validation, and the
 * small building blocks (rate limiter, crypto, escaping).
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { loadConfig } from '../src/config.ts';
import { decrypt, encrypt, safeEqual } from '../src/crypto.ts';
import { drawWinner, qualifyCommenters } from '../src/draw.ts';
import { extractMentions, maskHandle } from '../src/handles.ts';
import { jsonForScript } from '../src/html.ts';
import { InstagramClient, type IgComment } from '../src/instagram.ts';
import { RateLimiter } from '../src/rate-limit.ts';
import { ACCOUNT, AFTER, DELETE, DURING, fakeInstagram, signIn, startApp, testCampaign, testEnv } from './helpers.ts';

const POST_URL = 'https://www.instagram.com/p/ABC123/';
const keepOrder = (max: number) => max - 1; // Fisher–Yates leaves the order as it is
const c = (username: string, text: string): IgComment => ({ id: username + text, username, text, timestamp: '', isReply: false });
const rules = { minMentions: 2, excludedHandles: new Set<string>(), organiserHandle: 'organiser' };

describe('draws at the edges', () => {
  it('draws nobody from a post with no comments, and the stage says so', async () => {
    const ig = fakeInstagram({ comments: { m1: [] } });
    const app = await startApp({ fetch: ig.fetch });
    try {
      const draw = await app.giveaway.draw(app.campaign, POST_URL, AFTER);
      assert.equal(draw.winnerHandle, null);
      assert.deepEqual(draw.roll, []);
      assert.equal(draw.stats.totalComments, 0);
      const cookie = await signIn(app.base);
      const stage = await (await fetch(`${app.base}/admin/stage/${draw.id}`, { headers: { cookie } })).text();
      assert.match(stage, /No eligible entries yet/);
      assert.match(stage, /"winner":null/);
    } finally {
      await app.close();
    }
  });

  it('with one qualifying person, they win and the roll is empty (nobody else to flash past)', () => {
    const result = drawWinner(['solo'], new Set(['solo']), new Set());
    assert.equal(result.winner, 'solo');
    assert.deepEqual(result.roll, []);
  });

  it('never puts the winner in the roll, even when it is padded', () => {
    const result = drawWinner(['anna', 'bob'], new Set(['anna', 'bob']), new Set(), keepOrder);
    assert.equal(result.winner, 'anna');
    assert.equal(result.roll.length, 8);
    assert.ok(result.roll.every((m) => m === maskHandle('bob')));
  });

  it('draws nobody once every registered person has already won', () => {
    const result = drawWinner(['anna', 'bob', 'carl'], new Set(['anna', 'bob']), new Set(['anna', 'bob']));
    assert.equal(result.winner, null);
    assert.equal(result.alreadyDrawn, 2);
    assert.equal(result.skippedUnregistered, 1);
  });

  it('keeps passing over every earlier real winner across several redraws', async () => {
    const people = ['anna', 'bob', 'carl'];
    const ig = fakeInstagram({ comments: { m1: people.map((u) => ({ username: u, text: '@x @y' })) } });
    const app = await startApp({ fetch: ig.fetch });
    try {
      for (const p of people) app.store.addEntry(app.campaign.id, p, null, DURING);
      const winners = [];
      for (let i = 0; i < 4; i++) winners.push((await app.giveaway.draw(app.campaign, POST_URL, AFTER)).winnerHandle);
      assert.equal(winners[3], null);
      assert.deepEqual(winners.slice(0, 3).sort(), people);
    } finally {
      await app.close();
    }
  });

  it('doesn’t let practice draws use anyone up', async () => {
    const ig = fakeInstagram({ comments: { m1: [{ username: 'anna', text: '@x @y' }] } });
    const app = await startApp({ fetch: ig.fetch });
    try {
      app.store.addEntry(app.campaign.id, 'anna', null, DURING);
      for (let i = 0; i < 3; i++) assert.equal((await app.giveaway.draw(app.campaign, POST_URL, DURING)).winnerHandle, 'anna');
      assert.equal(app.store.previousWinners(app.campaign.id).size, 0);
    } finally {
      await app.close();
    }
  });

  it('counts a draw as real from the exact moment entries close', async () => {
    const ig = fakeInstagram({ comments: { m1: [] } });
    const app = await startApp({ fetch: ig.fetch });
    try {
      const atClose = await app.giveaway.draw(app.campaign, POST_URL, app.campaign.entriesCloseAt);
      assert.equal(atClose.practice, false);
      const justBefore = await app.giveaway.draw(app.campaign, POST_URL, new Date(app.campaign.entriesCloseAt.getTime() - 1));
      assert.equal(justBefore.practice, true);
    } finally {
      await app.close();
    }
  });

  it('matches excluded handles and the organiser whatever their case', async () => {
    const ig = fakeInstagram({
      username: 'Organiser',
      comments: {
        m1: [
          { username: 'STAFF', text: '@a @b' },
          { username: 'Organiser', text: '@a @b' },
          { username: 'anna', text: '@ORGANISER @bob' }, // tagging the organiser doesn't count
          { username: 'carl', text: '@Dana @eve' },
        ],
      },
    });
    const app = await startApp({ fetch: ig.fetch, campaign: { excludedHandles: ['staff'] } });
    try {
      app.store.addEntry(app.campaign.id, 'carl', null, DURING);
      const check = await app.giveaway.checkPost(app.campaign, POST_URL);
      assert.equal(check.stats.excluded, 2);
      assert.equal(check.stats.notEnoughTags, 1);
      assert.equal(check.stats.qualifying, 1);
      assert.equal(check.registeredQualifying, 1);
    } finally {
      await app.close();
    }
  });
});

describe('reading tags in comments', () => {
  it('counts the same friend once, whatever the case', () => {
    assert.deepEqual([...extractMentions('@Bob @BOB @bob')], ['bob']);
  });

  it('ignores tags inside words and emails', () => {
    assert.deepEqual([...extractMentions('mail x@bob.com or hi@anna')], []);
  });

  it('ignores tags longer than Instagram allows', () => {
    assert.deepEqual([...extractMentions('@' + 'a'.repeat(31))], []);
    assert.deepEqual([...extractMentions('@' + 'a'.repeat(30))], ['a'.repeat(30)]);
  });

  it('reads tags next to punctuation, emoji and line breaks', () => {
    assert.deepEqual([...extractMentions('(@anna) 🌷@bob\n@carl… "@dana"')].sort(), ['anna', 'bob', 'carl', 'dana']);
    assert.deepEqual([...extractMentions('@anna... @bob.')], ['anna', 'bob']);
  });

  it('copes with empty, huge and hostile comment text', () => {
    assert.deepEqual([...extractMentions('')], []);
    const huge = '@a '.repeat(50_000);
    const started = Date.now();
    assert.deepEqual([...extractMentions(huge)], ['a']);
    assert.ok(Date.now() - started < 1000, 'no catastrophic backtracking');
    const evil = '@' + 'a.'.repeat(5000) + '!';
    const t = Date.now();
    extractMentions(evil);
    assert.ok(Date.now() - t < 1000, 'no catastrophic backtracking on dots');
  });

  it('qualifies someone whose best comment is a reply when replies count', () => {
    const result = qualifyCommenters([c('anna', 'hi'), { ...c('anna', '@x @y'), isReply: true }], rules);
    assert.deepEqual(result.handles, ['anna']);
  });
});

describe('Instagram misbehaving', () => {
  const client = (fetchImpl: typeof fetch, token: string | undefined = 'SECRET-TOKEN') =>
    new InstagramClient({ getToken: () => token, userId: 'me', apiVersion: 'v23.0', fetch: fetchImpl });

  it('reports a network failure plainly, without the token', async () => {
    const down: typeof fetch = async (input) => {
      throw new TypeError(`fetch failed for ${String(input)}`);
    };
    await assert.rejects(client(down).getAccount(), (err: Error) => {
      assert.match(err.message, /Could not reach Instagram/);
      assert.doesNotMatch(err.message, /SECRET-TOKEN/);
      return true;
    });
  });

  it('reports a non-JSON answer (an HTML error page) without the token', async () => {
    const html: typeof fetch = async () => new Response('<html>502 Bad Gateway</html>', { status: 502 });
    await assert.rejects(client(html).getAccount(), (err: Error) => {
      assert.match(err.message, /HTTP 502/);
      assert.doesNotMatch(err.message, /SECRET-TOKEN|<html>/);
      return true;
    });
  });

  it('refuses to call Instagram at all without a token', async () => {
    const ig = fakeInstagram({});
    await assert.rejects(client(ig.fetch, '').getAccount(), /No Instagram access token/);
    assert.equal(ig.calls.length, 0);
  });

  it('skips comments with no username, and treats missing text as empty', async () => {
    const odd: typeof fetch = async () =>
      new Response(JSON.stringify({ data: [{ id: '1', text: 'no name' }, { id: '2', username: '', text: 'x' }, { id: '3', username: 'Anna' }, 'junk', null] }));
    const comments = await client(odd).listComments('m1', false);
    assert.deepEqual(comments.map((x) => [x.username, x.text]), [['anna', '']]);
  });

  it('stops following comment pages that never end', async () => {
    let calls = 0;
    const endless: typeof fetch = async (input) => {
      calls++;
      return new Response(JSON.stringify({ data: [], paging: { next: String(input) } }));
    };
    await assert.rejects(client(endless).listComments('m1', false), /too many pages/);
    assert.equal(calls, 2000);
  });

  it('gives up looking for a post after 40 pages of other posts', async () => {
    let calls = 0;
    const many: typeof fetch = async (input) => {
      calls++;
      return new Response(JSON.stringify({ data: [{ id: `m${calls}`, shortcode: `OTHER${calls}` }], paging: { next: String(input) } }));
    };
    await assert.rejects(client(many).findMediaByUrl(POST_URL, ACCOUNT), /No post with that URL/);
    assert.equal(calls, 40);
  });

  it('shows an Instagram failure on the dashboard instead of crashing', async () => {
    const down: typeof fetch = async () => {
      throw new TypeError('fetch failed');
    };
    const app = await startApp({ fetch: down });
    try {
      const cookie = await signIn(app.base);
      const res = await fetch(`${app.base}/admin/campaigns/spring/draw`, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'content-type': 'application/x-www-form-urlencoded', origin: app.base, cookie },
        body: new URLSearchParams({ postUrl: POST_URL }),
      });
      assert.equal(res.status, 502);
      assert.match(await res.text(), /Could not reach Instagram/);
      assert.equal(app.store.listDraws(app.campaign.id).length, 0);
    } finally {
      await app.close();
    }
  });
});

describe('token refresh', () => {
  const refreshing = (answer: unknown): typeof fetch => async (input) => {
    const url = new URL(String(input));
    if (url.pathname === '/refresh_access_token') return new Response(JSON.stringify(answer));
    return new Response(JSON.stringify({ error: { message: 'unexpected' } }), { status: 400 });
  };

  it('stores the new token encrypted and uses it from then on', async () => {
    const app = await startApp({ fetch: refreshing({ access_token: 'NEW-TOKEN-VALUE', expires_in: 5_184_000 }) });
    try {
      await app.giveaway.refreshToken();
      assert.equal(app.giveaway.accessToken(), 'NEW-TOKEN-VALUE');
      assert.equal(app.giveaway.tokenStatus().source, 'refreshed');
      const raw = JSON.stringify(app.store.db.prepare('SELECT * FROM settings').all());
      assert.doesNotMatch(raw, /NEW-TOKEN-VALUE/);
    } finally {
      await app.close();
    }
  });

  it('keeps the old token when Instagram answers without a new one', async () => {
    for (const answer of [{}, { access_token: 'x' }, { expires_in: 100 }, { access_token: '', expires_in: 100 }]) {
      const app = await startApp({ fetch: refreshing(answer) });
      try {
        await assert.rejects(app.giveaway.refreshToken(), /did not return a new token/);
        assert.equal(app.giveaway.accessToken(), 'IGtoken-secret-value');
        assert.equal(app.giveaway.tokenStatus().source, 'environment');
      } finally {
        await app.close();
      }
    }
  });

  it('falls back to the environment token when the encryption key changes', async () => {
    const app = await startApp({ fetch: refreshing({ access_token: 'NEW-TOKEN-VALUE', expires_in: 5_184_000 }) });
    try {
      app.store.setSetting('instagram_token', encrypt(randomBytes(32), 'sealed-with-old-key'));
      assert.equal(app.giveaway.accessToken(), 'IGtoken-secret-value');
      assert.equal(app.giveaway.tokenStatus().source, 'environment');
    } finally {
      await app.close();
    }
  });

  it('keeps the refreshed token when all giveaway data is deleted', async () => {
    const app = await startApp({ fetch: refreshing({ access_token: 'NEW-TOKEN-VALUE', expires_in: 5_184_000 }) });
    try {
      await app.giveaway.refreshToken();
      app.store.deleteCampaign(app.campaign.id);
      assert.equal(app.giveaway.accessToken(), 'NEW-TOKEN-VALUE');
    } finally {
      await app.close();
    }
  });
});

describe('deleting data', () => {
  it('removes entries, passwords, draws and winners, but not the token', async () => {
    const ig = fakeInstagram({ comments: { m1: [{ username: 'anna', text: '@x @y' }] } });
    const app = await startApp({ fetch: ig.fetch, campaign: { entryPasswords: true } });
    try {
      app.store.addEntry(app.campaign.id, 'anna', encrypt(app.config.encryptionKey, 'tulip-42-river'), DURING);
      await app.giveaway.draw(app.campaign, POST_URL, AFTER);
      app.store.deleteCampaign(app.campaign.id);
      assert.equal(app.store.countEntries(app.campaign.id), 0);
      assert.equal(app.store.listDraws(app.campaign.id).length, 0);
      assert.equal(app.store.previousWinners(app.campaign.id).size, 0);
      assert.equal(app.store.getEntry(app.campaign.id, 'anna'), null);
      assert.equal(app.store.getCampaign(app.campaign.id), null);
    } finally {
      await app.close();
    }
  });

  it('leaves other campaigns’ entries and draws alone', async () => {
    const ig = fakeInstagram({ comments: { m1: [{ username: 'anna', text: '@x @y' }] } });
    const app = await startApp({ fetch: ig.fetch });
    try {
      const other = testCampaign({ id: 'summer', name: 'Summer' });
      app.store.saveCampaign(other);
      app.store.addEntry('spring', 'anna', null, DURING);
      app.store.addEntry('summer', 'anna', null, DURING);
      await app.giveaway.draw(other, POST_URL, AFTER);
      app.store.deleteCampaign('spring');
      assert.equal(app.store.countEntries('summer'), 1);
      assert.equal(app.store.listDraws('summer').length, 1);
    } finally {
      await app.close();
    }
  });

  it('refuses near-miss confirmations', async () => {
    const app = await startApp();
    try {
      app.store.addEntry(app.campaign.id, 'anna', null, DURING);
      const cookie = await signIn(app.base);
      for (const confirm of ['', 'delete', 'Delete', ' DELETE', 'DELETE ', 'DELETEE']) {
        const res = await fetch(`${app.base}/admin/campaigns/spring/delete`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded', origin: app.base, cookie },
          body: new URLSearchParams({ confirm }),
        });
        assert.equal(res.status, 400, JSON.stringify(confirm));
      }
      assert.equal(app.store.countEntries(app.campaign.id), 1);
    } finally {
      await app.close();
    }
  });
});

describe('a draw page whose password can’t be read', () => {
  it(
    'still opens, without the password, when the encryption key changed',
    async () => {
      const ig = fakeInstagram({ comments: { m1: [{ username: 'anna', text: '@x @y' }] } });
      const app = await startApp({ fetch: ig.fetch, campaign: { entryPasswords: true } });
      try {
        app.store.addEntry(app.campaign.id, 'anna', encrypt(randomBytes(32), 'sealed-with-old-key'), DURING);
        const draw = await app.giveaway.draw(app.campaign, POST_URL, AFTER);
        const cookie = await signIn(app.base);
        const res = await fetch(`${app.base}/admin/draws/${draw.id}`, { headers: { cookie } });
        assert.equal(res.status, 200);
        const page = await res.text();
        assert.match(page, /@anna/);
        assert.match(page, /password can’t be read/);
        assert.doesNotMatch(page, /Reveal password/);
      } finally {
        await app.close();
      }
    },
  );
});

describe('theme validation', () => {
  const withTheme = (theme: unknown) => {
    const dir = mkdtempSync(join(tmpdir(), 'theme-'));
    const file = join(dir, 'theme.json');
    writeFileSync(file, typeof theme === 'string' ? theme : JSON.stringify(theme));
    return () => loadConfig(testEnv({ THEME_FILE: file }));
  };

  it('refuses colours that could break out of the stylesheet', () => {
    for (const colour of ['red;}body{background:red', 'url(https://evil.example/x)', 'expression(alert(1))', 'red /* x */', '#fff;', 'var(--x)', '']) {
      assert.throws(withTheme({ colors: { accent: colour } }), /colors\.accent is not a plain colour/, colour);
    }
    assert.throws(withTheme({ colors: { tickets: ['#fff', 'red}'] } }), /colors\.tickets must be a non-empty list/);
    assert.throws(withTheme({ colors: { confetti: [] } }), /colors\.confetti must be a non-empty list/);
    assert.throws(withTheme({ colors: { tickets: '#fff' } }), /colors\.tickets must be a non-empty list/);
  });

  it('accepts the colour syntaxes it documents', () => {
    const config = withTheme({ colors: { accent: '#ff8ab3', text: 'rgb(45 35 64)', background: 'hsla(260, 50%, 95%, 0.9)', surface: 'lavender' } })();
    assert.equal(config.theme.colors.background, 'hsla(260, 50%, 95%, 0.9)');
  });

  it('refuses fonts that could break out of the stylesheet', () => {
    for (const font of ['x; } body { color: red', 'x{', '</style>', 'a\\62 c']) {
      assert.throws(withTheme({ fontFamily: font }), /fontFamily contains characters/, font);
    }
    assert.throws(withTheme({ fontFaces: [{ family: 'X', src: '/brand/x.woff2', weight: '400;' }] }), /fontFaces entries/);
  });

  it('only loads logos and fonts from /brand/', () => {
    for (const src of ['https://evil.example/logo.png', '/brand/../secret.png', '/brand/sub/logo.png', 'javascript:alert(1)', '//evil.example/x.png', '/assets/admin.css']) {
      assert.throws(withTheme({ logo: { src, alt: '' } }), /theme logo must be/, src);
      assert.throws(withTheme({ fontFaces: [{ family: 'X', src }] }), /fontFaces entries/, src);
    }
  });

  it('explains a broken theme file instead of starting with half of it', () => {
    assert.throws(withTheme('{ not json'), /THEME_FILE could not be read/);
    assert.throws(withTheme('[]'), /THEME_FILE must contain a JSON object/);
    assert.throws(withTheme({ text: { intro: 42 } }), /text\.intro must be a string/);
    assert.throws(() => loadConfig(testEnv({ THEME_FILE: '/nonexistent/theme.json' })), /THEME_FILE could not be read/);
  });
});

describe('config at the edges', () => {
  it('refuses keys of the wrong size and odd values', () => {
    const cases: [Record<string, string>, RegExp][] = [
      [{ ENCRYPTION_KEY: randomBytes(16).toString('base64') }, /ENCRYPTION_KEY must be 32 bytes/],
      [{ ENCRYPTION_KEY: 'a'.repeat(63) }, /ENCRYPTION_KEY must be 32 bytes/],
      [{ ENTRY_SECRET: 'x'.repeat(31) }, /ENTRY_SECRET must be at least 32/],
      [{ ADMIN_PASSWORD: 'x'.repeat(11) }, /ADMIN_PASSWORD must be at least 12/],
      [{ INSTAGRAM_API_VERSION: '23' }, /INSTAGRAM_API_VERSION must look like/],
      [{ INSTAGRAM_LOGIN: 'facebook' }, /INSTAGRAM_LOGIN must be unified or instagram/],
      [{ TRUST_PROXY: 'maybe' }, /TRUST_PROXY must be true or false/],
      [{ PORT: '0' }, /PORT must be a whole number/],
      [{ PORT: '8080.5' }, /PORT must be a whole number/],
      [{ ENTRY_RATE_LIMIT_PER_MINUTE: '0' }, /ENTRY_RATE_LIMIT_PER_MINUTE must be/],
      [{ ADMIN_PASSWORD: '   ' }, /ADMIN_PASSWORD is required/],
    ];
    for (const [env, problem] of cases) {
      assert.throws(() => loadConfig(testEnv(env)), problem, JSON.stringify(env));
    }
  });

  it('accepts an encryption key in hex as well as base64', () => {
    const config = loadConfig(testEnv({ ENCRYPTION_KEY: randomBytes(32).toString('hex') }));
    assert.equal(config.encryptionKey.length, 32);
  });

  it('warns about campaign settings left in .env instead of using them', () => {
    const config = loadConfig(testEnv({ MIN_MENTIONS: '3', ENTRIES_OPEN_AT: '2027-01-01T10:00:00Z', ENTRY_PASSWORDS: 'true' }));
    assert.deepEqual(
      config.warnings.map((w) => w.split(' ')[0]),
      ['ENTRIES_OPEN_AT', 'ENTRY_PASSWORDS', 'MIN_MENTIONS'],
    );
  });
});

describe('building blocks', () => {
  it('rate limiter: a fresh window after the old one ends, and keys don’t share counts', () => {
    const limiter = new RateLimiter(2, 1000);
    assert.deepEqual([limiter.hit('a', 0), limiter.hit('a', 10), limiter.hit('a', 20)], [true, true, false]);
    assert.equal(limiter.hit('b', 20), true);
    assert.equal(limiter.hit('a', 999), false);
    assert.equal(limiter.hit('a', 1000), true);
  });

  it('rate limiter: stays correct while pruning thousands of addresses', () => {
    const limiter = new RateLimiter(1, 1000);
    for (let i = 0; i < 10_002; i++) limiter.hit(`ip${i}`, 0);
    assert.equal(limiter.hit('fresh', 5000), true);
    assert.equal(limiter.hit('fresh', 5001), false);
    assert.equal(limiter.hit('ip1', 5000), true, 'an old window was pruned, not kept');
  });

  it('crypto: refuses malformed sealed values', () => {
    const key = randomBytes(32);
    for (const bad of ['', 'v1', 'v1..', 'v2.a.b.c', 'v1.AAAA.BBBB', 'plain text']) {
      assert.throws(() => decrypt(key, bad), bad);
    }
    assert.equal(decrypt(key, encrypt(key, '')), '');
    assert.notEqual(encrypt(key, 'same'), encrypt(key, 'same'), 'a fresh IV every time');
  });

  it('crypto: compares strings of different lengths safely', () => {
    assert.equal(safeEqual('a', 'a'.repeat(1000)), false);
    assert.equal(safeEqual('', ''), true);
    assert.equal(safeEqual('\u00e9', 'e\u0301'), false);
  });

  it('script JSON: escapes everything that could end the script or confuse old parsers', () => {
    const value = { a: '</script>', b: '<!--', c: '\u2028\u2029', d: '&amp;', e: 'plain words' };
    const out = jsonForScript(value).value;
    assert.doesNotMatch(out, /[<>&\u2028\u2029]/);
    assert.deepEqual(JSON.parse(out), value);
  });
});
