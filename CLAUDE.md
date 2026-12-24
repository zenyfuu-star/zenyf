# Zenyf — notes for Claude

Live site: https://zenyf.zenyfuu.workers.dev (Cloudflare Worker `zenyf`, D1 database `zenyf` bound as `DB`).
Pushing to `main` deploys automatically (Cloudflare Workers Builds runs `npx wrangler deploy`). Data lives in D1 and survives deploys.

## Who does what (owner's rule, 2026-12-24)
- Design: Gemini. Gemini produces the look (HTML mock-ups, e.g. design/gemini-zenyf-3.1.html).
- Code: Claude. Claude turns Gemini's design into the working app (server, logins, database, permissions) here.
- GitHub `main` is the only source of truth. Never paste code into the Cloudflare dashboard by hand: the next push would overwrite it.

## Zenyf 3 (since 2026-12-24)
- `src/server.js`: API + D1 (tables prefixed `z3_`, created on first API call). `src/index.html`: the page (Gemini 3.1 design + real data).
- Roles: boss (everything: teams, invite codes, wages, roles, reset PIN, deactivate), manager (dispatch, crew wall, alerts; no wages, no teams), worker (clock in/out, book tomorrow, confirm/absent, own pay).
- Login: account ID + 6-digit PIN (PBKDF2 hashed). Sign-up: team invite code + face photo (200x200 JPEG in D1). Lockout 8 fails / 10 min.
- First boss is created once on an empty database with a one-time setup code (only its sha256 is in server.js; the owner has the code). To issue a new code, change SETUP_HASH.
- Tailwind comes from cdn.tailwindcss.com (v3, as in Gemini's design). For offline tests, /home/claude/twl/tw.js stands in for it (compiled from /opt/npm-tools/node_modules/tailwindcss v4).

How to change the site:
1. Edit `src/index.html` and/or `src/server.js`.
2. `python3 build.py` writes `dist/worker.js` (all non-ASCII escaped).
3. Test: `node --no-warnings test/dev.mjs /tmp/t.db` (fresh file) then `node test/api_test.mjs <SETUPCODE>`.
4. Commit, add a line to CHANGELOG.md, push to `main`, wait for the "Workers Builds: zenyf" check, then look at the live page.
Owner preferences: talks in Chinese; default UI language English; 日/夜 for light/dark in Chinese.
Also copy `dist/worker.js` to the owner's Desktop\Zenyf folder as zenyf-worker.js / .txt when the device bridge is available.
Planned but not started: ROADMAP.md (photo + GPS clock-in, Zeni voice). Only start when the owner asks.
