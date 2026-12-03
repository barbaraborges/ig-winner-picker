/**
 * Reads comments through the official Instagram API with Instagram Login
 * (graph.instagram.com), for posts on your own business or creator account.
 *
 * Docs:
 * - Comments on a post: https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-media/comments
 * - Comment fields:     https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-comment
 * - Your posts:         https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media
 * - Tokens:             https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/business-login
 *
 * Access tokens travel in URLs (that's how this API takes them), so nothing
 * here ever logs a URL or puts one in an error message.
 */

export interface IgComment {
  id: string;
  username: string;
  text: string;
  timestamp: string;
  isReply: boolean;
}

export interface IgAccount {
  id: string;
  username: string;
}

export interface IgMedia {
  id: string;
  permalink: string;
  shortcode?: string;
  commentsCount?: number;
}

export class InstagramError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InstagramError';
  }
}

type Fetch = typeof globalThis.fetch;

export interface InstagramClientOptions {
  getToken: () => string | undefined;
  userId: string;
  apiVersion: string;
  fetch?: Fetch;
  baseUrl?: string;
}

const MAX_MEDIA_PAGES = 40;
const MAX_COMMENT_PAGES = 2000;

export class InstagramClient {
  private readonly opts: Required<Omit<InstagramClientOptions, 'apiVersion'>> & { apiVersion: string };

  constructor(opts: InstagramClientOptions) {
    this.opts = { fetch: globalThis.fetch, baseUrl: 'https://graph.instagram.com', ...opts };
  }

  get configured(): boolean {
    return Boolean(this.opts.getToken());
  }

  async getAccount(): Promise<IgAccount> {
    const data = await this.get(this.url('me', { fields: 'user_id,username' }));
    const id = String(data.user_id ?? data.id ?? '');
    const username = String(data.username ?? '').toLowerCase();
    if (!id || !username) throw new InstagramError('Instagram did not return the account details.');
    return { id, username };
  }

  /** Finds one of your posts from its URL. The API has no lookup by URL, so this pages through your posts. */
  async findMediaByUrl(postUrl: string): Promise<IgMedia> {
    const shortcode = parseShortcode(postUrl);
    if (!shortcode) throw new InstagramError('That does not look like an Instagram post URL (…/p/<code>/ or …/reel/<code>/).');

    let next: string | undefined = this.url(`${this.opts.userId}/media`, {
      fields: 'id,permalink,shortcode,comments_count',
      limit: '50',
    });
    for (let page = 0; next && page < MAX_MEDIA_PAGES; page++) {
      const data = await this.get(next);
      for (const item of asArray(data.data)) {
        const permalink = String(item.permalink ?? '');
        if (item.shortcode === shortcode || parseShortcode(permalink) === shortcode) {
          return {
            id: String(item.id),
            permalink,
            shortcode,
            ...(typeof item.comments_count === 'number' ? { commentsCount: item.comments_count } : {}),
          };
        }
      }
      next = nextPage(data);
    }
    throw new InstagramError('No post with that URL was found on the connected Instagram account.');
  }

  /** Every top-level comment (and replies, if asked), following all pages. */
  async listComments(mediaId: string, includeReplies: boolean): Promise<IgComment[]> {
    const fields = includeReplies
      ? 'id,text,timestamp,username,replies{id,text,timestamp,username}'
      : 'id,text,timestamp,username';
    const comments: IgComment[] = [];
    let next: string | undefined = this.url(`${mediaId}/comments`, { fields });

    for (let page = 0; next; page++) {
      if (page >= MAX_COMMENT_PAGES) throw new InstagramError('Stopped after too many pages of comments.');
      const data = await this.get(next);
      for (const item of asArray(data.data)) {
        const comment = toComment(item, false);
        if (comment) comments.push(comment);
        if (includeReplies && isObject(item.replies)) {
          let replies: Record<string, unknown> | undefined = item.replies;
          for (let replyPage = 0; replies; replyPage++) {
            if (replyPage >= MAX_COMMENT_PAGES) throw new InstagramError('Stopped after too many pages of replies.');
            for (const reply of asArray(replies.data)) {
              const r = toComment(reply, true);
              if (r) comments.push(r);
            }
            const nextReplies = nextPage(replies);
            replies = nextReplies ? await this.get(nextReplies) : undefined;
          }
        }
      }
      next = nextPage(data);
    }
    return comments;
  }

  /** Swaps a long-lived token for a fresh one (another 60 days). The token must be at least 24 hours old. */
  async refreshToken(): Promise<{ accessToken: string; expiresAt: Date }> {
    const data = await this.get(
      `${this.opts.baseUrl}/refresh_access_token?` +
        new URLSearchParams({ grant_type: 'ig_refresh_token', access_token: this.token() }).toString(),
    );
    const accessToken = typeof data.access_token === 'string' ? data.access_token : '';
    const expiresIn = typeof data.expires_in === 'number' ? data.expires_in : 0;
    if (!accessToken || !expiresIn) throw new InstagramError('Instagram did not return a new token.');
    return { accessToken, expiresAt: new Date(Date.now() + expiresIn * 1000) };
  }

  private token(): string {
    const token = this.opts.getToken();
    if (!token) throw new InstagramError('No Instagram access token is configured (INSTAGRAM_ACCESS_TOKEN).');
    return token;
  }

  private url(path: string, params: Record<string, string>): string {
    const version = this.opts.apiVersion ? `/${this.opts.apiVersion}` : '';
    const query = new URLSearchParams({ ...params, access_token: this.token() });
    return `${this.opts.baseUrl}${version}/${path}?${query.toString()}`;
  }

  private async get(url: string): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await this.opts.fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
    } catch {
      throw new InstagramError('Could not reach Instagram. Check the server’s internet connection and try again.');
    }
    let data: unknown;
    try {
      data = await response.json();
    } catch {
      throw new InstagramError(`Instagram answered with HTTP ${response.status} and no readable body.`);
    }
    if (!response.ok || !isObject(data)) {
      const message = isObject(data) && isObject(data.error) && typeof data.error.message === 'string'
        ? data.error.message
        : `HTTP ${response.status}`;
      throw new InstagramError(`Instagram refused the request: ${message}`);
    }
    return data;
  }
}

export function parseShortcode(postUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(postUrl.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (!/(^|\.)instagram\.com$/.test(url.hostname)) return null;
  const match = /\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/.exec(url.pathname);
  return match?.[1] ?? null;
}

function toComment(item: Record<string, unknown>, isReply: boolean): IgComment | null {
  const username = typeof item.username === 'string' ? item.username.toLowerCase() : '';
  if (!username) return null;
  return {
    id: String(item.id ?? ''),
    username,
    text: typeof item.text === 'string' ? item.text : '',
    timestamp: typeof item.timestamp === 'string' ? item.timestamp : '',
    isReply,
  };
}

function nextPage(data: Record<string, unknown>): string | undefined {
  return isObject(data.paging) && typeof data.paging.next === 'string' ? data.paging.next : undefined;
}

function asArray(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isObject) : [];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
