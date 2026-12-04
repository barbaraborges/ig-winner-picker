import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { describe, it } from 'node:test';
import { ConfigError, loadConfig } from '../src/config.ts';
import { decrypt, encrypt, signEntry, verifyEntrySignature } from '../src/crypto.ts';
import { extractMentions, maskHandle, normalizeHandle } from '../src/handles.ts';
import { escapeHtml, html, jsonForScript } from '../src/html.ts';
import { parseShortcode } from '../src/instagram.ts';
import { testEnv } from './helpers.ts';

describe('handles', () => {
  it('normalises handles', () => {
    assert.equal(normalizeHandle('@Julia.K_'), 'julia.k_');
    assert.equal(normalizeHandle('  julia  '), 'julia');
    assert.equal(normalizeHandle('ju lia'), null);
    assert.equal(normalizeHandle(''), null);
    assert.equal(normalizeHandle('a'.repeat(31)), null);
    assert.equal(normalizeHandle('<script>'), null);
  });

  it('finds distinct tags and ignores emails', () => {
    assert.deepEqual([...extractMentions('@Anna and @bob. Also @anna!')], ['anna', 'bob']);
    assert.deepEqual([...extractMentions('write to me@example.com')], []);
    assert.deepEqual([...extractMentions('@a.b.c, @x_y')], ['a.b.c', 'x_y']);
    assert.deepEqual([...extractMentions('@@double')], []);
  });

  it('masks handles for the roll', () => {
    assert.equal(maskHandle('julia'), 'j••••');
    assert.equal(maskHandle('ab'), 'a••');
  });
});

describe('crypto', () => {
  const key = randomBytes(32);

  it('round-trips and rejects tampering', () => {
    const sealed = encrypt(key, 'tulip-42-river');
    assert.notEqual(sealed, 'tulip-42-river');
    assert.equal(decrypt(key, sealed), 'tulip-42-river');
    const parts = sealed.split('.');
    parts[3] = Buffer.from('tampered').toString('base64url');
    assert.throws(() => decrypt(key, parts.join('.')));
    assert.throws(() => decrypt(randomBytes(32), sealed));
  });

  it('signs and verifies entries', () => {
    const sig = signEntry('s'.repeat(40), '1700000000', 'nonce-1234567890ab', 'spring', '{"a":1}');
    assert.match(sig, /^sha256=[0-9a-f]{64}$/);
    assert.ok(verifyEntrySignature('s'.repeat(40), '1700000000', 'nonce-1234567890ab', 'spring', '{"a":1}', sig));
    assert.ok(!verifyEntrySignature('s'.repeat(40), '1700000000', 'nonce-1234567890ab', 'spring', '{"a":2}', sig));
    assert.ok(!verifyEntrySignature('t'.repeat(40), '1700000000', 'nonce-1234567890ab', 'spring', '{"a":1}', sig));
    // A signature made for one campaign is no good for another.
    assert.ok(!verifyEntrySignature('s'.repeat(40), '1700000000', 'nonce-1234567890ab', 'summer', '{"a":1}', sig));
  });
});

describe('config', () => {
  it('loads a valid environment', () => {
    const config = loadConfig(testEnv());
    assert.equal(config.instagram.userId, 'me');
    assert.deepEqual(config.warnings, []);
    assert.equal(config.legacyTimezone, undefined);
  });

  it('uses unified login unless told otherwise, as new Meta apps only offer that', () => {
    assert.equal(loadConfig(testEnv({ INSTAGRAM_LOGIN: undefined })).instagram.login, 'unified');
    assert.equal(loadConfig(testEnv({ INSTAGRAM_LOGIN: ' Instagram ' })).instagram.login, 'instagram');
  });

  it('keeps an old TIMEZONE only to upgrade existing campaigns, and says it’s no longer used', () => {
    const config = loadConfig(testEnv({ TIMEZONE: 'Europe/Berlin' }));
    assert.equal(config.legacyTimezone, 'Europe/Berlin');
    assert.match(config.warnings.join('\n'), /TIMEZONE is no longer used/);
    assert.equal(loadConfig(testEnv({ TIMEZONE: 'Nowhere/Land' })).legacyTimezone, undefined, 'an unknown one is ignored');
  });

  it('lists every problem at once', () => {
    try {
      loadConfig({ ENTRY_SECRET: 'short', ADMIN_PASSWORD: 'x', PORT: 'eighty' });
      assert.fail('expected a ConfigError');
    } catch (err) {
      assert.ok(err instanceof ConfigError);
      const text = err.problems.join('\n');
      assert.match(text, /ENTRY_SECRET must be at least 32/);
      assert.match(text, /ENCRYPTION_KEY is required/);
      assert.match(text, /ADMIN_PASSWORD must be at least 12/);
      assert.match(text, /PORT must be a whole number/);
    }
  });
});

describe('html', () => {
  it('escapes interpolated values', () => {
    assert.equal(html`<p>${'<b>"hi"</b>'}</p>`.value, '<p>&lt;b&gt;&quot;hi&quot;&lt;/b&gt;</p>');
    assert.equal(escapeHtml("it's"), 'it&#39;s');
    assert.ok(!jsonForScript({ x: '</script><script>alert(1)</script>' }).value.includes('</script>'));
  });
});

describe('post URLs', () => {
  it('reads shortcodes from post and reel links only', () => {
    assert.equal(parseShortcode('https://www.instagram.com/p/C1a2B3c4D5e/?igsh=abc'), 'C1a2B3c4D5e');
    assert.equal(parseShortcode('https://instagram.com/reel/XYZ_-9/'), 'XYZ_-9');
    assert.equal(parseShortcode('https://www.instagram.com/someone/p/QQQ/'), 'QQQ');
    assert.equal(parseShortcode('https://example.com/p/QQQ/'), null);
    assert.equal(parseShortcode('javascript://instagram.com/p/QQQ/'), null);
    assert.equal(parseShortcode('not a url'), null);
  });
});
