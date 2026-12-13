---
slug: privacy
title: "Privacy Policy"
description: "What mdstudio stores and shares: nothing without an account, and only what each feature needs with one, including editing together. No ads, no analytics."
order: 1
published: 2026-11-11T16:55:00Z
updated: 2026-12-11T00:00:00Z
---

This policy covers the hosted mdstudio at {{site}}, run by the mdstudio maintainers ("we", "us"). If you self-host mdstudio, whoever runs your copy is responsible for your data, and this policy does not apply to it.

The short version: mdstudio is local-first. You can write, preview, check and export without an account, and then nothing you write leaves your browser. An account is optional and adds features that need a server. There is no advertising, no analytics and no tracking.

## What stays in your browser

Without an account, everything is stored on your device:

- Your drafts and their saved versions (IndexedDB).
- Your settings: theme, checker rules, library folders and similar (localStorage).
- The search index: searching your drafts, commands and settings (the search dialog) happens on your device, and what you type is never sent anywhere.
- A copy of the app's files, so it works offline (the browser cache).

We never receive these. Clearing your browser's site data deletes them.

## AI helpers

The AI helpers are optional and use your own API key. Your key is kept in your browser's session storage (`sessionStorage`) for the current tab only, and is never saved to `localStorage` or our database. When you run a helper, the selected text or draft goes directly from your browser to the provider you chose (OpenAI, Anthropic, Google, Ollama or another compatible endpoint). If a cloud provider blocks direct browser requests (CORS), mdstudio falls back to a stateless server proxy that forwards the request in transit without logging or storing your key or text; local models like Ollama never use the proxy. What the provider does with your data is governed by your agreement with them.

If you are signed in, the name, provider, address and model of your AI setups are saved to your account so they follow you between devices. The API keys are not.

## What we store when you have an account

- **Account details:** your email address, a hash of your password (never the password itself), your display name, and the time the account was created. When you change your email address, a link goes to the new address, and the address changes only once that link is opened; we also tell the old address that it changed.
- **Sign-in with Google or GitHub:** see the next section. We store the provider's ID for you, your profile picture's address, and your name.
- **Sessions:** a hash of your session token and its expiry. No IP address or device details are stored with it.
- **Email links:** hashes of the one-time links for confirming your email and resetting your password, until they expire or are used.
- **Cloud drafts:** only drafts you choose to put in the cloud. The text, the title and a limited number of earlier versions are stored. Drafts are not end-to-end encrypted: they are stored in a database that we administer, and the admin tools we use show titles and sizes, not text.
- **Share links and comments:** see below.
- **Drafts edited together:** see "Editing together" below.
- **GitHub publishing:** only if you connect it. See below.
- **Google Drive:** only if you connect it. See below.
- **Account limits and admin records:** your plan and limits, whether the account is suspended, and a log of admin actions (who did what to which account).

## Sign-in with Google

When you choose "Continue with Google", we ask Google for three things: your email address, your name and your profile picture, together with your Google account's ID. We use them to create your account or sign you in, and to show your name and picture in the app. Sign-in does not ask for access to your Gmail, Drive, Calendar, contacts or anything else in your Google account, and we do not keep the sign-in access token Google gives us; it is used once during sign-in and discarded.

## Connecting Google Drive

Connecting Google Drive is a separate, optional step that you start yourself. It asks Google for permission to list folders and Markdown files in your Drive, read the files you choose to import, and create or update Markdown files in the folder you select. We store the resulting OAuth access and refresh tokens encrypted, along with the Drive file ID, filename and folder metadata needed to remember where a draft was saved. They are used only when you browse, import or save to Google Drive. You can disconnect at any time, which revokes the token at Google and deletes it from our database.

mdstudio's use and transfer to any other app of information received from Google APIs adheres to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements. We do not use this information for advertising, we do not sell it, and we do not let people read it except as needed to run your account, to provide support you ask for, to keep the service secure, or to follow the law.

You can remove mdstudio's access at any time in your Google Account under Security, "Your connections to third-party apps and services". That does not delete your mdstudio account; see "Your choices" below.

If you sign in with Google or GitHub and an account with the same verified email address already exists, the new sign-in is added to that account, so one person ends up with one account. If that account was created with a password but its email address was never confirmed, the password is removed when this happens.

## Sign-in with GitHub, and publishing to GitHub

Signing in with GitHub gives us your GitHub ID, name, profile picture and your verified email address. No access to your repositories is requested.

Publishing to GitHub is a separate step that you start yourself. It asks GitHub for permission to write to your public repositories and gists (or to private repositories, if you choose that), and we store the resulting access token encrypted. It is used only when you publish. When you publish, your draft and its images are sent to GitHub, and they are then governed by GitHub's terms. You can disconnect at any time, which revokes the token at GitHub and deletes it from our database.

## Connect Google Drive

Connecting Google Drive is a separate, explicit step you start in Settings > Connections. It is not part of signing in with Google. We ask for the `drive.file` scope, which lets mdstudio read and write only files it creates on your Drive, plus files or folders you explicitly pick using Google's file picker. We do not get access to your entire Drive, and we cannot list or browse folders you have not picked.

mdstudio also keeps a separate server-sealed token (AES-GCM, bound to your account id) for files mdstudio creates on your Drive, so "Save again" can overwrite them without re-picking. This server token never reaches your browser.

Drive files you import or save live in your own Google Drive storage, not in mdstudio's databases. You can disconnect Drive at any time in Settings, which revokes mdstudio's access. Disconnecting does not delete drafts you imported or files you saved to Drive.

mdstudio's use and transfer to any other app of information received from Google APIs adheres to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements. We do not use this information for advertising, we do not sell it, and we do not let people read it except as needed to run your account, to provide support you ask for, to keep the service secure, or to follow the law.

## Share links and comments

A share link publishes a copy of a cloud draft at a public address. Understand what that means before you use it:

- Anyone with the link can read the title and text you published. Public links can be indexed by search engines and copied by others. Expiry stops our site from serving the page, but cannot remove copies that others have made.
- A link expires after 1 to 7 days, as you choose. Expired links stop working at once. The expired copy and its comments are kept for 30 days for you, then deleted.
- You can make a link private to invited email addresses. Readers must then sign in with one of those addresses. Invitations are sent by email.
- If comments are on, signed-in readers can comment. Comments show the commenter's display name, never their email address. If your display name came from Google or GitHub, that is the name shown.

## Editing together

You can switch a cloud draft to live editing and invite people by email address, up to 3 people on a draft including you. Understand what that means before you use it:

- The people you invite can read the whole draft, edit it at the same time as you, and see each other's display name, picture and cursor while they are in it. They need an account with a confirmed email address that matches the invitation. Removing a person, or stopping live editing, ends their access to the live draft.
- While a draft is edited live, its text, and the comments and suggestions made in it, are kept in a live room: on the hosted service, storage belonging to a Cloudflare Durable Object, separate from the main database. A copy of the text is also written to your cloud draft so that versions, share links and publishing keep working. The room is deleted when you stop live editing or delete the draft.
- Each invited person's browser keeps a copy on their device while they work, so it can keep working offline and merge afterwards. Taking access away does not delete a copy that is already on their device, because we cannot reach into someone's browser. Only invite people you would trust with the text.
- Live drafts are not end-to-end encrypted, like other cloud drafts. The admin tools we use show titles and sizes, not text.
- The live connection (a WebSocket to Cloudflare) knows which account is on it, so that only invited people can join. It also carries other live updates, such as your drafts reaching your other devices and new comments on a share link. Nothing about it is stored beyond the connection.
- An invitation is an email to the address you give, with a link to the draft.

## Email

We send email for confirming your address, changing it, password resets, share invitations, invitations to edit together and notices that someone commented on your shared draft (at most one an hour per link, and never the comment itself). These go through an email provider (currently Resend or Mailtrap), which receives the recipient address and the message.

## Technical data

- **Hosting:** the site runs on Cloudflare (Workers, the D1 database, Durable Objects for live updates and editing, and its network). Cloudflare processes IP addresses and request details to deliver and protect the site, and may keep logs under [its own privacy policy](https://www.cloudflare.com/privacypolicy/).
- **Abuse limits:** to limit sign-up and sign-in abuse, we keep short-lived counters tied to your IP address (and to the email address being tried). They exist only for the length of the limit, at most about an hour, and are then deleted.
- **Sign-up check:** sign-up may use Cloudflare Turnstile to tell people from bots. Turnstile runs in your browser and sends information about it to Cloudflare.
- **Errors:** if a server error occurs, the error and where it happened are logged so we can fix it. Request contents, such as your draft text, are not logged.

## Cookies and local storage

- One session cookie while you are signed in. It is HttpOnly and used only to keep you signed in.
- A short-lived cookie (10 minutes) while you are signing in with Google or GitHub, to protect that sign-in against forgery.
- Local storage and the browser cache, as described above.

We do not use analytics, advertising or tracking cookies.

## Who receives data

We do not sell personal data. Data goes only to the services needed to run mdstudio, each only for its job: Cloudflare (hosting, security), the email provider (email), Google and GitHub (sign-in; Google Drive when you connect it — files are accessed directly from your browser via Google's file picker, and mdstudio's server-sealed token only touches files mdstudio creates), and the AI provider you choose (only when you run an AI helper, directly from your browser). We may also disclose data when the law requires it.

## How long we keep data

- Account data and cloud drafts: until you delete them or the account is deleted.
- Sessions: 24 hours, renewed while you use the site, and never more than 5 days after you signed in.
- Email confirmation links: 24 hours. Password reset links: 1 hour.
- Live editing rooms: until you stop live editing or delete the draft.
- When an account is deleted, its drafts, versions, share links, comments, live editing rooms, GitHub and Google Drive connections, and sessions are deleted with it. Cloudflare keeps short-lived database backups, so deleted data can remain in them for a limited time (up to 30 days).

## Your choices and rights

You can delete cloud drafts and remove a draft from the cloud in the app, end a share link, and disconnect GitHub or Google Drive. You can ask us for a copy of your data, to correct it, or to delete your account and everything stored with it, by emailing [{{contact}}](mailto:{{contact}}) from the address on the account. We will act on a request within 30 days. There is no delete button for the whole account yet.

Depending on where you live (for example in the EU, the UK or California), you may also have the right to object to or restrict how your data is used, to receive it in a portable form, and to complain to your data protection authority. We rely on these grounds: providing the service you asked for (your account and its features), our legitimate interest in keeping the service secure and free of abuse, and your consent where you choose Google or GitHub sign-in or the optional features.

## Security

Passwords are stored as salted hashes, session and email tokens are stored as hashes, GitHub and Google Drive tokens are encrypted, and everything is served over HTTPS. No system is completely secure. If you find a vulnerability, please report it to [{{contact}}](mailto:{{contact}}).

## Changes

If we change this policy, we will update the date below and, for a significant change, show a notice in the app. The version in force is the one on this page.

## Contact

mdstudio is maintained by [{{author}}]({{authorUrl}}) and you can reach him directly.
