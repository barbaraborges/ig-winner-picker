import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { encrypt } from '../src/crypto.ts';
import { InstagramClient } from '../src/instagram.ts';
import { ACCOUNT, ADMIN_PASSWORD, AFTER, DELETE, DURING, fakeInstagram, startApp, testCampaign } from './helpers.ts';

const POST_URL = 'https://www.instagram.com/p/ABC123/';

async function signIn(base: string): Promise<string> {
  const res = await fetch(`${base}/admin/login`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base },
    body: new URLSearchParams({ password: ADMIN_PASSWORD }),
  });
  assert.equal(res.status, 303);
  const cookie = res.headers.get('set-cookie') ?? '';
  assert.match(cookie, /HttpOnly; SameSite=Strict/);
  return cookie.split(';')[0] as string;
}

function form(base: string, cookie: string, path: string, fields: Record<string, string>) {
  return fetch(`${base}${path}`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base, cookie },
    body: new URLSearchParams(fields),
  });
}

const comments = {
  m1: [
    { username: 'anna', text: '@bob @carl so fun' },
    { username: 'bob', text: '@anna @dana' },
    { username: 'lurker', text: 'nice' },
    { username: 'organiser', text: '@x @y thanks all' },
  ],
};

describe('admin', () => {
  it('keeps pages behind the password and rate-limits guessing', async () => {
    const app = await startApp();
    try {
      const page = await fetch(`${app.base}/admin`, { redirect: 'manual' });
      assert.equal(page.status, 303);
      assert.equal(page.headers.get('location'), '/admin/login');

      const statuses = [];
      for (let i = 0; i < 6; i++) {
        const res = await fetch(`${app.base}/admin/login`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded', origin: app.base },
          body: new URLSearchParams({ password: 'wrong-password-guess' }),
        });
        statuses.push(res.status);
      }
      assert.deepEqual(statuses, [401, 401, 401, 401, 401, 429]);
    } finally {
      await app.close();
    }
  });

  it('refuses admin POSTs from other origins', async () => {
    const app = await startApp();
    try {
      const cookie = await signIn(app.base);
      const res = await fetch(`${app.base}/admin/campaigns/spring/delete`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://evil.example', cookie },
        body: new URLSearchParams({ confirm: 'DELETE' }),
      });
      assert.equal(res.status, 403);
    } finally {
      await app.close();
    }
  });

  it('shows a dashboard with security headers', async () => {
    const app = await startApp();
    try {
      const cookie = await signIn(app.base);
      const res = await fetch(`${app.base}/admin/campaigns/spring`, { headers: { cookie } });
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-security-policy') ?? '', /script-src 'self'/);
      assert.equal(res.headers.get('x-frame-options'), 'DENY');
      // "no-referrer" would make browsers send "Origin: null" and break every admin form.
      assert.equal(res.headers.get('referrer-policy'), 'same-origin');
      const body = await res.text();
      assert.match(body, /Practice draw/);
      assert.match(body, /Entries/);
    } finally {
      await app.close();
    }
  });

  it('asks search engines not to list any page or file', async () => {
    const app = await startApp();
    try {
      for (const path of ['/admin/login', '/assets/admin.css', '/no-such-page']) {
        const res = await fetch(`${app.base}${path}`);
        await res.arrayBuffer();
        assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow', path);
      }
      const login = await (await fetch(`${app.base}/admin/login`)).text();
      assert.match(login, /<meta name="robots" content="noindex, nofollow">/);
    } finally {
      await app.close();
    }
  });

  it('checks a post, draws a registered winner and shows the stage', async () => {
    const ig = fakeInstagram({ comments });
    let now = DURING;
    const app = await startApp({ fetch: ig.fetch, now: () => now, campaign: { entryPasswords: true } });
    try {
      app.store.addEntry(app.campaign.id, 'bob', encrypt(app.config.encryptionKey, 'tulip-42-river'), DURING);
      app.store.addEntry(app.campaign.id, 'lurker', encrypt(app.config.encryptionKey, 'password1'), DURING);
      let cookie = await signIn(app.base);

      const check = await (await form(app.base, cookie, '/admin/campaigns/spring/check', { postUrl: POST_URL })).text();
      assert.match(check, /Qualifying and registered<\/dt><dd class="big">1</);

      now = AFTER;
      cookie = await signIn(app.base); // the first session expired after 12 hours
      const draw = await form(app.base, cookie, '/admin/campaigns/spring/draw', { postUrl: POST_URL });
      assert.equal(draw.status, 303);
      const drawPath = draw.headers.get('location') as string;
      const page = await (await fetch(`${app.base}${drawPath}`, { headers: { cookie } })).text();
      assert.match(page, /@bob/);
      assert.match(page, /tulip-42-river/);
      assert.doesNotMatch(page, /@lurker/);

      assert.match(page, /Reveal password/);

      const stage = await (await fetch(`${app.base}${drawPath.replace('/draws/', '/stage/')}`, { headers: { cookie } })).text();
      assert.match(stage, /"winner":"bob"/);
      assert.doesNotMatch(stage, /anna/);

      // Bob is passed over on a redraw, and nobody else registered and qualified.
      const redraw = await form(app.base, cookie, '/admin/campaigns/spring/draw', { postUrl: POST_URL });
      const second = await (await fetch(`${app.base}${redraw.headers.get('location')}`, { headers: { cookie } })).text();
      assert.match(second, /Nobody eligible/);
    } finally {
      await app.close();
    }
  });

  it('marks draws before entries close as practice, and they don’t block a real win', async () => {
    const ig = fakeInstagram({ comments });
    const app = await startApp({ fetch: ig.fetch, now: () => DURING });
    try {
      app.store.addEntry(app.campaign.id, 'bob', encrypt(app.config.encryptionKey, 'tulip-42-river'), DURING);
      const practice = await app.giveaway.draw(app.campaign, POST_URL, DURING);
      assert.equal(practice.practice, true);
      assert.equal(practice.winnerHandle, 'bob');
      const real = await app.giveaway.draw(app.campaign, POST_URL, AFTER);
      assert.equal(real.practice, false);
      assert.equal(real.winnerHandle, 'bob');
    } finally {
      await app.close();
    }
  });

  it('shows no password section when the campaign has no passwords', async () => {
    const ig = fakeInstagram({ comments });
    const app = await startApp({ fetch: ig.fetch, now: () => AFTER });
    try {
      app.store.addEntry(app.campaign.id, 'bob', null, DURING);
      const cookie = await signIn(app.base);
      const draw = await app.giveaway.draw(app.campaign, POST_URL, AFTER);
      const page = await (await fetch(`${app.base}/admin/draws/${draw.id}`, { headers: { cookie } })).text();
      assert.match(page, /@bob/);
      assert.doesNotMatch(page, /Reveal password/);
      assert.doesNotMatch(page, /password/i);
    } finally {
      await app.close();
    }
  });

  it('deletes a campaign on request, and every campaign whose date has passed', async () => {
    const app = await startApp();
    try {
      app.store.addEntry(app.campaign.id, 'bob', encrypt(app.config.encryptionKey, 'pw-123456'), DURING);
      const cookie = await signIn(app.base);
      const refused = await form(app.base, cookie, '/admin/campaigns/spring/delete', { confirm: 'delete' });
      assert.equal(refused.status, 400);
      assert.equal(app.store.countEntries(app.campaign.id), 1);
      const done = await form(app.base, cookie, '/admin/campaigns/spring/delete', { confirm: 'DELETE' });
      assert.equal(done.status, 303);
      assert.equal(done.headers.get('location'), '/admin?notice=deleted');
      assert.equal(app.store.countEntries(app.campaign.id), 0);
      assert.equal(app.store.getCampaign('spring'), null);

      const later = testCampaign({ id: 'summer', name: 'Summer', deleteDataAt: new Date(DELETE.getTime() + 86_400_000) });
      app.store.saveCampaign(testCampaign());
      app.store.saveCampaign(later);
      app.store.addEntry('spring', 'carl', null, DURING);
      app.store.addEntry('summer', 'dana', null, DURING);
      assert.deepEqual(app.giveaway.deleteDueCampaigns(AFTER), []);
      assert.deepEqual(app.giveaway.deleteDueCampaigns(DELETE), ['Spring Giveaway']);
      assert.equal(app.store.getCampaign('spring'), null);
      assert.equal(app.store.countEntries('spring'), 0);
      assert.equal(app.store.countEntries('summer'), 1, 'a later campaign is left alone');
      assert.deepEqual(app.giveaway.deleteDueCampaigns(DELETE), []);
    } finally {
      await app.close();
    }
  });
});

describe('InstagramClient', () => {
  it('pages through posts, comments and replies', async () => {
    const ig = fakeInstagram({
      posts: [
        { id: 'm0', shortcode: 'OLD1' },
        { id: 'm9', shortcode: 'OLD2' },
        { id: 'm1', shortcode: 'ABC123' },
      ],
      comments: {
        m1: [
          { username: 'Anna', text: 'a', replies: [{ username: 'zoe', text: 'reply' }] },
          { username: 'bob', text: 'b' },
          { username: 'carl', text: 'c' },
        ],
      },
    });
    const client = new InstagramClient({ getToken: () => 'tok', userId: 'me', apiVersion: '', fetch: ig.fetch });
    const media = await client.findMediaByUrl(POST_URL, ACCOUNT);
    assert.equal(media.id, 'm1');
    const withoutReplies = await client.listComments('m1', false);
    assert.deepEqual(withoutReplies.map((c) => c.username), ['anna', 'bob', 'carl']);
    const withReplies = await client.listComments('m1', true);
    assert.deepEqual(withReplies.map((c) => c.username), ['anna', 'zoe', 'bob', 'carl']);
  });

  it('reports API errors without leaking the token', async () => {
    const ig = fakeInstagram({ comments: {} });
    const client = new InstagramClient({ getToken: () => 'SECRET-TOKEN', userId: 'me', apiVersion: 'v23.0', fetch: ig.fetch });
    await assert.rejects(client.listComments('missing', false), (err: Error) => {
      assert.match(err.message, /Instagram refused the request/);
      assert.doesNotMatch(err.message, /SECRET-TOKEN/);
      return true;
    });
    await assert.rejects(client.findMediaByUrl('https://www.instagram.com/p/NOPE/', ACCOUNT), /No post with that URL/);
  });
});

describe('unified login', () => {
  const unified = (fetchImpl: typeof fetch, userId = 'me') =>
    new InstagramClient({ login: 'unified', getToken: () => 'EAAtok', userId, apiVersion: 'v27.0', fetch: fetchImpl });

  it('finds the account shared with the token and reads its posts on graph.facebook.com', async () => {
    const hosts: string[] = [];
    const ig = fakeInstagram({ comments: { m1: [{ username: 'Anna', text: '@x @y' }] } });
    const watched: typeof fetch = (input, init) => {
      hosts.push(new URL(String(input)).host);
      return ig.fetch(input, init);
    };
    const client = unified(watched);
    const account = await client.getAccount();
    assert.deepEqual(account, ACCOUNT);
    const media = await client.findMediaByUrl(POST_URL, account);
    assert.equal(media.id, 'm1');
    const comments = await client.listComments('m1', false);
    assert.deepEqual(comments.map((c) => c.username), ['anna']);
    assert.deepEqual(ig.calls, ['/me/assigned_instagram_accounts', `/${ACCOUNT.id}/media`, '/m1/comments']);
    assert.deepEqual([...new Set(hosts)], ['graph.facebook.com']);
  });

  it('asks which account to use when the token reaches several', async () => {
    const ig = fakeInstagram({ otherAccounts: [{ id: '999', username: 'Second_Shop' }] });
    await assert.rejects(unified(ig.fetch).getAccount(), /several Instagram accounts \(@organiser, @second_shop\)\. Set INSTAGRAM_USER_ID/);
    assert.deepEqual(await unified(ig.fetch, '999').getAccount(), { id: '999', username: 'second_shop' });
    assert.deepEqual(await unified(ig.fetch, '@Organiser').getAccount(), ACCOUNT);
    await assert.rejects(unified(ig.fetch, '123').getAccount(), /no access to the Instagram account set in INSTAGRAM_USER_ID \(123\)/);
  });

  it('explains a token with no Instagram account', async () => {
    const none: typeof fetch = async () => new Response(JSON.stringify({ data: [] }));
    await assert.rejects(unified(none).getAccount(), /The token has no Instagram account/);
  });

  it('draws through unified login, and offers no token refresh', async () => {
    const ig = fakeInstagram({ comments: { m1: [{ username: 'anna', text: '@x @y' }] } });
    const app = await startApp({ env: { INSTAGRAM_LOGIN: 'unified', INSTAGRAM_ACCESS_TOKEN: 'EAAtok' }, fetch: ig.fetch });
    try {
      const check = await app.giveaway.checkPost(app.campaign, POST_URL);
      assert.equal(check.stats.qualifying, 1);
      await assert.rejects(app.giveaway.refreshToken(), /can't be refreshed here/);
      const cookie = await signIn(app.base);
      const page = await (await fetch(`${app.base}/admin`, { headers: { cookie } })).text();
      assert.match(page, /unified login/);
      assert.doesNotMatch(page, /Refresh token/);
    } finally {
      await app.close();
    }
  });
});

describe('logo', () => {
  it('shows the ticket icon in the browser tab', async () => {
    const app = await startApp();
    try {
      const page = await (await fetch(`${app.base}/admin/login`)).text();
      assert.match(page, /<link rel="icon" href="\/assets\/favicon.svg" type="image\/svg\+xml">/);
      const icon = await fetch(`${app.base}/assets/favicon.svg`);
      assert.equal(icon.status, 200);
      assert.equal(icon.headers.get('content-type'), 'image/svg+xml');
      assert.match(await icon.text(), /^<svg /);
    } finally {
      await app.close();
    }
  });
});
