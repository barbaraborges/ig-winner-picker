# 📸 Connecting Instagram

To read the comments on your posts, the tool needs an **access token**: a long code from Instagram that lets the tool read your account's posts and comments. You get it on Meta's developer website (Meta is the company behind Instagram). It takes about 15 minutes, and you don't need to write any code.

You'll create a **Meta app** on the way. Despite the name, it's not an app you publish or anyone downloads. It's a registration that tells Instagram who is asking for your comments.

**Before you start, you need:**

- **An Instagram professional account** (business or creator) that you own. Personal accounts can't be connected. Switching is free: in the Instagram app's settings, look for **Account type and tools → Switch to professional account**. The account must also be public.
- **A Meta developer account.** Sign in at [developers.facebook.com](https://developers.facebook.com) with your Facebook account and follow the prompts to register as a developer.
- **A business portfolio** on Meta Business. Meta asks for one while you set up the app and can create it for you. It's free.

These steps follow Meta's App Dashboard as of December 2026. Meta changes its website from time to time, so if a button has a different name, the linked Meta pages are the source of truth.

## 🧱 Step 1: Create a Meta app

Meta's guide: [Instagram API with Unified Login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login)

1. Go to [developers.facebook.com/apps](https://developers.facebook.com/apps) and click **Create app**. Give it any name, for example "Giveaway picker".
2. When asked what the app is for (the "use case"), choose the **Instagram** one. Meta is phasing out the older **Other** choice, so skip it.
3. Meta may tick **Create & manage ads** too, and not let you remove it. Leave it: the tool's token won't get any ads permissions (step 2).
4. When asked for a **business portfolio**, pick yours or let Meta create one.
5. Open **App settings → Basic** and fill in the three details Meta lists as missing:
   - **Privacy policy URL:** your tool's privacy page, like `https://giveaway.example.com/privacy`. It's there once you set `PRIVACY_OPERATOR` and `PRIVACY_CONTACT` in `.env` ([Settings](../README.md#️-settings)). Keep the tool online: Meta checks the link from time to time.
   - **App icon:** a square picture of 1024 × 1024 pixels. Use your logo, or the tool's own: [app-icon.png](images/app-icon.png).
   - **Category:** whichever is closest, like **Business and pages**.
6. Open the app's dashboard. Under **Use cases**, click **Customize** next to the Instagram one, then open **API setup with unified login**.

## 🔑 Step 2: Generate a token

The unified login page has four sections. You need the first two.

**1. Configure your app.** This creates a configuration: a template for what the token may do. Choose:

- **Login variation:** General
- **Access token:** System-user access token (SUAT)
- **Expiration:** Never. Then you never have to renew the token.
- **Business assets:** Instagram account only. Leave out **Ad account**.
- **Permissions:** only these two. Untick the rest (ads, messages, publishing):
  - `instagram_basic`: see your account and posts.
  - `instagram_manage_comments`: read the comments, including who wrote them. Despite the name, the tool never changes or deletes comments.
- **Redirect URL:** leave it empty if Meta lets you. It's for letting other people connect their accounts, which this tool doesn't do. If Meta insists, enter your tool's address, like `https://giveaway.example.com/`.

**2. Generate access tokens.**

1. Open the **Roles** tab (linked in that section), add an **Instagram Tester**, and enter your Instagram username.
2. Accept the invite: on a computer, go to [instagram.com/accounts/manage_access](https://www.instagram.com/accounts/manage_access/), open **Tester invites** and click **Accept**.
3. Back on the unified login page, reload it, click **Add account** and sign in with Instagram. Meta asks you to allow access to your business portfolio and your Instagram account: allow it. Only the permissions you picked are granted.
4. Click **Generate token** next to your account.
5. Copy the token and paste it into your `.env` file, after the `=`:

   ```
   INSTAGRAM_ACCESS_TOKEN=<your token>
   ```

   Treat the token like a password: anyone who has it can read your account's comments.

6. **Restart the tool**, so it reads the new setting:
   - **On your computer:** press Ctrl+C in the terminal where it runs, then `npm run dev`.
   - **On a server with Docker:** `docker compose up -d`. (`docker compose restart` doesn't pick up changes to `.env`.)

**You don't need to publish the app.** According to Meta, an unpublished app works for accounts with a role on it, like yours as an Instagram Tester. Publishing is for reading other people's accounts, and Meta asks for business verification first.

**Skip sections 3 and 4.** **Configure webhooks** makes Meta send each new comment to a server as it happens; the tool reads the comments itself, so leave the Webhook subscription off. **Complete App Review** is only for apps used on accounts without a role on your app. As an Instagram Tester, your own account works without it.

**If Generate token doesn't work:**

- **Instagram says the account can't be connected:** it must be a **professional** account (business or creator), and **public**.
- **There's no Add account button:** save the configuration in section 1 first, and accept the tester invite.
- **A sign-in window opens and nothing happens:** allow pop-ups for developers.facebook.com, or try another browser.

### 🕰️ Older Meta apps: Instagram login

Apps created before late October 2026 may have **API setup with Instagram login** instead of unified login. Its tokens work too:

1. On **API setup with Instagram login**, pick the permissions `instagram_business_basic` and `instagram_business_manage_comments`, add your account and click **Generate token**.
2. In `.env`, set `INSTAGRAM_LOGIN=instagram` as well as the token.
3. These tokens last **60 days**. Step 4 shows how to keep one going.

## ✅ Step 3: Check it works

1. Open `/admin`, sign in and open a campaign. Create one first if you haven't yet.
2. Copy the link to one of your Instagram posts (in the Instagram app, tap **…** or the share icon on the post, then **Copy link**), paste it into **Check the post** and press **Check**.
3. You should see how many comments the post has, and your account name.

## ⏳ Step 4: Keep the token alive

**With unified login and Expiration set to Never, skip this step:** the token doesn't expire. It only stops working if you remove the app's access or move the Instagram account to another business portfolio. Then generate a new one as in step 2.

The rest of this step is for **older apps with Instagram login**. A token that isn't renewed within 60 days stops working, and then you'd have to generate a new one as in step 2. ([Meta's docs](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/business-login))

To renew it, press **Refresh token** on the main `/admin` page, which lists your campaigns:

- It swaps your token for a new one that lasts another 60 days. Instagram only allows this once the token is at least a day old.
- The new token is kept, encrypted, in the tool's own data, and used instead of the one in `.env`. It isn't deleted with the giveaway data.
- From then on, `/admin` shows when the token expires, and warns you when fewer than 10 days are left.

**Tip:** if your giveaway runs longer than a few weeks, refresh the token once, a day after you set it up. Then the admin shows its expiry date and warns you in time.

## 💡 Good to know

- **Replies to comments:** by default only top-level comments count, not replies to other comments. To count replies too, tick **Replies to comments count as entries** in the campaign's settings. ([Meta's docs](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-media/comments))
- **Older posts:** Instagram doesn't let the tool look a post up directly by its link, so the tool goes through your posts, newest first, until it finds it. It looks through about your latest 2,000 posts.
- **Personal or business commenters:** Instagram doesn't tell the tool whether a commenter has a personal or a business account. If your rules exclude one kind, check it yourself when you contact the winner.
