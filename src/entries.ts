import { entryWindow } from './giveaway.ts';
import type { Config } from './config.ts';
import { encrypt, verifyEntrySignature } from './crypto.ts';
import { normalizeHandle } from './handles.ts';
import type { Store } from './store.ts';

export const MAX_ENTRY_BODY_BYTES = 2048;
export const SIGNATURE_MAX_AGE_SECONDS = 300;
const PASSWORD_MIN = 6;
const PASSWORD_MAX = 128;

export interface EntryRequest {
  body: string;
  headers: Record<string, string | string[] | undefined>;
}

export interface EntryResponse {
  status: number;
  body: { ok: true } | { error: string };
}

/**
 * POST /api/campaigns/<id>/entries. Checks run in this order on purpose: nobody
 * learns anything about a campaign (whether it exists, its dates, which handles
 * entered) without a valid signature first.
 */
export function handleEntry(config: Config, store: Store, campaignId: string, req: EntryRequest, now: Date): EntryResponse {
  const timestamp = header(req.headers, 'x-giveaway-timestamp');
  const nonce = header(req.headers, 'x-giveaway-nonce');
  const signature = header(req.headers, 'x-giveaway-signature');

  if (!timestamp || !nonce || !signature || !/^\d{1,12}$/.test(timestamp) || !/^[\w-]{16,128}$/.test(nonce)) {
    return fail(401, 'missing_or_malformed_signature');
  }
  if (!verifyEntrySignature(config.entrySecret, timestamp, nonce, campaignId, req.body, signature)) {
    return fail(401, 'invalid_signature');
  }
  const nowSeconds = Math.floor(now.getTime() / 1000);
  if (Math.abs(nowSeconds - Number(timestamp)) > SIGNATURE_MAX_AGE_SECONDS) {
    return fail(401, 'expired_signature');
  }
  // Keep the nonce a little longer than a signature stays valid, so it can never be reused.
  const nonceExpiresAt = (Number(timestamp) + SIGNATURE_MAX_AGE_SECONDS * 2) * 1000;
  if (!store.useNonce(nonce, nonceExpiresAt, now.getTime())) {
    return fail(401, 'replayed_request');
  }

  const campaign = store.getCampaign(campaignId);
  if (!campaign) return fail(404, 'campaign_not_found');
  const window = entryWindow(campaign, now);
  if (window === 'upcoming') return fail(403, 'entries_not_open_yet');
  if (window === 'closed') return fail(403, 'entries_closed');

  let parsed: unknown;
  try {
    parsed = JSON.parse(req.body);
  } catch {
    return fail(400, 'invalid_json');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return fail(400, 'invalid_body');
  const { handle: rawHandle, password, ...rest } = parsed as Record<string, unknown>;
  if (Object.keys(rest).length > 0) return fail(400, 'unexpected_fields');
  if (typeof rawHandle !== 'string') return fail(400, 'invalid_handle');
  const handle = normalizeHandle(rawHandle);
  if (!handle) return fail(400, 'invalid_handle');
  // Whether entries carry a password is decided for the whole campaign, never per entry.
  let passwordEnc: string | null = null;
  if (campaign.entryPasswords) {
    if (password === undefined || password === null) return fail(400, 'password_required');
    if (typeof password !== 'string' || password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
      return fail(400, 'invalid_password');
    }
    passwordEnc = encrypt(config.encryptionKey, password);
  } else if (password !== undefined && password !== null) {
    return fail(400, 'passwords_not_enabled');
  }

  const result = store.addEntry(campaign.id, handle, passwordEnc, now);
  if (result === 'duplicate') return fail(409, 'handle_already_registered');
  return { status: 201, body: { ok: true } };
}

function header(headers: EntryRequest['headers'], name: string): string | undefined {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
}

function fail(status: number, error: string): EntryResponse {
  return { status, body: { error } };
}
