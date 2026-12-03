/**
 * Security cases: sessions, brute force, cross-site requests, proxies,
 * escaping of anything that comes from outside, static files and the entry API.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { encrypt } from '../src/crypto.ts';
import {
  ADMIN_PASSWORD,
  adminPost,
  AFTER,
  CLOSE,
  DURING,
  fakeInstagram,
  OPEN,
  rawGet,
  signedHeaders,
  signIn,
  startApp,
} from './helpers.ts';

const POST_URL = 'https://www.instagram.com/p/ABC123/';
const FORM = 'application/x-www-form-urlencoded';

function login(base: string, password: string, headers: Record<string, string> = {}) {
  return fetch(`${base}/admin/login`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': FORM, origin: base, ...headers },
    body: new URLSearchParams({ password }),
  });
}

const getAdmin = (base: string, cookie?: string) =>
  fetch(`${base}/admin`, { redirect: 'manual', headers: cookie ? { cookie } : {} });

describe('admin sessions', () => {
  it('ends the session on the server at logout, so a copied cookie stops working', async () => {
    const app = await startApp();
    try {
      const cookie = await signIn(app.base);
      assert.equal((await getAdmin(app.base, cookie)).status, 200);

      const out = await adminPost(app.base, cookie, '/admin/logout');
      assert.equal(out.status, 303);
      assert.match(out.headers.get('set-cookie') ?? '', /Max-Age=0/);

      const reused = await getAdmin(app.base, cookie);
      assert.equal(reused.status, 303);
      assert.equal(reused.headers.get('location'), '/admin/login');
    } finally {
      await app.close();
    }
  });

  it('only logs out on POST, so a link or image can’t sign the admin out', async () => {
    const app = await startApp();
    try {
      const cookie = await signIn(app.base);
      const res = await fetch(`${app.base}/admin/logout`, { headers: { cookie }, redirect: 'manual' });
      assert.equal(res.status, 404);
      assert.equal((await getAdmin(app.base, cookie)).status, 200);
    } finally {
      await app.close();
    }
  });

  it('gives every login its own token, and logging out one leaves the other', async () => {
    const app = await startApp();
    try {
      const laptop = await signIn(app.base);
      const phone = await signIn(app.base);
      assert.notEqual(laptop, phone);
      assert.match(laptop.split('=')[1] as string, /^[\w-]{43}$/); // 32 random bytes, base64url
      await adminPost(app.base, laptop, '/admin/logout');
      assert.equal((await getAdmin(app.base, laptop)).status, 303);
      assert.equal((await getAdmin(app.base, phone)).status, 200);
    } finally {
      await app.close();
    }
  });

  it('treats made-up, empty and malformed cookies as signed out', async () => {
    const app = await startApp();
    try {
      for (const cookie of [
        'giveaway_session=made-up-token',
        'giveaway_session=',
        'giveaway_session',
        ';;=;giveaway_session==;',
        `giveaway_session=${'A'.repeat(4000)}`,
      ]) {
        const res = await getAdmin(app.base, cookie);
        assert.equal(res.status, 303, cookie.slice(0, 40));
      }
    } finally {
      await app.close();
    }
  });

  it('marks the cookie Secure and sends HSTS only when the request really came over HTTPS', async () => {
    // Without TRUST_PROXY, a client can’t claim HTTPS with a header.
    const direct = await startApp();
    try {
      const res = await login(direct.base, ADMIN_PASSWORD, { 'x-forwarded-proto': 'https' });
      assert.doesNotMatch(res.headers.get('set-cookie') ?? '', /Secure/);
      assert.equal(res.headers.get('strict-transport-security'), null);
    } finally {
      await direct.close();
    }

    const proxied = await startApp({ env: { TRUST_PROXY: 'true' } });
    try {
      const res = await login(proxied.base, ADMIN_PASSWORD, { 'x-forwarded-proto': 'https' });
      assert.match(res.headers.get('set-cookie') ?? '', /; Secure/);
      assert.match(res.headers.get('strict-transport-security') ?? '', /max-age=\d+/);
    } finally {
      await proxied.close();
    }
  });
});

describe('admin password guessing', () => {
  it('refuses even the right password once the limit is hit', async () => {
    const app = await startApp();
    try {
      for (let i = 0; i < 5; i++) assert.equal((await login(app.base, `guess-${i}-xxxxxxx`)).status, 401);
      const right = await login(app.base, ADMIN_PASSWORD);
      assert.equal(right.status, 429);
      assert.equal(right.headers.get('set-cookie'), null);
    } finally {
      await app.close();
    }
  });

  it('can’t be reset by sending a different X-Forwarded-For without TRUST_PROXY', async () => {
    const app = await startApp();
    try {
      const statuses = [];
      for (let i = 0; i < 6; i++) {
        statuses.push((await login(app.base, 'wrong-password-guess', { 'x-forwarded-for': `10.0.0.${i}` })).status);
      }
      assert.deepEqual(statuses, [401, 401, 401, 401, 401, 429]);
    } finally {
      await app.close();
    }
  });

  it('behind a proxy, only counts the address the proxy saw, not ones the client made up', async () => {
    const app = await startApp({ env: { TRUST_PROXY: 'true' } });
    try {
      const statuses = [];
      for (let i = 0; i < 6; i++) {
        // The client prepends a fake address; the proxy appends the real one last.
        statuses.push((await login(app.base, 'wrong-password-guess', { 'x-forwarded-for': `10.0.0.${i}, 203.0.113.9` })).status);
      }
      assert.deepEqual(statuses, [401, 401, 401, 401, 401, 429]);
      // Someone else behind the same proxy isn’t locked out.
      assert.equal((await login(app.base, ADMIN_PASSWORD, { 'x-forwarded-for': '198.51.100.7' })).status, 303);
    } finally {
      await app.close();
    }
  });

  it('starts counting again after a successful sign-in', async () => {
    const app = await startApp();
    try {
      for (let i = 0; i < 4; i++) await login(app.base, 'wrong-password-guess');
      assert.equal((await login(app.base, ADMIN_PASSWORD)).status, 303);
      const statuses = [];
      for (let i = 0; i < 5; i++) statuses.push((await login(app.base, 'wrong-password-guess')).status);
      assert.deepEqual(statuses, [401, 401, 401, 401, 401]);
    } finally {
      await app.close();
    }
  });

  it('turns away an empty, missing or oversized password without crashing', async () => {
    const app = await startApp();
    try {
      assert.equal((await login(app.base, '')).status, 401);
      const missing = await fetch(`${app.base}/admin/login`, {
        method: 'POST',
        headers: { 'content-type': FORM, origin: app.base },
        body: '',
      });
      assert.equal(missing.status, 401);
      const huge = await login(app.base, ADMIN_PASSWORD + 'x'.repeat(20_000));
      assert.equal(huge.status, 401);
    } finally {
      await app.close();
    }
  });
});

describe('cross-site requests', () => {
  it('refuses a login POST from another site, from "null" or with no origin at all', async () => {
    const app = await startApp();
    try {
      const otherPort = new URL(app.base);
      otherPort.port = String(Number(otherPort.port) + 1);
      const attempts: Record<string, string>[] = [
        { origin: 'https://evil.example' },
        { origin: 'null' },
        { origin: otherPort.origin },
        { origin: 'not a url' },
        { referer: 'https://evil.example/page' },
      ];
      for (const headers of attempts) {
        const res = await fetch(`${app.base}/admin/login`, {
          method: 'POST',
          redirect: 'manual',
          headers: { 'content-type': FORM, ...headers },
          body: new URLSearchParams({ password: ADMIN_PASSWORD }),
        });
        assert.equal(res.status, 403, JSON.stringify(headers));
        assert.equal(res.headers.get('set-cookie'), null);
      }
      const noOrigin = await fetch(`${app.base}/admin/login`, {
        method: 'POST',
        headers: { 'content-type': FORM },
        body: new URLSearchParams({ password: ADMIN_PASSWORD }),
      });
      assert.equal(noOrigin.status, 403);
    } finally {
      await app.close();
    }
  });

  it('accepts a same-site Referer when the browser sends no Origin', async () => {
    const app = await startApp();
    try {
      const res = await fetch(`${app.base}/admin/login`, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'content-type': FORM, referer: `${app.base}/admin/login` },
        body: new URLSearchParams({ password: ADMIN_PASSWORD }),
      });
      assert.equal(res.status, 303);
    } finally {
      await app.close();
    }
  });

  it('refuses every admin action from another site, and none of them runs', async () => {
    const ig = fakeInstagram({ comments: { m1: [{ username: 'bob', text: '@a @b' }] } });
    const app = await startApp({ fetch: ig.fetch, now: () => AFTER });
    try {
      app.store.addEntry(app.campaign.id, 'bob', null, DURING);
      const cookie = await signIn(app.base);
      const evil = { origin: 'https://evil.example' };
      const actions: [string, Record<string, string>][] = [
        ['/admin/campaigns/spring/check', { postUrl: POST_URL }],
        ['/admin/campaigns/spring/draw', { postUrl: POST_URL }],
        ['/admin/refresh-token', {}],
        ['/admin/campaigns/spring/delete', { confirm: 'DELETE' }],
        ['/admin/logout', {}],
      ];
      for (const [path, fields] of actions) {
        assert.equal((await adminPost(app.base, cookie, path, fields, evil)).status, 403, path);
      }
      assert.equal(ig.calls.length, 0, 'no Instagram call was made');
      assert.equal(app.store.countEntries(app.campaign.id), 1);
      assert.equal(app.store.listDraws(app.campaign.id).length, 0);
      assert.equal((await getAdmin(app.base, cookie)).status, 200, 'still signed in');
    } finally {
      await app.close();
    }
  });

  it('refuses admin actions without a session, and none of them runs', async () => {
    const app = await startApp();
    try {
      app.store.addEntry(app.campaign.id, 'bob', null, DURING);
      const res = await adminPost(app.base, '', '/admin/campaigns/spring/delete', { confirm: 'DELETE' });
      assert.equal(res.status, 401);
      assert.equal(app.store.countEntries(app.campaign.id), 1);
    } finally {
      await app.close();
    }
  });
});

describe('admin pages need a session', () => {
  it('sends signed-out visitors of draw and stage pages to the login page', async () => {
    const ig = fakeInstagram({ comments: { m1: [{ username: 'bob', text: '@a @b' }] } });
    const app = await startApp({ fetch: ig.fetch, campaign: { entryPasswords: true } });
    try {
      app.store.addEntry(app.campaign.id, 'bob', encrypt(app.config.encryptionKey, 'tulip-42-river'), DURING);
      const draw = await app.giveaway.draw(app.campaign, POST_URL, AFTER);
      for (const path of [`/admin/draws/${draw.id}`, `/admin/stage/${draw.id}`]) {
        const res = await fetch(`${app.base}${path}`, { redirect: 'manual' });
        assert.equal(res.status, 303, path);
        assert.equal(res.headers.get('location'), '/admin/login');
        assert.doesNotMatch(await res.text(), /tulip|bob/);
      }
    } finally {
      await app.close();
    }
  });

  it('answers 404 for unknown or malformed draw ids', async () => {
    const app = await startApp();
    try {
      const cookie = await signIn(app.base);
      for (const path of [
        '/admin/draws/doesnotexist',
        '/admin/draws/short',
        `/admin/draws/${'a'.repeat(65)}`,
        "/admin/draws/x'%20OR%20'1'='1",
        '/admin/stage/..%2f..%2fetc',
      ]) {
        const res = await fetch(`${app.base}${path}`, { headers: { cookie } });
        assert.equal(res.status, 404, path);
      }
    } finally {
      await app.close();
    }
  });

  it('never lets the browser cache a page that shows the winner’s password', async () => {
    const ig = fakeInstagram({ comments: { m1: [{ username: 'bob', text: '@a @b' }] } });
    const app = await startApp({ fetch: ig.fetch, campaign: { entryPasswords: true } });
    try {
      app.store.addEntry(app.campaign.id, 'bob', encrypt(app.config.encryptionKey, 'tulip-42-river'), DURING);
      const draw = await app.giveaway.draw(app.campaign, POST_URL, AFTER);
      const cookie = await signIn(app.base);
      const res = await fetch(`${app.base}/admin/draws/${draw.id}`, { headers: { cookie } });
      assert.match(await res.text(), /tulip-42-river/);
      assert.equal(res.headers.get('cache-control'), 'no-store');
    } finally {
      await app.close();
    }
  });
});

describe('escaping what comes from outside', () => {
  const XSS = '"><script>alert(1)</script>';

  it('escapes a pasted post URL when it is shown back', async () => {
    const app = await startApp();
    try {
      const cookie = await signIn(app.base);
      for (const path of ['/admin/campaigns/spring/check', '/admin/campaigns/spring/draw']) {
        const body = await (await adminPost(app.base, cookie, path, { postUrl: XSS })).text();
        assert.doesNotMatch(body, /<script>alert/, path);
        assert.match(body, /&quot;&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;/, path);
      }
    } finally {
      await app.close();
    }
  });

  it('escapes error messages that come back from Instagram', async () => {
    const hostile: typeof fetch = async (input) => {
      const path = new URL(String(input)).pathname;
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
      if (path === '/me') return json({ user_id: '1', username: 'organiser' });
      if (path === '/me/media') return json({ data: [{ id: 'm1', shortcode: 'ABC123', permalink: POST_URL }] });
      return json({ error: { message: '<img src=x onerror=alert(1)>' } }, 400);
    };
    const app = await startApp({ fetch: hostile });
    try {
      const cookie = await signIn(app.base);
      const body = await (await adminPost(app.base, cookie, '/admin/campaigns/spring/check', { postUrl: POST_URL })).text();
      assert.match(body, /Instagram refused the request: &lt;img src=x onerror=alert\(1\)&gt;/);
      assert.doesNotMatch(body, /<img src=x/);
    } finally {
      await app.close();
    }
  });

  it('escapes a hostile commenter name on the draw page, the dashboard and the stage', async () => {
    const handle = '</script><script>alert(1)</script>';
    const ig = fakeInstagram({ comments: { m1: [{ username: handle, text: 'hi' }] } });
    const app = await startApp({ fetch: ig.fetch, campaign: { minMentions: 0 } });
    try {
      app.store.addEntry(app.campaign.id, handle, null, DURING);
      const draw = await app.giveaway.draw(app.campaign, POST_URL, AFTER);
      assert.equal(draw.winnerHandle, handle);
      const cookie = await signIn(app.base);
      for (const path of [`/admin/draws/${draw.id}`, '/admin', `/admin/stage/${draw.id}`]) {
        const body = await (await fetch(`${app.base}${path}`, { headers: { cookie } })).text();
        assert.doesNotMatch(body, /<script>alert/, path);
      }
      // On the stage the name still reaches the script intact.
      const stage = await (await fetch(`${app.base}/admin/stage/${draw.id}`, { headers: { cookie } })).text();
      const json = /<script type="application\/json" id="draw-data">(.*?)<\/script>/s.exec(stage)?.[1] as string;
      assert.equal(JSON.parse(json).winner, handle);
    } finally {
      await app.close();
    }
  });

  it('doesn’t show unknown ?notice= values', async () => {
    const app = await startApp();
    try {
      const cookie = await signIn(app.base);
      const body = await (await fetch(`${app.base}/admin?notice=${encodeURIComponent('<b>pwned</b>')}`, { headers: { cookie } })).text();
      assert.doesNotMatch(body, /pwned/);
    } finally {
      await app.close();
    }
  });

  it('escapes theme text on every page', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'theme-'));
    const file = join(dir, 'theme.json');
    writeFileSync(
      file,
      JSON.stringify({
        campaignName: '<img src=x onerror=alert(1)>',
        logo: { src: '/brand/logo.png', alt: '" onerror="alert(1)' },
        text: { intro: '<script>alert(1)</script>', noWinner: '<b>none</b>' },
      }),
    );
    const ig = fakeInstagram({ comments: { m1: [] } });
    const app = await startApp({ fetch: ig.fetch, env: { THEME_FILE: file } });
    try {
      const draw = await app.giveaway.draw(app.campaign, POST_URL, AFTER);
      const cookie = await signIn(app.base);
      for (const path of ['/admin/login', '/admin', `/admin/draws/${draw.id}`, `/admin/stage/${draw.id}`]) {
        const body = await (await fetch(`${app.base}${path}`, { headers: { cookie } })).text();
        assert.doesNotMatch(body, /<img src=x|<script>alert|<b>none|" onerror="/, path);
      }
    } finally {
      await app.close();
    }
  });
});

describe('static files', () => {
  it('never serves anything outside the asset and brand folders', async () => {
    const app = await startApp();
    try {
      for (const path of [
        '/assets/../src/config.ts',
        '/assets/%2e%2e/src/config.ts',
        '/assets/..%2fsrc%2fconfig.ts',
        '/assets/..%2f..%2fpackage.json',
        '/assets/%2e%2e%2f.env',
        '/assets/.env',
        '/assets/admin.css%00.png',
        '/assets//etc/passwd',
        '/assets/',
        '/brand/../.env',
        '/brand/%2e%2e/package.json',
      ]) {
        const res = await rawGet(app.base, path);
        assert.equal(res.status, 404, path);
        assert.doesNotMatch(res.body, /ENTRY_SECRET|"devDependencies"|root:/, path);
      }
    } finally {
      await app.close();
    }
  });

  it('only serves known file types, with nosniff', async () => {
    const app = await startApp();
    try {
      const css = await fetch(`${app.base}/assets/admin.css`);
      assert.equal(css.status, 200);
      assert.equal(css.headers.get('content-type'), 'text/css; charset=utf-8');
      assert.equal(css.headers.get('x-content-type-options'), 'nosniff');
      for (const path of ['/assets/stage.html', '/assets/README.md', '/assets/stage.js.map', '/assets/x.ts']) {
        assert.equal((await fetch(`${app.base}${path}`)).status, 404, path);
      }
    } finally {
      await app.close();
    }
  });

  it('keeps security headers on errors and the health check, and the health check says nothing else', async () => {
    const app = await startApp();
    try {
      for (const path of ['/healthz', '/nope', '/assets/missing.css']) {
        const res = await fetch(`${app.base}${path}`);
        assert.match(res.headers.get('content-security-policy') ?? '', /default-src 'none'/, path);
        assert.equal(res.headers.get('x-frame-options'), 'DENY', path);
      }
      assert.equal(await (await fetch(`${app.base}/healthz`)).text(), 'ok');
    } finally {
      await app.close();
    }
  });
});

describe('entry API hardening', () => {
  const entry = (handle: string, extra: Record<string, unknown> = {}) => JSON.stringify({ handle, ...extra });

  async function withApp(fn: (app: Awaited<ReturnType<typeof startApp>>, setNow: (d: Date) => void) => Promise<void>, campaign = {}) {
    let now = DURING;
    const app = await startApp({ now: () => now, env: { ENTRY_RATE_LIMIT_PER_MINUTE: '1000' }, campaign });
    try {
      await fn(app, (d) => (now = d));
    } finally {
      await app.close();
    }
  }

  const send = (base: string, body: string, headers: Record<string, string>) =>
    fetch(`${base}/api/campaigns/spring/entries`, { method: 'POST', body, headers });

  it('tells unsigned callers nothing about the entry window', async () => {
    await withApp(async (app, setNow) => {
      for (const when of [new Date(OPEN.getTime() - 1000), AFTER]) {
        setNow(when);
        const res = await send(app.base, entry('anyone'), { 'content-type': 'application/json' });
        assert.equal(res.status, 401);
        assert.deepEqual(await res.json(), { error: 'missing_or_malformed_signature' });
      }
    });
  });

  it('allows no cross-origin calls from browsers', async () => {
    await withApp(async (app) => {
      const res = await fetch(app.entryUrl, {
        method: 'OPTIONS',
        headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' },
      });
      assert.equal(res.status, 405);
      assert.equal(res.headers.get('access-control-allow-origin'), null);
    });
  });

  it('accepts a signature up to 5 minutes old or ahead, and no more', async () => {
    await withApp(async (app) => {
      const at = (offsetMs: number, handle: string) => {
        const body = entry(handle);
        return send(app.base, body, signedHeaders(body, new Date(DURING.getTime() + offsetMs)));
      };
      assert.equal((await at(-300_000, 'old.ok')).status, 201);
      assert.equal((await at(300_000, 'ahead.ok')).status, 201);
      assert.deepEqual(await (await at(-301_000, 'too.old')).json(), { error: 'expired_signature' });
      assert.deepEqual(await (await at(301_000, 'too.far.ahead')).json(), { error: 'expired_signature' });
    });
  });

  it('refuses malformed timestamps, nonces and signatures', async () => {
    await withApp(async (app) => {
      const body = entry('mallory');
      const good = signedHeaders(body, DURING);
      const cases: [Record<string, string>, string][] = [
        [{ ...good, 'x-giveaway-timestamp': '1.7e9' }, 'missing_or_malformed_signature'],
        [{ ...good, 'x-giveaway-timestamp': '-1' }, 'missing_or_malformed_signature'],
        [{ ...good, 'x-giveaway-timestamp': '1'.repeat(13) }, 'missing_or_malformed_signature'],
        [{ ...good, 'x-giveaway-nonce': 'a'.repeat(15) }, 'missing_or_malformed_signature'],
        [{ ...good, 'x-giveaway-nonce': 'a'.repeat(129) }, 'missing_or_malformed_signature'],
        [{ ...good, 'x-giveaway-nonce': 'abc/def+ghi=jkl.mno' }, 'missing_or_malformed_signature'],
        [{ ...good, 'x-giveaway-signature': (good['x-giveaway-signature'] as string).replace('sha256=', 'SHA256=') }, 'invalid_signature'],
        [{ ...good, 'x-giveaway-signature': (good['x-giveaway-signature'] as string).slice(7) }, 'invalid_signature'],
        [{ ...good, 'x-giveaway-signature': '' }, 'missing_or_malformed_signature'],
      ];
      for (const [headers, error] of cases) {
        const res = await send(app.base, body, headers);
        assert.equal(res.status, 401, JSON.stringify(headers));
        assert.deepEqual(await res.json(), { error });
      }
      assert.equal(app.store.countEntries(app.campaign.id), 0);
    });
  });

  it('burns a nonce even when the entry is refused, so it can’t be reused for another body', async () => {
    await withApp(async (app) => {
      const nonce = 'nonce-used-once-0001';
      const bad = entry('not valid!');
      assert.equal((await send(app.base, bad, signedHeaders(bad, DURING, undefined, nonce))).status, 400);
      const good = entry('valid.handle');
      const again = await send(app.base, good, signedHeaders(good, DURING, undefined, nonce));
      assert.deepEqual(await again.json(), { error: 'replayed_request' });
      assert.equal(app.store.countEntries(app.campaign.id), 0);
    });
  });

  it('refuses an oversized body sent without a Content-Length', async () => {
    await withApp(async (app) => {
      const chunk = new TextEncoder().encode('x'.repeat(1024));
      let sent = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent++ < 4) controller.enqueue(chunk);
          else controller.close();
        },
      });
      const res = await fetch(app.entryUrl, {
        method: 'POST',
        body: stream,
        duplex: 'half',
        headers: { 'content-type': 'application/json' },
      } as RequestInit);
      assert.equal(res.status, 413);
    });
  });

  it('refuses a body that lies about its Content-Length', async () => {
    await withApp(async (app) => {
      const res = await rawPost(app.base, '/api/campaigns/spring/entries', 'x'.repeat(10), { 'content-length': '999999' });
      assert.equal(res, 413);
    });
  });

  it('refuses JSON that isn’t a plain object, or that carries extra keys', async () => {
    await withApp(async (app) => {
      const cases: [string, string][] = [
        ['null', 'invalid_body'],
        ['"julia"', 'invalid_body'],
        ['42', 'invalid_body'],
        ['true', 'invalid_body'],
        ['{"handle":"x","__proto__":{"admin":true}}', 'unexpected_fields'],
        ['{"handle":"x","constructor":{"prototype":{"admin":true}}}', 'unexpected_fields'],
        ['{"handle":12345}', 'invalid_handle'],
        ['{"handle":["julia"]}', 'invalid_handle'],
        ['{"handle":null}', 'invalid_handle'],
        ['{}', 'invalid_handle'],
        ['', 'invalid_json'],
      ];
      for (const [body, error] of cases) {
        const res = await send(app.base, body, signedHeaders(body, DURING));
        assert.equal(res.status, 400, body);
        assert.deepEqual(await res.json(), { error }, body);
      }
      assert.equal(({} as Record<string, unknown>).admin, undefined, 'no prototype pollution');
    });
  });

  it('refuses handles Instagram wouldn’t allow, including lookalike letters', async () => {
    await withApp(async (app) => {
      const accepted = ['a'.repeat(30), '@under_score', '_.', '0123'];
      const refused = ['a'.repeat(31), '@', '', ' ', 'јulia' /* Cyrillic j */, 'ｊulia' /* full-width */, 'jul ia', 'julia\u200b', 'ju-lia', '@@julia'];
      for (const handle of accepted) {
        const body = entry(handle);
        assert.equal((await send(app.base, body, signedHeaders(body, DURING))).status, 201, handle);
      }
      for (const handle of refused) {
        const body = entry(handle);
        const res = await send(app.base, body, signedHeaders(body, DURING));
        assert.deepEqual(await res.json(), { error: 'invalid_handle' }, JSON.stringify(handle));
      }
    });
  });

  it('takes passwords of 6 to 128 characters, unicode included', async () => {
    await withApp(
      async (app) => {
        const cases: [string, string, number][] = [
          ['six.chars', '123456', 201],
          ['max.chars', 'p'.repeat(128), 201],
          ['emoji.pass', '🌷🌷🌷-río', 201],
          ['five.chars', '12345', 400],
          ['too.long', 'p'.repeat(129), 400],
        ];
        for (const [handle, password, status] of cases) {
          const body = entry(handle, { password });
          assert.equal((await send(app.base, body, signedHeaders(body, DURING))).status, status, handle);
        }
        assert.equal(app.giveaway.winnerPassword(app.campaign, 'emoji.pass'), '🌷🌷🌷-río');
      },
      { entryPasswords: true },
    );
  });

  it('opens exactly at ENTRIES_OPEN_AT and closes exactly at ENTRIES_CLOSE_AT', async () => {
    await withApp(async (app, setNow) => {
      setNow(OPEN);
      const first = entry('first.second');
      assert.equal((await send(app.base, first, signedHeaders(first, OPEN))).status, 201);
      setNow(CLOSE);
      const last = entry('too.late');
      assert.deepEqual(await (await send(app.base, last, signedHeaders(last, CLOSE))).json(), { error: 'entries_closed' });
      setNow(new Date(CLOSE.getTime() - 1));
      const justIn = entry('just.in');
      assert.equal((await send(app.base, justIn, signedHeaders(justIn, CLOSE))).status, 201);
    });
  });

  it(
    'still refuses a replayed request after the data was deleted',
    async () => {
      await withApp(async (app) => {
        const body = entry('julia.k');
        const headers = signedHeaders(body, DURING);
        assert.equal((await send(app.base, body, headers)).status, 201);
        app.store.deleteCampaign(app.campaign.id);
        const replay = await send(app.base, body, headers);
        assert.deepEqual(await replay.json(), { error: 'replayed_request' });
        assert.equal(app.store.countEntries(app.campaign.id), 0);
      });
    },
  );
});

/** A POST whose Content-Length header we choose, which fetch won't allow. */
async function rawPost(base: string, path: string, body: string, headers: Record<string, string>): Promise<number> {
  const { request } = await import('node:http');
  const { port, hostname } = new URL(base);
  return new Promise((resolve, reject) => {
    const req = request({ host: hostname, port, path, method: 'POST', headers }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on('error', reject);
    req.end(body);
  });
}
