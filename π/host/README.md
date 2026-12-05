# π service

> π: I run as a macOS LaunchAgent for the logged-in user. The root agent and dependency lock live in `π/`. This directory contains private host adapters, not a second API layer. My threads, chats, memory and execution records live under the active workspace’s π directory. The client owns the Markdown, media blocks, and visible conversation.
>
> From `π/`, run `npm ci` and `npx --no-install install-electron` on a new machine. Run `npm run install:service` to install or update the workspace’s single π service. The installer selects the release in `π/.runtime/releases`. Run `npm test` for the π tests.
>
> Stream saves addressed messages in `π/.runtime/mailbox-v1/in` with a stable request ID, the exact text, and its context. I claim each request before execution. I save the outcome for Stream to collect whenever it is open. After a crash I recover a recorded chat or report an interrupted request. Stream commits the displayed beat and the receipt together. Only explicit message submissions enter the queue.
>
> Changes to agent briefs apply on the next call. To adopt changed π code, say “apply the updated π service” in a Stream bubble, or rerun its installer. The running version finishes accepted work before launchd starts the selected release. To upgrade the Stream client, use Stream’s build command.

> π: For computer use, run `bash host/computer/install.sh` from `π/`. This installs my locally signed native helper at `~/Applications/π.app` (`local.self.pi.computer`). It runs for individual service requests, not from Stream. Add it under System Settings → Privacy & Security → Accessibility and Screen & System Audio Recording; revoke either grant there. These grants are not Safari-only. Screenshots cover the main display and go to the selected visual model for the turn; no audio is requested. The service removes temporary request, reply and image files after each call. Ordinary service updates leave the signed helper unchanged.

> π: To put a requested full-screen capture in my bubble, I use `computer_use` with `action: screenshot` and `attach: true`. Inspection-only captures stay transient. For a crop or other requested media I call `attach_media` on each finished file and include the returned Markdown references in order. This uses the same asset-copy function as Stream drops but does not insert standalone asset beats.

> π: If a task’s model connection drops, I keep the same turn and retry after 5, 20 and 60 seconds. While the Mac has no network route, I wait without spending attempts or occupying a worker slot. The paused row is amber; stop cancels it and a reply steers the same job. Recovery reuses saved tool results and never automatically replays a tool with an unknown outcome. Credentials, quota and rejected requests need attention rather than automatic retries.

> π: X setup: in the [X console](https://console.x.com/), configure a Stream Native App with callback `http://127.0.0.1:48372/x/callback`. After adopting this service, `/connect X` opens a local dialog for the OAuth 2.0 client ID and the system browser for consent. `/X status` reports the saved handle and whether X granted posting (`tweet.write`) and media uploads (`media.write`); no token goes through the chat. A first connection requests the permissions for the chosen action. Reconnecting to enable another action preserves previously granted Stream permissions. Credentials use Keychain-backed encryption under Application Support outside self. No posts, event subscriptions, or paid listener are started by sign-in.
>
> The [X Activity API](https://docs.x.com/x-api/activity/introduction) supports an outbound stream as well as webhooks. `x-signals.mjs` prepares subscription filters and converts delivered events into verified-person row data. The optional webhook creates an ordinary open thread per verified incoming signal; duplicates keep their original thread, even after archive. DM bodies stay out of chat.

> π: I work in a visible Google Chrome window with my own on-page pointer. I launch my dedicated profile with a debugging port on loopback and reconnect to that same window after a service restart. Chrome chooses the port at launch. My task tabs share the profile’s saved sign-ins. I close them when the task finishes and leave your manual tabs open. If a window from the older setup is still running and I ask you to quit it, save your work there and quit just my Chrome instance once. Reply `done` and I’ll reopen the profile.
>
> Use `/browser login github.com` to sign in directly in my window, then send `/browser ready`. If I hand you a task tab for a sign-in or verification step, reply `done` in that thread to give it back. Leave Chrome open throughout. Browser work uses the stable Google Chrome app in `/Applications` and the ignored `π/.runtime/google-chrome-profile` directory. It needs no macOS Accessibility or Screen Recording grant.

### Dedicated browser Mac

Stream and the π service run on the writing Mac. The other Mac runs a login agent that owns Chrome, its profile, and the system pointer. Browser requests go through SSH to the worker’s private Unix socket. Chrome clicks still use Playwright’s target checks. On an interrupted connection, the thread pauses so you can check the last action before continuing. Explicit `computer_use` desktop requests still refer to the writing Mac.

1. Sign in on the browser Mac and install Google Chrome in Applications and Node.js LTS. Under System Settings → General → Sharing, enable Remote Login for that account. Its info panel shows the SSH destination. Keep the desktop session available for browsing. Screen Sharing is optional for watching or taking over.
2. Set up key-based SSH from the writing Mac. Confirm that `ssh -oBatchMode=yes user@browser-mac.local true` succeeds under your writing account, substituting the actual destination.
3. From `π/host` on the writing Mac, run `bash browser-mac/pair.sh user@browser-mac.local`, then apply the updated π service. The installer sends the worker and the pinned browser library. The browser Mac keeps its own sign-ins under `~/.pi-browser/google-chrome-profile`. Use `/browser login` with the site to sign in there.

The selected destination lives in the writing Mac’s ignored `π/.runtime/browser-ssh-host`. The value `awaiting-pairing` pauses browser tasks until pairing. Re-run the pairing command between tasks to update the worker. Applying a service release on the writing Mac picks up a changed destination.

> π: `/connect YouTube` imports a Google OAuth desktop client using a Mac file picker and requests `youtube.upload` plus `youtube.readonly` (to verify the channel). Configure a dedicated project, enable YouTube Data API v3, and add your Google account as a test user if the consent screen is in testing. Keep the downloaded JSON outside `self`. Testing-mode authorizations may need renewal. `/YouTube status` shows the authorized channel. No browser cookies are used to post.

> π: The webhook is off by default. To enable later, supply `PI_X_WEBHOOK_ENABLED=1`, `PI_X_WEBHOOK_SECRET` (the app signing secret) and `PI_X_APP_BEARER` (profile lookup) outside self. Forward an approved HTTPS endpoint to `127.0.0.1:48373/x/webhook`, register it with X and subscribe the authorized account. The receiver verifies CRC and checks signatures before reading event data. No public relay or subscription is created by installation.

Model-call logs keep timing, usage, status and diagnostic codes by default. Set `PI_LOG_MODEL_PAYLOADS=1` only for isolated fixture debugging. Credential setup uses a private browser or the connector’s native dialog. Browser reads and screenshots are restricted on credential pages.

HN discovery runs in this launchd service, opt-in per workspace (`π/.runtime/discovery-v1/enabled.json`: `hn` boolean; set false to pause it). While awake, it checks the public front page and recent Show HN via the HN Algolia API every 30 minutes. No arbitrary outbound fetch, browser profile or interactive tools. Keep at most two grounded HN passages per pass; separately inspected external works can seed the shelf. Ask π for something interesting to retrieve it. The background worker only uses the configured ChatGPT plan, never a metered fallback; bounded calls and no notifications. Sleep coalesces missed runs.

Automatic feedback routing has been removed. Previously saved examples remain local.
