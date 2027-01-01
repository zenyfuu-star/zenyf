// Zenyf 3 — Cloudflare Worker (server side)
// Design: Gemini (Zenyf 3.1 black-gold). Code: Claude. D1 database bound as DB.
// All tables use the z3_ prefix and are created on first use.
// HTML, LOGO, ICONS are filled in by build.py.

const HTML = __HTML__;
const LOGO_B64 = __LOGO__;
const ICONS = __ICONS__;
const BUILD = '__BUILD__';
// sha256 of the one-time owner setup code (only works while there are no accounts at all)
const SETUP_HASH = 'c2731c260a352c4c8002db1908a11cb925444b9f884902c1f2e5ee08acf59614';

const manifest = inv => JSON.stringify({
  name: 'Zenyf', short_name: 'Zenyf', id: '/', start_url: inv ? '/?invite=' + inv : '/', scope: '/', display: 'standalone', orientation: 'portrait',
  background_color: '#050509', theme_color: '#050509', description: 'Face roll-call and crew dispatch',
  icons: [
    { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
});
const SW = `const C='zenyf3';
self.addEventListener('install',e=>{self.skipWaiting()});
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{const r=e.request;if(r.method!=='GET')return;const u=new URL(r.url);
 if(u.origin!==location.origin||u.pathname.startsWith('/api/'))return;
 if(r.mode==='navigate'){e.respondWith(fetch(r).then(res=>{if(res.ok&&u.pathname==='/'){const cp=res.clone();caches.open(C).then(c=>c.put('/',cp))}return res}).catch(()=>caches.match('/').then(x=>x||new Response('Offline',{status:503}))))}
});`;

const TZ = 8; // Malaysia
const SESSION_DAYS = 30;
// Pay rules until the boss changes them in the app: day wage, RM per overtime hour, normal hours a day,
// and "less than this many hours counts as half a day" (0 = off).
const BASE = { rate: 0, ot: 25, hours: 9, half: 0 };
const FIELDS = ['rate', 'ot', 'hours', 'half'];
const EPOCH = '2000-01-01'; // "from the beginning"
const FORGOT = 16 * 3600e3; // still open after this long = forgot to clock out
const ROLES = ['boss', 'manager', 'hr', 'worker'];
const seesPay = u => u.role === 'boss' || u.role === 'hr'; // HR works out the wages; the wage rates themselves are set by the boss only
const DOTS = ['bg-blue-400', 'bg-emerald-400', 'bg-violet-400', 'bg-cyan-400', 'bg-rose-400', 'bg-amber-400', 'bg-lime-400', 'bg-fuchsia-400'];
const ACC_RE = /^[A-Za-z0-9_.\-]{2,24}$/;
const PIN_RE = /^\d{6}$/;
// PINs that anybody would try first: 111111, 121212, 123123, 123456, 654321 ... or the end of the own phone number, which crew mates can see.
// The page has the same function. Only NEW PINs are refused; an old one still opens the account and the page asks to change it.
const EASY = ' 112233 332211 123321 321123 159753 147258 258369 741852 789456 456123 789123 121314 131211 102030 010203 998877 ';
const weakPin = (pin, phone) => new Set(pin = String(pin)).size < 3 || pin.slice(0, 3) === pin.slice(3) || EASY.includes(' ' + pin + ' ') || [1, 9].some(d => [...pin].every((c, i) => !i || (+c - +pin[i - 1] + 10) % 10 === d)) || String(phone || '').replace(/\D/g, '').endsWith(pin);
// a real day of the calendar (2026-02-31 is not one)
const isDay = d => typeof d === 'string' && /^2\d{3}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d + 'T00:00:00Z')) && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;
const REASONS = ['reassign', 'sick', 'emergency', 'traffic'];

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS z3_users (id TEXT PRIMARY KEY, acc TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL, phone TEXT DEFAULT '', role TEXT NOT NULL, team_id TEXT, skill TEXT DEFAULT '', rate REAL DEFAULT 0, avatar TEXT, avatar_v INTEGER DEFAULT 0, is_new INTEGER DEFAULT 1, active INTEGER DEFAULT 1, pin_hash TEXT NOT NULL, pin_salt TEXT NOT NULL, created INTEGER)`,
  `CREATE TABLE IF NOT EXISTS z3_sessions (token TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS z3_teams (id TEXT PRIMARY KEY, name TEXT NOT NULL, code TEXT NOT NULL UNIQUE COLLATE NOCASE, dot TEXT, created INTEGER)`,
  `CREATE TABLE IF NOT EXISTS z3_sites (id TEXT PRIMARY KEY, code TEXT NOT NULL, name TEXT DEFAULT '', time TEXT DEFAULT '', req INTEGER DEFAULT 1, note TEXT DEFAULT '', active INTEGER DEFAULT 1, created INTEGER)`,
  `CREATE TABLE IF NOT EXISTS z3_assign (date TEXT NOT NULL, user_id TEXT NOT NULL, site_id TEXT NOT NULL, confirmed INTEGER DEFAULT 0, absent INTEGER DEFAULT 0, PRIMARY KEY (date, user_id))`,
  `CREATE TABLE IF NOT EXISTS z3_gaps (id TEXT PRIMARY KEY, date TEXT NOT NULL, site_id TEXT NOT NULL, prev_name TEXT, reason TEXT, time TEXT, created INTEGER)`,
  `CREATE TABLE IF NOT EXISTS z3_avail (date TEXT NOT NULL, user_id TEXT NOT NULL, yes INTEGER NOT NULL, PRIMARY KEY (date, user_id))`,
  `CREATE TABLE IF NOT EXISTS z3_punch (date TEXT NOT NULL, user_id TEXT NOT NULL, t_in INTEGER, t_out INTEGER, PRIMARY KEY (date, user_id))`,
  `CREATE TABLE IF NOT EXISTS z3_notifs (id TEXT PRIMARY KEY, role TEXT, user_id TEXT, kind TEXT NOT NULL, data TEXT, site_id TEXT, worker_id TEXT, created INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS z3_reads (user_id TEXT PRIMARY KEY, ts INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS z3_fails (k TEXT PRIMARY KEY, n INTEGER, ts INTEGER)`,
  `CREATE TABLE IF NOT EXISTS z3_adjust (date TEXT NOT NULL, user_id TEXT NOT NULL, d REAL NOT NULL, ot REAL NOT NULL, by_id TEXT, ts INTEGER, PRIMARY KEY (date, user_id))`,
  `CREATE TABLE IF NOT EXISTS z3_config (k TEXT PRIMARY KEY, v TEXT)`,
  `CREATE TABLE IF NOT EXISTS z3_creds (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, pk TEXT NOT NULL, alg INTEGER NOT NULL, label TEXT, created INTEGER)`,
  `CREATE TABLE IF NOT EXISTS z3_chal (id TEXT PRIMARY KEY, ch TEXT NOT NULL, user_id TEXT, kind TEXT NOT NULL, exp INTEGER NOT NULL)`,
  // Pay rules with a start day. scope: all | team | user. NULL = leave as it was, -1 = go back to the level above.
  `CREATE TABLE IF NOT EXISTS z3_pay (id TEXT PRIMARY KEY, scope TEXT NOT NULL, target TEXT NOT NULL, start TEXT NOT NULL, rate REAL, ot REAL, hours REAL, half REAL, by_id TEXT, created INTEGER, UNIQUE (scope, target, start))`,
  // Which team a person was in from which day, so moving someone never changes past pay.
  `CREATE TABLE IF NOT EXISTS z3_member (user_id TEXT NOT NULL, start TEXT NOT NULL, team_id TEXT, PRIMARY KEY (user_id, start))`,
  // One row per clock-in; a day can have several (e.g. 9-18 on site A, 22-02 emergency on site B).
  `CREATE TABLE IF NOT EXISTS z3_shift (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, date TEXT NOT NULL, t_in INTEGER NOT NULL, t_out INTEGER, site_id TEXT, place TEXT, extra INTEGER DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS z3_paid (user_id TEXT NOT NULL, month TEXT NOT NULL, amount REAL NOT NULL, by_id TEXT, ts INTEGER, PRIMARY KEY (user_id, month))`,
  `CREATE TABLE IF NOT EXISTS z3_review (user_id TEXT PRIMARY KEY, day TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS z3_shift_user ON z3_shift (user_id, date)`,
  `CREATE INDEX IF NOT EXISTS z3_shift_date ON z3_shift (date)`,
  `CREATE INDEX IF NOT EXISTS z3_assign_site ON z3_assign (date, site_id)`,
  `CREATE INDEX IF NOT EXISTS z3_gaps_date ON z3_gaps (date)`,
  `CREATE INDEX IF NOT EXISTS z3_notifs_created ON z3_notifs (created)`,
  `CREATE INDEX IF NOT EXISTS z3_notifs_user ON z3_notifs (user_id, created)`,
  `CREATE INDEX IF NOT EXISTS z3_notifs_role ON z3_notifs (role, created)`,
  `CREATE TABLE IF NOT EXISTS z3_hide (user_id TEXT NOT NULL, notif_id TEXT NOT NULL, PRIMARY KEY (user_id, notif_id))`, // swiped away, for this person only
  `CREATE INDEX IF NOT EXISTS z3_sessions_user ON z3_sessions (user_id)`,
  `CREATE INDEX IF NOT EXISTS z3_punch_user ON z3_punch (user_id, date)`,
  `CREATE INDEX IF NOT EXISTS z3_sites_active ON z3_sites (active, created)`,
  `CREATE INDEX IF NOT EXISTS z3_paid_month ON z3_paid (month)`,
  `CREATE INDEX IF NOT EXISTS z3_creds_user ON z3_creds (user_id)`,
];
let ready = null;
const SCHEMA_V = '14';
// columns added later. pin_ts = when the PIN was last typed in on this session; z3_paid: prev = what was paid before the latest "mark as paid", hist = all steps before it [amount, when, by whom], day = when the amount shown was marked (ts is only the version)
const LATER = { z3_sites: ['lat REAL', 'lng REAL', 'place TEXT', 'link TEXT', 'lead TEXT'], z3_sessions: ['pin_ts INTEGER'], z3_paid: ['prev REAL', 'hist TEXT', 'day INTEGER'], z3_assign: ['run TEXT'], z3_gaps: ['prev_id TEXT'] };
const workRev = id => `(SELECT COUNT(*) || '-' || COALESCE(SUM(t_in), 0) || '-' || COALESCE(SUM(t_out), 0) FROM z3_shift WHERE user_id = ${id}) || '-' || (SELECT COUNT(*) || '-' || COALESCE(SUM(ts), 0) || '-' || COALESCE(SUM(d * 100 + ot), 0) FROM z3_adjust WHERE user_id = ${id})`; // changes with every clock-in or correction of this person
async function init(db) { // the version check keeps cold starts at one query
  try { const r = await db.prepare(`SELECT v FROM z3_config WHERE k = 'schema'`).first(); if (r && r.v === SCHEMA_V) return } catch (e) { if (!/no such table/i.test(String(e && e.message))) throw e }
  // only what is missing: Cloudflare allows 50 queries per call and the page still has to be answered
  const there = new Set((await db.prepare(`SELECT name FROM sqlite_master WHERE name LIKE 'z3%'`).all()).results.map(r => r.name)), todo = SCHEMA.filter(s => !there.has(s.match(/IF NOT EXISTS (\w+)/)[1]));
  if (todo.length) await db.batch(todo.map(s => db.prepare(s)));
  const have = new Set((await db.prepare(Object.keys(LATER).map(tb => `SELECT '${tb}.' || name AS n FROM pragma_table_info('${tb}')`).join(' UNION ALL ')).all()).results.map(r => r.n));
  for (const tb of Object.keys(LATER)) for (const c of LATER[tb]) if (!have.has(tb + '.' + c.split(' ')[0])) { try { await db.prepare(`ALTER TABLE ${tb} ADD COLUMN ${c}`).run() } catch (e) { if (!/duplicate column/i.test(String(e && e.message))) throw e } }
  await db.prepare(`INSERT INTO z3_config (k, v) VALUES ('schema', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v`).bind(SCHEMA_V).run();
}

/* ---------- helpers ---------- */
const json = (o, status = 200, headers = {}) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
const bad = (msg, status = 400) => json({ error: msg }, status);
const hex = buf => [...new Uint8Array(buf)].map(x => x.toString(16).padStart(2, '0')).join('');
const rand = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const uid = p => p + '_' + Date.now().toString(36) + rand(6);
const klNow = (ms = Date.now()) => new Date(ms + TZ * 3600e3);
const klDate = (ms = Date.now()) => klNow(ms).toISOString().slice(0, 10);
const klTime = (ms = Date.now()) => klNow(ms).toISOString().slice(11, 16);
const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) };
const str = (v, max = 200) => String(v == null ? '' : v).trim().slice(0, max);
async function sha256(s) { return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))) }
async function pbkdf2(secret, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 100000 }, key, 256);
  return hex(bits);
}
function same(a, b) { if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0 }
async function pinFields(pin) { const salt = rand(16); return { pin_hash: await pbkdf2(pin, salt), pin_salt: salt } }
async function locked(db, k, max = 8) { const f = await db.prepare(`SELECT n, ts FROM z3_fails WHERE k = ?`).bind(k).first(); return !!(f && f.n >= max && Date.now() - f.ts < 10 * 60e3) }
// counts a try BEFORE the PIN is looked at, so many guesses sent at the same moment cannot slip through; false = too many
async function mayTry(db, k, max = 8) {
  const t = Date.now(), r = await db.prepare(`INSERT INTO z3_fails (k, n, ts) VALUES (?, 1, ?) ON CONFLICT (k) DO UPDATE SET ts = CASE WHEN ? - ts > 600000 OR n < ? THEN ? ELSE ts END, n = CASE WHEN ? - ts > 600000 THEN 1 ELSE n + 1 END RETURNING n`).bind(k, t, t, max, t, t).first();
  return r.n <= max;
}
const forgive = (db, k) => db.prepare(`DELETE FROM z3_fails WHERE k = ?`).bind(k).run();
async function fail(db, k) { const t = Date.now(); await db.prepare(`INSERT INTO z3_fails (k, n, ts) VALUES (?, 1, ?) ON CONFLICT (k) DO UPDATE SET n = CASE WHEN ? - ts > 600000 THEN 1 ELSE n + 1 END, ts = CASE WHEN ? - ts > 600000 THEN ? ELSE ts END`).bind(k, t, t, t, t).run() } // per 10 minutes, counted from the first: a site full of phones behind one address must not add up all day
const UCOLS = `id, acc, name, phone, role, team_id, skill, rate, avatar IS NOT NULL AS has_av, avatar_v, is_new, active, created`; // never load everyone's photo
function cookie(req, name) { const m = (req.headers.get('cookie') || '').match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)')); return m ? m[1] : null }
const sessionCookie = (tok, days) => `zf3=${tok}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${Math.round(days * 86400)}`;
const PIN_FRESH = 10 * 60e3; // so long after typing the PIN nobody is asked for it again
async function startSession(db, userId, byPin = true) {
  const tok = rand(32);
  await db.prepare(`INSERT INTO z3_sessions (token, user_id, expires, pin_ts) VALUES (?, ?, ?, ?)`).bind('h:' + await sha256(tok), userId, Date.now() + SESSION_DAYS * 86400e3, byPin ? Date.now() : null).run();
  return tok;
}
async function whoami(req, db) { // the database only knows the hash of the cookie, so a copy of the database opens no account
  const tok = cookie(req, 'zf3'); if (!tok || !/^[0-9a-f]{64}$/.test(tok)) return null;
  const key = 'h:' + await sha256(tok);
  const u = await db.prepare(`SELECT ${UCOLS}, pin_hash, pin_salt, expires, token, pin_ts FROM z3_sessions s JOIN z3_users u ON u.id = s.user_id WHERE s.token IN (?, ?) AND s.expires > ?`).bind(key, tok, Date.now()).first();
  if (!u || !u.active) return null;
  if (u.token !== key) await db.prepare(`UPDATE OR REPLACE z3_sessions SET token = ? WHERE token = ?`).bind(key, tok).run(); // signed in before 2026-12-25
  u.tok = key; u.cookie = tok; return u;
}
async function body(req) { // always an object, never more than 400 KB
  if (Number(req.headers.get('content-length') || 0) > 400000) return {};
  try { const x = await req.text(), b = x.length > 400000 ? null : JSON.parse(x); return b && typeof b === 'object' && !Array.isArray(b) ? b : {} } catch { return {} }
}
async function tidy(db) { // old things nobody can see any more; runs after a sign-in
  const now = Date.now();
  await db.batch([db.prepare(`DELETE FROM z3_sessions WHERE expires < ?`).bind(now), db.prepare(`DELETE FROM z3_notifs WHERE created < ?`).bind(now - 90 * 86400e3), db.prepare(`DELETE FROM z3_hide WHERE notif_id NOT IN (SELECT id FROM z3_notifs)`), db.prepare(`DELETE FROM z3_fails WHERE ts < ?`).bind(now - 86400e3)]);
}
// a message written later is always newer than all others, even when its request began earlier: the list and "read" go by this time
const NEWER = p => `MAX(${p}, COALESCE((SELECT MAX(created) + 1 FROM z3_notifs), 0))`;
async function notify(db, n) {
  await db.prepare(`INSERT INTO z3_notifs (id, role, user_id, kind, data, site_id, worker_id, created) VALUES (?, ?, ?, ?, ?, ?, ?, ${NEWER('?')})`)
    .bind(uid('n'), n.role || null, n.user || null, n.kind, JSON.stringify(n.data || {}), n.site || null, n.worker || null, Date.now()).run();
}
async function notifyMany(db, list) { // one statement, so big crews stay inside D1's per-request query limit
  if (!list.length) return;
  const rows = list.map(n => ({ id: uid('n'), u: n.user, k: n.kind, d: JSON.stringify(n.data || {}), s: n.site || null }));
  for (let i = 0; i < rows.length; i += 200)
    await db.prepare(`INSERT INTO z3_notifs (id, role, user_id, kind, data, site_id, worker_id, created) SELECT json_extract(value,'$.id'), NULL, json_extract(value,'$.u'), json_extract(value,'$.k'), json_extract(value,'$.d'), json_extract(value,'$.s'), NULL, ${NEWER('?')} FROM json_each(?)`).bind(Date.now(), JSON.stringify(rows.slice(i, i + 200))).run();
}
const pubUser = (u, me) => {
  const o = { id: u.id, acc: u.id === me.id || me.role !== 'worker' ? u.acc : '', name: u.name, role: u.role, teamId: u.team_id, skill: u.skill || '', phone: u.phone || '', avatarV: u.has_av || u.avatar ? u.avatar_v : 0, isNew: !!u.is_new, active: !!u.active, joined: u.created ? klDate(u.created) : null };
  return o;
};
/* ---------- attendance and pay for one month ---------- */
async function rulebook(db, one) { // every rule and team move, ready to ask "what applies to this person on that day?"
  const rules = (await (one ? db.prepare(`SELECT * FROM z3_pay WHERE scope = 'all' OR scope = 'team' OR (scope = 'user' AND target = ?) ORDER BY start`).bind(one) : db.prepare(`SELECT * FROM z3_pay ORDER BY start`)).all()).results;
  const moves = (await (one ? db.prepare(`SELECT * FROM z3_member WHERE user_id = ? ORDER BY start`).bind(one) : db.prepare(`SELECT * FROM z3_member ORDER BY start`)).all()).results;
  const by = new Map(), mv = new Map();
  for (const r of rules) { const k = r.scope + ':' + r.target; (by.get(k) || by.set(k, []).get(k)).push(r) }
  for (const r of moves) (mv.get(r.user_id) || mv.set(r.user_id, []).get(r.user_id)).push(r);
  const list = (scope, id) => by.get(scope + ':' + id) || [];
  const teamOn = (u, day) => { const m = mv.get(u.id); if (!m) return u.team_id; let t = m[0].team_id; for (const x of m) if (x.start <= day) t = x.team_id; return t };
  const levels = (u, team, day) => [u && ['user', list('user', u.id)], (u ? teamOn(u, day) : team) && ['team', list('team', u ? teamOn(u, day) : team)], ['all', list('all', '*')]].filter(Boolean);
  // u = a person, or null with a team id, or null + null for the company default
  function on(u, team, day) {
    const out = { src: {} }, lv = levels(u, team, day);
    for (const f of FIELDS) {
      let v = null, src = 'base';
      for (const [name, rs] of lv) {
        let x = null; for (const r of rs) if (r.start <= day && r[f] != null) x = r[f];
        if (x != null && x !== -1) { v = x; src = name; break }
      }
      // the first wage ever entered also covers the days worked before it was entered
      if (v == null && f === 'rate') { let first = null; out.back = true; for (const [name, rs] of lv) { const r = rs.find(r => r.rate != null && r.rate !== -1 && r.start > day); if (r && (!first || r.start < first)) { v = r.rate; src = name; first = r.start } } } // the earliest one, not a raise planned for later
      out[f] = v == null ? BASE[f] : v; out.src[f] = src;
    }
    return out;
  }
  // the next day on which something changes for this person / team
  function next(u, team, day) {
    const now = on(u, team, day), starts = [...new Set(levels(u, team, day).flatMap(([, rs]) => rs.map(r => r.start)).filter(x => x > day))].sort();
    for (const st of starts) { const n = on(u, team, st), ch = {}; for (const f of FIELDS) if (n[f] !== now[f]) ch[f] = n[f]; if (Object.keys(ch).length) return { start: st, ...ch } }
    return null;
  }
  return { on, next, list, rules, moves, teamOn };
}
function dayOf(shifts, r, now) { // what a day's clock-ins are worth before any correction
  if (!shifts.length) return { d: 0, ot: 0 };
  let ms = 0, open = 0, miss = 0;
  for (const s of shifts) { if (s.t_out) ms += Math.max(0, s.t_out - s.t_in); else if (now - s.t_in > FORGOT) miss = 1; else open = 1 }
  const h = ms / 3600e3, o = { d: r.half && h < Math.min(r.half, r.hours) && !open && !miss ? 0.5 : 1, ot: Math.round(Math.max(0, h - r.hours) * 2) / 2 };
  if (miss) o.miss = 1;
  return o;
}
const cents = n => Math.round(+(n * 100).toFixed(4)) / 100;
// one more day on a line of the pay card (rate -> days); answers what the line grew by, so the days always add up to the month, to the sen
const line = (m, v, n) => { if (!n) return 0; const a = m.get(v) || 0; m.set(v, a + n); return cents(cents((a + n) * v) - cents(a * v)) };
async function month(db, me, m) {
  const rb = await rulebook(db, seesPay(me) ? null : me.id), a = m + '-01', z = m + '-31', now = Date.now(), today = klDate();
  const own = seesPay(me) ? '' : ' AND user_id = ?', args = seesPay(me) ? [a, z] : [a, z, me.id];
  const q = async sql => (await db.prepare(sql).bind(...args).all()).results;
  const shifts = await q(`SELECT h.*, COALESCE(s.code, h.place, '') AS code FROM z3_shift h LEFT JOIN z3_sites s ON s.id = h.site_id WHERE h.date BETWEEN ? AND ?${own.replace('user_id', 'h.user_id')} ORDER BY h.t_in`);
  const adj = await q(`SELECT date, user_id, d, ot, ts FROM z3_adjust WHERE date BETWEEN ? AND ?${own}`);
  const off = await q(`SELECT date, user_id FROM z3_avail WHERE date BETWEEN ? AND ?${own} AND yes = 0`);
  const asg = await q(`SELECT a.date, a.user_id, s.code FROM z3_assign a JOIN z3_sites s ON s.id = a.site_id WHERE a.date BETWEEN ? AND ?${own.replace('user_id', 'a.user_id')}`);
  const paid = new Map((await db.prepare(`SELECT * FROM z3_paid WHERE month = ?${own}`).bind(...(own ? [m, me.id] : [m])).all()).results.map(r => [r.user_id, r]));
  const cells = {}, raw = {};
  const cell = r => { const u = cells[r.user_id] || (cells[r.user_id] = {}); const k = r.date.slice(8); return u[k] || (u[k] = {}) };
  for (const r of asg) cell(r).site = r.code;
  for (const r of off) cell(r).off = 1;
  for (const r of shifts) { const c = cell(r); (c.s || (c.s = [])).push([r.t_in, r.t_out, r.code, r.extra ? 1 : 0]); const k = r.user_id + r.date; (raw[k] || (raw[k] = [])).push(r) }
  for (const r of adj) Object.assign(cell(r), { d: r.d, ot: r.ot, adj: 1, at: r.ts || 1 });
  const users = seesPay(me)
    ? (await db.prepare(`SELECT ${UCOLS} FROM z3_users WHERE role = 'worker' OR id IN (SELECT user_id FROM z3_shift WHERE date BETWEEN ? AND ? UNION SELECT user_id FROM z3_adjust WHERE date BETWEEN ? AND ? UNION SELECT user_id FROM z3_paid WHERE month = ?) ORDER BY created`).bind(a, z, a, z, m).all()).results
        .filter(u => u.active || cells[u.id] && Object.values(cells[u.id]).some(c => c.s || c.d || c.ot) || paid.has(u.id))
    : [me];
  const ref = today < a ? a : today > z ? new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).toISOString().slice(0, 10) : today;
  return {
    month: m, today,
    rows: users.map(u => {
      const c = cells[u.id] || {}, parts = new Map(), ots = new Map(); let days = 0, ot = 0, pay = 0, noWage = 0;
      for (const k of Object.keys(c).sort()) {
        const x = c[k], date = m + '-' + k, r = rb.on(u, null, date);
        if (!x.adj && x.s) Object.assign(x, dayOf(raw[u.id + date], r, now));
        if (!x.d && !x.ot) continue;
        days += x.d || 0; ot += x.ot || 0; if (x.d && r.src.rate === 'base') noWage += x.d; // worked, but nobody ever set a wage for that day (a wage of 0 that was set on purpose is fine)
        x.w = cents(line(parts, r.rate, x.d) + line(ots, r.ot, x.ot));
      }
      const cur = rb.on(u, null, ref), pd = paid.get(u.id), nx = rb.next(u, null, today);
      pay = cents([...parts, ...ots].reduce((n, [v, k]) => n + cents(v * k), 0)); // exactly the lines the pay card shows
      return {
        id: u.id, name: u.name, acc: u.acc, skill: u.skill || '', teamId: u.team_id, active: !!u.active, avatarV: u.has_av || u.avatar ? u.avatar_v : 0,
        rate: cur.rate, otRate: cur.ot, hours: cur.hours, own: FIELDS.some(f => cur.src[f] === 'user'), next: seesPay(me) ? nx : null,
        days, ot, pay, noWage, dayParts: [...parts], otParts: [...ots], paid: pd ? { amount: pd.amount, on: klDate(pd.day || pd.ts), at: pd.ts } : null, cells: c,
      };
    }),
  };
}
async function payInfo(db, scope, id) { // what the pay-change sheet needs for one person, one team or the company default
  const rb = await rulebook(db), today = klDate();
  const clean = r => ({ id: r.id, start: r.start, rate: r.rate, ot: r.ot, hours: r.hours, half: r.half });
  if (scope === 'user' || scope === 'team' || scope === 'all') {
    const u = scope === 'user' ? await db.prepare(`SELECT ${UCOLS} FROM z3_users WHERE id = ?`).bind(String(id)).first() : null;
    if (scope === 'user' && !u) return null;
    const key = scope === 'all' ? '*' : String(id);
    return { scope, id: key, today, cur: rb.on(u, scope === 'team' ? key : null, today), next: rb.next(u, scope === 'team' ? key : null, today), rules: rb.list(scope, key).map(clean) };
  }
  const users = (await db.prepare(`SELECT ${UCOLS} FROM z3_users WHERE active = 1 AND role != 'boss' ORDER BY created`).all()).results;
  const teams = (await db.prepare(`SELECT id FROM z3_teams ORDER BY created`).all()).results;
  const own = u => { const c = rb.on(u, null, today); return FIELDS.some(f => c.src[f] === 'user') || rb.list('user', u.id).some(r => r.start > today) };
  return { today, all: { cur: rb.on(null, null, today), next: rb.next(null, null, today) }, teams: teams.map(t => ({ id: t.id, cur: rb.on(null, t.id, today), next: rb.next(null, t.id, today) })), users: users.filter(own).map(u => ({ id: u.id, cur: rb.on(u, null, today), next: rb.next(u, null, today) })) };
}
/* ---------- pay reminders: 3 weeks, 3 months, 6 months after joining, then every 6 months ---------- */
const addMonths = (d, n) => { const [y, m, k] = d.split('-').map(Number), last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate(); return new Date(Date.UTC(y, m - 1 + n, Math.min(k, last))).toISOString().slice(0, 10) };
function milestone(joined, today) { // the latest one already reached
  let best = null; const see = (day, n, unit) => { if (day <= today) best = { day, n, unit } };
  see(addDays(joined, 21), 3, 'w'); see(addMonths(joined, 3), 3, 'm');
  for (let n = 6; n <= 600 && addMonths(joined, n) <= today; n += 6) see(addMonths(joined, n), n, 'm');
  return best;
}
async function reviews(db, users) {
  const today = klDate(), due = [];
  const seen = new Map((await db.prepare(`SELECT * FROM z3_review`).all()).results.map(r => [r.user_id, r.day]));
  for (const u of users) { if (u.role !== 'worker') continue; const m = milestone(klDate(u.created), today); if (m && !(seen.get(u.id) >= m.day)) due.push([u, m]) }
  if (!due.length) return [];
  const rb = await rulebook(db), out = [];
  for (const [u, m] of due) {
    const mine = rb.list('user', u.id);
    if (mine.some(r => r.created && klDate(r.created) >= m.day || r.start >= m.day && r.start !== EPOCH)) continue; // pay was already looked at since then, or a change from that day on is planned
    const cur = rb.on(u, null, today), last = [...mine, ...rb.list('team', u.team_id || '')].filter(r => r.start <= today && r.start !== EPOCH).map(r => r.start).sort().pop() || null;
    out.push({ user: u.id, n: m.n, unit: m.unit, rate: cur.rate, ot: cur.ot, last });
  }
  return out;
}
/* ---------- where a site is: set once, every crew sent there gets it ---------- */
const MAP_HOST = /^(maps\.app\.goo\.gl|goo\.gl|(www\.|maps\.)?google\.(com|com\.my|com\.sg|co\.id)|(www\.)?waze\.com)$/;
const mapUrl = u => { try { const x = new URL(u); return x.protocol === 'https:' && MAP_HOST.test(x.hostname) && (x.hostname !== 'goo.gl' || x.pathname.startsWith('/maps')) ? x : null } catch { return null } };
const okPt = (a, b) => { const lat = Number(a), lng = Number(b); return isFinite(lat) && isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat || lng) ? { lat: +lat.toFixed(6), lng: +lng.toFixed(6) } : null };
const undo = x => { try { return decodeURIComponent(String(x).replace(/\+/g, ' ')) } catch { return String(x) } };
const isShort = x => x.hostname === 'maps.app.goo.gl' || x.hostname === 'goo.gl';
const isMapPage = x => isShort(x) || x.hostname.endsWith('waze.com') || x.hostname.startsWith('maps.') || x.pathname.startsWith('/maps');
const numish = s => /^[\s\d.,°'"′″+\-NSEWnsew]+$/.test(s); // coordinates written out are not a name
function readMapUrl(x) { // what the address of a map page tells us: the pin, its name
  const N = '(-?\\d{1,3}\\.\\d+)', full = undo(x.href), out = {};
  const nm = x.pathname.match(/\/maps\/(?:place|search)\/([^/@]+)/); if (nm) out.place = undo(nm[1]);
  const pin = [...full.matchAll(new RegExp('!3d' + N + '!4d' + N, 'g'))].pop(), dir = [...full.matchAll(new RegExp('!1d' + N + '!2d' + N, 'g'))].pop();
  let p = pin ? okPt(pin[1], pin[2]) : /\/maps\/dir\//.test(x.pathname) && dir ? okPt(dir[2], dir[1]) : null;
  for (const k of ['destination', 'query', 'q', 'll', 'daddr']) {
    const v = x.searchParams.get(k); if (!v) continue;
    const m = v.match(new RegExp('^(?:loc:)?\\s*' + N + '\\s*,\\s*' + N + '\\s*$'));
    if (m) p = p || okPt(m[1], m[2]); else if (k !== 'll') out.place = out.place || undo(v);
  }
  if (out.place && numish(out.place)) delete out.place;
  if (p) return { ...out, ...p };
  const at = full.match(new RegExp('/@' + N + ',' + N)), emb = full.match(new RegExp('!2d' + N + '!3d' + N));
  p = at ? okPt(at[1], at[2]) : emb && x.pathname.startsWith('/maps/embed') ? okPt(emb[2], emb[1]) : null;
  return p ? { ...out, ...p, approx: true } : out; // only the middle of the map is known
}
async function readPlace(text) { // null = not something we can use; { wrong: 'search' } = a Google Search link, not a map link
  text = str(text, 3000);
  let url = (text.match(/https?:\/\/[^\s<>"]+/i) || [])[0];
  if (!url) { const m = text.match(/(?:^|\s)((?:maps\.app\.goo\.gl|goo\.gl\/maps|(?:www\.|maps\.)?google\.[a-z.]{2,6}\/maps|maps\.google\.[a-z.]{2,6}|(?:www\.)?waze\.com|share\.google|g\.co)[^\s<>"]*)/i); if (m) url = m[1] } // address bars often drop the https
  if (!url) {
    const m = text.match(/^\s*\(?(-?\d{1,3}\.\d+)\s*[, ]\s*(-?\d{1,3}\.\d+)\)?\s*$/), p = m && okPt(m[1], m[2]);
    if (p) return { ...p, place: '', link: '' };
    return text.length > 2 && !/\.(com|gl|my|google)\b/i.test(text) ? { lat: null, lng: null, place: str(text.replace(/\s+/g, ' '), 160), link: '', loose: true } : null;
  }
  const raw = url, href = (/^https?:/i.test(url) ? url.replace(/^http:/i, 'https:') : 'https://' + url).replace(/[)\].,'’]+$/, '');
  if (/^https:\/\/(share\.google|g\.co|search\.app)\//i.test(href)) return { wrong: 'search' };
  let x = mapUrl(href); if (!x) return null;
  if (!isMapPage(x)) return { wrong: 'search' };
  const said = str(text.replace(raw, ' ').replace(/<[^>]*>?/g, ' ').replace(/\s+/g, ' '), 160); // Google's share text carries the name in front of the link
  // Only short links are opened. A full address already says everything it knows, and Google answers servers with a robot check.
  for (let i = 0; i < 4 && isShort(x); i++) {
    let r; try { r = await fetch(x.href, { redirect: 'manual', headers: { 'user-agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36', 'accept-language': 'en' }, signal: AbortSignal.timeout(6000) }) } catch { break }
    if (r.status === 404 || r.status === 410) return null; // a dead link must not be saved as a location
    const to = r.status >= 300 && r.status < 400 && r.headers.get('location'); if (!to) break;
    let n; try { n = new URL(to, x) } catch { break }
    for (let k = 0; k < 2 && (n.hostname === 'consent.google.com' || n.pathname.startsWith('/sorry/')) && n.searchParams.get('continue'); k++) { try { n = new URL(n.searchParams.get('continue')) } catch { break } }
    n = mapUrl(n.href); if (!n || !isMapPage(n)) break;
    x = n;
  }
  const got = isShort(x) ? {} : readMapUrl(x), short = isShort(new URL(href));
  if (!short && got.lat == null && !got.place && !x.searchParams.get('cid') && !x.searchParams.get('ftid')) return null; // e.g. just google.com/maps
  let place = str(got.place, 160); if (!place) place = numish(said) ? '' : said;
  return { lat: got.lat ?? null, lng: got.lng ?? null, place, link: str(href, 600).length < href.length ? '' : href, approx: !!got.approx };
}
function locFields(l) { // checks a location coming from the page; null = none, undefined = leave as it is
  if (l === undefined) return undefined;
  if (!l) return { lat: null, lng: null, place: null, link: null };
  const p = l.lat != null && l.lng != null ? okPt(l.lat, l.lng) : null, link = l.link && mapUrl(l.link) ? str(l.link, 600) : null, place = str(l.place, 160) || null;
  return p || link || place ? { lat: p ? p.lat : null, lng: p ? p.lng : null, place, link } : { lat: null, lng: null, place: null, link: null };
}
const locOf = s => s.lat != null || s.link || s.place ? { lat: s.lat, lng: s.lng, place: s.place || '', link: s.link || '' } : null;
// a site that was used before under the same code brings its location back
const oldLoc = (db, code) => db.prepare(`SELECT lat, lng, place, link FROM z3_sites WHERE code = ? COLLATE NOCASE AND (lat IS NOT NULL OR link IS NOT NULL OR place IS NOT NULL) ORDER BY active DESC, created DESC LIMIT 1`).bind(code).first();
/* ---------- clock-ins ---------- */
// "08:30 Meet", "7am", "Gate 2 06:00" -> minutes after midnight, null = cannot be read (the page has the same function)
const startOf = time => { for (const re of [/(?:^|[^\d.])(\d{1,2})(?::(\d{2})\s*(am|pm)?|\s*(am|pm))(?![a-z\d])/i, /(?:^|\D)(\d{1,2})\.(\d{2})\s*(am|pm)?(?![a-z\d])/i]) { const m = String(time || '').match(re); if (!m) continue; const ap = (m[3] || m[4] || '').toLowerCase(), h = +m[1], n = +(m[2] || 0); return n > 59 || (ap ? h < 1 || h > 12 : h > 23) ? null : (ap ? h % 12 + (ap === 'pm' ? 12 : 0) : h) * 60 + n } return null };
async function myShifts(db, uid) { // recent clock-ins, the one still running, and the day a new one belongs to
  const now = Date.now(), today = klDate(now), yest = addDays(today, -1);
  const rows = (await db.prepare(`SELECT h.*, COALESCE(s.code, h.place, '') AS code FROM z3_shift h LEFT JOIN z3_sites s ON s.id = h.site_id WHERE h.user_id = ? AND h.date >= ? ORDER BY h.t_in`).bind(uid, addDays(today, -31)).all()).results;
  const running = rows.filter(r => !r.t_out && now - r.t_in <= FORGOT).pop() || null;
  // a call-out just after midnight still belongs to the day before (if that day was closed properly), unless today's own job starts that early
  let day = running ? running.date : klNow(now).getUTCHours() < 5 && (rows.filter(r => r.date === yest).pop() || {}).t_out && !rows.some(r => r.date === today) ? yest : today;
  if (!running && day === yest) {
    const a = await db.prepare(`SELECT s.time FROM z3_assign a JOIN z3_sites s ON s.id = a.site_id WHERE a.date = ? AND a.user_id = ? AND a.absent = 0`).bind(today, uid).first(), st = a && startOf(a.time), n = klNow(now);
    if (st != null && a && n.getUTCHours() * 60 + n.getUTCMinutes() >= st - 90) day = today;
  }
  return { now, day, running, rows: rows.filter(r => r.date === day), missed: rows.filter(r => r.date < day).slice(-1).find(r => !r.t_out && now - r.t_in > FORGOT) || null }; // the last time he worked, also before a day off
}

async function myDay(db, me, h) { // own wage terms and what today is worth so far (the same sum as the payroll page)
  const rb = await rulebook(db, me.id), r = rb.on(me, null, h.day);
  const from = h.day.slice(0, 7) + '-01', [sh, ad] = await db.batch([db.prepare(`SELECT date, t_in, t_out FROM z3_shift WHERE user_id = ? AND date BETWEEN ? AND ?`).bind(me.id, from, h.day), db.prepare(`SELECT date, d, ot FROM z3_adjust WHERE user_id = ? AND date BETWEEN ? AND ?`).bind(me.id, from, h.day)]);
  // counted through the month like the payroll page: the odd sen falls on the same day there and here
  const raw = {}, fix = new Map(ad.results.map(x => [x.date, x])), parts = new Map(), ots = new Map(); let earned = 0; for (const x of sh.results) (raw[x.date] = raw[x.date] || []).push(x);
  for (const d of [...new Set([...Object.keys(raw), ...fix.keys()])].sort()) { const q = rb.on(me, null, d), x = fix.get(d) || dayOf(raw[d], q, h.now); earned = cents(line(parts, q.rate, x.d) + line(ots, q.ot, x.ot)); if (d !== h.day) earned = 0 }
  return { rate: r.rate, ot: r.ot, hours: r.hours, fixed: fix.has(h.day), earned, month: h.day.slice(0, 7) === klDate(h.now).slice(0, 7) ? Object.keys(raw).length : 0 }; // "this month" = the month of today, also while a night shift of the last one is still running
}
/* ---------- read: everything the signed-in person may see for one date ---------- */
async function state(db, me, date) {
  const today = klDate(), tomorrow = addDays(today, 1);
  const staff = me.role === 'boss' || me.role === 'manager';
  const [teams, sites, assign] = await Promise.all([
    db.prepare(`SELECT * FROM z3_teams ORDER BY created`).all(),
    db.prepare(`SELECT * FROM z3_sites WHERE active = 1 ORDER BY created`).all(),
    // the crew sees its own site only, so only that is read; HR needs none of it
    staff ? db.prepare(`SELECT * FROM z3_assign WHERE date = ?`).bind(date).all() : me.role !== 'worker' ? { results: [] }
      : db.prepare(`SELECT * FROM z3_assign WHERE date = ?1 AND site_id = (SELECT site_id FROM z3_assign WHERE date = ?1 AND user_id = ?2)`).bind(date, me.id).all(),
  ]);
  let assignRows = assign.results;
  let users, gaps = [], avail = [], live;
  if (staff) {
    users = (await db.prepare(`SELECT ${UCOLS} FROM z3_users WHERE active = 1 ORDER BY created`).all()).results;
    gaps = (await db.prepare(`SELECT * FROM z3_gaps WHERE date = ? ORDER BY created`).bind(date).all()).results;
    avail = (await db.prepare(`SELECT user_id, yes FROM z3_avail WHERE date = ?`).bind(date).all()).results;
    if (date <= today) { // who really turned up that day
      const now = Date.now();
      live = (await db.prepare(`SELECT h.id, h.user_id, h.t_in, h.t_out, h.site_id, COALESCE(s.code, h.place, '') AS code FROM z3_shift h LEFT JOIN z3_sites s ON s.id = h.site_id WHERE h.date = ? ORDER BY h.t_in`).bind(date).all()).results
        .map(x => ({ user: x.user_id, in: x.t_in, out: x.t_out, site: x.site_id, code: x.code, miss: !x.t_out && now - x.t_in > FORGOT }));
    }
  } else {
    const mine = assignRows.find(a => a.user_id === me.id);
    assignRows = mine ? assignRows.filter(a => a.site_id === mine.site_id) : [];
    const ids = [...new Set([me.id, ...assignRows.map(a => a.user_id)])];
    users = (await db.prepare(`SELECT ${UCOLS} FROM z3_users WHERE id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids)).all()).results;
    avail = (await db.prepare(`SELECT user_id, yes FROM z3_avail WHERE date = ? AND user_id = ?`).bind(date, me.id).all()).results;
  }
  const tAvail = await db.prepare(`SELECT yes FROM z3_avail WHERE date = ? AND user_id = ?`).bind(tomorrow, me.id).first();
  const sh = me.role === 'worker' ? await myShifts(db, me.id) : null;
  const siteToday = me.role === 'worker' ? await db.prepare(`SELECT site_id FROM z3_assign WHERE date = ? AND user_id = ? AND absent = 0`).bind(today, me.id).first() : null;
  const read = await db.prepare(`SELECT ts FROM z3_reads WHERE user_id = ?`).bind(me.id).first();
  const notifs = (await db.prepare(`SELECT * FROM (SELECT * FROM z3_notifs WHERE user_id = ?1 AND id NOT IN (SELECT notif_id FROM z3_hide WHERE user_id = ?1) ORDER BY created DESC LIMIT 60) UNION ALL SELECT * FROM (SELECT * FROM z3_notifs WHERE role = ?2 AND user_id IS NULL AND id NOT IN (SELECT notif_id FROM z3_hide WHERE user_id = ?1) ORDER BY created DESC LIMIT 60) ORDER BY created DESC LIMIT 60`).bind(me.id, me.role).all()).results
    .map(n => ({ id: n.id, kind: n.kind, data: JSON.parse(n.data || '{}'), siteId: n.site_id, workerId: n.worker_id, created: n.created, time: klTime(n.created), read: !!(read && n.created <= read.ts) }));
  return {
    ver: BUILD, today, date,
    me: pubUser(me, me),
    teams: teams.results.map(t => ({ id: t.id, name: t.name, dot: t.dot, code: me.role === 'boss' ? t.code : undefined })),
    sites: sites.results.map(s => ({ id: s.id, code: s.code, name: s.name, time: s.time, req: s.req, note: s.note, loc: locOf(s), lead: staff ? s.lead || null : undefined })),
    users: users.map(u => pubUser(u, me)),
    assign: assignRows.map(a => ({ user: a.user_id, site: a.site_id, confirmed: !!a.confirmed, absent: !!a.absent })),
    gaps: gaps.map(g => ({ id: g.id, site: g.site_id, prevName: g.prev_name, reason: g.reason, time: g.time })),
    avail: avail.map(a => ({ user: a.user_id, yes: !!a.yes })),
    availTomorrow: tAvail ? !!tAvail.yes : null,
    shifts: sh ? sh.rows.map(r => ({ id: r.id, in: r.t_in, out: r.t_out, site: r.site_id, code: r.code, extra: !!r.extra, miss: !r.t_out && sh.now - r.t_in > FORGOT })) : [],
    shiftDay: sh ? sh.day : null, // the day the clock-ins below belong to: yesterday while a night shift goes on
    siteToday: siteToday ? siteToday.site_id : null,
    live,
    mine: sh ? await myDay(db, me, sh) : undefined,
    notifs,
    reviews: me.role === 'boss' ? await reviews(db, users) : undefined,
    // people who left (boss only). days = worked days that would be lost if the account is deleted for good
    inactive: me.role === 'boss' ? (await db.prepare(`SELECT u.id, u.acc, u.name, u.role, u.team_id, EXISTS (SELECT 1 FROM z3_paid p WHERE p.user_id = u.id) AS paid, (SELECT COUNT(*) FROM (SELECT date FROM z3_shift WHERE user_id = u.id UNION SELECT date FROM z3_adjust WHERE user_id = u.id AND (d > 0 OR ot > 0)) q WHERE NOT EXISTS (SELECT 1 FROM z3_paid p WHERE p.user_id = u.id AND p.month = substr(q.date, 1, 7))) AS days, ${workRev('u.id')} AS rev FROM z3_users u WHERE u.active = 0 ORDER BY u.created DESC`).all()).results.map(u => ({ id: u.id, acc: u.acc, name: u.name, role: u.role, teamId: u.team_id, hasPaid: !!u.paid, days: u.days, rev: u.rev })) : undefined,
  };
}

// where everyone worked in the last 30 days, so the smart plan can send people back to the site they know
async function habits(db, date) {
  const rows = (await db.prepare(`SELECT user_id, site_id, COUNT(*) AS n, MAX(date) AS last FROM z3_assign WHERE date >= ? AND date < ? AND absent = 0 GROUP BY user_id, site_id`).bind(addDays(date, -30), date).all()).results;
  return { date, rows: rows.map(r => [r.user_id, r.site_id, r.n, r.last]) };
}

/* ---------- write actions, each checks who may do it ---------- */
async function act(db, me, b) {
  const staff = me.role === 'boss' || me.role === 'manager';
  const boss = me.role === 'boss';
  const today = klDate();
  if (b.date != null && !isDay(b.date)) return bad('value'); // never guess the day
  const date = b.date || today, tell = date >= today; // nobody is told about a correction of a past day
  const user = async id => id ? db.prepare(`SELECT ${UCOLS} FROM z3_users WHERE id = ? AND active = 1`).bind(String(id)).first() : null;
  const site = async id => id ? db.prepare(`SELECT * FROM z3_sites WHERE id = ? AND active = 1`).bind(String(id)).first() : null;
  // Everything that belongs to one decision is written in ONE batch: the plan, the open places it closes and the messages about it.
  // `run` marks the rows this request really wrote, so the next statements of the batch work on exactly those.
  const run = uid('x'), NID = `'n_' || lower(hex(randomblob(10)))`, INTO = `INSERT INTO z3_notifs (id, role, user_id, kind, data, site_id, worker_id, created)`;
  const closeGaps = () => db.prepare(`DELETE FROM z3_gaps WHERE id IN (SELECT id FROM (SELECT id, site_id, ROW_NUMBER() OVER (PARTITION BY site_id ORDER BY created, id) AS n FROM z3_gaps WHERE date = ?1) g WHERE g.n <= (SELECT COUNT(*) FROM z3_assign a WHERE a.date = ?1 AND a.site_id = g.site_id AND a.run = ?2)) RETURNING id`).bind(date, run); // each newcomer closes one
  const tellPlaced = () => db.prepare(`${INTO} SELECT ${NID}, NULL, a.user_id, 'assigned', json_object('code', s.code, 'name', s.name, 'time', s.time, 'date', a.date), s.id, NULL, ${NEWER('?3')} FROM z3_assign a JOIN z3_sites s ON s.id = a.site_id WHERE a.date = ?1 AND a.run = ?2`).bind(date, run, Date.now());
  const crew = u => `EXISTS (SELECT 1 FROM z3_users WHERE id = ${u} AND active = 1 AND role = 'worker')`; // still one of the crew at the moment of writing
  const short = (d, sid) => `((SELECT req FROM z3_sites WHERE id = ${sid}) - (SELECT COUNT(*) FROM z3_assign WHERE date = ${d} AND site_id = ${sid} AND absent = 0))`; // how many are missing there
  // open places nobody needs any more go, the oldest first (as in closeGaps): what is left names the person who fell out last
  const trimGaps = (sid, days) => `DELETE FROM z3_gaps WHERE id IN (SELECT x.id FROM (SELECT g.id, g.date, ROW_NUMBER() OVER (PARTITION BY g.date ORDER BY g.created DESC, g.id DESC) AS n FROM z3_gaps g WHERE g.site_id = ${sid} AND ${days}) x WHERE x.n > ${short('x.date', sid)})`;
  // whoever is already sent to a site hears when its time or note changes; goes into the batch BEFORE the change, the old value still stands there. list = [{ id, t, n, c }], null = not changed
  const siteNews = list => [['time', 't', 'was'], ['note', 'n', null]].map(([f, k, was]) => db.prepare(`${INTO} SELECT ${NID}, NULL, u, '${f}', json_object('code', c, '${f}', v${was ? `, 'was', o` : ''}), sid, NULL, ${NEWER('?3')} FROM (SELECT DISTINCT a.user_id AS u, s.id AS sid, COALESCE(json_extract(e.value, '$.c'), s.code) AS c, s.${f} AS o, json_extract(e.value, '$.${k}') AS v FROM json_each(?1) e JOIN z3_sites s ON s.id = json_extract(e.value, '$.id') JOIN z3_assign a ON a.site_id = s.id WHERE a.date >= ?2 AND a.absent = 0 AND json_extract(e.value, '$.${k}') IS NOT NULL AND json_extract(e.value, '$.${k}') IS NOT s.${f} AND a.run IS NOT ?4)`).bind(JSON.stringify(list), today, Date.now(), run));
  // the PM (or boss) who leads a site; tells that person when somebody else decided it
  const setLead = async (s, id) => {
    const w = id ? await user(id) : null; if (id && !(w && (w.role === 'manager' || w.role === 'boss'))) return false;
    if ((s.lead || null) === (w ? w.id : null)) return true;
    await db.prepare(`UPDATE z3_sites SET lead = ? WHERE id = ?`).bind(w ? w.id : null, s.id).run();
    if (w && w.id !== me.id) await notify(db, { user: w.id, kind: 'lead', data: { code: s.code, by: me.name }, site: s.id });
    return true;
  };
  // "I cannot come" on a day he is already planned for, and "I can come after all": the bosses hear both, once
  // the plan and his answer for that day are written together, so they can never say two different things; keep = his answer counts also without a job
  const says = async (d, yes, sid = null, keep = false) => {
    const at = `(SELECT site_id FROM z3_assign WHERE date = ?1 AND user_id = ?2 AND run = ?3)`;
    const [up] = await db.batch([
      db.prepare(`UPDATE z3_assign SET absent = ?1, confirmed = 0, run = ?5 WHERE date = ?2 AND user_id = ?3 AND absent != ?1 AND (?4 IS NULL OR site_id = ?4) RETURNING site_id`).bind(yes ? 0 : 1, d, me.id, sid, run),
      db.prepare(`INSERT INTO z3_avail (date, user_id, yes) SELECT ?1, ?2, ?3 WHERE ?4 = 1 OR EXISTS (SELECT 1 FROM z3_assign WHERE date = ?1 AND user_id = ?2 AND site_id = ?5 AND absent = 1 - ?3) ON CONFLICT (date, user_id) DO UPDATE SET yes = excluded.yes`).bind(d, me.id, yes ? 1 : 0, keep ? 1 : 0, sid),
      db.prepare(`${INTO} SELECT ${NID}, r.value, NULL, ?3, json_object('code', COALESCE(s.code, ''), 'name', ?4, 'date', a.date), a.site_id, a.user_id, ${NEWER('?5')} FROM z3_assign a LEFT JOIN z3_sites s ON s.id = a.site_id JOIN json_each('["manager","boss"]') r WHERE a.date = ?1 AND a.user_id = ?2 AND a.run = ?6`).bind(d, me.id, yes ? 'back' : 'absent', me.name, Date.now(), run),
      // he is back: open places nobody needs any more are closed
      ...(yes ? [db.prepare(trimGaps(at, 'g.date = ?1')).bind(d, me.id, run)] : [])]);
    return up.results.length > 0;
  };
  switch (b.type) {
    case 'assign': case 'move': {
      if (!staff) return bad('forbidden', 403);
      const w = await user(b.user), s = await site(b.to || b.site);
      if (!w || !s || w.role !== 'worker') return bad('notfound', 404);
      const was = await db.prepare(`SELECT site_id, absent FROM z3_assign WHERE date = ? AND user_id = ?`).bind(date, w.id).first();
      if (was && was.site_id === s.id && !was.absent) return json({ ok: true, same: true }); // already there: the confirmation stays
      // rest = did the screen show that he cannot come? If he said so (or took it back) since then, the boss has to look again
      const off = was ? !!was.absent : !!(await db.prepare(`SELECT 1 FROM z3_avail WHERE date = ? AND user_id = ? AND yes = 0`).bind(date, w.id).first());
      if (b.rest != null && !!b.rest !== off) return bad('stale', 409);
      // somebody else moved this person in the meantime
      if (b.type === 'move' ? b.from && (!was || was.site_id !== String(b.from)) : was && was.site_id !== s.id && !was.absent) return bad('stale', 409);
      // gap = the button of an open place: only while somebody is still missing there
      // written only if it still is what was read above: of two people at the same moment the second one is told
      const [put, gap] = await db.batch([was ? db.prepare(`UPDATE z3_assign SET site_id = ?1, confirmed = 0, absent = 0, run = ?6 WHERE date = ?2 AND user_id = ?3 AND site_id = ?4 AND absent = ?5 AND EXISTS (SELECT 1 FROM z3_sites WHERE id = ?1 AND active = 1) AND ${crew('?3')} AND (?7 = 0 OR ${short('?2', '?1')} > 0) RETURNING user_id`).bind(s.id, date, w.id, was.site_id, was.absent, run, b.gap ? 1 : 0)
        : db.prepare(`INSERT INTO z3_assign (date, user_id, site_id, confirmed, absent, run) SELECT ?1, ?2, id, 0, 0, ?5 FROM z3_sites WHERE id = ?3 AND active = 1 AND (?4 = 1 OR NOT EXISTS (SELECT 1 FROM z3_avail WHERE date = ?1 AND user_id = ?2 AND yes = 0)) AND ${crew('?2')} AND (?6 = 0 OR ${short('?1', '?3')} > 0) ON CONFLICT (date, user_id) DO NOTHING RETURNING user_id`).bind(date, w.id, s.id, off ? 1 : 0, run, b.gap ? 1 : 0),
        closeGaps(), ...(tell ? [tellPlaced()] : [])]);
      return put.results.length ? json({ ok: true, filled: gap.results.length > 0 }) : bad('stale', 409);
    }
    case 'fill': { // the smart plan, after the boss or manager looked it over: only people who are still free are placed
      if (!staff) return bad('forbidden', 403);
      if (date < today) return bad('value');
      const want = (Array.isArray(b.pairs) ? b.pairs.slice(0, 300) : []).filter(Boolean).map(x => ({ u: String(x.user || ''), s: String(x.site || '') }));
      const sites = new Map((await db.prepare(`SELECT * FROM z3_sites WHERE active = 1`).all()).results.map(x => [x.id, x]));
      const free = new Set((await db.prepare(`SELECT id FROM z3_users WHERE active = 1 AND role = 'worker' AND id NOT IN (SELECT user_id FROM z3_assign WHERE date = ?) AND id NOT IN (SELECT user_id FROM z3_avail WHERE date = ? AND yes = 0)`).bind(date, date).all()).results.map(r => r.id));
      const rows = []; for (const x of want) if (sites.has(x.s) && free.delete(x.u)) rows.push(x);
      if (!rows.length) return json({ ok: true, count: 0 });
      // whoever was placed by somebody else a moment ago is left alone, and only those really placed are told
      // a site gets no more than are missing at this moment: somebody may have sent people there since the plan was drawn
      const [put] = await db.batch([db.prepare(`INSERT INTO z3_assign (date, user_id, site_id, confirmed, absent, run) SELECT ?1, y.u, y.s, 0, 0, ?3 FROM (SELECT x.u, x.s, ROW_NUMBER() OVER (PARTITION BY x.s ORDER BY x.k) AS n FROM (SELECT key AS k, json_extract(value,'$.u') AS u, json_extract(value,'$.s') AS s FROM json_each(?2)) x WHERE EXISTS (SELECT 1 FROM z3_sites WHERE id = x.s AND active = 1) AND ${crew('x.u')} AND x.u NOT IN (SELECT user_id FROM z3_avail WHERE date = ?1 AND yes = 0) AND x.u NOT IN (SELECT user_id FROM z3_assign WHERE date = ?1)) y WHERE y.n <= ${short('?1', 'y.s')} ON CONFLICT (date, user_id) DO NOTHING RETURNING user_id`).bind(date, JSON.stringify(rows), run),
        closeGaps(), tellPlaced()]);
      return json({ ok: true, count: put.results.length });
    }
    case 'unassign': {
      if (!staff) return bad('forbidden', 403);
      const w = await user(b.user), s = await site(b.site);
      if (!w || !s) return bad('notfound', 404);
      const reason = REASONS.includes(b.reason) ? b.reason : 'reassign';
      const was = await db.prepare(`SELECT site_id, absent FROM z3_assign WHERE date = ? AND user_id = ?`).bind(date, w.id).first();
      if (!was || was.site_id !== s.id) return bad('stale', 409); // taken off or moved already, e.g. by a second tap
      // all in one go, and only while this person is still there: a second tap or a second boss changes nothing any more
      const here = `EXISTS (SELECT 1 FROM z3_assign WHERE date = ? AND user_id = ? AND site_id = ?)`, k = [date, w.id, s.id];
      const gid = uid('g'), say = tell ? [
        db.prepare(`${INTO} SELECT ${NID}, 'boss', NULL, 'gap', ?2, ?3, NULL, ${NEWER('?4')} WHERE EXISTS (SELECT 1 FROM z3_gaps WHERE id = ?1)`).bind(gid, JSON.stringify({ code: s.code, prev: w.name, who: w.id, reason, date }), s.id, Date.now()),
        db.prepare(`${INTO} SELECT ${NID}, NULL, user_id, 'off', ?4, site_id, NULL, ${NEWER('?5')} FROM z3_assign WHERE date = ?1 AND user_id = ?2 AND site_id = ?3 AND absent = 0`).bind(...k, JSON.stringify({ code: s.code, date }), Date.now())] : []; // or he would still go there
      const done = await db.batch([
        // one too many was taken off: nobody is missing
        db.prepare(`INSERT INTO z3_gaps (id, date, site_id, prev_name, prev_id, reason, time, created) SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ${here} AND (SELECT COUNT(*) FROM z3_assign WHERE date = ? AND site_id = ? AND absent = 0 AND user_id != ?) < (SELECT req FROM z3_sites WHERE id = ?) `).bind(gid, date, s.id, w.name, w.id, reason, klTime(), Date.now(), ...k, date, s.id, w.id, s.id),
        reason === 'reassign' // back to the pool; what the person said about this day stays
          ? db.prepare(`INSERT INTO z3_avail (date, user_id, yes) SELECT ?, ?, 1 WHERE ${here} ON CONFLICT (date, user_id) DO NOTHING`).bind(date, w.id, ...k)
          : db.prepare(`INSERT INTO z3_avail (date, user_id, yes) SELECT ?, ?, 0 WHERE ${here} ON CONFLICT (date, user_id) DO UPDATE SET yes = 0`).bind(date, w.id, ...k),
        ...say, db.prepare(`DELETE FROM z3_assign WHERE date = ? AND user_id = ? AND site_id = ? RETURNING user_id`).bind(...k),
      ]);
      return done[done.length - 1].results.length ? json({ ok: true }) : bad('stale', 409);
    }
    case 'addSite': {
      if (!staff) return bad('forbidden', 403);
      const code = str(b.code, 40); if (!code) return bad('code');
      const id = uid('s');
      let l = locFields(b.loc); if (!l || !locOf(l)) l = (await oldLoc(db, code)) || { lat: null, lng: null, place: null, link: null };
      await db.prepare(`INSERT INTO z3_sites (id, code, name, time, req, note, active, created, lat, lng, place, link) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`)
        .bind(id, code, str(b.name, 80) || code, str(b.time, 40), Math.max(1, Math.min(200, parseInt(b.req, 10) || 1)), str(b.note, 300), Date.now(), l.lat, l.lng, l.place, l.link).run();
      if (me.role === 'manager') await setLead({ id, code }, me.id); // a PM leads the sites he adds
      return json({ ok: true, id });
    }
    case 'editSite': {
      if (!staff) return bad('forbidden', 403);
      const s = await site(b.site); if (!s) return bad('notfound', 404);
      const has = v => v != null ? 1 : 0, code = b.code != null ? str(b.code, 40) || null : null, req = b.req != null ? parseInt(b.req, 10) || null : null;
      if (b.lead !== undefined && !(await setLead({ ...s, code: code || s.code }, b.lead ? String(b.lead) : null))) return bad('value');
      // only what was changed on the form is written; what stood there is read in the same moment, somebody else may be editing the same site
      const [, , now] = await db.batch([...siteNews([{ id: s.id, c: code, t: has(b.time) ? str(b.time, 40) : null, n: has(b.note) ? str(b.note, 300) : null }]),
        db.prepare(`UPDATE z3_sites SET code = COALESCE(?1, code), name = COALESCE(?2, name), time = COALESCE(?3, time), req = COALESCE(?4, req), note = COALESCE(?5, note) WHERE id = ?6 RETURNING code, time, note`)
          .bind(code, has(b.name) ? str(b.name, 80) : null, has(b.time) ? str(b.time, 40) : null, req == null ? null : Math.max(1, Math.min(200, req)), has(b.note) ? str(b.note, 300) : null, s.id), ...(req == null ? [] : [db.prepare(trimGaps('?1', 'g.date >= ?2')).bind(s.id, today)])]);
      const f = now.results[0]; if (!f) return bad('notfound', 404);
      const l = locFields(b.loc), was = locOf(s), key = x => x ? [x.lat, x.lng, x.lat == null ? x.link || x.place : ''].join() : '';
      if (l) {
        await db.prepare(`UPDATE z3_sites SET lat = ?, lng = ?, place = ?, link = ? WHERE id = ?`).bind(l.lat, l.lng, l.place, l.link, s.id).run();
        if (was && locOf(l) && key(locOf(l)) !== key(was)) { // people already sent there must hear about it
          const ws = (await db.prepare(`SELECT DISTINCT user_id FROM z3_assign WHERE date >= ? AND site_id = ? AND absent = 0`).bind(today, s.id).all()).results;
          await notifyMany(db, ws.map(r => ({ user: r.user_id, kind: 'moved', data: { code: f.code, place: l.place || '' }, site: s.id })));
        }
      }
      return json({ ok: true });
    }
    case 'removeSite': {
      if (!boss) return bad('forbidden', 403);
      const s = await site(b.site); if (!s) return bad('notfound', 404);
      await db.batch([ // every day somebody was planned there is told, once: a second boss finds the site gone already
        db.prepare(`${INTO} SELECT ${NID}, NULL, a.user_id, 'off', json_object('code', s.code, 'date', a.date), s.id, NULL, ${NEWER('?3')} FROM z3_assign a JOIN z3_sites s ON s.id = a.site_id AND s.active = 1 WHERE a.site_id = ?1 AND a.date >= ?2 AND a.absent = 0 ORDER BY a.date DESC`).bind(s.id, today, Date.now()),
        db.prepare(`UPDATE z3_sites SET active = 0 WHERE id = ? AND active = 1`).bind(s.id), db.prepare(`DELETE FROM z3_assign WHERE site_id = ? AND date >= ?`).bind(s.id, today), db.prepare(`DELETE FROM z3_gaps WHERE site_id = ? AND date >= ?`).bind(s.id, today)]);
      return json({ ok: true });
    }
    case 'roster': { // a pasted WhatsApp roster: many people to many sites at once
      if (!staff) return bad('forbidden', 403);
      const groups = Array.isArray(b.groups) ? b.groups.slice(0, 300) : [];
      const all = (await db.prepare(`SELECT id FROM z3_users WHERE active = 1 AND role = 'worker'`).all()).results.map(r => r.id);
      const sites = new Map((await db.prepare(`SELECT * FROM z3_sites WHERE active = 1`).all()).results.map(x => [x.id, x]));
      const byCode = new Map([...sites.values()].reverse().map(x => [String(x.code).toLowerCase(), x])); // somebody else may have added the site a moment ago
      const was = b.was && typeof b.was === 'object' ? b.was : null; // who stood where when the boss looked at the text; whoever was moved since then stays there and is named
      const now = new Map((await db.prepare(`SELECT user_id, site_id, absent, confirmed FROM z3_assign WHERE date = ?`).bind(date).all()).results.map(r => [r.user_id, r]));
      // an old text must not send people who said they cannot come; the boss is told who, and can still place them by hand
      const no = new Set(tell ? (await db.prepare(`SELECT user_id FROM z3_avail WHERE date = ? AND yes = 0`).bind(date).all()).results.map(r => r.user_id) : []), away = [];
      if (tell) for (const r of now.values()) r.absent ? no.add(r.user_id) : no.delete(r.user_id); // placed by hand after saying no: the boss has decided
      const codes = groups.filter(g => g && !sites.has(String(g.site || ''))).map(g => str(g.code, 40).toLowerCase()).filter(Boolean), locs = new Map();
      if (codes.length) for (const r of (await db.prepare(`SELECT code, lat, lng, place, link FROM z3_sites WHERE LOWER(code) IN (SELECT value FROM json_each(?)) AND (lat IS NOT NULL OR link IS NOT NULL OR place IS NOT NULL) ORDER BY active, created`).bind(JSON.stringify(codes)).all()).results) locs.set(r.code.toLowerCase(), r);
      // everything is prepared first and then written in one go: all of it or nothing, with few queries even for a long roster
      const known = new Set(all), rows = [], seen = new Set(), fresh = [], edits = new Map(), made = new Map(), kept = [];
      for (const g of groups) {
        if (!g) continue;
        const code = str(g.code, 40), k = code.toLowerCase(); let s = sites.get(String(g.site || '')) || sites.get((byCode.get(k) || {}).id) || made.get(k);
        const users = (Array.isArray(g.users) ? g.users : []).map(String).filter(u => known.has(u) && !seen.has(u));
        if (!s) {
          if (!code) continue;
          const l = locs.get(k) || {};
          s = { id: uid('s'), code, name: str(g.name, 80) || code, time: str(g.time, 40), note: str(g.note, 300), req: Math.max(1, Math.min(200, users.length + (parseInt(g.missing, 10) || 0))), created: Date.now() + fresh.length, lat: l.lat ?? null, lng: l.lng ?? null, place: l.place || null, link: l.link || null, lead: me.role === 'manager' ? me.id : null };
          fresh.push(s); made.set(k, s);
        } else if ((str(g.time, 40) && str(g.time, 40) !== s.time) || (str(g.note, 300) && str(g.note, 300) !== s.note)) {
          s = { ...s, time: str(g.time, 40) || s.time, note: str(g.note, 300) || s.note };
          if (sites.has(s.id)) { edits.set(s.id, { id: s.id, code: s.code, t: str(g.time, 40) || (edits.get(s.id) || {}).t || null, n: str(g.note, 300) || (edits.get(s.id) || {}).n || null }); sites.set(s.id, s) } else { Object.assign(fresh.find(x => x.id === s.id), s); made.set(k, s) }
        }
        users.forEach(u => seen.add(u));
        for (const u of users) { const w = now.get(u); if (no.has(u)) { away.push(u); continue } if (w && w.site_id === s.id && !w.absent) { kept.push({ u, s: s.id, c: s.code }); continue } rows.push({ u, s: s.id, c: s.code, p: was ? String(Object.hasOwn(was, u) ? was[u] : '') : w ? w.site_id + ' ' + w.absent + ' ' + w.confirmed : '' }) } // already there: the confirmation stays
      }
      const J = f => `json_extract(value,'$.${f}')`, todo = [];
      if (fresh.length) todo.push(db.prepare(`INSERT INTO z3_sites (id, code, name, time, req, note, active, created, lat, lng, place, link, lead) SELECT ${J('id')}, ${J('code')}, ${J('name')}, ${J('time')}, ${J('req')}, ${J('note')}, 1, ${J('created')}, ${J('lat')}, ${J('lng')}, ${J('place')}, ${J('link')}, ${J('lead')} FROM json_each(?) WHERE NOT EXISTS (SELECT 1 FROM z3_sites x WHERE x.active = 1 AND x.code = ${J('code')} COLLATE NOCASE)`).bind(JSON.stringify(fresh))); // pasted by two people at once: one site
      // p = where he was when the text was matched: whoever was moved, confirmed or fell out since then stays as he is
      if (rows.length) todo.push(db.prepare(`INSERT INTO z3_assign (date, user_id, site_id, confirmed, absent, run) SELECT ?, ${J('u')}, COALESCE((SELECT id FROM z3_sites WHERE id = ${J('s')} AND active = 1), (SELECT id FROM z3_sites WHERE active = 1 AND code = ${J('c')} COLLATE NOCASE ORDER BY created LIMIT 1)) AS sid, 0, 0, ? FROM json_each(?) WHERE sid IS NOT NULL AND ${crew(J('u'))} AND COALESCE((SELECT q.site_id || ' ' || q.absent || ' ' || q.confirmed FROM z3_assign q WHERE q.date = ? AND q.user_id = ${J('u')}), '') = ${J('p')} AND (${tell ? 0 : 1} OR NOT EXISTS (SELECT 1 FROM z3_avail v WHERE v.date = ? AND v.user_id = ${J('u')} AND v.yes = 0) OR EXISTS (SELECT 1 FROM z3_assign o WHERE o.date = ? AND o.user_id = ${J('u')} AND o.absent = 0)) ON CONFLICT (date, user_id) DO UPDATE SET site_id = excluded.site_id, confirmed = 0, absent = 0, run = excluded.run WHERE ${tell ? 'site_id != excluded.site_id AND absent = 0' : 'site_id != excluded.site_id OR absent = 1'}`).bind(date, run, JSON.stringify(rows), date, date, date));
      const ed = [...edits.values()], pick = (f, k) => `${f} = COALESCE((SELECT ${J(k)} FROM json_each(?1) WHERE ${J('id')} = z3_sites.id), ${f})`;
      if (ed.length) todo.push(...siteNews(ed), db.prepare(`UPDATE z3_sites SET ${pick('time', 't')}, ${pick('note', 'n')} WHERE id IN (SELECT ${J('id')} FROM json_each(?1))`).bind(JSON.stringify(ed))); // only what the text says
      if (rows.length) todo.push(closeGaps(), ...(tell ? [tellPlaced()] : []));
      // the answer is what stands there at the end of this very write, also for those who were on the site before
      todo.push(db.prepare(`SELECT a.user_id, a.site_id, a.absent, s.code FROM z3_assign a JOIN z3_sites s ON s.id = a.site_id WHERE a.date = ?`).bind(date), db.prepare(`SELECT user_id FROM z3_avail WHERE date = ? AND yes = 0`).bind(date));
      const done = await db.batch(todo), is = new Map(done[done.length - 2].results.map(r => [r.user_id, r])), out = new Set(done[done.length - 1].results.map(r => r.user_id)), late = []; let count = 0;
      for (const x of [...kept, ...rows]) { const w = is.get(x.u); if (w && !w.absent && (w.site_id === x.s || w.code.toLowerCase() === x.c.toLowerCase())) count++; else if (w ? w.absent : out.has(x.u)) away.push(x.u); else late.push(x.u) }
      return json({ ok: true, count, away, late });
    }
    case 'adjust': { // boss or HR corrects one day: man-days (0, 0.5, 1 ...) and overtime hours
      if (!seesPay(me)) return bad('forbidden', 403);
      if (!boss && String(b.user) === me.id) return bad('ownpay', 403);
      const w = await db.prepare(`SELECT id FROM z3_users WHERE id = ?`).bind(String(b.user)).first();
      if (!w || !isDay(b.day) || b.day > today) return bad('notfound', 404);
      const at = b.at == null ? null : Number(b.at); if (at != null && !isFinite(at)) return bad('value'); // the correction the window was opened with (0 = none): somebody else may have been faster
      const cur = await db.prepare(`SELECT COALESCE(ts, 1) AS ts FROM z3_adjust WHERE date = ? AND user_id = ?`).bind(b.day, w.id).first(); if (at != null && (cur ? cur.ts : 0) !== at) return bad('stale', 409);
      if (b.clear) { const gone = await db.prepare(`DELETE FROM z3_adjust WHERE date = ?1 AND user_id = ?2 AND (?3 IS NULL OR COALESCE(ts, 1) = ?3) RETURNING user_id`).bind(b.day, w.id, at).first(); return gone || !cur ? json({ ok: true }) : bad('stale', 409) }
      const d = Number(b.d), hrs = Number(b.ot || 0), ot = Math.round(hrs * 100) / 100; // two decimals, the same as on the screen
      if (![0, 0.5, 1, 1.5, 2].includes(d) || !(hrs >= 0 && hrs <= 24)) return bad('value');
      const v = [b.day, w.id, d, ot, me.id, Date.now()]; // at = 0: only as a new correction; at = a time: only over that very correction, also when it was cleared since then
      const saved = await (at ? db.prepare(`UPDATE z3_adjust SET d = ?3, ot = ?4, by_id = ?5, ts = MAX(?6, COALESCE(ts, 0) + 1) WHERE date = ?1 AND user_id = ?2 AND COALESCE(ts, 1) = ?7 RETURNING user_id`).bind(...v, at)
        : db.prepare(`INSERT INTO z3_adjust (date, user_id, d, ot, by_id, ts) SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE EXISTS (SELECT 1 FROM z3_users WHERE id = ?2) ON CONFLICT (date, user_id) DO ${at === 0 ? 'NOTHING' : 'UPDATE SET d = excluded.d, ot = excluded.ot, by_id = excluded.by_id, ts = MAX(excluded.ts, COALESCE(ts, 0) + 1)'} RETURNING user_id`).bind(...v)).first();
      return saved ? json({ ok: true }) : bad('stale', 409);
    }
    case 'setPay': { // new pay from a chosen day; `then` = what it changes to by itself later
      if (!boss) return bad('forbidden', 403);
      const scope = ['all', 'team', 'user'].includes(b.scope) ? b.scope : null, target = scope === 'all' ? '*' : String(b.id || '');
      if (!scope) return bad('value');
      if (scope === 'user' && !(await db.prepare(`SELECT 1 FROM z3_users WHERE id = ?`).bind(target).first())) return bad('notfound', 404);
      if (scope === 'team' && !(await db.prepare(`SELECT 1 FROM z3_teams WHERE id = ?`).bind(target).first())) return bad('notfound', 404);
      const max = { rate: 100000, ot: 10000, hours: 24, half: 24 }, steps = [];
      for (const x of [b, b.then].filter(Boolean)) {
        if (!isDay(x.start)) return bad('value');
        const v = {};
        for (const f of FIELDS) {
          if (x[f] == null || x[f] === '') { v[f] = null; continue }
          const n = Number(x[f]); if (!(n >= (f === 'hours' ? 1 : 0) && n <= max[f])) return bad('value');
          v[f] = Math.round(n * 100) / 100;
        }
        if (FIELDS.some(f => v[f] != null)) steps.push({ start: x.start, ...v });
      }
      if (!steps.length || (b.then && steps.length === 2 && steps[1].start <= steps[0].start)) return bad('value');
      await db.batch(steps.map(x => db.prepare(`INSERT INTO z3_pay (id, scope, target, start, rate, ot, hours, half, by_id, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (scope, target, start) DO UPDATE SET rate = COALESCE(excluded.rate, rate), ot = COALESCE(excluded.ot, ot), hours = COALESCE(excluded.hours, hours), half = COALESCE(excluded.half, half), by_id = excluded.by_id, created = excluded.created`)
        .bind(uid('r'), scope, target, x.start, x.rate, x.ot, x.hours, x.half, me.id, Date.now())));
      return json({ ok: true });
    }
    case 'delPay': {
      if (!boss) return bad('forbidden', 403);
      await db.prepare(`DELETE FROM z3_pay WHERE id = ?`).bind(String(b.id || '')).run();
      return json({ ok: true });
    }
    case 'followTeam': { // from today this person is paid by the team's rules again; earlier days stay as they were
      if (!boss) return bad('forbidden', 403);
      const w = await user(b.id); if (!w) return bad('notfound', 404);
      // a first wage that starts only now or later also pays the days before it. Those days keep their figure; so do the days before them that were
      // filled in backwards from a wage of the (old) team, or the new line would fill them in too. Days with a wage of their own time stay as they are
      const rb = await rulebook(db, w.id), own = d => rb.list('user', w.id).reduce((v, r) => r.start <= d && r.rate != null ? r.rate : v, -1) !== -1, keep = [];
      const seg = [...new Set([EPOCH, ...rb.moves.map(r => r.start), ...rb.rules.map(r => r.start)])].filter(d => d < today).sort().map(d => { const x = rb.on(w, null, d); return { d, own: own(d), back: !!x.back, mine: x.src.rate === 'user', rate: x.rate } });
      const end = seg.reduce((n, x, i) => x.back && x.mine ? i : n, -1); let last = null;
      if (end >= 0) for (const [i, x] of seg.entries()) { if (x.own) { last = 'own'; continue } const v = x.back && i <= end ? x.rate : -1; if (v !== last && !(v === -1 && last == null)) keep.push({ start: x.d, rate: v }); last = v }
      await db.batch([...keep.map(k => db.prepare(`INSERT INTO z3_pay (id, scope, target, start, rate, by_id, created) VALUES (?, 'user', ?, ?, ?, ?, ?) ON CONFLICT (scope, target, start) DO UPDATE SET rate = excluded.rate`).bind(uid('r'), w.id, k.start, k.rate, me.id, Date.now())),
        db.prepare(`DELETE FROM z3_pay WHERE scope = 'user' AND target = ? AND start >= ?`).bind(w.id, today),
        db.prepare(`INSERT INTO z3_pay (id, scope, target, start, rate, ot, hours, half, by_id, created) VALUES (?, 'user', ?, ?, -1, -1, -1, -1, ?, ?)`).bind(uid('r'), w.id, today, me.id, Date.now())]);
      return json({ ok: true });
    }
    case 'review': { // "not now": quiet until the next milestone
      if (!boss) return bad('forbidden', 403);
      const w = await user(b.user); if (!w) return bad('notfound', 404);
      await db.prepare(`INSERT INTO z3_review (user_id, day) VALUES (?, ?) ON CONFLICT (user_id) DO UPDATE SET day = excluded.day`).bind(w.id, today).run();
      return json({ ok: true });
    }
    case 'pay': { // mark a month as paid: the amount is fixed, later changes show up as a difference
      if (!seesPay(me)) return bad('forbidden', 403);
      if (!boss && String(b.user) === me.id) return bad('ownpay', 403);
      const m = String(b.month || ''); if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) return bad('value');
      if (b.undo) {
        const seen = b.seen == null ? null : Number(b.seen), pat = b.at == null ? null : Number(b.at); if ((seen != null && !isFinite(seen)) || (pat != null && !isFinite(pat))) return bad('value'); // only what this person saw: a payment marked by somebody else a moment ago stays
        // a payment that was topped up goes back one step: amount, day and person of that step; only the first one disappears. The page does not decide which
        const cur = await db.prepare(`SELECT * FROM z3_paid WHERE user_id = ? AND month = ?`).bind(String(b.user), m).first();
        if (!cur) return json({ ok: true });
        if (seen != null && Math.abs(cur.amount - seen) >= 0.005 || pat != null && cur.ts !== pat) return bad('stale', 409);
        const hist = cur.hist ? JSON.parse(cur.hist) : cur.prev != null ? [[cur.prev, null, null]] : [], back = hist.pop();
        if (!back && b.back) return bad('stale', 409);
        const key = [String(b.user), m, cur.ts], gone = await (back ? db.prepare(`UPDATE z3_paid SET amount = ?4, day = ?5, by_id = ?6, prev = ?7, hist = ?8, ts = MAX(?9, ts + 1) WHERE user_id = ?1 AND month = ?2 AND ts = ?3 RETURNING ts`).bind(...key, back[0], back[1] || cur.day || cur.ts, back[2] || cur.by_id, hist.length ? hist[hist.length - 1][0] : null, hist.length ? JSON.stringify(hist) : null, Date.now())
          : db.prepare(`DELETE FROM z3_paid WHERE user_id = ?1 AND month = ?2 AND ts = ?3 RETURNING ts`).bind(...key)).first();
        if (!gone) return bad('stale', 409);
        return json({ ok: true });
      }
      const row = (await month(db, me, m)).rows.find(r => r.id === b.user);
      if (!row || !(row.pay > 0)) return bad('notfound', 404);
      if (row.noWage) return bad('nowage', 409); // a month is not settled while worked days have no wage
      if (b.amount != null && !(Math.abs(Number(b.amount) - row.pay) <= 0.009)) return bad('changed', 409); // the screen was out of date
      const get = () => db.prepare(`SELECT * FROM z3_paid WHERE user_id = ? AND month = ?`).bind(row.id, m).first(), old = await get(), ts = Math.max(Date.now(), old ? old.ts + 1 : 0), eq = p => Math.abs(p.amount - row.pay) < 0.005;
      const there = p => p && eq(p) ? json({ ok: true, same: true, amount: row.pay, at: p.ts, on: klDate(p.day || p.ts) }) : bad('stale', 409); // marked by somebody else: the same amount stays with nothing to undo here, another amount has to be looked at first
      if (old && eq(old) || b.paid != null && Number(b.paid) !== (old ? old.ts : 0)) return there(old); // paid = the payment that was on the screen (0 = none)
      const put = await (old ? db.prepare(`UPDATE z3_paid SET prev = amount, hist = ?, day = ?, amount = ?, by_id = ?, ts = ? WHERE user_id = ? AND month = ? AND ts = ? RETURNING ts`).bind(JSON.stringify([...(old.hist ? JSON.parse(old.hist) : old.prev != null ? [[old.prev, null, null]] : []), [old.amount, old.day || old.ts, old.by_id]]), ts, row.pay, me.id, ts, row.id, m, old.ts)
        : db.prepare(`INSERT INTO z3_paid (user_id, month, amount, by_id, ts) SELECT ?1, ?2, ?3, ?4, ?5 WHERE EXISTS (SELECT 1 FROM z3_users WHERE id = ?1) ON CONFLICT (user_id, month) DO NOTHING RETURNING ts`).bind(row.id, m, row.pay, me.id, ts)).first();
      if (!put) return there(await get());
      const now = (await month(db, me, m)).rows.find(r => r.id === row.id); // a day was corrected in the same second: this is not the amount any more
      if (!now || now.noWage || Math.abs(now.pay - row.pay) > 0.004) {
        await (old ? db.prepare(`UPDATE z3_paid SET amount = ?, prev = ?, hist = ?, day = ?, by_id = ?, ts = ? WHERE user_id = ? AND month = ? AND ts = ?`).bind(old.amount, old.prev ?? null, old.hist ?? null, old.day ?? null, old.by_id, old.ts, row.id, m, ts) : db.prepare(`DELETE FROM z3_paid WHERE user_id = ? AND month = ? AND ts = ?`).bind(row.id, m, ts)).run();
        return bad('changed', 409);
      }
      return json({ ok: true, amount: row.pay, at: ts, on: klDate(ts) });
    }
    case 'newTeam': {
      if (!boss) return bad('forbidden', 403);
      const name = str(b.name, 60), code = str(b.code, 16).toUpperCase();
      if (!name || !/^[A-Z0-9]{3,16}$/.test(code)) return bad('team');
      if (await db.prepare(`SELECT 1 FROM z3_teams WHERE code = ?`).bind(code).first()) return bad('codetaken');
      const n = (await db.prepare(`SELECT COUNT(*) AS n FROM z3_teams`).first()).n;
      const put = await db.prepare(`INSERT INTO z3_teams (id, name, code, dot, created) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING id`).bind(uid('t'), name, code, DOTS[n % DOTS.length], Date.now()).first();
      return put ? json({ ok: true }) : bad('codetaken');
    }
    case 'editTeam': {
      if (!boss) return bad('forbidden', 403);
      const t = await db.prepare(`SELECT * FROM z3_teams WHERE id = ?`).bind(String(b.team)).first(); if (!t) return bad('notfound', 404);
      const name = str(b.name, 60) || t.name, code = (str(b.code, 16) || t.code).toUpperCase();
      if (!/^[A-Z0-9]{3,16}$/.test(code)) return bad('team');
      if (code !== t.code && await db.prepare(`SELECT 1 FROM z3_teams WHERE code = ?`).bind(code).first()) return bad('codetaken');
      return (await db.prepare(`UPDATE OR IGNORE z3_teams SET name = ?, code = ? WHERE id = ? RETURNING id`).bind(name, code, t.id).first()) ? json({ ok: true }) : bad('codetaken');
    }
    case 'deleteTeam': {
      if (!boss) return bad('forbidden', 403);
      const tm = await db.prepare(`SELECT id FROM z3_teams WHERE id = ?`).bind(String(b.team || '')).first(); if (!tm) return bad('notfound', 404);
      const n = (await db.prepare(`SELECT COUNT(*) AS n FROM z3_users WHERE active = 1 AND team_id = ?`).bind(tm.id).first()).n;
      if (n > 0 && !b.detach) return json({ error: 'teamhasusers', count: n }, 409);
      // the team's wage rules (z3_pay) stay: past days are still paid by them. Everybody gets the move noted, also people who left, otherwise their old days would lose the team's wage
      // the team ends with this day: what was worked today is still paid by the team's wage (owner's money rule: work that is done keeps its wage)
      // same = exactly the people the boss was shown; somebody who joined in the last second is not thrown out unseen
      const crewOf = `(SELECT COALESCE(GROUP_CONCAT(id, ' '), '') FROM (SELECT id FROM z3_users WHERE active = 1 AND team_id = ?2 ORDER BY id))`, seen = Array.isArray(b.seen) ? b.seen.slice(0, 2000).map(String).sort().join(' ') : null;
      const want = !b.detach ? '' : seen != null ? seen : (await db.prepare(`SELECT ${crewOf} AS w, ?1 AS x`).bind('', tm.id).first()).w, same = `${crewOf} = ?3`, end = addDays(today, 1);
      const done = await db.batch([
        db.prepare(`INSERT INTO z3_member (user_id, start, team_id) SELECT id, ?1, team_id FROM z3_users u WHERE team_id = ?2 AND ${same} AND NOT EXISTS (SELECT 1 FROM z3_member m WHERE m.user_id = u.id)`).bind(EPOCH, tm.id, want),
        db.prepare(`INSERT INTO z3_member (user_id, start, team_id) SELECT id, ?1, NULL FROM z3_users WHERE team_id = ?2 AND ${same} ON CONFLICT (user_id, start) DO UPDATE SET team_id = NULL`).bind(end, tm.id, want),
        db.prepare(`UPDATE z3_users SET team_id = NULL WHERE team_id = ?2 AND ${same.replace('?3', '?1')}`).bind(want, tm.id),
        db.prepare(`DELETE FROM z3_teams WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM z3_users WHERE team_id = ?1) RETURNING id`).bind(tm.id)]);
      if (!done[3].results.length) return b.detach ? bad('stale', 409) : json({ error: 'teamhasusers' }, 409);
      return json({ ok: true });
    }
    case 'editUser': {
      if (!boss) return bad('forbidden', 403);
      const w = await user(b.id); if (!w) return bad('notfound', 404);
      const role = ROLES.includes(b.role) ? b.role : w.role;
      if (w.id === me.id && role !== 'boss') return bad('self');
      const team = b.team === '' ? null : (b.team != null ? String(b.team) : w.team_id);
      if (team && team !== w.team_id && !(await db.prepare(`SELECT 1 FROM z3_teams WHERE id = ?`).bind(team).first())) return bad('value');
      const alive = `(?3 IS NULL OR EXISTS (SELECT 1 FROM z3_teams WHERE id = ?3))`; // the team may be deleted in this very second, or the person (found by Gemini)
      const here = `EXISTS (SELECT 1 FROM z3_users WHERE id = ?1)`;
      const other = (team || null) !== (w.team_id || null), todo = []; // all of it or nothing: the team shown and the team that pays must never differ
      if (other) todo.push(
        db.prepare(`INSERT INTO z3_member (user_id, start, team_id) SELECT ?1, ?2, team_id FROM z3_users WHERE id = ?1 AND ${alive} AND NOT EXISTS (SELECT 1 FROM z3_member WHERE user_id = ?1)`).bind(w.id, EPOCH, team),
        db.prepare(`DELETE FROM z3_member WHERE user_id = ?1 AND start > ?2 AND ${here} AND ${alive}`).bind(w.id, today, team), // his old team was deleted today and would have ended tomorrow
        db.prepare(`INSERT INTO z3_member (user_id, start, team_id) SELECT ?1, ?2, ?3 WHERE ${here} AND ${alive} ON CONFLICT (user_id, start) DO UPDATE SET team_id = excluded.team_id`).bind(w.id, today, team));
      todo.push(db.prepare(`UPDATE z3_users SET role = ?1, team_id = CASE WHEN ?2 = 1 THEN ?3 ELSE team_id END, skill = ?4, name = ?5, phone = ?6, is_new = 0 WHERE id = ?7 AND (?2 = 0 OR ${alive}) RETURNING id`)
        .bind(role, other ? 1 : 0, team, b.skill != null ? str(b.skill, 40) : w.skill, str(b.name, 60) || w.name, b.phone != null ? str(b.phone, 30) : w.phone, w.id));
      if (w.role === 'worker' && role !== 'worker') todo.push(db.prepare(`DELETE FROM z3_assign WHERE user_id = ?1 AND date > ?2 AND EXISTS (SELECT 1 FROM z3_users WHERE id = ?1 AND role != 'worker')`).bind(w.id, today)); // no longer sent to sites
      if (role !== 'boss' && role !== 'manager' && role !== w.role) todo.push(db.prepare(`UPDATE z3_sites SET lead = NULL WHERE lead = ?1 AND EXISTS (SELECT 1 FROM z3_users WHERE id = ?1 AND role = ?2)`).bind(w.id, role));
      const main = other ? 3 : 0, out = await db.batch(todo);
      return out[main].results.length ? json({ ok: true }) : bad('stale', 409);
    }
    case 'deactivate': {
      if (!boss) return bad('forbidden', 403);
      const w = await user(b.id); if (!w || w.id === me.id) return bad('notfound', 404);
      await db.batch([db.prepare(`UPDATE z3_users SET active = 0 WHERE id = ?`).bind(w.id), db.prepare(`UPDATE z3_shift SET t_out = ? WHERE user_id = ? AND t_out IS NULL AND t_in > ?`).bind(Date.now(), w.id, Date.now() - FORGOT), /* he can no longer clock out himself */ db.prepare(`DELETE FROM z3_creds WHERE user_id = ?`).bind(w.id), db.prepare(`DELETE FROM z3_sessions WHERE user_id = ?`).bind(w.id), db.prepare(`DELETE FROM z3_assign WHERE user_id = ? AND date >= ?`).bind(w.id, today), db.prepare(`UPDATE z3_sites SET lead = NULL WHERE lead = ?`).bind(w.id)]);
      return json({ ok: true });
    }
    case 'purgeUser': { // a test account goes for good, with everything it left behind; never one with a marked payment
      if (!boss) return bad('forbidden', 403);
      const w = await db.prepare(`SELECT id, acc, name, role, active FROM z3_users WHERE id = ?`).bind(String(b.id || '')).first(); if (!w) return bad('notfound', 404);
      if (w.id === me.id || w.role === 'boss') return bad('self', 403);
      if (w.active) return bad('mustdeactivate', 409);
      // one batch: the person goes only if nothing was paid, the rest only if the person is really gone
      const gonePerson = `NOT EXISTS (SELECT 1 FROM z3_users WHERE id = ?1)`, rev = b.rev ? String(b.rev) : null, alone = `NOT EXISTS (SELECT 1 FROM z3_users WHERE name = ?2)`, named = `kind = 'gap' AND (json_extract(data, '$.who') = ?1 OR json_extract(data, '$.who') IS NULL AND json_extract(data, '$.prev') = ?2 AND ${alone})`, own = (tb, col = 'user_id', x = '') => db.prepare(`DELETE FROM ${tb} WHERE ${col} = ?1 ${x} AND NOT EXISTS (SELECT 1 FROM z3_users WHERE id = ?1)`).bind(w.id);
      const [gone] = await db.batch([db.prepare(`DELETE FROM z3_users WHERE id = ?1 AND active = 0 AND NOT EXISTS (SELECT 1 FROM z3_paid WHERE user_id = ?1) AND (?2 IS NULL OR ${workRev('?1')} = ?2) RETURNING id`).bind(w.id, rev),
        db.prepare(`DELETE FROM z3_hide WHERE notif_id IN (SELECT id FROM z3_notifs WHERE worker_id = ?1 OR user_id = ?1 OR ${named}) AND ${gonePerson}`).bind(w.id, w.name),
        db.prepare(`DELETE FROM z3_notifs WHERE ${named} AND ${gonePerson}`).bind(w.id, w.name),
        // an open place stays open, only the name goes (older ones have no id: by name, when nobody else has it)
        db.prepare(`UPDATE z3_gaps SET prev_name = '—', prev_id = NULL WHERE (prev_id = ?1 OR prev_id IS NULL AND prev_name = ?2 AND ${alone}) AND ${gonePerson}`).bind(w.id, w.name),
        ...['z3_sessions', 'z3_creds', 'z3_assign', 'z3_avail', 'z3_shift', 'z3_punch', 'z3_adjust', 'z3_member', 'z3_reads', 'z3_hide', 'z3_review', 'z3_notifs'].map(tb => own(tb)), own('z3_notifs', 'worker_id'), own('z3_pay', 'target', `AND scope = 'user'`),
        db.prepare(`UPDATE z3_sites SET lead = NULL WHERE lead = ?1 AND NOT EXISTS (SELECT 1 FROM z3_users WHERE id = ?1)`).bind(w.id),
        db.prepare(`DELETE FROM z3_fails WHERE k IN (?1, ?2) AND NOT EXISTS (SELECT 1 FROM z3_users WHERE id = ?3)`).bind('acc:' + w.acc.toLowerCase(), 'pin:' + w.id, w.id)]);
      if (!gone.results.length) return bad(await db.prepare(`SELECT 1 FROM z3_paid WHERE user_id = ?`).bind(w.id).first() ? 'haspaid' : 'stale', 409);
      return json({ ok: true });
    }
    case 'resetPin': {
      if (!boss) return bad('forbidden', 403);
      const w = await user(b.id); if (!w) return bad('notfound', 404);
      if (w.id === me.id) return bad('self', 403); // the own PIN only with the old one (changePin)
      if (!PIN_RE.test(b.pin || '')) return bad('pin'); if (weakPin(b.pin, w.phone)) return bad('weakpin');
      const f = await pinFields(b.pin);
      await db.batch([db.prepare(`UPDATE z3_users SET pin_hash = ?, pin_salt = ? WHERE id = ?`).bind(f.pin_hash, f.pin_salt, w.id), db.prepare(`DELETE FROM z3_creds WHERE user_id = ?`).bind(w.id), db.prepare(`DELETE FROM z3_sessions WHERE user_id = ? AND token != ?`).bind(w.id, me.tok), db.prepare(`DELETE FROM z3_fails WHERE k = ?`).bind('acc:' + w.acc.toLowerCase())]); // a new PIN also ends the 10-minute lock
      return json({ ok: true });
    }
    case 'changePin': {
      if (!PIN_RE.test(b.pin || '')) return bad('pin'); if (weakPin(b.pin, me.phone)) return bad('weakpin');
      if (!(await mayTry(db, 'pin:' + me.id))) return bad('locked', 429); // nobody may guess the old PIN on a phone left open
      if (!same(await pbkdf2(String(b.old || ''), me.pin_salt), me.pin_hash)) return bad('oldpin', 403);
      await forgive(db, 'pin:' + me.id);
      const f = await pinFields(b.pin);
      await db.batch([db.prepare(`UPDATE z3_users SET pin_hash = ?, pin_salt = ? WHERE id = ?`).bind(f.pin_hash, f.pin_salt, me.id), db.prepare(`DELETE FROM z3_sessions WHERE user_id = ? AND token != ?`).bind(me.id, me.tok),
        db.prepare(`UPDATE z3_sessions SET pin_ts = ? WHERE token = ?`).bind(Date.now(), me.tok)]);
      const gone = (await db.prepare(`DELETE FROM z3_creds WHERE user_id = ? RETURNING id`).bind(me.id).all()).results.length; // fingerprints too: a new PIN locks everybody else out
      return json({ ok: true, quick: gone });
    }
    case 'avatar': {
      const w = await user(b.id); if (!w) return bad('notfound', 404);
      if (!(boss || w.id === me.id || (me.role === 'manager' && w.role === 'worker'))) return bad('forbidden', 403);
      if (b.clear) { return (await db.prepare(`UPDATE z3_users SET avatar = NULL, avatar_v = avatar_v + 1 WHERE id = ?1 AND (?2 IS NULL OR avatar_v = ?2) RETURNING id`).bind(w.id, b.v == null ? null : Number(b.v)).first()) ? json({ ok: true, cleared: true }) : bad('stale', 409) } // v = the photo that was on the screen
      const data = String(b.data || '');
      if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(data) || data.length > 200000) return bad('image');
      await db.prepare(`UPDATE z3_users SET avatar = ?, avatar_v = avatar_v + 1 WHERE id = ?`).bind(data, w.id).run();
      return json({ ok: true });
    }
    case 'avail': {
      if (me.role !== 'worker') return bad('forbidden', 403);
      const d = b.date || addDays(today, 1);
      if (d < today || b.next && d !== addDays(today, 1)) return bad('stale', 409); // next = the "tomorrow?" window: midnight has passed since it was opened, he is asked again for the right day
      await says(d, !!b.yes, null, true); // already sent somewhere that day: the plan must show it
      return json({ ok: true });
    }
    case 'confirm': case 'absent': {
      if (me.role !== 'worker') return bad('forbidden', 403);
      const a = date < today ? null : await db.prepare(`SELECT * FROM z3_assign WHERE date = ? AND user_id = ?`).bind(date, me.id).first();
      if (!a) return bad('stale', 409);
      const abs = b.type === 'absent';
      if (abs && a.absent) return json({ ok: true }); // told once is enough
      // he answers for the site he sees; if he was moved a second ago he must look again
      if (b.site && String(b.site) !== a.site_id) return bad('stale', 409);
      if (abs) {
        if (!(await says(date, false, a.site_id))) {
          const n = await db.prepare(`SELECT site_id, absent FROM z3_assign WHERE date = ? AND user_id = ?`).bind(date, me.id).first();
          return n && n.absent && n.site_id === a.site_id ? json({ ok: true }) : bad('stale', 409); // sent twice at the same moment: told once is enough
        }
      } else {
        if (a.absent) await says(date, true, a.site_id);
        const [ok] = await db.batch([db.prepare(`UPDATE z3_assign SET confirmed = 1 WHERE date = ? AND user_id = ? AND site_id = ? AND absent = 0 RETURNING user_id`).bind(date, me.id, a.site_id),
          db.prepare(`INSERT INTO z3_avail (date, user_id, yes) SELECT date, user_id, 1 FROM z3_assign WHERE date = ? AND user_id = ? AND site_id = ? AND absent = 0 ON CONFLICT (date, user_id) DO UPDATE SET yes = 1`).bind(date, me.id, a.site_id)]); // placed by hand after saying no: he comes, so he is not "off" any more
        if (!ok.results.length) return bad('stale', 409);
      }
      return json({ ok: true });
    }
    case 'punch': { // op 'in' any number of times a day, op 'out' closes the running one; no approval needed
      if (me.role !== 'worker') return bad('forbidden', 403);
      const h = await myShifts(db, me.id), now = h.now;
      if (b.op === 'out') {
        if (!h.running) return bad('noshift', 409);
        if (b.shift && b.shift !== h.running.id) return bad('stale', 409); // an old screen: that shift is over, another one is running
        if (!(await db.prepare(`UPDATE z3_shift SET t_out = ? WHERE id = ? AND t_out IS NULL RETURNING id`).bind(now, h.running.id).first())) return bad('noshift', 409);
        return json({ ok: true, time: klTime(now) });
      }
      if (b.op !== 'in') return bad('value');
      const last = h.rows.filter(r => r.t_out).pop(), typed = str(str(b.place, 200).replace(/[<>"`\u0000-\u001f]/g, ' ').replace(/\s+/g, ' '), 60); // typed by the crew, read by the boss: plain words only
      if (b.place != null && !b.site && !typed) return bad('value'); // nothing left of what was typed: ask again, do not take the last site quietly
      // running already: a second tap for the same place is fine, but never say "clocked in" for a place that is not the one noted
      const there = q => (b.site ? q.site_id === String(b.site) : typed ? !q.site_id && q.place === typed : b.plan == null || (q.site_id || q.place || '') === String(b.plan)) ? json({ ok: true, time: klTime(q.t_in), already: true }) : bad('stale', 409);
      if (h.running) return there(h.running);
      // plan = the site the big button showed ('' = none). Sent somewhere else since then, or worked already today: he looks again first
      const plan = b.plan == null || b.site || typed ? null : String(b.plan), sent = `COALESCE((SELECT site_id FROM z3_assign WHERE date = ? AND user_id = ? AND absent = 0), '')`;
      if (plan != null && last) return bad('stale', 409);
      let s = await site(b.site || plan); if ((b.site || plan) && !s) return bad('stale', 409); // the chosen site was removed a moment ago: choose again, do not take another one quietly
      let place = s ? '' : typed;
      if (!s && !place && last) { s = await site(last.site_id); place = s ? '' : last.place || '' }
      // with a plan nothing is guessed: noted is what the button showed, and the insert below checks that it is still so
      if (!s && !place && plan == null) { const a = await db.prepare(`SELECT site_id FROM z3_assign WHERE date = ? AND user_id = ? AND absent = 0`).bind(h.day, me.id).first(); if (a) s = await site(a.site_id) } // the plan of the day this clock-in belongs to
      // back on the same site within 2 hours = carried on after a break; anything else = extra call-out
      const extra = !!last && (now - last.t_out >= 2 * 3600e3 || (s ? s.id : place) !== (last.site_id || last.place || ''));
      const put = await db.prepare(`INSERT INTO z3_shift (id, user_id, date, t_in, site_id, place, extra) SELECT ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM z3_shift WHERE user_id = ? AND date >= ? AND t_out IS NULL AND t_in > ?) AND NOT EXISTS (SELECT 1 FROM z3_shift WHERE user_id = ? AND t_out > ?) AND (? IS NULL OR EXISTS (SELECT 1 FROM z3_sites WHERE id = ? AND active = 1)) AND (? IS NULL OR ${sent} = ?) RETURNING id`) // t_out: another phone worked and stopped while this one was on its way, the hours must not count twice
        .bind(uid('h'), me.id, h.day, now, s ? s.id : null, place || null, extra ? 1 : 0, me.id, addDays(h.day, -1), now - FORGOT, me.id, now, s ? s.id : null, s ? s.id : null, plan, today, me.id, plan).first();
      if (!put) { const q = (await myShifts(db, me.id)).running; return q ? there(q) : bad('stale', 409) } // a second tap at the same moment, another phone, or the site was just removed
      if (extra) for (const role of ['manager', 'boss']) await notify(db, { role, kind: 'extra', data: { name: me.name, code: s ? s.code : place, time: klTime(now), date: h.day }, site: s ? s.id : null, worker: me.id });
      if (h.missed && !h.rows.length) for (const role of ['boss', 'hr']) await notify(db, { role, kind: 'missed', data: { name: me.name, date: h.missed.date }, worker: me.id });
      return json({ ok: true, time: klTime(now), extra });
    }
    case 'hideNotif': { // everyone clears only their own list; the other bosses / managers keep theirs
      const n = await db.prepare(`SELECT id FROM z3_notifs WHERE id = ? AND (user_id = ? OR (user_id IS NULL AND role = ?))`).bind(String(b.id || ''), me.id, me.role).first();
      if (!n) return bad('value');
      if (b.off) await db.prepare(`DELETE FROM z3_hide WHERE user_id = ? AND notif_id = ?`).bind(me.id, n.id).run();
      else await db.prepare(`INSERT OR IGNORE INTO z3_hide (user_id, notif_id) VALUES (?, ?)`).bind(me.id, n.id).run();
      return json({ ok: true });
    }
    case 'readAll': {
      await db.prepare(`INSERT INTO z3_reads (user_id, ts) VALUES (?1, MIN(?2, MAX(?3, COALESCE((SELECT MAX(created) FROM z3_notifs), 0)))) ON CONFLICT (user_id) DO UPDATE SET ts = MAX(ts, excluded.ts)`).bind(me.id, Number(b.ts) > 0 ? Number(b.ts) : Date.now(), Date.now()).run(); // up to the newest one that was on the screen
      return json({ ok: true });
    }
  }
  return bad('unknown');
}

/* ---------- passkeys (fingerprint / face unlock of the phone) ---------- */
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const ub64u = s => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(s).length + 3) % 4)), c => c.charCodeAt(0));
const importKey = (alg, spki) => alg === -7
  ? crypto.subtle.importKey('spki', spki, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
  : crypto.subtle.importKey('spki', spki, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
function derToRaw(der) { // ECDSA signatures arrive DER-encoded; WebCrypto wants r||s
  let i = 2; if (der[1] & 0x80) i += der[1] & 0x7f;
  const part = () => { i++; const len = der[i++]; let v = der.slice(i, i + len); i += len; while (v.length > 32 && v[0] === 0) v = v.slice(1); const o = new Uint8Array(32); o.set(v, 32 - v.length); return o };
  const r = part(), s = part(); const out = new Uint8Array(64); out.set(r); out.set(s, 32); return out;
}
async function verifySig(alg, spki, sig, data) {
  const key = await importKey(alg, spki);
  return alg === -7 ? crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, derToRaw(sig), data) : crypto.subtle.verify({ name: 'RSASSA-PKCS1-v1_5' }, key, sig, data);
}
async function challenge(db, kind, userId) {
  const cid = rand(12), ch = b64u(crypto.getRandomValues(new Uint8Array(32)));
  await db.batch([db.prepare(`DELETE FROM z3_chal WHERE exp < ?`).bind(Date.now()), db.prepare(`INSERT INTO z3_chal (id, ch, user_id, kind, exp) VALUES (?, ?, ?, ?, ?)`).bind(cid, ch, userId, kind, Date.now() + 120e3)]);
  return { cid, challenge: ch };
}
async function takeChallenge(db, cid, kind) { const c = await db.prepare(`DELETE FROM z3_chal WHERE id = ? AND kind = ? RETURNING ch, user_id, exp`).bind(String(cid || ''), kind).first(); return c && c.exp > Date.now() ? c : null }
async function pkLogin(db, url, b, later) {
  const c = await takeChallenge(db, b.cid, 'auth'); if (!c) return bad('passkey', 401);
  const cred = await db.prepare(`SELECT c.*, u.active FROM z3_creds c JOIN z3_users u ON u.id = c.user_id WHERE c.id = ?`).bind(String(b.id || '')).first();
  if (!cred || !cred.active) return bad('nocred', 401);
  try {
    const cdj = ub64u(b.cdj), ad = ub64u(b.ad), cd = JSON.parse(new TextDecoder().decode(cdj));
    if (cd.type !== 'webauthn.get' || cd.challenge !== c.ch || cd.origin !== url.origin) return bad('passkey', 401);
    const rp = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url.hostname)));
    if (!rp.every((v, i) => v === ad[i]) || !(ad[32] & 1) || !(ad[32] & 4)) return bad('passkey', 401);
    const signed = new Uint8Array([...ad, ...new Uint8Array(await crypto.subtle.digest('SHA-256', cdj))]);
    if (!(await verifySig(cred.alg, ub64u(cred.pk), ub64u(b.sig), signed))) return bad('passkey', 401);
  } catch { return bad('passkey', 401) }
  later(tidy(db));
  return json({ ok: true }, 200, { 'set-cookie': sessionCookie(await startSession(db, cred.user_id, false), SESSION_DAYS) });
}

/* ---------- routes ---------- */
async function api(req, env, url, later) {
  const db = env.DB, p = url.pathname, post = req.method === 'POST', ip = req.headers.get('cf-connecting-ip') || '';
  if (!post && req.method !== 'GET') return bad('method', 405);
  if (post && req.headers.get('origin') && req.headers.get('origin') !== url.origin) return bad('origin', 403);

  if (p === '/api/setup' && !post) return json({ needed: !(await db.prepare(`SELECT 1 FROM z3_users LIMIT 1`).first()) });
  if (p === '/api/setup' && post) {
    const b = await body(req);
    if (await db.prepare(`SELECT 1 FROM z3_users LIMIT 1`).first()) return bad('done', 409);
    if (!(await mayTry(db, 'setup'))) return bad('locked', 429);
    if (!same(await sha256(str(b.code, 64).toUpperCase()), SETUP_HASH)) return bad('setupcode', 403);
    await forgive(db, 'setup');
    const acc = str(b.acc, 24), name = str(b.name, 60);
    if (!ACC_RE.test(acc)) return bad('acc');
    if (!name) return bad('name');
    if (!PIN_RE.test(b.pin || '')) return bad('pin'); if (weakPin(b.pin, b.phone)) return bad('weakpin');
    const id = uid('u');
    const put = await db.prepare(`INSERT INTO z3_users (id, acc, name, phone, role, team_id, skill, rate, is_new, active, pin_hash, pin_salt, created) SELECT ?, ?, ?, ?, 'boss', NULL, '', 0, 0, 1, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM z3_users) RETURNING id`)
      .bind(id, acc, name, str(b.phone, 30), ...Object.values(await pinFields(b.pin)), Date.now()).first();
    if (!put) return bad('done', 409);
    // Owner asked (2026-12-24) for a clean start: remove the tables of the older versions
    // (Claude's v1/v2 and Gemini's 2.x). Cloudflare D1 Time Travel can still restore them for 7 days.
    const old = (await db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all()).results.map(r => r.name)
      .filter(n => /^(z2_\w+|docs|meta|sessions|creds|challenges|fails)$/.test(n));
    for (const n of old) await db.prepare(`DROP TABLE IF EXISTS "${n}"`).run();
    const tok = await startSession(db, id);
    return json({ ok: true, cleared: old.length }, 200, { 'set-cookie': sessionCookie(tok, SESSION_DAYS) });
  }
  if (p === '/api/login' && post) {
    const b = await body(req), acc = str(b.acc, 24), key = 'acc:' + acc.toLowerCase();
    if (await locked(db, 'ip:' + ip, 60) || !(await mayTry(db, key))) return bad('locked', 429);
    const u = await db.prepare(`SELECT id, active, phone, pin_hash, pin_salt FROM z3_users WHERE acc = ?`).bind(acc).first();
    if (!u || !u.active || !same(await pbkdf2(String(b.pin || ''), u.pin_salt), u.pin_hash)) { await fail(db, 'ip:' + ip); return bad('wrong', 401) }
    await forgive(db, key); later(tidy(db));
    const tok = await startSession(db, u.id);
    return json({ ok: true, weak: weakPin(b.pin, u.phone) }, 200, { 'set-cookie': sessionCookie(tok, SESSION_DAYS) });
  }
  if (p === '/api/invite' && !post) {
    const code = str(url.searchParams.get('code'), 16), key = 'inv:' + ip;
    if (await locked(db, key, 40)) return bad('locked', 429); // nobody may try out codes until one fits
    const t = code ? await db.prepare(`SELECT name FROM z3_teams WHERE code = ?`).bind(code).first() : null;
    if (code && !t) await fail(db, key);
    return t ? json({ team: t.name }) : bad('invite', 404);
  }
  if (p === '/api/signup' && post) {
    const b = await body(req);
    const ipKey = 'signup:' + ip;
    if (await locked(db, ipKey, 20)) return bad('locked', 429);
    const t = await db.prepare(`SELECT * FROM z3_teams WHERE code = ?`).bind(str(b.invite, 16)).first();
    if (!t) { await fail(db, ipKey); return bad('invite') }
    const acc = str(b.acc, 24), name = str(b.name, 60), avatar = String(b.avatar || '');
    if (!ACC_RE.test(acc)) return bad('acc');
    if (!name) return bad('name');
    if (!PIN_RE.test(b.pin || '')) return bad('pin'); if (weakPin(b.pin, b.phone)) return bad('weakpin');
    if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(avatar) || avatar.length > 200000) return bad('image');
    // sent again because the first answer got lost on a weak signal: the same person simply comes in
    const taken = async () => {
      const u = await db.prepare(`SELECT id, active, created, team_id, name, phone, pin_hash, pin_salt FROM z3_users WHERE acc = ?`).bind(acc).first(), key = 'acc:' + acc.toLowerCase(); if (!u) return null;
      if (!u.active || u.team_id !== t.id || u.name !== name || (u.phone || '') !== str(b.phone, 30) || Date.now() - u.created > 15 * 60e3 || !(await mayTry(db, key)) || !same(await pbkdf2(b.pin, u.pin_salt), u.pin_hash)) return bad('acctaken', 409);
      await forgive(db, key); return json({ ok: true, team: t.name }, 200, { 'set-cookie': sessionCookie(await startSession(db, u.id), SESSION_DAYS) });
    };
    const again = await taken(); if (again) return again;
    const id = uid('u');
    const put = await db.prepare(`INSERT INTO z3_users (id, acc, name, phone, role, team_id, skill, rate, avatar, avatar_v, is_new, active, pin_hash, pin_salt, created) SELECT ?, ?, ?, ?, 'worker', ?, '', 0, ?, 1, 1, 1, ?, ?, ? WHERE EXISTS (SELECT 1 FROM z3_teams WHERE id = ?) ON CONFLICT DO NOTHING RETURNING id`) // the team may have been deleted a moment ago
      .bind(id, acc, name, str(b.phone, 30), t.id, avatar, ...Object.values(await pinFields(b.pin)), Date.now(), t.id).first();
    if (!put) return await taken() || (await db.prepare(`SELECT 1 FROM z3_teams WHERE id = ?`).bind(t.id).first() ? bad('acctaken', 409) : bad('invite'));
    await notify(db, { role: 'boss', kind: 'joined', data: { name, team: t.name }, worker: id });
    const tok = await startSession(db, id);
    return json({ ok: true, team: t.name }, 200, { 'set-cookie': sessionCookie(tok, SESSION_DAYS) });
  }

  if ((p === '/api/pk/login-options' || p === '/api/pk/login') && post) { // no PIN here, so only the number of calls is limited (a whole crew may share one address)
    if (await locked(db, 'pk:' + ip, 240)) return bad('locked', 429);
    await fail(db, 'pk:' + ip);
    return p === '/api/pk/login' ? pkLogin(db, url, await body(req), later) : json({ ...(await challenge(db, 'auth', null)), rpId: url.hostname });
  }

  const me = await whoami(req, db);
  if (!me) return bad('auth', 401);
  if (p === '/api/pk/reg-options' && post) { // a phone left open must not be enough to add a second key to the account
    if (!(me.pin_ts && Date.now() - me.pin_ts < PIN_FRESH)) {
      const pin = String((await body(req)).pin || ''); if (!pin) return bad('needpin', 403);
      if (!(await mayTry(db, 'pin:' + me.id))) return bad('locked', 429);
      if (!same(await pbkdf2(pin, me.pin_salt), me.pin_hash)) return bad('oldpin', 403);
      await db.batch([db.prepare(`DELETE FROM z3_fails WHERE k = ?`).bind('pin:' + me.id), db.prepare(`UPDATE z3_sessions SET pin_ts = ? WHERE token = ?`).bind(Date.now(), me.tok)]);
    }
    const mine = (await db.prepare(`SELECT id FROM z3_creds WHERE user_id = ?`).bind(me.id).all()).results.map(r => r.id);
    return json({ ...(await challenge(db, 'reg', me.id)), rp: { name: 'Zenyf', id: url.hostname }, user: { id: b64u(new TextEncoder().encode(me.id)), name: me.acc, displayName: me.name }, exclude: mine });
  }
  if (p === '/api/pk/register' && post) {
    const b = await body(req), c = await takeChallenge(db, b.cid, 'reg');
    if (!c || c.user_id !== me.id) return bad('passkey');
    try {
      const cd = JSON.parse(new TextDecoder().decode(ub64u(b.cdj)));
      if (cd.type !== 'webauthn.create' || cd.challenge !== c.ch || cd.origin !== url.origin || ![-7, -257].includes(Number(b.alg))) return bad('passkey');
      await importKey(Number(b.alg), ub64u(b.pk));
    } catch { return bad('passkey') }
    if (await db.prepare(`SELECT 1 FROM z3_creds WHERE id = ?`).bind(String(b.id)).first()) return bad('passkey', 409);
    if (!b.id || String(b.id).length > 1400 || String(b.pk).length > 2000) return bad('passkey');
    await db.prepare(`INSERT INTO z3_creds (id, user_id, pk, alg, label, created) VALUES (?, ?, ?, ?, ?, ?)`).bind(String(b.id), me.id, String(b.pk), Number(b.alg), str(b.label, 40), Date.now()).run();
    return json({ ok: true });
  }
  if (p === '/api/pk/list' && !post) return json({ list: (await db.prepare(`SELECT id, label, created FROM z3_creds WHERE user_id = ? ORDER BY created`).bind(me.id).all()).results });
  if (p === '/api/pk/delete' && post) { await db.prepare(`DELETE FROM z3_creds WHERE id = ? AND user_id = ?`).bind(String((await body(req)).id || ''), me.id).run(); return json({ ok: true }) }
  if (p === '/api/month' && !post) {
    if (me.role === 'manager') return bad('forbidden', 403);
    const m = url.searchParams.get('m') || '';
    return json(await month(db, me, /^\d{4}-(0[1-9]|1[0-2])$/.test(m) ? m : klDate().slice(0, 7)));
  }
  if (p === '/api/pay' && !post) {
    if (me.role !== 'boss') return bad('forbidden', 403);
    const r = await payInfo(db, url.searchParams.get('scope'), url.searchParams.get('id'));
    return r ? json(r) : bad('notfound', 404);
  }
  if (p === '/api/habits' && !post) {
    if (me.role !== 'boss' && me.role !== 'manager') return bad('forbidden', 403);
    const d = url.searchParams.get('date');
    return json(await habits(db, isDay(d) ? d : addDays(klDate(), 1)));
  }
  if (p === '/api/place' && post) {
    if (me.role !== 'boss' && me.role !== 'manager') return bad('forbidden', 403);
    const l = await readPlace((await body(req)).text);
    return !l ? bad('maplink') : l.wrong ? bad('searchlink') : json(l);
  }
  if (p === '/api/logout' && post) { await db.prepare(`DELETE FROM z3_sessions WHERE token = ?`).bind(me.tok).run(); return json({ ok: true }, 200, { 'set-cookie': sessionCookie('', 0) }) }
  if (p === '/api/state' && !post) {
    const d = url.searchParams.get('date');
    const out = await state(db, me, isDay(d) ? d : addDays(klDate(), 1)), now = Date.now();
    if (me.expires - now > (SESSION_DAYS - 7) * 86400e3) return json(out);
    await db.prepare(`UPDATE z3_sessions SET expires = ? WHERE token = ?`).bind(now + SESSION_DAYS * 86400e3, me.tok).run(); // whoever uses the app stays signed in
    return json(out, 200, { 'set-cookie': sessionCookie(me.cookie, SESSION_DAYS) });
  }
  const av = p.match(/^\/api\/avatar\/([A-Za-z0-9_]+)$/);
  if (av && !post) {
    const u = await db.prepare(`SELECT avatar FROM z3_users WHERE id = ?${me.role === 'worker' ? ' AND active = 1' : ''}`).bind(av[1]).first();
    if (!u || !u.avatar) return new Response(null, { status: 404 });
    const [, type, b64] = u.avatar.match(/^data:(image\/[a-z]+);base64,(.*)$/) || [];
    if (!b64) return new Response(null, { status: 404 });
    return new Response(Uint8Array.from(atob(b64), c => c.charCodeAt(0)), { headers: { 'content-type': type, 'cache-control': 'private, max-age=31536000, immutable' } });
  }
  if (p === '/api/act' && post) return act(db, me, await body(req));
  return bad('notfound', 404);
}

const inviteOf = url => { const c = (url.searchParams.get('invite') || '').toUpperCase(); return /^[A-Z0-9]{3,16}$/.test(c) ? c : '' };

// Only our own files may be loaded or contacted; nobody may put the app into a frame.
const CSP = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const SAFE = { 'x-content-type-options': 'nosniff', 'strict-transport-security': 'max-age=31536000', 'referrer-policy': 'same-origin', 'permissions-policy': 'camera=(), microphone=(), geolocation=(self)' };
const safe = r => { for (const k in SAFE) r.headers.set(k, SAFE[k]); return r };
const file = (b64, type, age) => new Response(Uint8Array.from(atob(b64), c => c.charCodeAt(0)), { headers: { 'content-type': type, 'cache-control': 'public, max-age=' + age } });

async function serve(req, env, ctx) {
  if (!env.DB) return new Response('Zenyf: please bind a D1 database as DB in this Worker’s settings.', { status: 500 });
  const url = new URL(req.url), p = url.pathname;
  try {
    if (p.startsWith('/api/')) {
      ready = ready || init(env.DB).catch(e => { ready = null; throw e });
      await ready;
      return await api(req, env, url, job => { const j = job.catch(e => console.error(e)); if (ctx && ctx.waitUntil) ctx.waitUntil(j) });
    }
    if (ICONS[p]) return file(ICONS[p], 'image/png', 604800);
    if (p === '/logo.png') return file(LOGO_B64, 'image/png', 86400);
    if (p === '/manifest.webmanifest') return new Response(manifest(inviteOf(url)), { headers: { 'content-type': 'application/manifest+json', 'cache-control': 'public, max-age=3600' } });
    if (p === '/sw.js') return new Response(SW, { headers: { 'content-type': 'text/javascript', 'cache-control': 'no-cache', 'service-worker-allowed': '/' } });
    const inv = inviteOf(url);
    return new Response(inv ? HTML.replace('/manifest.webmanifest', '/manifest.webmanifest?invite=' + inv) : HTML, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', 'x-frame-options': 'DENY', 'content-security-policy': CSP } });
  } catch (e) {
    console.error(e);
    return bad('server', 500);
  }
}
export default { fetch: async (req, env, ctx) => safe(await serve(req, env, ctx)) };
