import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** AES-256-GCM. Output: "v1.<iv>.<tag>.<ciphertext>", base64url parts. */
export function encrypt(key: Buffer, plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), ciphertext.toString('base64url')].join('.');
}

export function decrypt(key: Buffer, payload: string): string {
  const [version, iv, tag, ciphertext] = payload.split('.');
  if (version !== 'v1' || !iv || !tag || ciphertext === undefined) throw new Error('Unknown encrypted value format');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64url')), decipher.final()]).toString('utf8');
}

/**
 * The entry signature: HMAC-SHA256 over "<timestamp>.<nonce>.<campaign id>.<raw body>",
 * sent as "X-Giveaway-Signature: sha256=<hex>". Signing the campaign id means an
 * entry meant for one campaign can't be sent to another.
 */
export function signEntry(secret: string, timestamp: string, nonce: string, campaignId: string, body: string): string {
  return 'sha256=' + createHmac('sha256', secret).update(`${timestamp}.${nonce}.${campaignId}.${body}`).digest('hex');
}

export function verifyEntrySignature(
  secret: string,
  timestamp: string,
  nonce: string,
  campaignId: string,
  body: string,
  signature: string,
): boolean {
  return safeEqual(signEntry(secret, timestamp, nonce, campaignId, body), signature);
}

/** Constant-time string comparison that doesn't leak the length either. */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}
