/**
 * Several campaigns: the first-run form, creating and editing campaigns,
 * entries and draws kept apart per campaign, per-campaign colours, and
 * upgrading a single-campaign database.
 */
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { fromLocalInput, isPlaceTimezone, isTimezone, serverTimezone, slugify, timezoneLabel, timezoneOptions, toLocalInput, uniqueCampaignId } from '../src/campaigns.ts';
import { isDark } from '../src/pages.ts';
import { PRESETS } from '../src/presets.ts';
import { Store } from '../src/store.ts';
import { adminPost, AFTER, DURING, fakeInstagram, signedHeaders, signIn, startApp, testCampaign } from './helpers.ts';

const POST_URL = 'https://www.instagram.com/p/ABC123/';

/** A filled-in campaign form. London keeps UTC's clock in winter, when these dates fall. */
function campaignForm(overrides: Record<string, string | undefined> = {}): Record<string, string> {
  const fields: Record<string, string | undefined> = {
    name: 'Spring Sale',
    look: 'peony',
    timezone: 'Europe/London',
    entriesOpenAt: '2027-01-01T10:00',
    entriesCloseAt: '2027-01-10T20:00',
    deleteDataAt: '2027-01-24T20:00',
    minMentions: '1',
    excludedHandles: '@Staff, friend.one',
    includeReplies: 'on',
    ...overrides,
  };
  return Object.fromEntries(Object.entries(fields).filter((e): e is [string, string] => e[1] !== undefined));
}

describe('first sign-in', () => {
  it('goes straight to the form for the first giveaway', async () => {
    const app = await startApp({ campaign: null });
    try {
      const cookie = await signIn(app.base);
      const list = await fetch(`${app.base}/admin`, { headers: { cookie }, redirect: 'manual' });
      assert.equal(list.status, 303);
      assert.equal(list.headers.get('location'), '/admin/campaigns/new');

      const form = await (await fetch(`${app.base}/admin/campaigns/new`, { headers: { cookie } })).text();
      assert.match(form, /Set up your first giveaway/);
      assert.doesNotMatch(form, />Cancel</, 'nowhere to go back to yet');
      for (const field of ['name', 'timezone', 'entriesOpenAt', 'entriesCloseAt', 'deleteDataAt', 'minMentions', 'excludedHandles', 'includeReplies', 'entryPasswords']) {
        assert.match(form, new RegExp(`name="${field}"`), field);
      }
      assert.match(form, /value="2"/, 'two tags by default');
    } finally {
      await app.close();
    }
  });

  it('creates the campaign from the form, reading times in the timezone picked', async () => {
    const app = await startApp({ campaign: null });
    try {
      const cookie = await signIn(app.base);
      const res = await adminPost(app.base, cookie, '/admin/campaigns/new', campaignForm({ timezone: 'Europe/Berlin' }));
      assert.equal(res.status, 303);
      assert.equal(res.headers.get('location'), '/admin/campaigns/spring-sale?notice=created');

      const c = app.store.getCampaign('spring-sale');
      assert.ok(c);
      assert.equal(c.name, 'Spring Sale');
      assert.equal(c.timezone, 'Europe/Berlin');
      assert.equal(c.entriesOpenAt.toISOString(), '2027-01-01T09:00:00.000Z'); // 10:00 in Berlin, winter time
      assert.equal(c.entriesCloseAt.toISOString(), '2027-01-10T19:00:00.000Z');
      assert.equal(c.minMentions, 1);
      assert.deepEqual(c.excludedHandles, ['staff', 'friend.one']);
      assert.equal(c.includeReplies, true);
      assert.equal(c.entryPasswords, false, 'an unticked box is off');
      assert.equal(c.look, 'peony');

      const page = await (await fetch(`${app.base}/admin/campaigns/spring-sale?notice=created`, { headers: { cookie } })).text();
      assert.match(page, /Campaign created/);
      assert.match(page, /POST \/api\/campaigns\/spring-sale\/entries/);
      assert.match(page, /href="\/theme\/spring-sale\.css"/);
    } finally {
      await app.close();
    }
  });
});

describe('the campaign form', () => {
  it('lists every problem next to its field and creates nothing', async () => {
    const app = await startApp({ campaign: null });
    try {
      const cookie = await signIn(app.base);
      const res = await adminPost(
        app.base,
        cookie,
        '/admin/campaigns/new',
        campaignForm({
          name: '',
          look: 'theme', // no THEME_FILE, so not offered
          entriesCloseAt: '2026-12-01T10:00', // before it opens
          deleteDataAt: '2027-02-30T10:00', // no such day
          minMentions: '7',
          excludedHandles: '@ok, not ok!',
          timezone: 'Mars/Olympus',
        }),
      );
      assert.equal(res.status, 400);
      const page = await res.text();
      assert.match(page, /7 things need fixing/);
      for (const [field, message] of [
        ['name', 'Give the campaign a name'],
        ['timezone', 'Pick a place from the list'],
        ['entriesCloseAt', 'Entries must close after they open'],
        ['deleteDataAt', 'Enter a date and time like'],
        ['minMentions', 'whole number from 0 to 5'],
        ['excludedHandles', 'Not an Instagram handle: ok!'],
      ] as const) {
        assert.match(page, new RegExp(`id="field-${field}" name="${field}" aria-describedby="[^"]*field-${field}-error" aria-invalid="true"`), field);
        assert.match(page, new RegExp(message), field);
      }
      assert.match(page, /Pick one of the colour sets/);
      // What was typed stays in the form.
      assert.match(page, /value="@ok, not ok!"/);
      assert.equal(app.store.listCampaigns().length, 0);
    } finally {
      await app.close();
    }
  });

  it('refuses a deletion date in the past or before entries close', async () => {
    const app = await startApp({ campaign: null, now: () => AFTER });
    try {
      const cookie = await signIn(app.base);
      const past = await adminPost(app.base, cookie, '/admin/campaigns/new', campaignForm({ deleteDataAt: '2027-01-11T00:00' }));
      assert.match(await past.text(), /Pick a deletion date in the future/);
      const early = await adminPost(
        app.base,
        cookie,
        '/admin/campaigns/new',
        campaignForm({ entriesCloseAt: '2027-03-01T10:00', deleteDataAt: '2027-02-01T10:00' }),
      );
      assert.match(await early.text(), /Delete the data after entries close/);
      assert.equal(app.store.listCampaigns().length, 0);
    } finally {
      await app.close();
    }
  });

  it('offers the theme file’s colours only when THEME_FILE is set', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'theme-'));
    const file = join(dir, 'theme.json');
    writeFileSync(file, JSON.stringify({ colors: { accent: '#123456' } }));
    const withFile = await startApp({ campaign: null, env: { THEME_FILE: file } });
    try {
      const cookie = await signIn(withFile.base);
      const form = await (await fetch(`${withFile.base}/admin/campaigns/new`, { headers: { cookie } })).text();
      assert.match(form, /value="theme" checked/);
      const res = await adminPost(withFile.base, cookie, '/admin/campaigns/new', campaignForm({ look: 'theme' }));
      assert.equal(res.status, 303);
      const css = await (await fetch(`${withFile.base}/theme/spring-sale.css`)).text();
      assert.match(css, /--accent: #123456/);
    } finally {
      await withFile.close();
    }
  });

  it('gives each campaign its own entry URL, even with the same name', async () => {
    const app = await startApp({ campaign: null });
    try {
      const cookie = await signIn(app.base);
      const ids = [];
      for (const name of ['Spring Sale', 'Spring Sale', 'New', 'Été 2027 ✿']) {
        const res = await adminPost(app.base, cookie, '/admin/campaigns/new', campaignForm({ name }));
        ids.push((res.headers.get('location') ?? '').split('/')[3]?.split('?')[0]);
      }
      assert.deepEqual(ids, ['spring-sale', 'spring-sale-2', 'new-2', 'ete-2027']);
    } finally {
      await app.close();
    }
  });

  it('refuses a name with nothing usable for the URL', async () => {
    const app = await startApp({ campaign: null });
    try {
      const cookie = await signIn(app.base);
      const res = await adminPost(app.base, cookie, '/admin/campaigns/new', campaignForm({ name: '🌷🌷' }));
      assert.match(await res.text(), /Use at least one letter or number/);
    } finally {
      await app.close();
    }
  });

  it('is refused from another site, like every admin form', async () => {
    const app = await startApp({ campaign: null });
    try {
      const cookie = await signIn(app.base);
      const res = await adminPost(app.base, cookie, '/admin/campaigns/new', campaignForm(), { origin: 'https://evil.example' });
      assert.equal(res.status, 403);
      assert.equal(app.store.listCampaigns().length, 0);
    } finally {
      await app.close();
    }
  });
});

describe('editing a campaign', () => {
  it('saves new settings and keeps the entry URL when renamed', async () => {
    const app = await startApp();
    try {
      const cookie = await signIn(app.base);
      const form = await (await fetch(`${app.base}/admin/campaigns/spring/edit`, { headers: { cookie } })).text();
      assert.match(form, /value="Spring Giveaway"/);
      assert.match(form, /value="2027-01-10T20:00"/, 'dates shown in the campaign’s timezone (UTC here)');
      // Saved before places were required: the organiser has to pick one to save.
      assert.match(form, /<select[^>]*name="timezone"[^>]*>\s*<option value=""(?: selected)?>Choose a place…<\/option>/);
      assert.doesNotMatch(form, /<option value="[^"]+" selected>/);

      const res = await adminPost(app.base, cookie, '/admin/campaigns/spring/edit', campaignForm({ name: 'Spring Giveaway, extended', entriesCloseAt: '2027-01-12T20:00' }));
      assert.equal(res.status, 303);
      assert.equal(res.headers.get('location'), '/admin/campaigns/spring?notice=saved');
      const c = app.store.getCampaign('spring');
      assert.equal(c?.name, 'Spring Giveaway, extended');
      assert.equal(c?.entriesCloseAt.toISOString(), '2027-01-12T20:00:00.000Z');
      assert.equal(app.store.getCampaign('spring-giveaway-extended'), null);
    } finally {
      await app.close();
    }
  });

  it('can switch passwords on or off only until someone enters', async () => {
    const app = await startApp();
    try {
      const cookie = await signIn(app.base);
      assert.equal((await adminPost(app.base, cookie, '/admin/campaigns/spring/edit', campaignForm({ entryPasswords: 'on' }))).status, 303);
      assert.equal(app.store.getCampaign('spring')?.entryPasswords, true);

      app.store.addEntry('spring', 'anna', 'sealed', DURING);
      const form = await (await fetch(`${app.base}/admin/campaigns/spring/edit`, { headers: { cookie } })).text();
      assert.match(form, /name="entryPasswords"[^>]*checked disabled/);
      assert.match(form, /type="hidden" name="entryPasswords" value="on"/, 'a disabled box still sends its value');

      const off = await adminPost(app.base, cookie, '/admin/campaigns/spring/edit', campaignForm());
      assert.equal(off.status, 400);
      assert.match(await off.text(), /People have already entered/);
      assert.equal(app.store.getCampaign('spring')?.entryPasswords, true);
    } finally {
      await app.close();
    }
  });

  it('answers 404 for campaigns that don’t exist', async () => {
    const app = await startApp();
    try {
      const cookie = await signIn(app.base);
      for (const path of ['/admin/campaigns/nope', '/admin/campaigns/nope/edit', '/admin/campaigns/UPPER', '/admin/campaigns/spring/unknown']) {
        assert.equal((await fetch(`${app.base}${path}`, { headers: { cookie } })).status, 404, path);
      }
      assert.equal((await adminPost(app.base, cookie, '/admin/campaigns/nope/delete', { confirm: 'DELETE' })).status, 404);
    } finally {
      await app.close();
    }
  });
});

describe('several campaigns at once', () => {
  async function twoCampaigns() {
    const ig = fakeInstagram({ comments: { m1: [{ username: 'anna', text: '@x @y' }] } });
    const app = await startApp({ fetch: ig.fetch, now: () => DURING });
    app.store.saveCampaign(testCampaign({ id: 'summer', name: 'Summer Giveaway', look: 'lemon' }));
    return app;
  }

  const enter = (base: string, campaignId: string, handle: string, signFor = campaignId) => {
    const body = JSON.stringify({ handle });
    return fetch(`${base}/api/campaigns/${campaignId}/entries`, {
      method: 'POST',
      body,
      headers: signedHeaders(body, DURING, undefined, undefined, signFor),
    });
  };

  it('keeps entries apart: the same person can enter both', async () => {
    const app = await twoCampaigns();
    try {
      assert.equal((await enter(app.base, 'spring', 'anna')).status, 201);
      assert.equal((await enter(app.base, 'summer', 'anna')).status, 201);
      assert.equal((await enter(app.base, 'summer', 'bob')).status, 201);
      assert.equal(app.store.countEntries('spring'), 1);
      assert.equal(app.store.countEntries('summer'), 2);
      assert.equal((await enter(app.base, 'summer', 'anna')).status, 409);
    } finally {
      await app.close();
    }
  });

  it('refuses an entry signed for one campaign and sent to another', async () => {
    const app = await twoCampaigns();
    try {
      const res = await enter(app.base, 'summer', 'mallory', 'spring');
      assert.equal(res.status, 401);
      assert.deepEqual(await res.json(), { error: 'invalid_signature' });
      assert.equal(app.store.countEntries('summer'), 0);
    } finally {
      await app.close();
    }
  });

  it('says a campaign doesn’t exist only to signed requests', async () => {
    const app = await twoCampaigns();
    try {
      const signed = await enter(app.base, 'autumn', 'anna');
      assert.equal(signed.status, 404);
      assert.deepEqual(await signed.json(), { error: 'campaign_not_found' });
      const unsigned = await fetch(`${app.base}/api/campaigns/autumn/entries`, { method: 'POST', body: '{"handle":"anna"}' });
      assert.equal(unsigned.status, 401);
      for (const bad of ['AUTUMN', 'a'.repeat(41), '-x', 'x_y']) {
        const res = await enter(app.base, bad, 'anna');
        assert.equal(res.status, 401, bad);
      }
    } finally {
      await app.close();
    }
  });

  it('points callers of the old single-campaign URL to the new one', async () => {
    const app = await twoCampaigns();
    try {
      const res = await fetch(`${app.base}/api/entries`, { method: 'POST', body: '{}' });
      assert.equal(res.status, 404);
      assert.deepEqual(await res.json(), { error: 'use_the_campaign_entry_url' });
    } finally {
      await app.close();
    }
  });

  it('keeps winners apart: winning one campaign doesn’t pass you over in another', async () => {
    const app = await twoCampaigns();
    try {
      app.store.addEntry('spring', 'anna', null, DURING);
      app.store.addEntry('summer', 'anna', null, DURING);
      const spring = app.store.getCampaign('spring')!;
      const summer = app.store.getCampaign('summer')!;
      assert.equal((await app.giveaway.draw(spring, POST_URL, AFTER)).winnerHandle, 'anna');
      assert.equal((await app.giveaway.draw(summer, POST_URL, AFTER)).winnerHandle, 'anna');
      assert.equal((await app.giveaway.draw(spring, POST_URL, AFTER)).winnerHandle, null, 'passed over in the same campaign');
      assert.equal(app.store.listDraws('spring').length, 2);
      assert.equal(app.store.listDraws('summer').length, 1);
    } finally {
      await app.close();
    }
  });

  it('lists every campaign, and a deleted one disappears', async () => {
    const app = await twoCampaigns();
    try {
      const cookie = await signIn(app.base);
      const list = await (await fetch(`${app.base}/admin`, { headers: { cookie } })).text();
      assert.match(list, /Spring Giveaway/);
      assert.match(list, /Summer Giveaway/);
      assert.match(list, /id="instagram"/);
      await adminPost(app.base, cookie, '/admin/campaigns/summer/delete', { confirm: 'DELETE' });
      const after = await (await fetch(`${app.base}/admin?notice=deleted`, { headers: { cookie } })).text();
      assert.doesNotMatch(after, /Summer Giveaway/);
      assert.match(after, /The campaign was deleted/);
    } finally {
      await app.close();
    }
  });

  it('gives each campaign its own colours on its pages and stage', async () => {
    const app = await twoCampaigns();
    try {
      const summerCss = await (await fetch(`${app.base}/theme/summer.css`)).text();
      assert.match(summerCss, new RegExp(`--bg: ${PRESETS.lemon.colors.background}`));
      const springCss = await (await fetch(`${app.base}/theme/spring.css`)).text();
      assert.match(springCss, new RegExp(`--bg: ${PRESETS.lilac.colors.background}`));
      // Unknown campaigns fall back to the shared theme rather than saying whether they exist.
      assert.equal((await fetch(`${app.base}/theme/autumn.css`)).status, 200);

      const draw = await app.giveaway.draw(app.store.getCampaign('summer')!, POST_URL, AFTER);
      const cookie = await signIn(app.base);
      const stage = await (await fetch(`${app.base}/admin/stage/${draw.id}`, { headers: { cookie } })).text();
      assert.match(stage, /href="\/theme\/summer\.css"/);
      assert.match(stage, /Summer Giveaway/);
      assert.match(stage, new RegExp(`"confetti":\\["${PRESETS.lemon.colors.confetti[0]}`));
    } finally {
      await app.close();
    }
  });

  it('shows colour samples and a live preview for the form in the shared stylesheet', async () => {
    const app = await twoCampaigns();
    try {
      const css = await (await fetch(`${app.base}/theme.css`)).text();
      for (const look of [...Object.keys(PRESETS), 'theme']) assert.match(css, new RegExp(`\\.look-${look} \\{`), look);
      // Selecting a look in the form recolours the page: the rule only applies while that radio is checked.
      const preview = /:root:has\(input\[name="look"\]\[value="lemon"\]:checked\) \{([^}]*)\}/.exec(css)?.[1] ?? '';
      assert.match(preview, new RegExp(`--bg: ${PRESETS.lemon.colors.background};`));
      assert.match(preview, new RegExp(`--accent: ${PRESETS.lemon.colors.accent};`));
      assert.match(preview, /--ticket-6: /);
      assert.match(preview, /--scheme: light;/);
      // The dark Dracula set switches fields, shadows and browser controls to dark too.
      const dracula = /:root:has\(input\[name="look"\]\[value="dracula"\]:checked\) \{([^}]*)\}/.exec(css)?.[1] ?? '';
      assert.match(dracula, /--scheme: dark;/);
      assert.match(dracula, /--lift: color-mix\(in srgb, #282a36 70%, black\);/);
      assert.match(dracula, /--danger-text: #282a36;/);
    } finally {
      await app.close();
    }
  });
});

describe('dates in the campaign’s timezone', () => {
  it('round-trips wall-clock times, summer and winter', () => {
    for (const value of ['2027-01-10T20:00', '2027-07-10T20:00', '2027-12-31T23:59', '2028-02-29T00:00']) {
      for (const tz of ['UTC', 'Europe/Berlin', 'America/Sao_Paulo', 'Asia/Kolkata', 'Pacific/Auckland']) {
        const date = fromLocalInput(value, tz);
        assert.ok(date, `${value} ${tz}`);
        assert.equal(toLocalInput(date, tz), value, `${value} ${tz}`);
      }
    }
    assert.equal(fromLocalInput('2027-07-10T20:00', 'Europe/Berlin')?.toISOString(), '2027-07-10T18:00:00.000Z');
    assert.equal(fromLocalInput('2027-01-10T20:00', 'Asia/Kolkata')?.toISOString(), '2027-01-10T14:30:00.000Z');
  });

  it('handles the hour that doesn’t exist when clocks go forward', () => {
    // 02:30 on 28 March 2027 never happens in Berlin; it lands within the hour around the jump.
    const date = fromLocalInput('2027-03-28T02:30', 'Europe/Berlin');
    assert.ok(date);
    const hour = date.getTime() - Date.parse('2027-03-28T01:00:00Z');
    assert.ok(hour >= -3_600_000 && hour <= 3_600_000, date.toISOString());
  });

  it('starts a new campaign in the newest campaign’s timezone, else the server’s', async () => {
    const app = await startApp({ campaign: null });
    try {
      const cookie = await signIn(app.base);
      const first = await (await fetch(`${app.base}/admin/campaigns/new`, { headers: { cookie } })).text();
      assert.match(first, new RegExp(`<option value="${serverTimezone()}" selected>`));

      app.store.saveCampaign(testCampaign({ id: 'old', timezone: 'Asia/Kolkata', createdAt: new Date('2026-01-01T00:00:00Z') }));
      app.store.saveCampaign(testCampaign({ id: 'new-one', timezone: 'America/Sao_Paulo', createdAt: new Date('2026-06-01T00:00:00Z') }));
      const next = await (await fetch(`${app.base}/admin/campaigns/new`, { headers: { cookie } })).text();
      assert.match(next, /<option value="America\/Sao_Paulo" selected>\(UTC−03:00\) São Paulo<\/option>/);
    } finally {
      await app.close();
    }
  });

  it('shows each campaign’s dates in its own timezone', async () => {
    const app = await startApp({ campaign: { timezone: 'Asia/Kolkata' } });
    try {
      app.store.saveCampaign(testCampaign({ id: 'summer', name: 'Summer', timezone: 'America/Sao_Paulo' }));
      const cookie = await signIn(app.base);
      const list = await (await fetch(`${app.base}/admin`, { headers: { cookie } })).text();
      // Entries close at 2027-01-10 20:00 UTC: 01:30 the next day in India, 17:00 in São Paulo.
      assert.match(list, /11 Jan 2027, 01:30 GMT\+5:30/);
      assert.match(list, /10 Jan 2027, 17:00 GMT-3/);
      const dashboard = await (await fetch(`${app.base}/admin/campaigns/summer`, { headers: { cookie } })).text();
      assert.match(dashboard, /10 Jan 2027, 17:00 GMT-3/);
      assert.doesNotMatch(dashboard, /GMT\+5:30/);
    } finally {
      await app.close();
    }
  });

  it('offers older timezone names a campaign already has', () => {
    assert.ok(isTimezone('Europe/Kiev'));
    assert.ok(!isTimezone('Mars/Olympus'));
    assert.ok(!isTimezone(''));
    assert.ok(!isTimezone('../etc'));
  });

  it('offers one place for each clock, west to east, and never plain UTC', () => {
    const options = timezoneOptions();
    assert.equal(options[0]?.label, '(UTC−11:00) Pago Pago');
    assert.ok(options.length < 80, `${options.length} timezones`);
    const ids = options.map((o) => o.id);
    assert.ok(ids.every(isPlaceTimezone), 'only places');
    assert.ok(ids.includes('Atlantic/Reykjavik'), 'a place for UTC’s clock all year');
    // Paris stands for Berlin, Madrid and Rome; London for Lisbon and Dublin.
    assert.ok(ids.includes('Europe/Paris') && !ids.includes('Europe/Berlin') && !ids.includes('Europe/Madrid'));
    assert.ok(ids.includes('Europe/London') && !ids.includes('Europe/Lisbon'));
    // Same offsets, but clocks change on other days: kept apart.
    assert.ok(ids.includes('Europe/Athens') && ids.includes('Asia/Jerusalem') && ids.includes('Africa/Cairo'));
    const label = (id: string) => options.find((o) => o.id === id)?.label;
    assert.equal(label('Asia/Kolkata'), '(UTC+05:30) Kolkata');
    assert.equal(label('America/Sao_Paulo'), '(UTC−03:00) São Paulo');
    assert.equal(label('Africa/Casablanca'), '(UTC+01:00) Casablanca');
    assert.equal(timezoneLabel('Europe/Lisbon'), '(UTC+00:00) Lisbon');
  });

  it('accepts only a place’s timezone, which follows summer time', async () => {
    for (const tz of ['UTC', 'GMT', 'Etc/GMT+3', 'EST', 'Mars/Olympus', '']) assert.ok(!isPlaceTimezone(tz), tz);
    for (const tz of ['Europe/London', 'America/Argentina/Buenos_Aires', 'Europe/Kiev']) assert.ok(isPlaceTimezone(tz), tz);
    const app = await startApp({ campaign: null });
    try {
      const cookie = await signIn(app.base);
      const res = await adminPost(app.base, cookie, '/admin/campaigns/new', campaignForm({ timezone: 'UTC' }));
      assert.equal(res.status, 400);
      assert.match(await res.text(), /Pick a place from the list, so the dates follow its clock, summer time included/);
      assert.equal(app.store.listCampaigns().length, 0);
    } finally {
      await app.close();
    }
  });

  it('asks for a place when there’s none to suggest', async () => {
    const serverTz = process.env.TZ;
    process.env.TZ = 'UTC'; // like most servers
    const app = await startApp({ campaign: { timezone: 'UTC' } });
    try {
      const cookie = await signIn(app.base);
      const form = await (await fetch(`${app.base}/admin/campaigns/new`, { headers: { cookie } })).text();
      assert.match(form, /<select[^>]*name="timezone"[^>]*required>\s*<option value=""(?: selected)?>Choose a place…<\/option>/);
      assert.doesNotMatch(form, /<option value="[^"]+" selected>/);
    } finally {
      if (serverTz === undefined) delete process.env.TZ;
      else process.env.TZ = serverTz;
      await app.close();
    }
  });

  it('keeps a timezone the list leaves out selected in the form', async () => {
    const app = await startApp({ campaign: { timezone: 'Europe/Lisbon' } });
    try {
      const cookie = await signIn(app.base);
      const form = await (await fetch(`${app.base}/admin/campaigns/new`, { headers: { cookie } })).text();
      assert.match(form, /<option value="Europe\/Lisbon" selected>\(UTC\+00:00\) Lisbon<\/option>/);
      assert.match(form, /<option value="Europe\/London">\(UTC\+00:00\) London<\/option>/);
    } finally {
      await app.close();
    }
  });

  it('refuses things that aren’t a date and time', () => {
    for (const value of ['', '2027-02-30T10:00', '2027-13-01T10:00', '2027-01-01T24:00', '2027-01-01T10:60', '2027-01-01', 'tomorrow', '2027-01-01T10:00Z']) {
      assert.equal(fromLocalInput(value, 'UTC'), null, value);
    }
  });
});

describe('campaign ids', () => {
  it('makes short, URL-safe ids from names', () => {
    assert.equal(slugify('Spring Giveaway 2027!'), 'spring-giveaway-2027');
    assert.equal(slugify('  Crème brûlée  '), 'creme-brulee');
    assert.equal(slugify('a'.repeat(60)).length, 40);
    assert.equal(slugify('x' + ' -'.repeat(30) + 'y'), 'x-y');
    assert.equal(slugify('🌷'), '');
  });

  it('never hands out "new" or a taken id, and stays within 40 characters', () => {
    const taken = new Set(['spring', 'spring-2', 'a'.repeat(40)]);
    assert.equal(uniqueCampaignId('Spring', (id) => taken.has(id)), 'spring-3');
    assert.equal(uniqueCampaignId('new', () => false), 'new-2');
    const long = uniqueCampaignId('a'.repeat(50), (id) => taken.has(id));
    assert.equal(long, 'a'.repeat(38) + '-2');
    assert.equal(uniqueCampaignId('🌷', () => false), 'campaign');
  });
});

describe('colour presets', () => {
  it('match the theme files shipped in examples/themes', () => {
    for (const [name, preset] of Object.entries(PRESETS)) {
      const file = JSON.parse(readFileSync(new URL(`../examples/themes/${name}.json`, import.meta.url), 'utf8'));
      assert.deepEqual(file.colors, preset.colors, name);
    }
  });

  it('tell dark backgrounds from light ones', () => {
    for (const [name, preset] of Object.entries(PRESETS)) assert.equal(isDark(preset.colors.background), name === 'dracula', name);
    assert.equal(isDark('#000'), true);
    assert.equal(isDark('#111111ff'), true);
    assert.equal(isDark('#fff'), false);
    assert.equal(isDark('rgb(0, 0, 0)'), false, 'only hex is measured; anything else stays light');
  });
});

describe('upgrading a database from before campaign timezones', () => {
  it('keeps the campaigns and entries and gives them a timezone once', () => {
    const dir = mkdtempSync(join(tmpdir(), 'db-'));
    const path = join(dir, 'giveaway.sqlite');
    const old = new DatabaseSync(path);
    old.exec(`
      CREATE TABLE campaigns (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL, entries_open_at TEXT NOT NULL,
        entries_close_at TEXT NOT NULL, delete_data_at TEXT NOT NULL, min_mentions INTEGER NOT NULL, excluded_handles TEXT NOT NULL,
        include_replies INTEGER NOT NULL, entry_passwords INTEGER NOT NULL, look TEXT NOT NULL);
      CREATE TABLE entries (campaign_id TEXT NOT NULL REFERENCES campaigns (id) ON DELETE CASCADE, handle TEXT NOT NULL,
        password_enc TEXT, created_at TEXT NOT NULL, PRIMARY KEY (campaign_id, handle));
      INSERT INTO campaigns VALUES ('spring', 'Spring', '2027-01-01T00:00:00Z', '2027-01-01T10:00:00Z', '2027-01-10T20:00:00Z',
        '2027-01-24T20:00:00Z', 2, '[]', 0, 0, 'lilac');
      INSERT INTO entries VALUES ('spring', 'anna', NULL, '2027-01-02T00:00:00Z');
      PRAGMA user_version = 2;
    `);
    old.close();

    const store = new Store(path);
    try {
      assert.equal(store.droppedLegacyData, false, 'version 2 data is kept');
      assert.equal(store.campaignsWithoutTimezone, 1);
      assert.equal(store.fillMissingTimezones('Europe/Berlin'), 1);
      assert.equal(store.getCampaign('spring')?.timezone, 'Europe/Berlin');
      assert.equal(store.countEntries('spring'), 1);
    } finally {
      store.close();
    }
    const reopened = new Store(path);
    try {
      assert.equal(reopened.campaignsWithoutTimezone, 0, 'only once');
    } finally {
      reopened.close();
    }
  });
});

describe('upgrading a single-campaign database', () => {
  it('drops the old entries and draws, keeps the token, and works with campaigns', () => {
    const dir = mkdtempSync(join(tmpdir(), 'db-'));
    const path = join(dir, 'giveaway.sqlite');
    const old = new DatabaseSync(path);
    old.exec(`
      CREATE TABLE entries (handle TEXT PRIMARY KEY, password_enc TEXT, created_at TEXT NOT NULL);
      CREATE TABLE nonces (nonce TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
      CREATE TABLE draws (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, post_url TEXT NOT NULL, media_id TEXT NOT NULL,
        practice INTEGER NOT NULL, winner_handle TEXT, roll_json TEXT NOT NULL, stats_json TEXT NOT NULL);
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO entries VALUES ('anna', NULL, '2027-01-01T00:00:00Z');
      INSERT INTO settings VALUES ('instagram_token', 'sealed-token'), ('wiped_at', '2026-01-01T00:00:00Z');
    `);
    old.close();

    const store = new Store(path);
    try {
      assert.equal(store.droppedLegacyData, true);
      assert.equal(store.getSetting('instagram_token'), 'sealed-token');
      assert.equal(store.getSetting('wiped_at'), null);
      store.saveCampaign(testCampaign());
      assert.equal(store.addEntry('spring', 'anna', null, DURING), 'created');
    } finally {
      store.close();
    }

    const reopened = new Store(path);
    try {
      assert.equal(reopened.droppedLegacyData, false, 'only once');
      assert.equal(reopened.countEntries('spring'), 1);
    } finally {
      reopened.close();
    }
  });
});
