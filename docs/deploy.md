# 🌍 Putting the tool online

This guide puts the tool on a server with its own secure web address, for example `https://giveaway.example.com`. After that, your website can send it entries and you can open the admin from any computer.

It takes about 30 minutes if you've used a server before. Try the tool on your own computer first ([README, step 1](../README.md#-step-1-try-it-on-your-computer)), because you'll reuse the `.env` file you made there.

**Before you start, you need:**

- **A server running Linux**, such as Ubuntu. The smallest plan of most hosting providers is enough (1 GB of memory is plenty). If you already have a server for your website, the tool can run on it too.
- **A way to type commands on it**, usually with `ssh` from your computer's terminal: `ssh your-user@your-server-address`. Your hosting provider shows how.
- **Docker** installed on the server. Docker runs the tool in a self-contained package, so you don't install Node.js or anything else. [Install Docker Engine](https://docs.docker.com/engine/install/), which includes Docker Compose.
- **A domain** you control, for example `example.com`. The tool gets its own address on it, like `giveaway.example.com`.
- **Your `.env` file** from step 1 of the README.

**How the pieces connect:**

- **You** use the tool in your browser, at `/admin` and on the stage.
- **Your website's server** sends it each entry (step 4).
- **The tool** fetches comments from Instagram. Instagram never contacts the tool, so there are no callback addresses to set up at Instagram.

## 🧭 Step 1: Point your address at the server

Your domain's **DNS** settings decide which server an address leads to. Sign in where you manage your domain (your registrar or DNS provider) and add a record:

| Type | Name | Value |
| --- | --- | --- |
| `A` | `giveaway` (for `giveaway.example.com`) | Your server's IP address, like `203.0.113.10` |

If your server also has an IPv6 address (one with colons, like `2001:db8::10`), add an `AAAA` record with it too. Your hosting provider shows both addresses.

It can take from a few minutes to a few hours before the new address works everywhere.

## 🚀 Step 2: Start the tool

Run these commands on the server.

1. **Download the tool.**

   ```bash
   git clone https://github.com/barbaraborges/ig-winner-picker.git
   cd ig-winner-picker
   cp docker-compose.example.yml docker-compose.yml
   ```

2. **Add your settings.** Create the `.env` file on the server and paste in the contents of the `.env` from your computer:

   ```bash
   nano .env
   ```

   Paste, then save with Ctrl+O, Enter, and exit with Ctrl+X. If you're starting fresh instead, run `cp .env.example .env` and fill it in as in the README.

3. **Optional: add a theme file.** You don't need one for colours, because each campaign picks its colour set in the admin. A theme file is only for what every campaign shares: your own fonts, a logo, the stage text (for example in another language), and a colour set of your own (see [Theme in the README](../README.md#-theme)). Most people skip this.
   - **To add one:**
     1. Copy [examples/theme.example.json](../examples/theme.example.json) to `theme.json` and edit it.
     2. In `docker-compose.yml`, remove the `#` at the start of the `./theme.json:/app/theme.json:ro` line.
     3. Add `THEME_FILE=/app/theme.json` to `.env`.
     4. Put logo and font files in the `brand/` folder. They're served at `/brand/<file name>`.

4. **Start it.** The first time takes a minute or two, while Docker downloads what it needs.

   ```bash
   docker compose up -d --build
   ```

5. **Check it's running.** This shows the tool's messages. Look for `giveaway tool listening`, then press Ctrl+C to stop watching (the tool keeps running).

   ```bash
   docker compose logs -f giveaway
   ```

   If it lists problems with your settings instead, fix them in `.env` and run `docker compose up -d` again.

For safety, the tool only accepts connections from the server itself for now. The next step makes it reachable from the internet over HTTPS.

## 🔒 Step 3: Add HTTPS

HTTPS gives your address the padlock and keeps passwords and entries private on the way. A **reverse proxy** handles it: a web server program that sits in front of the tool, gets a free certificate (the file that proves the address is yours), and passes visitors on to the tool.

Pick **one** of these.

### 🟢 Option A: Caddy (recommended)

Caddy gets and renews certificates by itself.

1. **Install Caddy** if your server doesn't have it yet: [Caddy's install guide](https://caddyserver.com/docs/install). On Ubuntu or Debian, follow the "Debian, Ubuntu, Raspbian" section.
2. **Add your address.** Open Caddy's settings file:

   ```bash
   sudo nano /etc/caddy/Caddyfile
   ```

   Add these lines at the end, with your own address:

   ```caddyfile
   giveaway.example.com {
       reverse_proxy 127.0.0.1:8080
   }
   ```

3. **Reload Caddy.**

   ```bash
   sudo systemctl reload caddy
   ```

That's it. Skip to [the check](#-check-it-works).

### 🟩 Option B: nginx, if your server already uses it

Use this if nginx already runs on your server, for example for your website. It uses Certbot to get a free certificate from Let's Encrypt. nginx won't start if its settings point at a certificate that doesn't exist yet, so this takes two rounds.

**1. Add a temporary block, to get the certificate.** Create a file such as `/etc/nginx/sites-available/giveaway` (and link it into `sites-enabled`), or add this to your existing nginx settings:

```nginx
server {
    listen 80;
    server_name giveaway.example.com;

    location /.well-known/acme-challenge/ {
        root /var/www/certbot;
    }

    location / {
        return 301 https://$host$request_uri;
    }
}
```

**2. Reload nginx and request the certificate (once).**

```bash
sudo nginx -s reload
```

```bash
sudo certbot certonly --webroot -w /var/www/certbot -d giveaway.example.com
```

**3. Add the HTTPS block below the first one, and reload nginx again.**

```nginx
server {
    listen 443 ssl;
    server_name giveaway.example.com;

    ssl_certificate     /etc/letsencrypt/live/giveaway.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/giveaway.example.com/privkey.pem;

    # Optional: hide the entry address from the internet when your website
    # reaches the tool over a private network (see step 4).
    # location /api/ { return 404; }

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

If nginx itself runs in Docker on the same network as the tool, use `proxy_pass http://giveaway:8080;` instead, and remove the `ports:` section from `docker-compose.yml`.

### ✅ Check it works

Open `https://giveaway.example.com/admin`. You should see the sign-in page, with a padlock in the address bar.

**Then set up your first giveaway.** The first time you sign in, the admin opens the campaign form. Check the **Timezone**: servers usually run on UTC (London winter time), so the first campaign starts there. Later campaigns start in the timezone of the one you created last.

> **Why `TRUST_PROXY=true`?** The Docker setup sets it for you. Behind a reverse proxy, every visitor seems to come from the proxy itself. This setting makes the tool see each visitor's real address, which it needs to limit wrong passwords and entry floods. Don't set it if visitors can reach the tool without going through the proxy.

## 🔗 Step 4: Connect your website

This step is for your website's developer.

Entries come from your website's **server**, never from the visitor's browser:

```
visitor's browser ──▶ your website's server ──(signed entry)──▶ the tool
       ◀── "You're in!" ───────┘ ◀────────── "saved", or an error ──┘
```

1. The visitor submits your entry form to your own website, like any other form.
2. Your website's server checks they're signed in and allowed to enter, then signs the entry with `ENTRY_SECRET` and sends it to the campaign's entry address, `/api/campaigns/<campaign id>/entries`. The campaign's page in the admin shows it.
3. The tool replies to that same request straight away: saved, or an error with a reason. That reply is your confirmation, so there's nothing else to set up.
4. Your website shows the visitor the result.

Your website and the tool can be on any domains. Your website's server only needs three things: the tool's address, `ENTRY_SECRET`, and the campaign id.

**Which address your website's server uses:**

- **Website on the same server:** `http://127.0.0.1:8080`, or `http://giveaway:8080` from another Docker container on the same network. With nginx, you can then uncomment the `location /api/ { return 404; }` line, so the entry address isn't reachable from the internet at all.
- **Website somewhere else:** `https://giveaway.example.com`. The signature keeps it safe.

**Big giveaways:** all entries come from your website's server, so they share one limit: 120 entries a minute by default. If you expect a rush, for example right after the post goes up, raise `ENTRY_RATE_LIMIT_PER_MINUTE` in `.env`.

How to build and sign the request, with ready-to-copy Node.js and Python code: [entry-api.md](entry-api.md).

## 📋 Step 5: Check before the draw

- [ ] You can sign in at `https://giveaway.example.com/admin`, and your campaign has the right **Timezone** and dates.
- [ ] A test entry from your website appears in the campaign's ticket count.
- [ ] **Check the post** on the campaign's page shows your post's comments. [Connect Instagram](instagram-setup.md) first.
- [ ] A **Practice draw** works while entries are open.
- [ ] The campaign's **Delete all data on** date matches what your privacy notice promises.

## ⚙️ Changing settings later

- **After editing `.env`:** run `docker compose up -d`. (`docker compose restart` does **not** pick up changes to `.env`.)
- **After editing `theme.json`:** run `docker compose restart giveaway`.

Either way, the tool restarts in a second or two. Campaigns and entries are kept, but you'll need to sign in to the admin again.

## 🔄 Updating to a new version

```bash
cd ig-winner-picker
git pull
docker compose up -d --build
```

Campaigns and entries are kept. If a new version stores data differently, the tool upgrades its data file by itself when it starts. Afterwards, check `docker compose logs giveaway` for notes, for example a setting in `.env` that's no longer used.

## 💾 Backups

All data lives in one file inside Docker's `giveaway-data` storage. You usually don't need backups. The entries only matter until the draw, and old copies would keep personal data around after the deletion date you promised. The trade-off: if the server fails during a campaign, the entries made so far are lost. Your website would then have to let people enter again.

## 🩺 If something doesn't work

- **The address doesn't open at all:** the DNS record may not have spread yet (wait and try again), or the reverse proxy isn't running. Check Caddy with `sudo systemctl status caddy`.
- **"502 Bad Gateway" or similar:** the proxy works, but the tool isn't running. Check `docker compose ps` and `docker compose logs giveaway`.
- **The tool won't start:** its log lists every problem with your settings. Fix them in `.env` and run `docker compose up -d`.
