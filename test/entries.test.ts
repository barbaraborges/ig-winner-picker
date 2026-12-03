import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { AFTER, DURING, OPEN, signedHeaders, startApp } from './helpers.ts';

describe('POST /api/campaigns/<id>/entries (campaign with passwords)', () => {
  let now = DURING;
  let app: Awaited<ReturnType<typeof startApp>>;

  before(async () => {
    app = await startApp({ now: () => now, env: { ENTRY_RATE_LIMIT_PER_MINUTE: '1000' }, campaign: { entryPasswords: true } });
  });
  after(() => app.close());

  const post = (body: string, headers: Record<string, string> = signedHeaders(body, now)) =>
    fetch(app.entryUrl, { method: 'POST', body, headers });

  it('accepts a signed entry and stores the password encrypted', async () => {
    const res = await post(JSON.stringify({ handle: '@Julia.K', password: 'tulip-42-river' }));
    assert.equal(res.status, 201);
    assert.deepEqual(await res.json(), { ok: true });
    assert.ok(app.store.registeredHandles(app.campaign.id).has('julia.k'));
    const stored = app.store.getEntry(app.campaign.id, 'julia.k')?.passwordEnc as string;
    assert.ok(!stored.includes('tulip'));
    assert.equal(app.giveaway.winnerPassword(app.campaign, 'julia.k'), 'tulip-42-river');
  });

  it('rejects a second entry for the same handle, whatever the case', async () => {
    const res = await post(JSON.stringify({ handle: 'JULIA.K', password: 'another-pass' }));
    assert.equal(res.status, 409);
    assert.deepEqual(await res.json(), { error: 'handle_already_registered' });
    assert.equal(app.giveaway.winnerPassword(app.campaign, 'julia.k'), 'tulip-42-river');
  });

  it('requires a password on every entry', async () => {
    for (const body of [{ handle: 'no.password' }, { handle: 'null.password', password: null }]) {
      const res = await post(JSON.stringify(body));
      assert.equal(res.status, 400);
      assert.deepEqual(await res.json(), { error: 'password_required' });
    }
    assert.ok(!app.store.registeredHandles(app.campaign.id).has('no.password'));
    assert.equal(app.giveaway.winnerPassword(app.campaign, 'never.entered'), null);
  });

  it('rejects a bad or missing signature', async () => {
    const body = JSON.stringify({ handle: 'mallory', password: 'password1' });
    assert.equal((await post(body, { 'content-type': 'application/json' })).status, 401);
    const wrong = signedHeaders(body, now, 'not-the-real-secret-but-long-enough-000');
    assert.equal((await post(body, wrong)).status, 401);
    const tampered = signedHeaders(body, now);
    assert.equal((await post(body.replace('mallory', 'mallor2'), tampered)).status, 401);
    assert.ok(!app.store.registeredHandles(app.campaign.id).has('mallory'));
  });

  it('rejects an old signature and a replayed one', async () => {
    const body = JSON.stringify({ handle: 'replay', password: 'password1' });
    const old = signedHeaders(body, new Date(now.getTime() - 10 * 60 * 1000));
    assert.deepEqual(await (await post(body, old)).json(), { error: 'expired_signature' });

    const headers = signedHeaders(body, now);
    assert.equal((await post(body, headers)).status, 201);
    const again = await post(body, headers);
    assert.equal(again.status, 401);
    assert.deepEqual(await again.json(), { error: 'replayed_request' });
  });

  it('only accepts entries inside the entry window', async () => {
    now = new Date(OPEN.getTime() - 1000);
    const early = await post(JSON.stringify({ handle: 'early', password: 'password1' }));
    assert.deepEqual(await early.json(), { error: 'entries_not_open_yet' });
    now = AFTER;
    const late = await post(JSON.stringify({ handle: 'late', password: 'password1' }));
    assert.equal(late.status, 403);
    assert.deepEqual(await late.json(), { error: 'entries_closed' });
    now = DURING;
  });

  it('validates the body', async () => {
    const cases: [unknown, string][] = [
      [{ handle: 'not valid!', password: 'password1' }, 'invalid_handle'],
      [{ handle: 'ok', password: '123' }, 'invalid_password'],
      [{ handle: 'ok', password: 12345678 }, 'invalid_password'],
      [{ handle: 'ok', password: 'password1', email: 'x@y.z' }, 'unexpected_fields'],
      [['ok'], 'invalid_body'],
    ];
    for (const [body, error] of cases) {
      const res = await post(JSON.stringify(body));
      assert.equal(res.status, 400);
      assert.deepEqual(await res.json(), { error });
    }
    const notJson = await post('{nope');
    assert.deepEqual(await notJson.json(), { error: 'invalid_json' });
  });

  it('refuses large bodies and other methods', async () => {
    const big = JSON.stringify({ handle: 'big', password: 'x'.repeat(5000) });
    assert.equal((await post(big)).status, 413);
    assert.equal((await fetch(app.entryUrl)).status, 405);
  });
});

describe('POST /api/campaigns/<id>/entries (campaign without passwords)', () => {
  it('takes a handle only and refuses a password', async () => {
    const app = await startApp();
    try {
      const post = (body: string) =>
        fetch(app.entryUrl, { method: 'POST', body, headers: signedHeaders(body, DURING) });
      assert.equal((await post(JSON.stringify({ handle: 'julia.k' }))).status, 201);
      const refused = await post(JSON.stringify({ handle: 'tom', password: 'tulip-42-river' }));
      assert.equal(refused.status, 400);
      assert.deepEqual(await refused.json(), { error: 'passwords_not_enabled' });
      assert.ok(!app.store.registeredHandles(app.campaign.id).has('tom'));
      assert.equal(app.store.getEntry(app.campaign.id, 'julia.k')?.passwordEnc, null);
      assert.equal(app.giveaway.winnerPassword(app.campaign, 'julia.k'), null);
    } finally {
      await app.close();
    }
  });
});

describe('entry rate limit', () => {
  it('answers 429 once an address is over the limit', async () => {
    const app = await startApp({ env: { ENTRY_RATE_LIMIT_PER_MINUTE: '2' } });
    try {
      const statuses = [];
      for (let i = 0; i < 3; i++) {
        const body = JSON.stringify({ handle: `user${i}` });
        statuses.push((await fetch(app.entryUrl, { method: 'POST', body, headers: signedHeaders(body, DURING) })).status);
      }
      assert.deepEqual(statuses, [201, 201, 429]);
    } finally {
      await app.close();
    }
  });
});
