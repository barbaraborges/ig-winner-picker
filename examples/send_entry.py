"""How your website's server sends an entry, in Python (standard library only)."""
import hashlib
import hmac
import json
import secrets
import time
import urllib.error
import urllib.parse
import urllib.request


def send_entry(base_url: str, secret: str, campaign_id: str, handle: str, password: str | None = None) -> tuple[int, dict]:
    """`campaign_id` is the campaign's id, shown on its admin page (e.g. "spring-giveaway").
    Send a `password` when the campaign uses them, and never otherwise."""
    entry = {"handle": handle} if password is None else {"handle": handle, "password": password}
    body = json.dumps(entry, separators=(",", ":"))
    timestamp = str(int(time.time()))
    nonce = secrets.token_hex(16)
    digest = hmac.new(secret.encode(), f"{timestamp}.{nonce}.{campaign_id}.{body}".encode(), hashlib.sha256).hexdigest()
    request = urllib.request.Request(
        f"{base_url}/api/campaigns/{urllib.parse.quote(campaign_id, safe='')}/entries",
        data=body.encode(),
        method="POST",
        headers={
            "content-type": "application/json",
            "x-giveaway-timestamp": timestamp,
            "x-giveaway-nonce": nonce,
            "x-giveaway-signature": f"sha256={digest}",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=10) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        return error.code, json.load(error)
