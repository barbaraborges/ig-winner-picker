import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AdminAuth, parseCookies, SESSION_COOKIE } from './auth.ts';
import {
  CAMPAIGN_ID,
  defaultCampaignSettings,
  formValuesFromCampaign,
  readCampaignForm,
  themeFor,
  validateCampaignForm,
  type Campaign,
} from './campaigns.ts';
import { handleEntry, MAX_ENTRY_BODY_BYTES } from './entries.ts';
import { entryWindow, type Giveaway } from './giveaway.ts';
import { InstagramError, parseShortcode } from './instagram.ts';
import {
  campaignFormPage,
  campaignsPage,
  dashboardPage,
  drawPage,
  loginPage,
  privacyPage,
  stagePage,
  themeCss,
  type CampaignsState,
  type CheckResult,
  type DashboardState,
} from './pages.ts';
import type { CampaignLook } from './presets.ts';
import { RateLimiter } from './rate-limit.ts';

const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));
const MAX_FORM_BYTES = 8192;

const CONTENT_TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

const SECURITY_HEADERS: Record<string, string> = {
  'content-security-policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; " +
    "connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  // Not "no-referrer": with it, browsers send "Origin: null" on our own form
  // posts, and the same-origin check below would refuse every admin action.
  'referrer-policy': 'same-origin',
  'cross-origin-opener-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  // Keeps every response out of search results, not only the HTML pages
  // (which also carry a robots meta tag). No robots.txt on purpose: a crawler
  // that's told not to visit never sees this header.
  'x-robots-tag': 'noindex, nofollow',
};

export interface AppOptions {
  giveaway: Giveaway;
  now?: () => Date;
}

export function createApp({ giveaway, now = () => new Date() }: AppOptions): Server {
  const { config } = giveaway;
  const auth = new AdminAuth(config.adminPassword);
  const entryLimiter = new RateLimiter(config.entryRateLimitPerMinute, 60_000);

  const clientIp = (req: IncomingMessage): string => {
    if (config.trustProxy) {
      // With a reverse proxy, the last address it appended is the one it saw connecting.
      const forwarded = String(req.headers['x-forwarded-for'] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
      const last = forwarded.at(-1);
      if (last) return last;
    }
    return req.socket.remoteAddress ?? 'unknown';
  };

  const isHttps = (req: IncomingMessage): boolean =>
    config.trustProxy ? req.headers['x-forwarded-proto'] === 'https' : 'encrypted' in req.socket;

  const sessionToken = (req: IncomingMessage) => parseCookies(req.headers.cookie)[SESSION_COOKIE];
  const signedIn = (req: IncomingMessage) => auth.isValid(sessionToken(req), now().getTime());

  /** Admin POSTs must come from our own pages (on top of the SameSite=Strict cookie). */
  const sameOrigin = (req: IncomingMessage): boolean => {
    const host = req.headers.host;
    const source = req.headers.origin ?? req.headers.referer;
    if (!host || !source || source === 'null') return false;
    try {
      return new URL(source).host === host;
    } catch {
      return false;
    }
  };

  const dashboardState = (campaign: Campaign, extra: Partial<DashboardState> = {}): DashboardState => {
    const draws = giveaway.store.listDraws(campaign.id);
    return {
      config,
      campaign,
      now: now(),
      window: entryWindow(campaign, now()),
      entryCount: giveaway.store.countEntries(campaign.id),
      token: giveaway.tokenStatus(),
      draws,
      lastPostUrl: draws[0]?.postUrl ?? '',
      ...extra,
    };
  };

  const campaignsState = (extra: Partial<CampaignsState> = {}): CampaignsState => ({
    config,
    now: now(),
    campaigns: giveaway.store.listCampaigns().map((campaign) => ({
      campaign,
      window: entryWindow(campaign, now()),
      entryCount: giveaway.store.countEntries(campaign.id),
    })),
    token: giveaway.tokenStatus(),
    timezone: giveaway.defaultTimezone(),
    ...extra,
  });

  const defaultLook = (): CampaignLook => (config.hasThemeFile ? 'theme' : 'lilac');

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;
    const method = req.method ?? 'GET';

    if (path === '/healthz') return send(res, 200, 'ok', 'text/plain; charset=utf-8');

    const entryMatch = /^\/api\/campaigns\/([^/]+)\/entries$/.exec(path);
    if (entryMatch) {
      if (method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' });
      if (!entryLimiter.hit(clientIp(req), now().getTime())) return sendJson(res, 429, { error: 'too_many_requests' });
      const campaignId = entryMatch[1] as string;
      // Unknown ids are answered after the signature check, like everything else.
      if (!CAMPAIGN_ID.test(campaignId)) return sendJson(res, 401, { error: 'invalid_signature' });
      const body = await readBody(req, MAX_ENTRY_BODY_BYTES);
      if (body === null) return sendJson(res, 413, { error: 'body_too_large' });
      const result = handleEntry(config, giveaway.store, campaignId, { body, headers: req.headers }, now());
      return sendJson(res, result.status, result.body);
    }
    if (path === '/api/entries') return sendJson(res, 404, { error: 'use_the_campaign_entry_url' });

    if (path === '/theme.css') return send(res, 200, themeCss(config.theme, { lookSwatches: config.theme.colors }), 'text/css; charset=utf-8');
    const themeMatch = /^\/theme\/([a-z0-9-]{1,40})\.css$/.exec(path);
    if (themeMatch) {
      // Colours only, so it needs no session: the stage tab and the login page can load it.
      const campaign = giveaway.store.getCampaign(themeMatch[1] as string);
      return send(res, 200, themeCss(campaign ? themeFor(config, campaign) : config.theme), 'text/css; charset=utf-8');
    }
    if (path.startsWith('/assets/')) return serveFile(res, PUBLIC_DIR, path.slice('/assets/'.length));
    if (path.startsWith('/brand/')) return serveFile(res, config.brandDir, path.slice('/brand/'.length));

    if (path === '/') return redirect(res, '/admin');

    // Public, for people who enter. Only there once PRIVACY_OPERATOR and PRIVACY_CONTACT are set.
    if (path === '/privacy' && config.privacy && (method === 'GET' || method === 'HEAD')) {
      const campaigns = giveaway.store.listCampaigns();
      return sendHtml(res, 200, privacyPage({ theme: config.theme, privacy: config.privacy, campaigns, now: now() }));
    }

    if (path === '/admin/login') {
      if (method === 'GET') return sendHtml(res, 200, loginPage(config.theme));
      if (method === 'POST') {
        if (!sameOrigin(req)) return send(res, 403, 'Forbidden', 'text/plain; charset=utf-8');
        const form = await readForm(req);
        const result = auth.login(form?.get('password') ?? '', clientIp(req), now().getTime());
        if (result === 'rate_limited') {
          return sendHtml(res, 429, loginPage(config.theme, 'Too many attempts. Wait 15 minutes and try again.'));
        }
        if (!result) return sendHtml(res, 401, loginPage(config.theme, 'Wrong password.'));
        res.setHeader('set-cookie', AdminAuth.cookie(result, isHttps(req)));
        return redirect(res, '/admin');
      }
    }

    if (path === '/admin' || path.startsWith('/admin/')) {
      if (!signedIn(req)) {
        if (method === 'GET') return redirect(res, '/admin/login');
        return send(res, 401, 'Sign in first', 'text/plain; charset=utf-8');
      }
      if (method === 'POST' && !sameOrigin(req)) return send(res, 403, 'Forbidden', 'text/plain; charset=utf-8');

      if (path === '/admin' && method === 'GET') {
        // First visit: straight to the form for the first campaign.
        if (giveaway.store.listCampaigns().length === 0) return redirect(res, '/admin/campaigns/new');
        const notice = url.searchParams.get('notice');
        return sendHtml(res, 200, campaignsPage(campaignsState(notice ? { notice: noticeFor(notice) } : {})));
      }

      if (path === '/admin/logout' && method === 'POST') {
        auth.logout(sessionToken(req));
        res.setHeader('set-cookie', AdminAuth.clearCookie(isHttps(req)));
        return redirect(res, '/admin/login');
      }

      if (path === '/admin/refresh-token' && method === 'POST') {
        try {
          await giveaway.refreshToken();
          return redirect(res, '/admin?notice=token_refreshed');
        } catch (err) {
          return sendHtml(res, 502, campaignsPage(campaignsState({ notice: { kind: 'error', text: errorMessage(err) } })));
        }
      }

      if (path === '/admin/campaigns/new') {
        const firstRun = giveaway.store.listCampaigns().length === 0;
        if (method === 'GET') {
          // With no place to suggest, the times are shown on UTC's clock until a place is picked.
          const timezone = giveaway.suggestedTimezone();
          const values = { ...formValuesFromCampaign(defaultCampaignSettings(now(), defaultLook(), timezone || 'UTC')), timezone };
          return sendHtml(res, 200, campaignFormPage({ config, firstRun, entryCount: 0, values, errors: {} }));
        }
        if (method === 'POST') {
          const form = await readForm(req);
          if (!form) return send(res, 413, 'Too large', 'text/plain; charset=utf-8');
          const values = readCampaignForm(form);
          const result = validateCampaignForm(values, { now: now(), hasThemeFile: config.hasThemeFile });
          if (!result.ok) return sendHtml(res, 400, campaignFormPage({ config, firstRun, entryCount: 0, values, errors: result.errors }));
          const campaign = giveaway.createCampaign(result.settings, now());
          return redirect(res, `/admin/campaigns/${campaign.id}?notice=created`);
        }
      }

      const campaignMatch = /^\/admin\/campaigns\/([a-z0-9-]{1,40})(?:\/(edit|check|draw|delete))?$/.exec(path);
      if (campaignMatch) {
        const campaign = giveaway.store.getCampaign(campaignMatch[1] as string);
        if (!campaign) return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
        const action = campaignMatch[2];
        const base = `/admin/campaigns/${campaign.id}`;

        if (!action && method === 'GET') {
          const notice = url.searchParams.get('notice');
          return sendHtml(res, 200, dashboardPage(dashboardState(campaign, notice ? { notice: noticeFor(notice) } : {})));
        }

        if (action === 'edit') {
          const entryCount = giveaway.store.countEntries(campaign.id);
          if (method === 'GET') {
            const values = formValuesFromCampaign(campaign);
            return sendHtml(res, 200, campaignFormPage({ config, campaign, firstRun: false, entryCount, values, errors: {} }));
          }
          if (method === 'POST') {
            const form = await readForm(req);
            if (!form) return send(res, 413, 'Too large', 'text/plain; charset=utf-8');
            const values = readCampaignForm(form);
            const result = validateCampaignForm(values, {
              now: now(),
              hasThemeFile: config.hasThemeFile,
              existing: { campaign, entryCount },
            });
            if (!result.ok) {
              return sendHtml(res, 400, campaignFormPage({ config, campaign, firstRun: false, entryCount, values, errors: result.errors }));
            }
            giveaway.updateCampaign(campaign, result.settings);
            return redirect(res, `${base}?notice=saved`);
          }
        }

        if (action === 'check' && method === 'POST') {
          const postUrl = (await readForm(req))?.get('postUrl')?.trim() ?? '';
          let check: CheckResult;
          if (!parseShortcode(postUrl)) {
            check = { ok: false, postUrl, message: 'That does not look like an Instagram post URL.' };
          } else {
            try {
              const r = await giveaway.checkPost(campaign, postUrl);
              check = { ok: true, postUrl, accountUsername: r.account.username, stats: r.stats, registeredQualifying: r.registeredQualifying };
            } catch (err) {
              check = { ok: false, postUrl, message: errorMessage(err) };
            }
          }
          return sendHtml(res, 200, dashboardPage(dashboardState(campaign, { check, lastPostUrl: postUrl })));
        }

        if (action === 'draw' && method === 'POST') {
          const postUrl = (await readForm(req))?.get('postUrl')?.trim() ?? '';
          if (!parseShortcode(postUrl)) {
            return sendHtml(res, 400, dashboardPage(dashboardState(campaign, { lastPostUrl: postUrl, notice: { kind: 'error', text: 'That does not look like an Instagram post URL.' } })));
          }
          try {
            const draw = await giveaway.draw(campaign, postUrl, now());
            return redirect(res, `/admin/draws/${draw.id}`);
          } catch (err) {
            return sendHtml(res, 502, dashboardPage(dashboardState(campaign, { lastPostUrl: postUrl, notice: { kind: 'error', text: errorMessage(err) } })));
          }
        }

        if (action === 'delete' && method === 'POST') {
          const confirm = (await readForm(req))?.get('confirm');
          if (confirm !== 'DELETE') {
            return sendHtml(res, 400, dashboardPage(dashboardState(campaign, { notice: { kind: 'error', text: 'Type DELETE to confirm.' } })));
          }
          giveaway.store.deleteCampaign(campaign.id);
          return redirect(res, '/admin?notice=deleted');
        }
      }

      const drawMatch = /^\/admin\/(draws|stage)\/([\w-]{8,64})$/.exec(path);
      if (drawMatch && method === 'GET') {
        const draw = giveaway.store.getDraw(drawMatch[2] as string);
        const campaign = draw ? giveaway.store.getCampaign(draw.campaignId) : null;
        if (!draw || !campaign) return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
        if (drawMatch[1] === 'stage') return sendHtml(res, 200, stagePage(themeFor(config, campaign), campaign, draw));
        let password: string | null = null;
        let passwordUnreadable = false;
        if (draw.winnerHandle) {
          try {
            password = giveaway.winnerPassword(campaign, draw.winnerHandle);
          } catch {
            // Sealed with another ENCRYPTION_KEY: still show the draw, just not the password.
            passwordUnreadable = true;
            console.error(JSON.stringify({ level: 'error', msg: 'winner password could not be decrypted', draw: draw.id }));
          }
        }
        return sendHtml(res, 200, drawPage(config, campaign, draw, password, passwordUnreadable));
      }
    }

    return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
  }

  return createServer((req, res) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    if (isHttps(req)) res.setHeader('strict-transport-security', 'max-age=31536000');
    route(req, res).catch((err: unknown) => {
      console.error(JSON.stringify({ level: 'error', msg: 'request failed', path: req.url?.split('?')[0], error: String(err) }));
      if (!res.headersSent) send(res, 500, 'Something went wrong', 'text/plain; charset=utf-8');
      else res.end();
    });
  });
}

function noticeFor(code: string): DashboardState['notice'] {
  if (code === 'created') return { kind: 'ok', text: 'Campaign created. Send your website the entry URL below.' };
  if (code === 'saved') return { kind: 'ok', text: 'Changes saved.' };
  if (code === 'deleted') return { kind: 'ok', text: 'The campaign was deleted, with all its entries, passwords and draws.' };
  if (code === 'token_refreshed') return { kind: 'ok', text: 'Instagram token refreshed for another 60 days.' };
  return undefined;
}

function errorMessage(err: unknown): string {
  return err instanceof InstagramError ? err.message : 'Something went wrong. Check the server logs.';
}

async function readBody(req: IncomingMessage, limit: number): Promise<string | null> {
  const declared = Number(req.headers['content-length'] ?? 0);
  if (declared > limit) {
    req.resume();
    return null;
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) return null;
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function readForm(req: IncomingMessage): Promise<URLSearchParams | null> {
  const body = await readBody(req, MAX_FORM_BYTES);
  return body === null ? null : new URLSearchParams(body);
}

async function serveFile(res: ServerResponse, dir: string, name: string): Promise<void> {
  const type = CONTENT_TYPES[extname(name).toLowerCase()];
  const root = resolve(dir) + sep;
  const file = resolve(join(dir, name));
  if (!type || !/^[\w.-]+$/.test(name) || !file.startsWith(root)) return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
  try {
    const content = await readFile(file);
    res.setHeader('cache-control', 'no-cache');
    return send(res, 200, content, type);
  } catch {
    return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
  }
}

function send(res: ServerResponse, status: number, body: string | Buffer, type: string): void {
  res.statusCode = status;
  res.setHeader('content-type', type);
  res.end(body);
}

function sendHtml(res: ServerResponse, status: number, body: string): void {
  res.setHeader('cache-control', 'no-store');
  send(res, status, body, 'text/html; charset=utf-8');
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.setHeader('cache-control', 'no-store');
  send(res, status, JSON.stringify(body), 'application/json; charset=utf-8');
}

function redirect(res: ServerResponse, location: string): void {
  res.statusCode = 303;
  res.setHeader('location', location);
  res.end();
}
