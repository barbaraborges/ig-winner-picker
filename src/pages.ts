import type { Campaign, CampaignErrors, CampaignField, CampaignFormValues } from './campaigns.ts';
import { isPlaceTimezone, themeFor, timezoneLabel, timezoneOptions, type TimezoneOption } from './campaigns.ts';
import type { Config, Privacy, Theme } from './config.ts';
import type { EntryWindow, TokenStatus } from './giveaway.ts';
import { html, jsonForScript, SafeHtml } from './html.ts';
import { PRESETS, type CampaignLook } from './presets.ts';
import type { DrawRecord, DrawStats } from './store.ts';

function layout(title: string, body: SafeHtml, opts: { stylesheet?: string; bodyClass?: string; themeHref?: string } = {}): string {
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
<title>${title}</title>
<link rel="stylesheet" href="${opts.themeHref ?? '/theme.css'}">
<link rel="stylesheet" href="${opts.stylesheet ?? '/assets/admin.css'}">
</head>
<body class="${opts.bodyClass ?? 'admin'}">
${opts.bodyClass ? '' : html`<a class="skip-link" href="#main">Skip to content</a>`}
${body}
</body>
</html>`.value;
}

/** Each campaign's pages use its own colours. */
export const campaignThemeHref = (campaign: Pick<Campaign, 'id'>) => `/theme/${campaign.id}.css`;

function formatDate(date: Date, timezone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(date);
}

function shortDate(date: Date, timezone: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: timezone, day: 'numeric', month: 'short' }).format(date);
}

/** A raffle ticket: a stub with one label and value, a perforation, and the body. */
function ticket(o: {
  id: string;
  title: SafeHtml | string;
  stubLabel: string;
  stubValue: string | number;
  body: SafeHtml;
  className?: string;
}): SafeHtml {
  return html`<section class="ticket ${o.className ?? ''}" id="${o.id}" aria-labelledby="${o.id}-title">
    <div class="stub" aria-hidden="true"><span class="stub-label">${o.stubLabel}</span><span class="stub-value ${typeof o.stubValue === 'string' ? 'word' : ''}">${o.stubValue}</span></div>
    <div class="ticket-body">
      <h2 id="${o.id}-title">${o.title}</h2>
      ${o.body}
    </div>
  </section>`;
}

const PRODUCT_NAME = 'IG Winner Picker';
/** Opens in a new tab: say so to screen reader users. */
const NEW_TAB = html`<span class="sr-only"> (opens in a new tab)</span>`;

const ICON_BACK = new SafeHtml(
  '<svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M12.5 4.5 7 10l5.5 5.5"/></svg>',
);
const ICON_OPEN = new SafeHtml(
  '<svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M8 4.5H4.5v11h11V12M11 4.5h4.5V9M15.5 4.5 9 11"/></svg>',
);

const SIGN_OUT = html`<form method="post" action="/admin/logout"><button type="submit" class="ghost">Sign out</button></form>`;

function topbar(theme: Theme, heading: string, subtitle?: SafeHtml | string, action?: SafeHtml): SafeHtml {
  return html`<header class="topbar">
  <div class="brand">
    ${theme.logo ? html`<img class="brand-logo" src="${theme.logo.src}" alt="${theme.logo.alt}">` : ''}
    <div>
      <h1>${heading}</h1>
      ${subtitle ? html`<p class="muted">${subtitle}</p>` : ''}
    </div>
  </div>
  ${action ?? ''}
</header>`;
}

const backLink = (href: string, label: string) => html`<a class="with-icon" href="${href}">${ICON_BACK}${label}</a>`;

export function loginPage(theme: Theme, error?: string): string {
  return layout(
    `Sign in · ${PRODUCT_NAME}`,
    html`<main id="main" class="narrow">
  ${topbar(theme, PRODUCT_NAME, 'Admin')}
  <div class="tickets solo">
  <section class="ticket" aria-labelledby="login-title">
    <div class="stub" aria-hidden="true"><span class="stub-label">Admit</span><span class="stub-value">one</span></div>
    <form method="post" action="/admin/login" class="ticket-body stack">
      <h2 id="login-title" class="sr-only">Sign in</h2>
      <label for="password">Admin password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" required autofocus${
        error ? html` aria-invalid="true" aria-describedby="password-error"` : ''
      }>
      ${error ? html`<p class="error" id="password-error" role="alert">${error}</p>` : ''}
      <button type="submit">Sign in</button>
    </form>
  </section>
  </div>
</main>`,
  );
}

const WINDOW_LABEL: Record<EntryWindow, string> = {
  upcoming: 'Not open yet',
  open: 'Open',
  closed: 'Closed',
};

type Notice = { kind: 'ok' | 'error'; text: string };

const noticeHtml = (notice?: Notice) =>
  notice ? html`<p class="notice ${notice.kind}" role="status">${notice.text}</p>` : '';

// ── All campaigns ───────────────────────────────────────────────────────────

export interface CampaignsState {
  config: Config;
  now: Date;
  campaigns: { campaign: Campaign; window: EntryWindow; entryCount: number }[];
  token: TokenStatus;
  /** For dates that belong to no campaign (the token's expiry). */
  timezone: string;
  notice?: Notice;
}

export function campaignsPage(s: CampaignsState): string {
  const { config } = s;
  return layout(
    `Campaigns · ${PRODUCT_NAME}`,
    html`${topbar(config.theme, PRODUCT_NAME, 'Your giveaways', SIGN_OUT)}
<main id="main">
  ${noticeHtml(s.notice)}
  <div class="page-actions">
    <a class="button" href="/admin/campaigns/new">New campaign</a>
  </div>

  <div class="tickets">
  ${s.campaigns.map(({ campaign: c, window, entryCount }) => {
    const date = (d: Date) => formatDate(d, c.timezone);
    return ticket({
      id: `campaign-${c.id}`,
      title: html`<a class="ticket-link" href="/admin/campaigns/${c.id}">${c.name}</a>`,
      stubLabel: 'Tickets',
      stubValue: entryCount,
      body: html`<p><span class="pill ${window}">${WINDOW_LABEL[window]}</span></p>
      <dl class="facts">
        <div class="sr-only"><dt>Entries so far</dt><dd>${entryCount}</dd></div>
        <div><dt>Opens</dt><dd>${date(c.entriesOpenAt)}</dd></div>
        <div><dt>Closes</dt><dd>${date(c.entriesCloseAt)}</dd></div>
        <div><dt>Deleted on</dt><dd>${date(c.deleteDataAt)}</dd></div>
      </dl>`,
    });
  })}
  ${instagramTicket(s.token, s.now, (d) => formatDate(d, s.timezone))}
  </div>
</main>`,
  );
}

function instagramTicket(token: TokenStatus, now: Date, date: (d: Date) => string): SafeHtml {
  const daysLeft = token.expiresAt ? Math.floor((token.expiresAt.getTime() - now.getTime()) / 86_400_000) : null;
  const refreshable = token.login === 'instagram';
  return ticket({
    id: 'instagram',
    title: 'Instagram',
    className: 'wide',
    stubLabel: token.expiresAt ? 'Token ends' : 'Token',
    stubValue: token.expiresAt ? shortDate(token.expiresAt, 'UTC') : token.source === 'missing' ? 'None' : 'Set',
    body: token.source === 'missing'
      ? html`<p class="error">No access token. Set <code>INSTAGRAM_ACCESS_TOKEN</code> to fetch comments.</p>`
      : !refreshable
        ? html`<p>One access token for every campaign, from Meta's unified login.</p>
          <p class="muted">If you set it to expire in Meta's configuration, generate a new one there before it ends.</p>`
        : html`<p>One access token for every campaign, from ${token.source === 'refreshed' ? 'the last refresh here' : 'the environment'}${
            token.expiresAt ? html`, valid until <strong>${date(token.expiresAt)}</strong>` : ''
          }.</p>
          ${daysLeft !== null && daysLeft < 10 ? html`<p class="error">The token expires in ${daysLeft} days. Refresh it now.</p>` : ''}
          ${token.source === 'environment' ? html`<p class="muted">Instagram tokens last 60 days. Refreshing gives another 60 (the token must be at least a day old).</p>` : ''}
          <form method="post" action="/admin/refresh-token"><button type="submit" class="secondary">Refresh token</button></form>`,
  });
}

// ── The campaign form ───────────────────────────────────────────────────────

export interface CampaignFormState {
  config: Config;
  /** Editing this campaign; creating a new one when absent. */
  campaign?: Campaign;
  /** No campaign exists yet: this is the admin's first visit. */
  firstRun: boolean;
  entryCount: number;
  values: CampaignFormValues;
  errors: CampaignErrors;
}

const FIELD_ORDER: CampaignField[] = [
  'name',
  'look',
  'timezone',
  'entriesOpenAt',
  'entriesCloseAt',
  'deleteDataAt',
  'minMentions',
  'excludedHandles',
  'includeReplies',
  'entryPasswords',
];

/** The element a field's label and error point to. For the colours, the first option. */
const fieldId = (field: CampaignField) => (field === 'look' ? 'look-lilac' : `field-${field}`);

/**
 * The form's timezones, plus the current value if it's a place the list leaves
 * out (e.g. Europe/Lisbon, which keeps London's clock). With no place yet, or
 * an older campaign on UTC, the list starts with an empty choice, so the
 * required select makes the organiser pick one.
 */
function timezoneChoices(current: string): TimezoneOption[] {
  const all = timezoneOptions();
  if (all.some((o) => o.id === current)) return all;
  if (isPlaceTimezone(current)) return [{ id: current, label: timezoneLabel(current) }, ...all];
  return [{ id: '', label: 'Choose a place…' }, ...all];
}

export function campaignFormPage(s: CampaignFormState): string {
  const { config, campaign, values: v, errors } = s;
  const editing = Boolean(campaign);
  const heading = s.firstRun ? 'Set up your first giveaway' : campaign ? campaign.name : 'New campaign';
  const lockedPasswords = editing && s.entryCount > 0;
  const errorList = FIELD_ORDER.filter((f) => errors[f]);

  const attrs = (field: CampaignField, hint: boolean) => {
    const ids = [hint ? `${fieldId(field)}-hint` : '', errors[field] ? `${fieldId(field)}-error` : ''].filter(Boolean).join(' ');
    return html`id="${fieldId(field)}" name="${field}"${ids ? html` aria-describedby="${ids}"` : ''}${errors[field] ? html` aria-invalid="true"` : ''}`;
  };
  const hintHtml = (field: CampaignField, text: SafeHtml | string) => html`<p class="hint" id="${fieldId(field)}-hint">${text}</p>`;
  const errorHtml = (field: CampaignField) =>
    errors[field] ? html`<p class="error field-error" id="${fieldId(field)}-error">${errors[field]}</p>` : '';

  const looks: { value: CampaignLook; label: string }[] = [
    ...Object.entries(PRESETS).map(([value, p]) => ({ value: value as CampaignLook, label: p.label })),
    ...(config.hasThemeFile ? [{ value: 'theme' as const, label: 'Your theme file' }] : []),
  ];

  return layout(
    `${campaign ? `Edit · ${campaign.name}` : 'New campaign'} · ${PRODUCT_NAME}`,
    html`${topbar(
      config.theme,
      heading,
      s.firstRun ? PRODUCT_NAME : campaign ? backLink(`/admin/campaigns/${campaign.id}`, 'Back to the campaign') : backLink('/admin', 'All campaigns'),
      SIGN_OUT,
    )}
<main id="main" class="form-page">
  ${s.firstRun
    ? html`<p class="lead">Pick the dates and the rules for entering. You can change them later, and run more giveaways side by side.</p>`
    : ''}
  ${errorList.length
    ? html`<div class="notice error error-summary" role="alert">
        <p><strong>${errorList.length === 1 ? 'One thing needs fixing:' : `${errorList.length} things need fixing:`}</strong></p>
        <ul>${errorList.map((f) => html`<li><a href="#${fieldId(f)}">${errors[f]}</a></li>`)}</ul>
      </div>`
    : ''}

  <form method="post" action="${campaign ? `/admin/campaigns/${campaign.id}/edit` : '/admin/campaigns/new'}" class="campaign-form">
  <div class="tickets solo">
  ${ticket({
    id: 'step-name',
    title: 'Name and colours',
    stubLabel: 'Step',
    stubValue: 1,
    body: html`<div class="field">
      <label for="${fieldId('name')}">Campaign name</label>
      <input ${attrs('name', true)} type="text" maxlength="80" required autocomplete="off" value="${v.name}">
      ${hintHtml('name', campaign
        ? html`Shown on the stage. Your website sends entries to <code>/api/campaigns/${campaign.id}/entries</code>, which stays the same if you rename it.`
        : 'Shown on the stage and in the admin. The entry URL for your website is made from it.')}
      ${errorHtml('name')}
    </div>
    <fieldset class="field looks"${errors.look ? html` aria-describedby="look-error"` : ''}>
      <legend>Colours</legend>
      <div class="look-options">
      ${looks.map(
        (l) => html`<label class="look-option">
          <input type="radio" id="look-${l.value}" name="look" value="${l.value}"${v.look === l.value ? ' checked' : ''} required>
          <span class="look-chips look-${l.value}" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
          <span class="look-name">${l.label}</span>
        </label>`,
      )}
      </div>
      ${errors.look ? html`<p class="error field-error" id="look-error">${errors.look}</p>` : ''}
    </fieldset>`,
  })}

  ${ticket({
    id: 'step-dates',
    title: 'Dates',
    stubLabel: 'Step',
    stubValue: 2,
    body: html`<div class="field">
      <label for="${fieldId('timezone')}">Timezone</label>
      <select ${attrs('timezone', true)} required>
      ${timezoneChoices(v.timezone).map((tz) => html`<option value="${tz.id}"${tz.id === v.timezone ? ' selected' : ''}>${tz.label}</option>`)}
      </select>
      ${hintHtml('timezone', 'The dates below follow this place’s clock, summer time included, and this campaign’s pages show them in it.')}
      ${errorHtml('timezone')}
    </div>
    <div class="field-row">
      <div class="field">
        <label for="${fieldId('entriesOpenAt')}">Entries open at</label>
        <input ${attrs('entriesOpenAt', false)} type="datetime-local" required value="${v.entriesOpenAt}">
        ${errorHtml('entriesOpenAt')}
      </div>
      <div class="field">
        <label for="${fieldId('entriesCloseAt')}">Entries close at</label>
        <input ${attrs('entriesCloseAt', false)} type="datetime-local" required value="${v.entriesCloseAt}">
        ${errorHtml('entriesCloseAt')}
      </div>
    </div>
    <div class="field">
      <label for="${fieldId('deleteDataAt')}">Delete all data on</label>
      <input ${attrs('deleteDataAt', true)} type="datetime-local" required value="${v.deleteDataAt}">
      ${hintHtml('deleteDataAt', 'The campaign and everything in it (entries, passwords, draws) is deleted then, automatically. Match what your privacy notice promises.')}
      ${errorHtml('deleteDataAt')}
    </div>`,
  })}

  ${ticket({
    id: 'step-rules',
    title: 'Rules',
    stubLabel: 'Step',
    stubValue: 3,
    body: html`<div class="field">
      <label for="${fieldId('minMentions')}">People a comment must tag</label>
      <input ${attrs('minMentions', true)} type="number" inputmode="numeric" min="0" max="5" step="1" required class="short" value="${v.minMentions}">
      ${hintHtml('minMentions', '0 to 5. 0 turns this rule off. Tagging yourself or your own account doesn’t count.')}
      ${errorHtml('minMentions')}
    </div>
    <div class="field">
      <label for="${fieldId('excludedHandles')}">Accounts that can never win</label>
      <input ${attrs('excludedHandles', true)} type="text" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="@staff, @friend" value="${v.excludedHandles}">
      ${hintHtml('excludedHandles', 'Separate them with commas. Your own account is always left out.')}
      ${errorHtml('excludedHandles')}
    </div>
    <div class="field check">
      <input ${attrs('includeReplies', true)} type="checkbox"${v.includeReplies ? ' checked' : ''}>
      <label for="${fieldId('includeReplies')}">Replies to comments count as entries</label>
      ${hintHtml('includeReplies', 'Off: only top-level comments count.')}
    </div>
    <div class="field check">
      <input ${attrs('entryPasswords', true)} type="checkbox"${v.entryPasswords ? ' checked' : ''}${lockedPasswords ? ' disabled' : ''}>
      <label for="${fieldId('entryPasswords')}">Every entry comes with a password</label>
      ${lockedPasswords && v.entryPasswords ? html`<input type="hidden" name="entryPasswords" value="on">` : ''}
      ${hintHtml('entryPasswords', lockedPasswords
        ? 'People have already entered, so this can’t change any more.'
        : 'Your website sends a password with each entry, so you can check the winner by DM. Can’t change once people have entered.')}
      ${errorHtml('entryPasswords')}
    </div>`,
  })}
  </div>

  <div class="form-actions">
    <button type="submit">${editing ? 'Save changes' : 'Create campaign'}</button>
    ${s.firstRun ? '' : html`<a href="${campaign ? `/admin/campaigns/${campaign.id}` : '/admin'}">Cancel</a>`}
  </div>
  </form>
</main>`,
  );
}

// ── One campaign ────────────────────────────────────────────────────────────

export interface CheckResult {
  ok: boolean;
  message?: string;
  postUrl: string;
  accountUsername?: string;
  stats?: Omit<DrawStats, 'alreadyDrawn' | 'skippedUnregistered'>;
  registeredQualifying?: number;
}

export interface DashboardState {
  config: Config;
  campaign: Campaign;
  now: Date;
  window: EntryWindow;
  entryCount: number;
  token: TokenStatus;
  draws: DrawRecord[];
  lastPostUrl: string;
  check?: CheckResult;
  notice?: Notice;
}

/** The one thing to do now, given where the campaign is. */
function nextStep(s: DashboardState, date: (d: Date) => string): { text: string; href?: string; action?: string } {
  const c = s.campaign;
  const realDraw = s.draws.find((d) => !d.practice && d.winnerHandle);
  if (s.token.source === 'missing') return { text: 'Connect Instagram: add an access token so the tool can read comments.', href: '/admin#instagram', action: 'See how' };
  if (s.window === 'upcoming') return { text: `Entries open on ${date(c.entriesOpenAt)}. Meanwhile, check your post and try a practice draw.`, href: '#check', action: 'Check the post' };
  if (s.window === 'open') return { text: `Entries are open until ${date(c.entriesCloseAt)}. Check your post and try a practice draw.`, href: '#check', action: 'Check the post' };
  if (realDraw) {
    return {
      text: `@${realDraw.winnerHandle} won. DM them${c.entryPasswords ? ' and compare passwords' : ''}, then delete the campaign once the prize is sent.`,
      href: `/admin/draws/${realDraw.id}`,
      action: 'Open the draw',
    };
  }
  return { text: 'Entries are closed. Go live, then draw the winner.', href: '#draw', action: 'Go to the draw' };
}

export function dashboardPage(s: DashboardState): string {
  const { config, campaign: c } = s;
  const tz = c.timezone;
  const date = (d: Date) => formatDate(d, tz);
  const next = nextStep(s, date);
  const base = `/admin/campaigns/${c.id}`;

  return layout(
    `${c.name} · ${PRODUCT_NAME}`,
    html`${topbar(themeFor(config, c), c.name, backLink('/admin', 'All campaigns'), SIGN_OUT)}
<main id="main">
  ${noticeHtml(s.notice)}

  <section class="next" aria-label="Next step">
    <p><strong>Next:</strong> ${next.text}</p>
    ${next.href ? html`<a class="button secondary" href="${next.href}">${next.action}</a>` : ''}
  </section>

  <div class="tickets">
  ${ticket({
    id: 'entries',
    title: 'Entries',
    stubLabel: 'Tickets',
    stubValue: s.entryCount,
    body: html`<p><span class="pill ${s.window}">${WINDOW_LABEL[s.window]}</span></p>
    <dl class="facts">
      <div class="sr-only"><dt>Entries so far</dt><dd>${s.entryCount}</dd></div>
      <div><dt>Opens</dt><dd>${date(c.entriesOpenAt)}</dd></div>
      <div><dt>Closes</dt><dd>${date(c.entriesCloseAt)}</dd></div>
      <div><dt>All data deleted</dt><dd>${date(c.deleteDataAt)}</dd></div>
    </dl>
    <p class="muted entry-url">Your website sends entries to <code>POST /api/campaigns/${c.id}/entries</code></p>`,
  })}

  ${ticket({
    id: 'rules',
    title: 'Rules',
    stubLabel: 'Tags',
    stubValue: c.minMentions,
    body: html`<ul class="rule-list">
      <li>${c.minMentions === 0
        ? 'Any comment counts, tags or not.'
        : `A comment must tag at least ${c.minMentions} ${c.minMentions === 1 ? 'person' : 'people'}.`}</li>
      <li>${c.includeReplies ? 'Replies to comments count too.' : 'Replies to comments don’t count.'}</li>
      <li>${c.excludedHandles.length
        ? `Never drawn: ${c.excludedHandles.map((h) => '@' + h).join(', ')}, and your own account.`
        : 'Your own account is never drawn.'}</li>
      <li>${c.entryPasswords ? 'Every entry comes with a password.' : 'Entries have no password.'}</li>
    </ul>
    <p><a class="button secondary" href="${base}/edit">Edit the campaign</a></p>`,
  })}

  ${ticket({
    id: 'check',
    title: 'Check the post',
    stubLabel: 'Registered',
    stubValue: s.check?.stats ? (s.check.registeredQualifying ?? 0) : '–',
    body: html`<p class="muted">Fetches the comments and counts entries without drawing. Do this before going live.</p>
    <form method="post" action="${base}/check" class="inline">
      <label class="sr-only" for="check-url">Post URL to check</label>
      <input id="check-url" name="postUrl" type="url" placeholder="https://www.instagram.com/p/…" value="${s.lastPostUrl}" required>
      <button type="submit" class="secondary">Check</button>
    </form>
    ${s.check ? checkResult(s.check) : ''}`,
  })}

  ${ticket({
    id: 'draw',
    title: 'Draw',
    className: 'wide middle-row',
    stubLabel: 'Rounds',
    stubValue: s.draws.length,
    body: html`${s.window !== 'closed'
      ? html`<p class="notice warn">Entries are still ${s.window === 'open' ? 'open' : 'not open yet'}, so a draw now is a <strong>practice draw</strong>: it doesn’t count, and that person can still win the real one.</p>`
      : ''}
    <form method="post" action="${base}/draw" class="inline">
      <label class="sr-only" for="draw-url">Post URL to draw from</label>
      <input id="draw-url" name="postUrl" type="url" placeholder="https://www.instagram.com/p/…" value="${s.lastPostUrl}" required>
      <button type="submit">${s.window === 'closed' ? 'Draw the winner' : 'Practice draw'}</button>
    </form>
    ${s.draws.length
      ? html`<table class="draws">
          <thead><tr><th>When</th><th>Winner</th><th><span class="sr-only">Details</span></th></tr></thead>
          <tbody>${s.draws.map(
            (d) => html`<tr>
              <td>${date(new Date(d.createdAt))}${d.practice ? html` <span class="pill">practice</span>` : ''}</td>
              <td class="handle">${d.winnerHandle ? '@' + d.winnerHandle : 'nobody eligible'}</td>
              <td><a href="/admin/draws/${d.id}">Open<span class="sr-only"> the draw from ${date(new Date(d.createdAt))}</span></a></td>
            </tr>`,
          )}</tbody>
        </table>`
      : html`<p class="muted">No draws yet.</p>`}`,
  })}

  ${ticket({
    id: 'delete',
    title: 'Delete this campaign',
    className: 'danger',
    stubLabel: 'Void on',
    stubValue: shortDate(c.deleteDataAt, tz),
    body: html`<p>Removes the campaign with every entry, giveaway password and draw, for good. It happens automatically on ${date(c.deleteDataAt)}.</p>
    <form method="post" action="${base}/delete" class="stack">
      <label for="confirm">Type DELETE to confirm</label>
      <div class="inline">
        <input id="confirm" name="confirm" autocomplete="off" autocapitalize="characters" spellcheck="false" pattern="DELETE" title="Type DELETE in capital letters" required>
        <button type="submit" class="destructive">Delete campaign</button>
      </div>
    </form>`,
  })}
  </div>
</main>`,
    { themeHref: campaignThemeHref(c) },
  );
}

function checkResult(c: CheckResult): SafeHtml {
  if (!c.ok || !c.stats) return html`<p class="error" role="alert">${c.message ?? 'Something went wrong.'}</p>`;
  return html`<dl class="facts counts">
    <div><dt>Comments</dt><dd class="big">${c.stats.totalComments}</dd></div>
    <div><dt>People commenting</dt><dd class="big">${c.stats.uniqueCommenters}</dd></div>
    <div><dt>Didn’t tag enough people</dt><dd class="big">${c.stats.notEnoughTags}</dd></div>
    <div><dt>Left out (your account, excluded)</dt><dd class="big">${c.stats.excluded}</dd></div>
    <div><dt>Qualifying</dt><dd class="big">${c.stats.qualifying}</dd></div>
    <div class="highlight"><dt>Qualifying and registered</dt><dd class="big">${c.registeredQualifying ?? 0}</dd></div>
  </dl>
  <p class="muted">Connected account: @${c.accountUsername ?? ''}</p>`;
}

export function drawPage(config: Config, campaign: Campaign, draw: DrawRecord, password: string | null, passwordUnreadable = false): string {
  const s = draw.stats;
  const drawn = new Date(draw.createdAt);
  return layout(
    `Draw · ${campaign.name} · ${PRODUCT_NAME}`,
    html`${topbar(themeFor(config, campaign), campaign.name, backLink(`/admin/campaigns/${campaign.id}`, 'Back to the campaign'))}
<main id="main">
  <div class="tickets">
  ${ticket({
    id: 'winner',
    title: draw.practice ? 'Practice draw' : 'Winner',
    className: 'winner-ticket',
    stubLabel: 'Drawn',
    stubValue: shortDate(drawn, campaign.timezone),
    body: html`${draw.winnerHandle
      ? html`<p class="winner">@${draw.winnerHandle}</p>
        <p class="muted">Drawn ${formatDate(drawn, campaign.timezone)}${draw.practice ? ' · practice, doesn’t count' : ''}</p>
        <p><a class="button" href="/admin/stage/${draw.id}" target="_blank" rel="noopener">Open the stage${ICON_OPEN}${NEW_TAB}</a></p>
        ${password !== null
          ? html`<details class="secret">
              <summary>Reveal password</summary>
              <p class="password">${password}</p>
              <p class="muted">Ask the winner for it by DM and compare. Hidden by default so it doesn’t show if you share your screen.</p>
            </details>`
          : ''}
        ${passwordUnreadable
          ? html`<p class="notice error">The winner’s password can’t be read: <code>ENCRYPTION_KEY</code> has changed since they entered. Confirm the winner another way, or put the old key back.</p>`
          : ''}`
      : html`<p>Nobody eligible: no qualifying commenter registered.</p>`}
    <div class="redraw">
      <h3>No reply${campaign.entryPasswords ? ', or the wrong password' : ''}?</h3>
      <p class="muted">${draw.practice
        ? 'Practice draws can be repeated freely.'
        : 'Draw again from the same post. This winner is passed over.'}</p>
      <form method="post" action="/admin/campaigns/${campaign.id}/draw">
        <input type="hidden" name="postUrl" value="${draw.postUrl}">
        <button type="submit" class="secondary">Draw again</button>
      </form>
    </div>`,
  })}

  ${ticket({
    id: 'how',
    title: 'How it was drawn',
    stubLabel: 'Qualified',
    stubValue: s.qualifying,
    body: html`<dl class="facts">
      <div><dt>Comments</dt><dd>${s.totalComments}</dd></div>
      <div><dt>People commenting</dt><dd>${s.uniqueCommenters}</dd></div>
      <div><dt>Didn’t tag enough people</dt><dd>${s.notEnoughTags}</dd></div>
      <div><dt>Left out</dt><dd>${s.excluded}</dd></div>
      <div><dt>Qualifying</dt><dd>${s.qualifying}</dd></div>
      <div><dt>Passed over: won before</dt><dd>${s.alreadyDrawn}</dd></div>
      <div><dt>Passed over: not registered</dt><dd>${s.skippedUnregistered}</dd></div>
    </dl>
    <p class="muted post">Post: <a href="${draw.postUrl}" target="_blank" rel="noopener noreferrer">${draw.postUrl}${NEW_TAB}</a></p>`,
  })}
  </div>
</main>`,
    { themeHref: campaignThemeHref(campaign) },
  );
}

export interface PrivacyState {
  theme: Theme;
  privacy: Privacy;
  /** Every campaign; the page lists those whose entries have opened, with their deletion dates. */
  campaigns: Campaign[];
  now: Date;
}

function longDate(date: Date, timezone: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: timezone, day: 'numeric', month: 'long', year: 'numeric' }).format(date);
}

/**
 * The public privacy notice for people who enter. Meta asks for its address
 * (the Meta app's privacy policy URL), and it stays up as long as the tool does.
 */
export function privacyPage(s: PrivacyState): string {
  const { operator, contact } = s.privacy;
  const contactLink = contact.startsWith('https://')
    ? html`through <a href="${contact}">${contact}</a>`
    : html`at <a href="mailto:${contact}">${contact}</a>`;
  const started = s.campaigns
    .filter((c) => c.entriesOpenAt <= s.now)
    .sort((a, b) => a.deleteDataAt.getTime() - b.deleteDataAt.getTime());
  return layout(
    `Privacy · ${operator}`,
    html`<main id="main" class="reading">
  ${topbar(s.theme, 'Privacy', `${operator} · Instagram giveaways`)}
  <article class="sheet">
    <p class="lead">What happens to your data when you enter an Instagram giveaway run by ${operator}. The draws are made with ${PRODUCT_NAME}, a tool ${operator} runs on their own server.</p>

    <h2>Who’s responsible</h2>
    <p>${operator} is responsible for your data in these giveaways. For any question, or to see, correct or delete your data, contact ${operator} ${contactLink}.</p>

    <h2>What’s collected</h2>
    <ul>
      <li><strong>When you enter</strong> on ${operator}’s website, it sends the tool your Instagram username. In giveaways that use passwords, it sends the password you chose too, which is stored encrypted. The website’s own privacy policy covers anything else it asks you for.</li>
      <li><strong>At the draw</strong>, the tool reads the comments on the giveaway’s Instagram post through Instagram’s official API, to see who commented and tagged enough friends. The comments aren’t stored. The tool keeps only counts, the winner’s username, and the partly hidden usernames that roll past during the draw. Instagram handles your comments under its own privacy policy.</li>
      <li><strong>Nothing else.</strong> The tool sets no cookies for you, shows no ads and doesn’t track you.</li>
    </ul>

    <h2>Why</h2>
    <p>Only to run the giveaway you chose to enter, under its rules: to check that the winner signed up and met the rules, to pick the winner at random, and, in giveaways with passwords, to make sure the person ${operator} contacts is really the winner. Your data isn’t sold, shared or used for anything else. If you win, your username may be announced, as the giveaway’s rules say.</p>

    <h2>How long it’s kept</h2>
    <p>Each giveaway has a deletion date. On that date the tool deletes everything about it: entries, passwords and draws.</p>
    ${started.length
      ? html`<ul class="deletion-dates">
      ${started.map((c) => html`<li><span>${c.name}</span> <span class="muted">deleted on ${longDate(c.deleteDataAt, c.timezone || 'UTC')}</span></li>`)}
    </ul>`
      : ''}

    <h2>Your rights</h2>
    <p>You can ask ${operator} at any time to see the data kept about you, to correct it, or to delete it, which also takes you out of the draw. If you live in the EU or the UK, you can also complain to your data protection authority.</p>
  </article>
</main>`,
  );
}

export function stagePage(theme: Theme, campaign: Pick<Campaign, 'id' | 'name'>, draw: DrawRecord): string {
  const data = {
    winner: draw.winnerHandle,
    roll: draw.roll,
    practice: draw.practice,
  };
  return layout(
    campaign.name,
    html`<main class="stage" aria-live="polite">
  <div class="stage-inner">
    ${theme.logo ? html`<img class="stage-logo" src="${theme.logo.src}" alt="${theme.logo.alt}">` : ''}
    <div class="raffle">
      <div class="raffle-stub">
        <p class="stage-campaign">${campaign.name}</p>
      </div>
      <div class="raffle-body">
        <section class="phase" data-phase="intro">
          <h1 class="stage-title">${theme.text.intro}</h1>
          <p class="stage-hint">${theme.text.startHint}</p>
        </section>

        <section class="phase" data-phase="rolling" hidden>
          <p class="stage-label">${theme.text.rolling}</p>
          <p class="stage-reel" aria-hidden="true"></p>
        </section>

        <section class="phase" data-phase="winner" hidden>
          <p class="stage-label">${draw.winnerHandle ? theme.text.winnerIntro : ''}</p>
          <p class="stage-winner">${draw.winnerHandle ? '@' + draw.winnerHandle : theme.text.noWinner}</p>
          ${draw.winnerHandle ? html`<p class="stage-outro">${theme.text.winnerOutro}</p>` : ''}
        </section>
      </div>
    </div>
    ${draw.practice ? html`<p class="stage-practice">Practice draw</p>` : ''}
  </div>
  <canvas class="confetti" aria-hidden="true"></canvas>
</main>
<script type="application/json" id="draw-data">${jsonForScript(data)}</script>
<script type="application/json" id="theme-data">${jsonForScript({ confetti: theme.colors.confetti })}</script>
<script type="module" src="/assets/stage.js"></script>`,
    { stylesheet: '/assets/stage.css', bodyClass: 'stage-body', themeHref: campaignThemeHref(campaign) },
  );
}

/** Variables and @font-face rules from the theme, served as /theme.css (and /theme/<campaign>.css). */
export function themeCss(theme: Theme, opts: { lookSwatches?: Theme['colors'] } = {}): string {
  const faces = theme.fontFaces
    .map(
      (f) => `@font-face {
  font-family: ${JSON.stringify(f.family)};
  src: url(${JSON.stringify(f.src)});
  font-weight: ${f.weight ?? '400'};
  font-style: ${f.style ?? 'normal'};
  font-display: swap;
}`,
    )
    .join('\n');
  return `${faces}
:root {
${colorVars(theme.colors)}
  --font: ${theme.fontFamily};
  --font-display: ${theme.displayFontFamily};
}
${opts.lookSwatches ? lookCss(opts.lookSwatches) : ''}`;
}

function colorVars(c: Theme['colors']): string {
  return [
    `  --bg: ${c.background};`,
    `  --surface: ${c.surface};`,
    `  --text: ${c.text};`,
    `  --muted: ${c.mutedText};`,
    `  --accent: ${c.accent};`,
    `  --accent-text: ${c.accentText};`,
    ...Array.from({ length: 6 }, (_, i) => `  --ticket-${i + 1}: ${c.tickets[i % c.tickets.length]};`),
    ...baseVars(c),
  ].join('\n');
}

/**
 * What the admin and stage need beyond the theme's own colours, worked out
 * from how dark its background is: the field and card colour (--lift),
 * shadows, the delete red and the browser's own controls.
 */
function baseVars(c: Theme['colors']): string[] {
  return isDark(c.background)
    ? [
        `  --lift: color-mix(in srgb, ${c.background} 70%, black);`,
        '  --shade: #000;',
        '  --danger: #ff7a90;',
        `  --danger-text: ${c.background};`,
        '  --scheme: dark;',
      ]
    : ['  --lift: #fff;', `  --shade: ${c.text};`, '  --danger: #b42350;', '  --danger-text: #fff;', '  --scheme: light;'];
}

/** True for a hex colour with low relative luminance. Other colour formats count as light. */
export function isDark(color: string): boolean {
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(color)?.[1];
  if (!hex) return false;
  const full = hex.length <= 4 ? [...hex].map((ch) => ch + ch).join('') : hex;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = parseInt(full.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.18;
}

/**
 * For the campaign form (the CSP allows no inline styles or scripts):
 * four sample colours per look for the picker, and a live preview, so the
 * whole page takes the colours of the look that's selected.
 */
function lookCss(themeColors: Theme['colors']): string {
  const looks: [string, Theme['colors']][] = [
    ...Object.entries(PRESETS).map(([name, p]): [string, Theme['colors']] => [name, p.colors]),
    ['theme', themeColors],
  ];
  return looks
    .map(
      ([name, c]) => `.look-${name} { --s1: ${c.background}; --s2: ${c.tickets[0]}; --s3: ${c.tickets[1] ?? c.surface}; --s4: ${c.accent}; }
:root:has(input[name="look"][value="${name}"]:checked) {
${colorVars(c)}
}`,
    )
    .join('\n');
}
