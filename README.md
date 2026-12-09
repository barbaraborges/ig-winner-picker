<p align="center"><img src="public/logo.svg" width="180" alt=""></p>

# 🎁 IG Winner Picker

Draw a fair winner from the comments on an Instagram post, check that they signed up through your own website, and reveal them with a full-screen animation you can show on Instagram Live.

It's free and open source, and you run it on your own server, so the entries stay with you. Run as many giveaways as you like, one after another or side by side. Each one (a **campaign**) gets its own dates, rules and colours, set in a simple form. You can also make it look like your own brand: add your logo, use your fonts, and change every line of text on the draw screen, in any language.

## ✨ How it works

1. **Someone enters on your website.** They sign in and type their Instagram username (their **handle**, like `julia.k`). Your website passes the handle on to the tool, plus a password if your campaign uses them. The tool never receives an email address or a name.
2. **You draw, live.** The tool reads every comment on your Instagram post through Instagram's official connection for apps (the **Instagram API**). It keeps one entry per person, leaves out comments that don't tag enough friends, and picks at random among the commenters who signed up on your website.
3. **You confirm the winner.** You send the winner a direct message (**DM**) on Instagram. If your campaign uses passwords, you ask for theirs and compare it with the one the tool shows you.
4. **You delete everything.** One button removes the campaign with all its entries, passwords and draws. If nobody presses it, it happens automatically on the date you picked.

### 🔑 What is the password for?

Passwords are optional. You can run a giveaway without them, and switch them on per campaign if you want an extra check.

Anyone can type any Instagram handle into your form. So when a handle wins, how do you know the person who signed up really owns that account?

Give each entry a password: a word your website shows or emails to the person when they enter. When you DM the winner, ask them for it. Only someone who replies from that Instagram account **and** got the word from your website can answer correctly.

- **One word or many:** you can use the same word for every entry or a different word per entry. A different word per entry is the stronger check, because a shared word can be passed around.
- **On or off:** passwords are switched on or off for a whole campaign, in its settings.

## 👥 Who does what

Setting up the tool takes some technical work. Running a giveaway with it doesn't. You may be one person doing everything, or a team:

| Who | Does | Needs to know | Guide |
| --- | --- | --- | --- |
| **Organiser** | Sets up campaigns, runs the live draw, contacts the winner | How to use a website | [Step 3](#️-step-3-set-up-your-campaigns) and [Step 6](#-step-6-run-the-giveaway) |
| **Whoever hosts it** | Puts the tool on a server and connects Instagram | Basic server administration (connecting to a server, running commands) | [Step 1](#-step-1-try-it-on-your-computer), [Step 2](#-step-2-connect-instagram), [Step 4](#-step-4-put-it-online) |
| **Website developer** | Makes your website's entry form send entries to the tool | Back-end web development | [Step 5](#-step-5-connect-your-website) |

**You'll need:**

- An Instagram **professional account** (business or creator). You can switch to one for free in the Instagram app's settings.
- A **website where people sign in**, and someone who can change its code.
- A **server** to run the tool on: a small rented server (a "VPS") from any hosting provider is enough.
- A **domain** you control, such as `belongi.app`, to give the tool an address like `giveaway.belongi.app`.

New to some of these words? See [Words used in these docs](#-words-used-in-these-docs) at the end.

---

## 🧭 Step by step

### 💻 Step 1: Try it on your computer

This lets you click around and test everything before anything goes online. It takes about 10 minutes.

You'll type commands in a **terminal**: the Terminal app on a Mac, PowerShell on Windows, or any terminal on Linux. Copy each command, paste it into the terminal and press Enter.

1. **Install Node.js 24 or later.** Node.js is the free program that runs the tool. Download it from [nodejs.org](https://nodejs.org). If you use [nvm](https://github.com/nvm-sh/nvm), run `nvm use` in the tool's folder after step 2 instead. To check your version, run `node --version`: it should start with `v24` or higher.

2. **Download the tool.** If you have [Git](https://git-scm.com):

   ```bash
   git clone https://github.com/barbaraborges/ig-winner-picker.git
   cd ig-winner-picker
   ```

   No Git? On the [project page](https://github.com/barbaraborges/ig-winner-picker), click **Code → Download ZIP**, unzip it, and open a terminal in that folder.

3. **Create your settings file.** The tool reads its settings from a file called `.env` ("dot env"). This copies the example:

   ```bash
   cp .env.example .env
   ```

   On Windows PowerShell, use `copy .env.example .env`. Files starting with a dot are hidden in Finder and Explorer. Open the file with a code editor such as [VS Code](https://code.visualstudio.com), or in the terminal with `nano .env` (save with Ctrl+O, exit with Ctrl+X).

4. **Create your secrets.** This prints three lines, `ENTRY_SECRET=…`, `ENCRYPTION_KEY=…` and `ADMIN_PASSWORD=…`, each with a long random value:

   ```bash
   npm run secrets
   ```

   In `.env`, replace the three empty lines with the same names by these three lines. Keep them private: anyone with them could add entries or sign in to your admin. You can choose your own `ADMIN_PASSWORD` instead, of at least 12 characters.

5. **Start the tool.**

   ```bash
   npm run dev
   ```

   Open <http://localhost:8080/admin> in your browser and sign in with your `ADMIN_PASSWORD`. If something in `.env` is wrong, the tool doesn't start and lists every problem in the terminal. To stop the tool, press Ctrl+C in the terminal. Whenever you change `.env`, stop it and run `npm run dev` again.

6. **Set up your first giveaway.** The first time you sign in, the admin asks for its name, colours, timezone, dates and rules. For testing, leave **Entries open at** as it suggests (the next full hour), or set it a little in the past, so the tool accepts entries right away.

7. **Send a test entry.** This pretends to be your website sending one entry. The campaign's page shows its entry address, for example `/api/campaigns/spring-giveaway/entries`; `spring-giveaway` is the **campaign id**. Open a second terminal in the same folder and run this, replacing `<ENTRY_SECRET>` with the value from your `.env`, and `spring-giveaway` with your campaign id:

   ```bash
   GIVEAWAY_URL=http://localhost:8080 ENTRY_SECRET=<ENTRY_SECRET> node examples/send-entry.ts spring-giveaway julia.k
   ```

   You should see `status: 201`, and the campaign's ticket count goes up by one when you reload its page. If the campaign uses passwords, add one after the handle: `... send-entry.ts spring-giveaway julia.k tulip-42-river`. This command works on Mac and Linux. On Windows, run it in Git Bash or WSL.

### 📸 Step 2: Connect Instagram

To read your post's comments, the tool needs an **access token**: a long code from Instagram that lets the tool read your account's comments. Getting one takes about 15 minutes on Meta's developer website. Follow [docs/instagram-setup.md](docs/instagram-setup.md).

Then put the token in `INSTAGRAM_ACCESS_TOKEN` in `.env`, restart the tool, open your campaign in `/admin`, paste the link to one of your posts into **Check the post** and press **Check**. You should see the number of comments.

### 🗓️ Step 3: Set up your campaigns

Each giveaway is a campaign. Create one with **New campaign** on `/admin`, and change it any time with **Edit the campaign** on its page. The form has three parts:

- **Name and colours:** the name is shown on the stage. Pick one of five pastel colour sets or the dark Dracula set, or your own (see [Theme](#-theme)).
- **Dates:**
  - The campaign's **timezone**: a place, like London or São Paulo, so dates follow its clock, summer time included. Dates are typed and shown in it, so campaigns for different countries can run side by side. A new campaign starts with the place you picked last.
  - When entries **open** and **close**.
  - When the campaign and all its data are **deleted** automatically. Pick the date your privacy notice promises.
- **Rules:**
  - How many friends a comment must tag (0 to 5).
  - Accounts that can never win, such as staff.
  - Whether replies to comments count as entries.
  - Whether every entry comes with a password. This can't change once people have entered.

Campaigns can run at the same time: each has its own entries, draws and entry address, and someone can enter several of them.

### 🌍 Step 4: Put it online

So your website can send entries, and so you can draw from any computer, the tool needs to run on a server with its own web address, for example `https://giveaway.example.com`. This uses Docker and takes about 30 minutes for someone used to servers. Follow [docs/deploy.md](docs/deploy.md).

### 🔗 Step 5: Connect your website

This is a job for your website's developer.

Your entry form sends the entry to **your own website's server**, which checks the person is signed in and then passes the entry on to the tool. The tool replies straight away with the result, so your website can tell the person "You're in!" or show what went wrong. Browsers never talk to the tool directly. That keeps the secret that protects your entries out of your web pages.

Follow [docs/entry-api.md](docs/entry-api.md). Ready-to-copy code for Node.js and Python is in [examples/](examples/).

### 🎉 Step 6: Run the giveaway

1. **While entries are open:**
   - Watch the ticket count (the number of entries) on the campaign's page.
   - Use **Check the post** to see how many comments qualify.
   - Press **Practice draw** to rehearse the animation. Draws made before entries close are marked as practice and don't count.
2. **At the draw** (after entries close):
   - Open the campaign on the computer you'll show, press **Draw the winner**, then **Open the stage**.
   - On the stage, press **space** to start, **F** for full screen and **R** to reset.
   - For Instagram Live, the simplest setup is going live from your phone and filming the computer screen. The stage is designed to stay readable that way.
3. **After the draw:**
   - DM the winner. If your campaign uses passwords, ask for theirs and compare it with **Reveal password**. It stays hidden until you click, so it doesn't appear if you share your screen.
   - No reply in time, or the wrong password? Press **Draw again**. Earlier winners of the same campaign are passed over.
4. **Once the prize is sent:** press **Delete campaign**. If you forget, it happens automatically on the campaign's deletion date.

---

## ⚖️ Is it fair and safe?

- **Fair draw.**
  - One entry per person, however many comments they leave.
  - A comment must tag at least the campaign's number of different people. Tagging yourself or the organiser doesn't count.
  - Your own account and the accounts you exclude are never drawn.
  - The winner is picked at random, with the same kind of randomness used to create passwords. Only people who signed up on your website can win.
  - Practice draws before entries close let you rehearse without affecting the real draw.
  - A redraw passes over earlier winners.
- **Only your website can add entries.** Each entry carries a signature made with a secret that only your website and the tool know, so nobody else can add entries or send the same one twice. Each handle can enter a campaign once, and only while entries are open.
- **Official Instagram connection.** Comments are read through Instagram's official API, on your own account. No scraping.
- **Privacy-friendly reveal.** While the animation spins, handles are partly hidden (for example `j••••`). The winner is the only handle ever shown in full, and people who were passed over are never named.
- **Made for Instagram Live.** The stage is a tall, phone-shaped (9:16) frame with large text, centred on any screen. It follows your computer's "reduce motion" setting.
- **Small and private.**
  - Everything is stored in one file on your server.
  - Passwords are stored encrypted.
  - Deleted data is overwritten, not just hidden.
  - The admin is protected by your password, with limits on wrong guesses.

For developers: the technical details (HMAC-SHA256 signatures, AES-256-GCM encryption, SQLite) are in [docs/entry-api.md](docs/entry-api.md) and the code.

## 🗄️ What the tool stores

| Data | Why | Deleted |
| --- | --- | --- |
| Each campaign's name, timezone, dates, rules and colours | To run the campaign | With **Delete campaign** or on its deletion date |
| Instagram handle of each entrant, per campaign | To check that the drawn commenter signed up | Same |
| Giveaway password, encrypted (only in campaigns that use them) | So you can confirm the winner | Same |
| Draws (winner handle, counts, partly hidden handles) | To show the result and pass over earlier winners | Same |
| Random one-time codes from recent entry requests (nothing personal) | To refuse a copied request sent twice | After 10 minutes |
| A refreshed Instagram access token, encrypted (older Meta apps only) | To keep reading comments | Kept until you replace it |

No emails, no names, and nothing that links a handle to an account on your website. Comments are read from Instagram at draw time and aren't stored, only the counts.

**Telling people who enter:** set `PRIVACY_OPERATOR` and `PRIVACY_CONTACT` ([Settings](#️-settings)), and the tool shows a privacy page at `/privacy`. It says who is responsible, what's collected and why, each giveaway's deletion date, and how to ask for data to be seen or deleted. Use its address as your Meta app's privacy policy URL, and link to it where people enter. It's a starting point, not legal advice: check that it fits your giveaway's rules and your country's law.

## ⚙️ Settings

The tool's own settings live in `.env` (see [.env.example](.env.example)). Each campaign's dates, rules and colours are set in the admin instead ([Step 3](#️-step-3-set-up-your-campaigns)). If a setting is wrong, the tool refuses to start and lists every problem at once.

After changing `.env`, restart the tool: Ctrl+C and `npm run dev` on your computer, or `docker compose up -d` on a server.

> **Upgrading from a single-campaign version?** `ENTRIES_OPEN_AT`, `ENTRIES_CLOSE_AT`, `DELETE_DATA_AT`, `ENTRY_PASSWORDS`, `MIN_MENTIONS`, `EXCLUDED_HANDLES` and `INCLUDE_REPLIES` are no longer read (the tool logs a note if they're set): create a campaign in the admin instead. `TIMEZONE` is now picked per campaign too: if it's still set when you upgrade, existing campaigns are given it once, then you can remove it. Entries and draws from the old version are deleted on first start, and your website must send entries to the campaign's new address ([entry-api.md](docs/entry-api.md)).

**Required**

| Setting | What it does |
| --- | --- |
| `ENTRY_SECRET` | The secret your website signs entries with. At least 32 characters. Create it with `npm run secrets`. |
| `ENCRYPTION_KEY` | The key that encrypts stored passwords. Create it with `npm run secrets`. If you change it, passwords already stored can no longer be read. |
| `ADMIN_PASSWORD` | Your password for `/admin`. At least 12 characters. |
| `INSTAGRAM_ACCESS_TOKEN` | Needed to check posts and draw (the tool starts without it). [How to get one](docs/instagram-setup.md). |

**Instagram** (you can leave these as they are)

| Setting | Default | What it does |
| --- | --- | --- |
| `INSTAGRAM_LOGIN` | `unified` | Which setup your Meta app uses: `unified` (apps made since late 2026) or `instagram` (older apps with "API setup with Instagram login"). |
| `INSTAGRAM_USER_ID` | `me` | Which Instagram account to read. `me` means the token's only account. Set it to the account's ID or username only if your token reaches several. |
| `INSTAGRAM_API_VERSION` | Instagram's default | Which version of Instagram's API to use, e.g. `v27.0`. Fixing it avoids surprises when Instagram changes its default. |

**Privacy page** (optional, set both or neither)

| Setting | What it does |
| --- | --- |
| `PRIVACY_OPERATOR` | Your name or your business's name: who is responsible for the entrants' data. Shown on `/privacy`. |
| `PRIVACY_CONTACT` | Where people can reach you about their data: an email address or an `https://` link. |

**Look and server** (you can leave these as they are)

| Setting | Default | What it does |
| --- | --- | --- |
| `THEME_FILE` | none | Path to a theme file with your fonts, logo and stage text (see [Theme](#-theme)). |
| `BRAND_DIR` | `./brand` | Folder for your logo and font files. They're served at `/brand/<file name>`. |
| `PORT`, `HOST` | `8080`, `0.0.0.0` | Where the tool listens. Only change them if something else already uses port 8080. |
| `DATA_DIR` | `./data` | Folder for the tool's data file. |
| `TRUST_PROXY` | `false` | Set to `true` when a web server such as Caddy or nginx sits in front of the tool. The Docker setup does this for you. See [docs/deploy.md](docs/deploy.md). |
| `ENTRY_RATE_LIMIT_PER_MINUTE` | `120` | How many entries a minute the tool accepts from one address. All entries come from your website's server, so raise it if you expect a rush. |

### 🎨 Theme

The admin pages and the stage look like pastel raffle tickets. Each campaign picks its colours in its form: **Lilac**, **Peony**, **Pistachio**, **Lemon**, **Bluebell** or the dark **Dracula**. They colour that campaign's admin pages and its stage.

A theme file is optional, and most people don't need one. It sets what every campaign shares: fonts, a logo, the text on the stage (for example in another language), and, if you want, a colour set of your own. Campaigns can then pick **Your theme file** in their form, new campaigns start with it, and it colours the sign-in page and the campaign list.

**To make one:**

1. Copy [examples/theme.example.json](examples/theme.example.json) to a file called `theme.json`. It lists every option. The ready-made colour sets in [examples/themes/](examples/themes/) are good starting points.
2. Change what you like. Anything you leave out keeps its default.
3. Add `THEME_FILE=./theme.json` to `.env` and restart the tool. On a server, see [deploy.md](docs/deploy.md#-step-2-start-the-tool).

What you can change:

- **`colors`**: colours as hex codes (like `#ff8ab3`), `rgb()`, `hsl()` or colour names.
  - `background`: the page behind the tickets.
  - `surface`: around the 9:16 stage frame.
  - `text` and `mutedText`: the main and secondary text. Make sure both are easy to read on every ticket colour: dark text on a light theme, light text on a dark one. For a dark theme, give `background` as a hex code (like `#282a36`), so the tool can tell it's dark and switches form fields and buttons to dark too.
  - `accent` and `accentText`: main buttons and the winner's name.
  - `tickets`: a list of ticket colours, used in turn for the sections of the admin pages. The first one is also the big ticket on the stage.
  - `confetti`: a list of confetti colours.
- **`fontFamily`, `displayFontFamily`, `fontFaces`**: the fonts for normal text and for headings. The default font, Gabarito, comes with the tool. To use another one, put the font files in your `brand` folder, list them in `fontFaces` as `/brand/<file name>`, and name the font in `fontFamily` and `displayFontFamily`. Fonts are never loaded from other websites.

  ```json
  "fontFaces": [{ "family": "Inter", "src": "/brand/Inter-Variable.woff2", "weight": "100 900" }],
  "fontFamily": "\"Inter\", system-ui, sans-serif"
  ```
- **`logo`**: `{ "src": "/brand/logo.svg", "alt": "Your brand name" }`, or `null` for none.
- **`text`**: every line on the stage, in any language: `intro`, `startHint`, `rolling`, `winnerIntro`, `winnerOutro`, `noWinner`.

## 📖 Words used in these docs

- **Access token:** a long code from Instagram that lets the tool read your account's comments. With unified login it can be set to never expire. Older Meta apps get tokens that last 60 days unless refreshed.
- **Admin:** the tool's private pages at `/admin`, where you set up campaigns and draw. Only you can sign in.
- **API:** a way for one program to talk to another. The *Instagram API* is how the tool reads comments. The tool's *entry API* is how your website sends it entries.
- **Campaign:** one giveaway, with its own dates, rules, entries and winner.
- **Docker:** free software that runs a program on a server in a self-contained package (a *container*) with everything it needs. *Docker Compose* starts that package with its settings.
- **Domain / DNS:** your web address (like `belongi.app`). DNS is the internet's address book: a *record* there points an address like `giveaway.belongi.app` at your server.
- **`.env` file:** a plain text file with the tool's settings and secrets, one `NAME=value` per line. Never share or publish it.
- **Handle:** an Instagram username, like `julia.k`.
- **HTTPS:** the secure version of a web address, shown by a padlock in the browser.
- **Reverse proxy:** a web server program (such as Caddy or nginx) that sits in front of the tool on your server, takes care of HTTPS, and passes visitors on to the tool.
- **Server:** a computer that's always on and connected to the internet. You rent one from a hosting provider and control it from your own computer.
- **Signature / secret:** your website and the tool share a secret (`ENTRY_SECRET`). Your website uses it to "sign" each entry, a bit like sealing an envelope. The tool only accepts entries with a valid seal, so nobody else can add entries.
- **Stage:** the full-screen page with the draw animation, for showing on Instagram Live.
- **Terminal:** an app where you type commands: Terminal on a Mac, PowerShell on Windows.
- **Timezone:** written like `Europe/Berlin` or `America/Sao_Paulo`: a region and a city.

## 🛠️ For developers

```bash
npm test          # runs the tests (no install needed)
npm install       # once, for the type check below
npm run typecheck # checks the TypeScript types
```

## 📄 Licence

[MIT](LICENSE)
