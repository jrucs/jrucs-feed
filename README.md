# jrucs-feed

The official devlog and community feed for **JRUCS (Reconfigurable Universal Card System)**, inspired by the [Wide Open Web (WOW)](https://wideopenweb.com/) feed format.

- **Rendered on the web:** [jrucs.com/feed](https://jrucs.com/feed)
- **WOW Feed Viewer:** [wideopenweb.github.io/feed](https://wideopenweb.github.io/feed/index.html?owner=jrucs&repo=jrucs-feed)

## Post Format

Each post lives in its own folder under `posts/` (named `YYMMDD - Title`) containing a `README.md` and any images referenced with relative Markdown paths (`![](01.jpg)`). An optional HTML comment at the top (`<!-- date: YYYY-MM-DDTHH:MM:SS-08:00 -->`) records the exact publication timestamp.

## Automation & Cross-Posting

Pushing a new post under `posts/` triggers [`.github/workflows/publish.yml`](.github/workflows/publish.yml), which uses `sync-state.json` to avoid duplicate posts. Add any of these optional repository secrets in **Settings → Secrets and variables → Actions** to enable them:

- `JRUCS_SITE_DISPATCH_TOKEN` — GitHub PAT with `contents: write` on `jrucs/jrucs.github.io` to trigger an instant rebuild of `jrucs.com/feed` (otherwise `jrucs.com` also rebuilds daily at 06:00 UTC).
- `DISCORD_WEBHOOK_URL` — Webhook URL for `#announcements` on Discord.
- `BLUESKY_HANDLE` + `BLUESKY_APP_PASSWORD` — Bluesky handle (`jrucs.com`) and App Password for automatic AT Protocol posting.

