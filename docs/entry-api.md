# 📨 Sending entries from your website

This page is for your website's developer. It explains how your website's back end sends each entry to the tool.

Your website collects the entry: the person signs in, accepts your terms and types their Instagram handle. Then your website's **server** sends the handle to this tool in a signed HTTP request, and the tool replies with the result.

Each campaign has its own entry URL, shown on its page in the admin: `/api/campaigns/<campaign id>/entries`. Several campaigns can take entries at the same time; send each entry to the campaign it's for.

If the campaign uses passwords (**Every entry comes with a password** in its settings), your server also sends a password with the entry, and gives the same password to the person (on the page or by email). See [What is the password for?](../README.md#-what-is-the-password-for)

> **Never call the tool from the browser.** The signing secret would be visible to anyone.

## 🧩 How it fits together

```
visitor's browser ──▶ your website's server ──(signed POST)──▶ the tool
       ◀── "you're in!" ───────┘ ◀──────── 201, or an error ──────┘
```

- **Your entry form posts to your own server**, like any other form on your site. Your server already knows who is signed in, so it decides who may enter.
- **Your server calls the tool.** The tool answers that same request with the result. That answer is your confirmation: there's no callback URL or webhook to set up.
- **No CORS.** The tool sends no CORS headers, so browsers can't call it directly. That's deliberate: it keeps `ENTRY_SECRET` off your pages. CORS wouldn't protect the endpoint anyway, because it only limits browsers, not scripts. The signature does.
- **Any domains.** Your website and the tool can live on different domains or servers. Your server needs three things: the tool's address, `ENTRY_SECRET`, and the campaign id.

## ⚡ The quickest way: copy the example code

Ready-made functions that build, sign and send the request:

- **Node:** [examples/send-entry.ts](../examples/send-entry.ts), function `sendEntry(baseUrl, secret, campaignId, handle, password?)`
- **Python:** [examples/send_entry.py](../examples/send_entry.py), function `send_entry(base_url, secret, campaign_id, handle, password=None)`

Both return the HTTP status and the JSON body. Copy one into your back end, pass it `ENTRY_SECRET` from your config and the campaign's id, and handle the [responses](#-responses) below. Only pass a password when the campaign uses them. Keep `ENTRY_SECRET` in server-side configuration only, never in a variable your front-end build exposes (such as `NEXT_PUBLIC_…` or `VITE_…`).

**Try it locally:** start the tool on your computer ([README, step 1](../README.md#-step-1-try-it-on-your-computer)), create a campaign, and send an entry from the command line with the Node example:

```bash
GIVEAWAY_URL=http://localhost:8080 ENTRY_SECRET=<ENTRY_SECRET> node examples/send-entry.ts <campaign id> julia.k
```

You only need the rest of this page if you're writing the request yourself in another language.

## ✅ What your server should do

1. **Check the person can enter.** They're signed in, allowed to enter, and haven't entered before.
2. **Record that they entered, before calling the tool.** For example, a row keyed by their account. This stops a double click from creating two entries.
3. **Generate a password**, if your campaign uses them.
4. **Send the entry** to `POST /api/campaigns/<campaign id>/entries`.
5. **Handle the answer:**
   - `201`: success. Show a confirmation and give the person their password, if you use one.
   - Anything else: remove the record from step 2 so they can try again, and show a message.
6. **Don't keep the password or the handle** unless you need them.

## 📤 Request

```
POST /api/campaigns/spring-giveaway/entries
content-type: application/json
x-giveaway-timestamp: 1767261600
x-giveaway-nonce: 3f9c2a7b0d1e4f5a8b6c7d8e9f0a1b2c
x-giveaway-signature: sha256=<hex>

{"handle":"julia.k","password":"tulip-42-river"}
```

The body has at most two fields. Any other field is refused.

- **`handle`**: the Instagram username, with or without `@`, any case. Letters, numbers, periods and underscores, up to 30 characters.
- **`password`**: 6 to 128 characters. Required when the campaign uses passwords, refused when it doesn't. Something easy to type in a DM works well, such as three words and a number. A different password per entry is a stronger check than one shared by everyone.

### ✍️ How to sign the request

1. **`timestamp`**: the current Unix time in seconds (seconds since 1 January 1970, UTC). Requests more than 5 minutes off the tool's clock are refused, so a captured request can't be used later.
2. **`nonce`** ("number used once"): a new random value for every request, 16 to 128 characters of letters, digits, `-` or `_`. A nonce that was already used is refused, so the same request can't be sent twice.
3. **`signature`**: join the timestamp, the nonce, the campaign id and the exact body bytes you send with `.`, then compute an HMAC-SHA256 with `ENTRY_SECRET`. HMAC is a standard keyed hash, in every language's crypto library: only someone with the secret can produce a matching value.

   ```
   signature = "sha256=" + hex(HMAC_SHA256(ENTRY_SECRET, timestamp + "." + nonce + "." + campaignId + "." + rawBody))
   ```

   Signing the campaign id means an entry can't be sent to a different campaign than the one you signed it for. Sign the body exactly as you send it. If you serialise the JSON twice, the bytes may differ and the signature will fail.

4. Send the three values in the `x-giveaway-timestamp`, `x-giveaway-nonce` and `x-giveaway-signature` headers.

## 📥 Responses

| Status | Body | What to do |
| --- | --- | --- |
| `201` | `{"ok":true}` | Entry saved. Show the confirmation (and the password, if you use one). |
| `409` | `{"error":"handle_already_registered"}` | Someone already entered with this handle. Tell the person to contact you. |
| `403` | `{"error":"entries_not_open_yet"}` or `{"error":"entries_closed"}` | Outside the campaign's entry window. |
| `404` | `{"error":"campaign_not_found"}` | No campaign with that id. Check the id on the campaign's admin page; it may have been deleted. |
| `400` | `{"error":"invalid_handle"}`, `invalid_password`, `password_required`, `passwords_not_enabled`, `invalid_json`, `invalid_body`, `unexpected_fields` | Fix the request. `password_required` and `passwords_not_enabled` mean your website and the campaign's password setting disagree. |
| `401` | `{"error":"invalid_signature"}`, `missing_or_malformed_signature`, `expired_signature`, `replayed_request` | Check the secret, the server's clock, and that each request has a new nonce. |
| `413` | `{"error":"body_too_large"}` | Bodies are limited to 2 KB. |
| `429` | `{"error":"too_many_requests"}` | More than `ENTRY_RATE_LIMIT_PER_MINUTE` requests from one IP address. All entries come from your server's address, so raise the limit if you expect a rush. |

The signature is checked before anything else, so a caller without the secret learns nothing: not which campaigns exist, not their dates, and not which handles entered.

> **Upgrading from a single-campaign version?** `POST /api/entries` is gone (it answers `404 use_the_campaign_entry_url`), and the signature now includes the campaign id.

## 🔒 Keeping the endpoint private

If your website runs on the same server as the tool, it can call the tool directly, without going over the internet. See [deploy.md, step 4](deploy.md#-step-4-connect-your-website).
