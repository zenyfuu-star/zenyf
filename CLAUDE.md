# Zenyf — notes for Claude

Live site: https://zenyf.zenyfuu.workers.dev (Cloudflare Worker `zenyf`, D1 database `zenyf` bound as `DB`).
Pushing to `main` deploys automatically (Cloudflare Workers Builds runs `npx wrangler deploy`). Data lives in D1 and survives deploys.

How to change the site:
1. Edit `src/index.html` (the page) and/or `src/server.js` (API, logins, permissions).
2. Run `python3 build.py` — it writes `dist/worker.js` with every non-ASCII character escaped (keep it that way; a raw U+FFFF once broke a paste deploy).
3. Test locally: `node --no-warnings test/dev.mjs /tmp/t.db` then `node test/api_test2.mjs` (fresh DB; DEV has no password until set in the DB).
4. Commit with a clear message, add a line to CHANGELOG.md, push to `main`. Check the live page after ~1 minute.

Roles: dev, boss (shown as GM), admin (read-only), pm (own sites only, no wages), workers (own work, clock-in). Permissions are enforced in `src/server.js`, not just hidden in the page.
Owner's preferences: Chinese UI labels 日/夜 for light/dark; default language English; owner talks in Chinese.
Also copy `dist/worker.js` to the owner's Desktop\Zenyf folder as zenyf-worker.js / .txt when the device bridge is available.

Planned but not started: see ROADMAP.md (photo + GPS clock-in for ~1000 workers). Only start when the owner asks.
