import { randomBytes } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Campaign } from '../src/campaigns.ts';
import { loadConfig, type Config } from '../src/config.ts';
import { signEntry } from '../src/crypto.ts';
import { Giveaway } from '../src/giveaway.ts';
import { createApp } from '../src/server.ts';
import { Store } from '../src/store.ts';

export const SECRET = 'test-secret-that-is-long-enough-1234567890';
export const ADMIN_PASSWORD = 'correct horse battery';
export const OPEN = new Date('2027-01-01T10:00:00Z');
export const CLOSE = new Date('2027-01-10T20:00:00Z');
export const DELETE = new Date('2027-01-24T20:00:00Z');
export const DURING = new Date('2027-01-05T12:00:00Z');
export const AFTER = new Date('2027-01-11T12:00:00Z');

export function testEnv(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    ENTRY_SECRET: SECRET,
    ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    ADMIN_PASSWORD,
    INSTAGRAM_LOGIN: 'instagram',
    INSTAGRAM_ACCESS_TOKEN: 'IGtoken-secret-value',
    DATA_DIR: '/tmp/unused',
    ...overrides,
  };
}

export function testConfig(overrides: Record<string, string | undefined> = {}): Config {
  return loadConfig(testEnv(overrides));
}

/** The account the fake Instagram API answers for. */
export const ACCOUNT = { id: '17841', username: 'organiser' };

/**
 * A fake Instagram API: one account, a list of posts, comments split into pages.
 * Answers both setups: Instagram login (`/me` is the account) and unified login
 * (`/me/assigned_instagram_accounts` lists it, posts live under its id).
 */
export function fakeInstagram(opts: {
  username?: string;
  /** Extra accounts shared with a unified login token. */
  otherAccounts?: { id: string; username: string }[];
  posts?: { id: string; shortcode: string }[];
  comments?: Record<string, { username: string; text: string; replies?: { username: string; text: string }[] }[]>;
  pageSize?: number;
}) {
  const username = opts.username ?? 'organiser';
  const posts = opts.posts ?? [{ id: 'm1', shortcode: 'ABC123' }];
  const pageSize = opts.pageSize ?? 2;
  const calls: string[] = [];

  const fetchImpl: typeof fetch = async (input) => {
    const url = new URL(String(input));
    url.pathname = url.pathname.replace(/^\/v\d+\.\d+/, '');
    calls.push(url.pathname);
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    const page = Number(url.searchParams.get('page') ?? 0);
    const paged = <T>(items: T[]) => {
      const slice = items.slice(page * pageSize, (page + 1) * pageSize);
      const next = new URL(url);
      next.searchParams.set('page', String(page + 1));
      return { data: slice, ...((page + 1) * pageSize < items.length ? { paging: { next: next.toString() } } : {}) };
    };

    if (url.pathname === '/me') return json({ user_id: ACCOUNT.id, username });
    if (url.pathname === '/me/assigned_instagram_accounts') {
      return json({ data: [{ id: ACCOUNT.id, username }, ...(opts.otherAccounts ?? [])] });
    }
    if (url.pathname === '/me/media' || url.pathname === `/${ACCOUNT.id}/media`) {
      return json(
        paged(posts.map((p) => ({ id: p.id, shortcode: p.shortcode, permalink: `https://www.instagram.com/p/${p.shortcode}/` }))),
      );
    }
    const commentsMatch = /^\/(\w+)\/comments$/.exec(url.pathname);
    if (commentsMatch) {
      const list = opts.comments?.[commentsMatch[1] as string];
      if (!list) return json({ error: { message: 'Unsupported get request.' } }, 400);
      return json(
        paged(
          list.map((c, i) => ({
            id: `c${i}`,
            username: c.username,
            text: c.text,
            timestamp: '2027-01-02T10:00:00+0000',
            ...(c.replies ? { replies: { data: c.replies.map((r, j) => ({ id: `r${i}-${j}`, ...r })) } } : {}),
          })),
        ),
      );
    }
    return json({ error: { message: 'Unknown path' } }, 404);
  };

  return { fetch: fetchImpl, calls };
}

/** The campaign every test app starts with, unless it asks for none. */
export function testCampaign(overrides: Partial<Campaign> = {}): Campaign {
  return {
    id: 'spring',
    name: 'Spring Giveaway',
    createdAt: OPEN,
    entriesOpenAt: OPEN,
    entriesCloseAt: CLOSE,
    deleteDataAt: DELETE,
    timezone: 'UTC',
    minMentions: 2,
    excludedHandles: [],
    includeReplies: false,
    entryPasswords: false,
    look: 'lilac',
    ...overrides,
  };
}

export async function startApp(opts: {
  env?: Record<string, string | undefined>;
  now?: () => Date;
  fetch?: typeof fetch;
  /** Settings for the 'spring' campaign, or null for an install with no campaign yet. */
  campaign?: Partial<Campaign> | null;
} = {}) {
  const config = testConfig(opts.env);
  const store = new Store(':memory:');
  const giveaway = new Giveaway(config, store, opts.fetch);
  const campaign = testCampaign(opts.campaign ?? {});
  if (opts.campaign !== null) store.saveCampaign(campaign);
  const server = createApp({ giveaway, now: opts.now ?? (() => DURING) });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    base,
    config,
    campaign,
    /** Where the 'spring' campaign takes entries. */
    entryUrl: `${base}/api/campaigns/${campaign.id}/entries`,
    store,
    giveaway,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

export function signedHeaders(body: string, now: Date, secret = SECRET, nonce = randomBytes(16).toString('hex'), campaignId = 'spring') {
  const timestamp = String(Math.floor(now.getTime() / 1000));
  return {
    'content-type': 'application/json',
    'x-giveaway-timestamp': timestamp,
    'x-giveaway-nonce': nonce,
    'x-giveaway-signature': signEntry(secret, timestamp, nonce, campaignId, body),
  };
}

/** Signs in through the login form and returns the session cookie ("name=value"). */
export async function signIn(base: string, headers: Record<string, string> = {}): Promise<string> {
  const res = await fetch(`${base}/admin/login`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base, ...headers },
    body: new URLSearchParams({ password: ADMIN_PASSWORD }),
  });
  if (res.status !== 303) throw new Error(`sign-in failed with HTTP ${res.status}`);
  return (res.headers.get('set-cookie') ?? '').split(';')[0] as string;
}

/** A form POST to an admin page, from our own origin unless headers say otherwise. */
export function adminPost(base: string, cookie: string, path: string, fields: Record<string, string> = {}, headers: Record<string, string> = {}) {
  return fetch(`${base}${path}`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base, cookie, ...headers },
    body: new URLSearchParams(fields),
  });
}

/** A GET with the path sent byte for byte (fetch would normalise "../" and "%2e%2e" first). */
export function rawGet(base: string, path: string): Promise<{ status: number; body: string }> {
  const { port, hostname } = new URL(base);
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: hostname, port, path, method: 'GET' }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end();
  });
}
