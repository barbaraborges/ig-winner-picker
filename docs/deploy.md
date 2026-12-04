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

   `docker-compose.yml` is your own copy of the Docker settings. Docker looks for it in this folder, so run the `docker compose` commands below from here.

2. **Add your settings.** Create the `.env` file on the server and paste in the contents of the `.env` from your computer:

   ```bash
   nano .env
   ```

   Paste, then save with Ctrl+O, Enter, and exit with Ctrl+X. You can paste it as it is: settings in `.env` like `DATA_DIR` and `PORT` are for running on a computer, and `docker-compose.yml` sets the right ones for the container.

   **Starting fresh instead?** Run `cp .env.example .env` and fill it in as in the README. For the three secrets, you don't need Node.js or npm on the server: this runs the secrets script in a throwaway Docker container and prints them.

   ```bash
   docker run --rm -v "$PWD/scripts:/s:ro" node:24-alpine node /s/generate-secrets.ts
   ```

   Paste the three lines it prints over the empty ones in `.env`. Your website's server needs the same `ENTRY_SECRET` (step 4).

   Don't install Node.js on the server for this. Ubuntu's own version is too old for the tool, and Docker brings the right one.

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

**2. Get the certificate.**

Check whether Certbot is installed:

```bash
certbot --version
```

If it says "command not found", install it. On Ubuntu or Debian:

```bash
sudo apt install -y certbot
```

On other systems, follow [Certbot's instructions](https://certbot.eff.org/instructions) (pick "Nginx" and your system).

Create the folder Certbot uses for its check file, then check nginx's settings and reload it:

```bash
sudo mkdir -p /var/www/certbot
```

```bash
sudo nginx -t && sudo nginx -s reload
```

Request the certificate, with your own address:

```bash
sudo certbot certonly --webroot -w /var/www/certbot -d giveaway.example.com --deploy-hook "nginx -s reload"
```

The first time, Certbot asks for your email address (for expiry warnings) and to accept Let's Encrypt's terms. It should end with "Successfully received certificate".

Certificates last 90 days. The `apt` package renews them by itself: twice a day, it renews any certificate close to expiry. `--deploy-hook` makes nginx load each renewed one. To test renewal without changing anything: `sudo certbot renew --dry-run`.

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

#### 🐳 If nginx runs in Docker too

Some servers run nginx in a Docker container, for example next to a website that also runs in Docker. Then nginx can't reach `127.0.0.1:8080` on the server, because inside its container that address is the container itself. Put the tool on nginx's Docker network instead.

**1. Find nginx's network.** List the running containers, note the name of the nginx one, then ask Docker which network it's on:

```bash
docker ps --format '{{.Names}}'
```

```bash
docker inspect <nginx container name> --format '{{range $name, $net := .NetworkSettings.Networks}}{{$name}} {{end}}'
```

This prints a network name such as `mysite_default`.

**2. Join that network.** In `docker-compose.yml`, delete the `ports:` section (its two lines and the comment above them), and add `networks:` to the service and at the end of the file, with the network name from step 1:

```yaml
services:
  giveaway:
    # … everything else as it is, without the ports: section …
    networks:
      - web

networks:
  web:
    external: true
    name: mysite_default   # the network name from step 1

volumes:
  giveaway-data:
```

`web` is just a label used inside this file. `external: true` tells Docker the network already exists and belongs to your other setup. Without `ports:`, nothing outside Docker's network can reach the tool directly, so only nginx can.

Then apply the change and check that nginx can reach the tool. The second command should print `ok`:

```bash
docker compose up -d
```

```bash
docker exec <nginx container name> wget -qO- http://giveaway:8080/healthz
```

**3. Add the port-80 block.** Add the first block from Option B's step 1 to nginx's settings, with your address. nginx runs in a container, so check its settings and reload it with `docker exec`:

```bash
docker exec <nginx container name> nginx -t && docker exec <nginx container name> nginx -s reload
```

**4. Get the certificate.** Paths like `/var/www/certbot` and `/etc/letsencrypt` are inside the nginx container, so Certbot has to write to the same storage nginx reads from.

Run Certbot in a throwaway container, so there's nothing to install. First find where nginx keeps those two folders:

```bash
docker inspect <nginx container name> --format '{{range .Mounts}}{{if .Name}}{{.Name}}{{else}}{{.Source}}{{end}} -> {{.Destination}}{{"\n"}}{{end}}'
```

Look for the lines ending in `-> /var/www/certbot` and `-> /etc/letsencrypt`. The part before the arrow is a storage name (like `mysite_certbot-www`) or a folder on the server (like `/srv/certbot/www`). Use them in place of `<certbot-www>` and `<certbot-conf>`:

```bash
docker run --rm -v <certbot-www>:/var/www/certbot -v <certbot-conf>:/etc/letsencrypt certbot/certbot certonly --webroot -w /var/www/certbot -d giveaway.example.com
```

The first time, it asks for your email address and to accept Let's Encrypt's terms. It should end with "Successfully received certificate".

**If neither line is there,** nginx can't see certificates made outside its container. Add both folders to the nginx service in your website's `docker-compose.yml`, for example `- certbot-www:/var/www/certbot` and `- certbot-conf:/etc/letsencrypt` under its `volumes:` (and `certbot-www:` and `certbot-conf:` under the file's top-level `volumes:`). Then recreate nginx with `docker compose up -d nginx` from that folder, which interrupts your website for a few seconds, and run the `docker inspect` command again.

**Renewal:** certificates last 90 days, and this throwaway container doesn't renew them. Add a daily job: run `crontab -e` and add this line, with the same names as above:

```
0 3 * * * docker run --rm -v <certbot-www>:/var/www/certbot -v <certbot-conf>:/etc/letsencrypt certbot/certbot renew --quiet && docker exec <nginx container name> nginx -s reload
```

Every night at 3:00 it renews the certificates that expire within 30 days, then reloads nginx.

**If your setup already has a Certbot container** that renews certificates (check `docker ps` for one), skip the daily job: that container renews every certificate in the same storage, this one included. You still need to reload nginx after renewals, which your setup probably already does.

**5. Add the HTTPS block.** Use this one, not the one in Option B's step 3: inside the nginx container, `127.0.0.1` is nginx itself, so the tool is reached by its name, `giveaway`. Then check and reload nginx as in step 3.

```nginx
server {
    listen 443 ssl;
    server_name giveaway.example.com;

    ssl_certificate     /etc/letsencrypt/live/giveaway.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/giveaway.example.com/privkey.pem;

    # Optional: hide the entry address from the internet when your website
    # reaches the tool over Docker's network (see step 4).
    # location /api/ { return 404; }

    location / {
        resolver 127.0.0.11 valid=30s;
        set $giveaway http://giveaway:8080;
        proxy_pass $giveaway;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

`127.0.0.11` is Docker's built-in name lookup. Looking the tool up this way, instead of writing `proxy_pass http://giveaway:8080;` directly, keeps nginx (and your website) running even when the tool is stopped, and follows the tool when it's recreated with a new internal address: visitors to the giveaway address get an error page until it's back.

### ✅ Check it works

Open `https://giveaway.example.com/admin`. You should see the sign-in page, with a padlock in the address bar.

**Then set up your first giveaway.** The first time you sign in, the admin opens the campaign form. Pick the **Timezone**: the place whose clock your giveaway follows, like London for Portugal or the UK. It includes summer time, so plain UTC isn't offered. Later campaigns start with the place you picked last.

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

`git pull` updates `docker-compose.example.yml` but not your own `docker-compose.yml`. If the update notes mention a change to it, or the tool doesn't start, compare the two files and copy over what's new.

Campaigns and entries are kept. If a new version stores data differently, the tool upgrades its data file by itself when it starts. Afterwards, check `docker compose logs giveaway` for notes, for example a setting in `.env` that's no longer used.

## 💾 Backups

All data lives in one file inside Docker's `giveaway-data` storage. You usually don't need backups. The entries only matter until the draw, and old copies would keep personal data around after the deletion date you promised. The trade-off: if the server fails during a campaign, the entries made so far are lost. Your website would then have to let people enter again.

## 🩺 If something doesn't work

- **The address doesn't open at all:** the DNS record may not have spread yet (wait and try again), or the reverse proxy isn't running. Check Caddy with `sudo systemctl status caddy`.
- **"502 Bad Gateway" or similar:** the web server works, but can't reach the tool. Check that the tool is running with `docker compose ps` and `docker compose logs giveaway`. If nginx runs in Docker, also check its `proxy_pass`: inside the nginx container, `127.0.0.1` is nginx itself, so the HTTPS block needs the `location /` block from [If nginx runs in Docker too](#-if-nginx-runs-in-docker-too), step 5. nginx's log names the cause: `docker logs --tail 20 <nginx container name>`.
- **The tool won't start:** its log lists every problem with your settings. Fix them in `.env` and run `docker compose up -d`.
- **"no configuration file provided: not found":** `docker-compose.yml` is missing, or you're in another folder. Go to the `ig-winner-picker` folder and copy the example: `cp docker-compose.example.yml docker-compose.yml`.
- **"permission denied, mkdir '/app/data'" in the log, over and over:** your `docker-compose.yml` comes from an older version. Add these lines under `environment:`, next to `TRUST_PROXY`, then run `docker compose up -d`:

  ```yaml
      HOST: "0.0.0.0"
      PORT: "8080"
      DATA_DIR: /data
      BRAND_DIR: /brand
  ```

- **"npm: command not found", or "This tool needs Node.js 24":** on a server you don't need Node.js or npm. Docker runs the tool, and [step 2](#-step-2-start-the-tool) shows how to create the secrets with Docker. If you installed Node.js with `apt` by mistake, remove it with `apt remove --purge npm nodejs`, then `apt autoremove --purge`.
- **"certbot: command not found":** install it with `sudo apt install -y certbot`. If nginx runs in Docker, use the throwaway Certbot container instead: [If nginx runs in Docker too](#-if-nginx-runs-in-docker-too), step 4.
- **"no such service: certbot":** your website's Docker setup names its Certbot service differently, or keeps it in another compose file. Use the `docker run … certbot/certbot` command from [If nginx runs in Docker too](#-if-nginx-runs-in-docker-too), step 4: it works with any setup.
- **Certbot fails with "unauthorized", "404" or "Timeout during connect":** Let's Encrypt couldn't fetch the check file. Make sure the DNS record points at this server (`dig +short giveaway.example.com`), that you reloaded nginx after adding the port-80 block, and, with Cloudflare, that the record is set to "DNS only".
- **nginx in Docker says "host not found in upstream giveaway":** the tool isn't on nginx's network, or nginx uses `proxy_pass http://giveaway:8080;` directly. See [If nginx runs in Docker too](#-if-nginx-runs-in-docker-too).
