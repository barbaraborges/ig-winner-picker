# 📸 Connecting Instagram

To read the comments on your posts, the tool needs an **access token**: a long code from Instagram that lets the tool read your account's posts and comments. You get it on Meta's developer website (Meta is the company behind Instagram). It takes about 15 minutes, and you don't need to write any code.

You'll create a **Meta app** on the way. Despite the name, it's not an app you publish or anyone downloads. It's a registration that tells Instagram who is asking for your comments.

**Before you start, you need:**

- **An Instagram professional account** (business or creator) that you own. Personal accounts can't be connected. Switching is free: in the Instagram app's settings, look for **Account type and tools → Switch to professional account**. The account must also be public.
- **A Meta developer account.** Sign in at [developers.facebook.com](https://developers.facebook.com) with your Facebook account and follow the prompts to register as a developer.

These steps follow Meta's documentation as of December 2026. Meta changes its website from time to time, so if a button has a different name, the linked Meta pages are the source of truth.

## 🧱 Step 1: Create a Meta app

Meta's guide: [Create an Instagram app](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/create-a-meta-app-with-instagram)

1. Go to [developers.facebook.com/apps](https://developers.facebook.com/apps) and click **Create app**.
2. When asked what the app is for (the "use case"), choose **Other**.
3. For the app type, choose **Business**. Instagram can only be added to business apps.
4. In your new app, find **Instagram** in the list of products and click **Set up**. Meta adds "API setup with Instagram login" for you.
5. When asked, add your Instagram account and sign in to it.
6. Meta asks which **permissions** the app needs, meaning what it may do with your account. The tool only needs these two, so you can untick the others:
   - `instagram_business_basic`: see your account and posts.
   - `instagram_business_manage_comments`: read the comments, including who wrote them. Despite the name, the tool never changes or deletes comments.

**Skip the other setup sections.** The setup page also lists **Configure webhooks** and **Set up Instagram business login**, with fields such as *Callback URL*, *Verify token*, *Redirect URL*, *OAuth Redirect URIs*, *Deauthorize callback URL* and *Data deletion request URL*. Those are for apps that Instagram sends live updates to, or that let other people sign in with Instagram. This tool does neither, so leave them empty.

**No App Review needed.** Meta's App Review is only for apps used on accounts you don't own. An app that only reads your own account works without it. ([Meta's App Review page](https://developers.facebook.com/documentation/instagram-platform/app-review))

## 🔑 Step 2: Generate a token

Meta's guide: [Get started](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/get-started)

1. In your app on Meta's website, open **Instagram → API setup with Instagram business login**. (Some Meta pages call it "API setup with Instagram login".)
2. Click **Generate token** next to your account, and sign in to Instagram when asked.
3. Copy the token and paste it into your `.env` file, after the `=`:

   ```
   INSTAGRAM_ACCESS_TOKEN=<your token>
   ```

   Treat the token like a password: anyone who has it can read your account's comments.

4. **Restart the tool**, so it reads the new setting:
   - **On your computer:** press Ctrl+C in the terminal where it runs, then `npm run dev`.
   - **On a server with Docker:** `docker compose up -d`. (`docker compose restart` doesn't pick up changes to `.env`.)

The token lasts **60 days**. Step 4 shows how to keep it going.

## ✅ Step 3: Check it works

1. Open `/admin`, sign in and open a campaign. Create one first if you haven't yet.
2. Copy the link to one of your Instagram posts (in the Instagram app, tap **…** or the share icon on the post, then **Copy link**), paste it into **Check the post** and press **Check**.
3. You should see how many comments the post has, and your account name.

## ⏳ Step 4: Keep the token alive

A token that isn't renewed within 60 days stops working, and then you'd have to generate a new one as in step 2. ([Meta's docs](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/business-login))

To renew it, press **Refresh token** on the main `/admin` page, which lists your campaigns:

- It swaps your token for a new one that lasts another 60 days. Instagram only allows this once the token is at least a day old.
- The new token is kept, encrypted, in the tool's own data, and used instead of the one in `.env`. It isn't deleted with the giveaway data.
- From then on, `/admin` shows when the token expires, and warns you when fewer than 10 days are left.

**Tip:** if your giveaway runs longer than a few weeks, refresh the token once, a day after you set it up. Then the admin shows its expiry date and warns you in time.

## 💡 Good to know

- **Replies to comments:** by default only top-level comments count, not replies to other comments. To count replies too, tick **Replies to comments count as entries** in the campaign's settings. ([Meta's docs](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-media/comments))
- **Older posts:** Instagram doesn't let the tool look a post up directly by its link, so the tool goes through your posts, newest first, until it finds it. It looks through about your latest 2,000 posts.
- **Personal or business commenters:** Instagram doesn't tell the tool whether a commenter has a personal or a business account. If your rules exclude one kind, check it yourself when you contact the winner.
