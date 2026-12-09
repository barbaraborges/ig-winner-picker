import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ConfigError, loadConfig } from '../src/config.ts';
import { startApp, testCampaign, testEnv } from './helpers.ts';

const PRIVACY = { PRIVACY_OPERATOR: 'Belongi', PRIVACY_CONTACT: 'hello@example.com' };

function problems(env: Record<string, string>): string {
  try {
    loadConfig(testEnv(env));
  } catch (err) {
    assert.ok(err instanceof ConfigError);
    return err.problems.join('\n');
  }
  return '';
}

describe('privacy settings', () => {
  it('are optional, and need both a name and a contact', () => {
    assert.equal(loadConfig(testEnv()).privacy, null);
    assert.deepEqual(loadConfig(testEnv({ PRIVACY_OPERATOR: ' Belongi ', PRIVACY_CONTACT: ' hello@example.com ' })).privacy, {
      operator: 'Belongi',
      contact: 'hello@example.com',
    });
    assert.match(problems({ PRIVACY_OPERATOR: 'Belongi' }), /PRIVACY_CONTACT is required with PRIVACY_OPERATOR/);
    assert.match(problems({ PRIVACY_CONTACT: 'hello@example.com' }), /PRIVACY_OPERATOR is required with PRIVACY_CONTACT/);
  });

  it('take an email address or an https:// link as the contact', () => {
    assert.equal(loadConfig(testEnv({ ...PRIVACY, PRIVACY_CONTACT: 'https://example.com/contact' })).privacy?.contact, 'https://example.com/contact');
    for (const contact of ['hello', 'http://example.com/contact', 'javascript:alert(1)', 'a b@example.com']) {
      assert.match(problems({ ...PRIVACY, PRIVACY_CONTACT: contact }), /PRIVACY_CONTACT must be an email address or an https:\/\/ link/, contact);
    }
  });
});

describe('privacy page', () => {
  it('isn’t there until the privacy settings are set', async () => {
    const app = await startApp();
    try {
      assert.equal((await fetch(`${app.base}/privacy`)).status, 404);
    } finally {
      await app.close();
    }
  });

  it('is public, names who’s responsible and how to reach them, and lists deletion dates', async () => {
    const app = await startApp({ env: PRIVACY });
    // Entries haven't opened yet: a giveaway that isn't announced stays off the page.
    app.store.saveCampaign(testCampaign({ id: 'summer', name: 'Summer Surprise', entriesOpenAt: new Date('2027-06-01T10:00:00Z') }));
    try {
      const res = await fetch(`${app.base}/privacy`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('content-type'), 'text/html; charset=utf-8');
      const page = await res.text();
      assert.match(page, /<title>Privacy · Belongi<\/title>/);
      assert.match(page, /Belongi is responsible for your data/);
      assert.match(page, /<a href="mailto:hello@example.com">hello@example.com<\/a>/);
      assert.match(page, /Spring Giveaway<\/span> <span class="muted">deleted on 24 January 2027/);
      assert.doesNotMatch(page, /Summer Surprise/);
      assert.equal((await fetch(`${app.base}/privacy`, { method: 'POST' })).status, 404);
    } finally {
      await app.close();
    }
  });

  it('links to a contact page, and escapes the name', async () => {
    const app = await startApp({
      env: { PRIVACY_OPERATOR: 'Ana & <b>Bo</b>', PRIVACY_CONTACT: 'https://example.com/contact?a=1&b=2' },
      campaign: null,
    });
    try {
      const page = await (await fetch(`${app.base}/privacy`)).text();
      assert.match(page, /through <a href="https:\/\/example.com\/contact\?a=1&amp;b=2">/);
      assert.match(page, /Ana &amp; &lt;b&gt;Bo&lt;\/b&gt; is responsible/);
      assert.doesNotMatch(page, /<b>Bo/);
      assert.doesNotMatch(page, /deletion-dates/, 'no list without giveaways');
    } finally {
      await app.close();
    }
  });
});
