// How your website's server sends an entry. Copy this into your own backend.
// Run it against a local tool with:
//   GIVEAWAY_URL=http://localhost:8080 ENTRY_SECRET=... node examples/send-entry.ts spring-giveaway julia.k [tulip-42-river]
import { createHmac, randomBytes } from 'node:crypto';

/**
 * `campaignId` is the campaign's id, shown on its admin page (e.g. "spring-giveaway").
 * Send a `password` when the campaign uses them, and never otherwise.
 */
export async function sendEntry(baseUrl: string, secret: string, campaignId: string, handle: string, password?: string) {
  const body = JSON.stringify(password ? { handle, password } : { handle });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = randomBytes(16).toString('hex');
  const signature = 'sha256=' + createHmac('sha256', secret).update(`${timestamp}.${nonce}.${campaignId}.${body}`).digest('hex');

  const res = await fetch(`${baseUrl}/api/campaigns/${encodeURIComponent(campaignId)}/entries`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-giveaway-timestamp': timestamp,
      'x-giveaway-nonce': nonce,
      'x-giveaway-signature': signature,
    },
    body,
  });
  // 201 created · 409 handle already registered · 403 outside the entry window · 404 no such campaign · 400 invalid input
  return { status: res.status, body: (await res.json()) as { ok: true } | { error: string } };
}

if (import.meta.main) {
  const [campaignId, handle, password] = process.argv.slice(2);
  const { GIVEAWAY_URL, ENTRY_SECRET } = process.env;
  if (!campaignId || !handle || !GIVEAWAY_URL || !ENTRY_SECRET) {
    console.error('Usage: GIVEAWAY_URL=… ENTRY_SECRET=… node examples/send-entry.ts <campaign-id> <handle> [password]');
    process.exit(1);
  }
  console.log(await sendEntry(GIVEAWAY_URL, ENTRY_SECRET, campaignId, handle, password));
}
