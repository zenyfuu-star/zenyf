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

const MANIFEST = JSON.stringify({
  name: 'Zenyf', short_name: 'Zenyf', id: '/', start_url: '/', scope: '/', display: 'standalone', orientation: 'portrait',
  background_color: '#040711', theme_color: '#040711', description: 'Face roll-call and crew dispatch',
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
 if(r.mode==='navigate'){e.respondWith(fetch(r).then(res=>{const cp=res.clone();caches.open(C).then(c=>c.put('/',cp));return res}).catch(()=>caches.match('/').then(x=>x||new Response('Offline',{status:503}))))}
});`;

const TZ = 8; // Malaysia
const SESSION_DAYS = 30;
// Pay rules until the boss changes them in the app: RM per overtime hour, normal hours a day,
// and "less than this many hours counts as half a day" (0 = off).
const CFG = { otRate: 25, hours: 9, halfUnder: 0 };
const ROLES = ['boss', 'manager', 'worker'];
const DOTS = ['bg-blue-400', 'bg-emerald-400', 'bg-violet-400', 'bg-cyan-400', 'bg-rose-400', 'bg-amber-400', 'bg-lime-400', 'bg-fuchsia-400'];
const ACC_RE = /^[A-Za-z0-9_.\-]{2,24}$/;
const PIN_RE = /^\d{6}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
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
  `CREATE INDEX IF NOT EXISTS z3_assign_site ON z3_assign (date, site_id)`,
  `CREATE INDEX IF NOT EXISTS z3_gaps_date ON z3_gaps (date)`,
  `CREATE INDEX IF NOT EXISTS z3_notifs_created ON z3_notifs (created)`,
  `CREATE INDEX IF NOT EXISTS z3_punch_user ON z3_punch (user_id, date)`,
];
let ready = null;
async function init(db) { await db.batch(SCHEMA.map(s => db.prepare(s))) }

/* ---------- helpers ---------- */
const json = (o, status = 200, headers = {}) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
const bad = (msg, status = 400) => json({ error: msg }, status);
const hex = buf => [...new Uint8Array(buf)].map(x => x.toString(16).padStart(2, '0')).join('');
const rand = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const uid = p => p + '_' + Date.now().toString(36) + rand(3);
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
async function locked(db, k) { const f = await db.prepare(`SELECT n, ts FROM z3_fails WHERE k = ?`).bind(k).first(); return !!(f && f.n >= 8 && Date.now() - f.ts < 10 * 60e3) }
async function fail(db, k) { const t = Date.now(); await db.prepare(`INSERT INTO z3_fails (k, n, ts) VALUES (?, 1, ?) ON CONFLICT (k) DO UPDATE SET n = CASE WHEN ? - ts > 600000 THEN 1 ELSE n + 1 END, ts = ?`).bind(k, t, t, t).run() }
const UCOLS = `id, acc, name, phone, role, team_id, skill, rate, avatar IS NOT NULL AS has_av, avatar_v, is_new, active, created`; // never load everyone's photo
function cookie(req, name) { const m = (req.headers.get('cookie') || '').match(new RegExp('(?:^|; )' + name + '=([^;]+)')); return m ? m[1] : null }
const sessionCookie = (tok, days) => `zf3=${tok}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${Math.round(days * 86400)}`;
async function startSession(db, userId) {
  const tok = rand(32);
  await db.prepare(`INSERT INTO z3_sessions (token, user_id, expires) VALUES (?, ?, ?)`).bind(tok, userId, Date.now() + SESSION_DAYS * 86400e3).run();
  return tok;
}
async function whoami(req, db) {
  const tok = cookie(req, 'zf3'); if (!tok) return null;
  const u = await db.prepare(`SELECT u.* FROM z3_sessions s JOIN z3_users u ON u.id = s.user_id WHERE s.token = ? AND s.expires > ?`).bind(tok, Date.now()).first();
  if (!u || !u.active) return null;
  u.tok = tok; return u;
}
async function body(req) { try { return await req.json() } catch { return {} } }
async function notify(db, n) {
  await db.prepare(`INSERT INTO z3_notifs (id, role, user_id, kind, data, site_id, worker_id, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(uid('n'), n.role || null, n.user || null, n.kind, JSON.stringify(n.data || {}), n.site || null, n.worker || null, Date.now()).run();
}
async function notifyMany(db, list) { // one statement, so big crews stay inside D1's per-request query limit
  if (!list.length) return;
  const rows = list.map(n => ({ id: uid('n'), u: n.user, k: n.kind, d: JSON.stringify(n.data || {}), s: n.site || null }));
  for (let i = 0; i < rows.length; i += 200)
    await db.prepare(`INSERT INTO z3_notifs (id, role, user_id, kind, data, site_id, worker_id, created) SELECT json_extract(value,'$.id'), NULL, json_extract(value,'$.u'), json_extract(value,'$.k'), json_extract(value,'$.d'), json_extract(value,'$.s'), NULL, ? FROM json_each(?)`).bind(Date.now(), JSON.stringify(rows.slice(i, i + 200))).run();
}
const pubUser = (u, me) => {
  const o = { id: u.id, acc: u.acc, name: u.name, role: u.role, teamId: u.team_id, skill: u.skill || '', phone: u.phone || '', avatarV: u.has_av || u.avatar ? u.avatar_v : 0, isNew: !!u.is_new, active: !!u.active };
  if (me.role === 'boss' || me.id === u.id) o.rate = u.rate;
  return o;
};
/* ---------- attendance and pay for one month ---------- */
async function config(db) {
  const o = { ...CFG };
  for (const r of (await db.prepare(`SELECT k, v FROM z3_config`).all()).results) if (r.k in o) o[r.k] = Number(r.v);
  return o;
}
function dayOf(p, cfg) { // what a clock-in is worth before any correction
  if (!p || !p.t_in) return { d: 0, ot: 0 };
  if (!p.t_out) return { d: 1, ot: 0 };
  const h = (p.t_out - p.t_in) / 3600e3;
  return { d: cfg.halfUnder && h < cfg.halfUnder ? 0.5 : 1, ot: Math.round(Math.max(0, h - cfg.hours) * 2) / 2 };
}
async function month(db, me, m) {
  const cfg = await config(db), a = m + '-01', z = m + '-31';
  const own = me.role === 'boss' ? '' : ' AND user_id = ?', args = me.role === 'boss' ? [a, z] : [a, z, me.id];
  const q = async sql => (await db.prepare(sql).bind(...args).all()).results;
  const punches = await q(`SELECT * FROM z3_punch WHERE date BETWEEN ? AND ?${own}`);
  const adj = await q(`SELECT date, user_id, d, ot FROM z3_adjust WHERE date BETWEEN ? AND ?${own}`);
  const off = await q(`SELECT date, user_id FROM z3_avail WHERE date BETWEEN ? AND ?${own} AND yes = 0`);
  const asg = await q(`SELECT a.date, a.user_id, s.code FROM z3_assign a JOIN z3_sites s ON s.id = a.site_id WHERE a.date BETWEEN ? AND ?${own.replace('user_id', 'a.user_id')}`);
  const cells = {};
  const cell = r => { const u = cells[r.user_id] || (cells[r.user_id] = {}); const k = r.date.slice(8); return u[k] || (u[k] = {}) };
  for (const r of asg) cell(r).site = r.code;
  for (const r of off) cell(r).off = 1;
  for (const r of punches) Object.assign(cell(r), dayOf(r, cfg), { in: r.t_in, out: r.t_out });
  for (const r of adj) Object.assign(cell(r), { d: r.d, ot: r.ot, adj: 1 });
  const users = me.role === 'boss'
    ? (await db.prepare(`SELECT ${UCOLS} FROM z3_users WHERE role = 'worker' OR id IN (SELECT user_id FROM z3_punch WHERE date BETWEEN ? AND ?) ORDER BY created`).bind(a, z).all()).results
        .filter(u => u.active || Object.values(cells[u.id] || {}).some(c => c.d || c.ot))
    : [me];
  return {
    month: m, today: klDate(), cfg,
    rows: users.map(u => {
      const c = cells[u.id] || {}; let days = 0, ot = 0;
      for (const k in c) { days += c[k].d || 0; ot += c[k].ot || 0 }
      return { id: u.id, name: u.name, acc: u.acc, skill: u.skill || '', teamId: u.team_id, rate: u.rate || 0, active: !!u.active, avatarV: u.has_av || u.avatar ? u.avatar_v : 0, days, ot, pay: Math.round((days * (u.rate || 0) + ot * cfg.otRate) * 100) / 100, cells: c };
    }),
  };
}

/* ---------- read: everything the signed-in person may see for one date ---------- */
async function state(db, me, date) {
  const today = klDate(), tomorrow = addDays(today, 1);
  const staff = me.role === 'boss' || me.role === 'manager';
  const [teams, sites, assign] = await Promise.all([
    db.prepare(`SELECT * FROM z3_teams ORDER BY created`).all(),
    db.prepare(`SELECT * FROM z3_sites WHERE active = 1 ORDER BY created`).all(),
    db.prepare(`SELECT * FROM z3_assign WHERE date = ?`).bind(date).all(),
  ]);
  let assignRows = assign.results;
  let users, gaps = [], avail = [];
  if (staff) {
    users = (await db.prepare(`SELECT ${UCOLS} FROM z3_users WHERE active = 1 ORDER BY created`).all()).results;
    gaps = (await db.prepare(`SELECT * FROM z3_gaps WHERE date = ? ORDER BY created`).bind(date).all()).results;
    avail = (await db.prepare(`SELECT user_id, yes FROM z3_avail WHERE date = ?`).bind(date).all()).results;
  } else {
    const mine = assignRows.find(a => a.user_id === me.id);
    assignRows = mine ? assignRows.filter(a => a.site_id === mine.site_id) : [];
    const ids = [...new Set([me.id, ...assignRows.map(a => a.user_id)])];
    users = (await db.prepare(`SELECT ${UCOLS} FROM z3_users WHERE id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids)).all()).results;
    avail = (await db.prepare(`SELECT user_id, yes FROM z3_avail WHERE date = ? AND user_id = ?`).bind(date, me.id).all()).results;
  }
  const tAvail = await db.prepare(`SELECT yes FROM z3_avail WHERE date = ? AND user_id = ?`).bind(tomorrow, me.id).first();
  const punch = await db.prepare(`SELECT t_in, t_out FROM z3_punch WHERE date = ? AND user_id = ?`).bind(today, me.id).first();
  const read = await db.prepare(`SELECT ts FROM z3_reads WHERE user_id = ?`).bind(me.id).first();
  const notifs = (await db.prepare(`SELECT * FROM z3_notifs WHERE (user_id = ? OR (user_id IS NULL AND role = ?)) ORDER BY created DESC LIMIT 60`).bind(me.id, me.role).all()).results
    .map(n => ({ id: n.id, kind: n.kind, data: JSON.parse(n.data || '{}'), siteId: n.site_id, workerId: n.worker_id, created: n.created, time: klTime(n.created), read: !!(read && n.created <= read.ts) }));
  return {
    ver: BUILD, today, date,
    me: pubUser(me, me),
    teams: teams.results.map(t => ({ id: t.id, name: t.name, dot: t.dot, code: me.role === 'boss' ? t.code : undefined })),
    sites: sites.results.map(s => ({ id: s.id, code: s.code, name: s.name, time: s.time, req: s.req, note: s.note })),
    users: users.map(u => pubUser(u, me)),
    assign: assignRows.map(a => ({ user: a.user_id, site: a.site_id, confirmed: !!a.confirmed, absent: !!a.absent })),
    gaps: gaps.map(g => ({ id: g.id, site: g.site_id, prevName: g.prev_name, reason: g.reason, time: g.time })),
    avail: avail.map(a => ({ user: a.user_id, yes: !!a.yes })),
    availTomorrow: tAvail ? !!tAvail.yes : null,
    punch: punch ? { in: punch.t_in, out: punch.t_out } : null,
    notifs,
  };
}

/* ---------- write actions, each checks who may do it ---------- */
async function act(db, me, b) {
  const staff = me.role === 'boss' || me.role === 'manager';
  const boss = me.role === 'boss';
  const today = klDate();
  const date = DATE_RE.test(b.date || '') ? b.date : today;
  const user = async id => id ? db.prepare(`SELECT ${UCOLS} FROM z3_users WHERE id = ? AND active = 1`).bind(String(id)).first() : null;
  const site = async id => id ? db.prepare(`SELECT * FROM z3_sites WHERE id = ? AND active = 1`).bind(String(id)).first() : null;
  const siteInfo = s => ({ code: s.code, name: s.name, time: s.time, date });
  const fillGap = async sid => { const g = await db.prepare(`SELECT id FROM z3_gaps WHERE date = ? AND site_id = ? ORDER BY created LIMIT 1`).bind(date, sid).first(); if (g) await db.prepare(`DELETE FROM z3_gaps WHERE id = ?`).bind(g.id).run(); return !!g };
  switch (b.type) {
    case 'assign': case 'move': {
      if (!staff) return bad('forbidden', 403);
      const w = await user(b.user), s = await site(b.to || b.site);
      if (!w || !s || w.role !== 'worker') return bad('notfound', 404);
      await db.prepare(`INSERT INTO z3_assign (date, user_id, site_id, confirmed, absent) VALUES (?, ?, ?, 0, 0) ON CONFLICT (date, user_id) DO UPDATE SET site_id = excluded.site_id, confirmed = 0, absent = 0`).bind(date, w.id, s.id).run();
      const filled = await fillGap(s.id);
      await notify(db, { user: w.id, kind: 'assigned', data: siteInfo(s), site: s.id });
      return json({ ok: true, filled });
    }
    case 'unassign': {
      if (!staff) return bad('forbidden', 403);
      const w = await user(b.user), s = await site(b.site);
      if (!w || !s) return bad('notfound', 404);
      const reason = REASONS.includes(b.reason) ? b.reason : 'reassign';
      await db.prepare(`DELETE FROM z3_assign WHERE date = ? AND user_id = ?`).bind(date, w.id).run();
      await db.prepare(`INSERT INTO z3_gaps (id, date, site_id, prev_name, reason, time, created) VALUES (?, ?, ?, ?, ?, ?, ?)`).bind(uid('g'), date, s.id, w.name, reason, klTime(), Date.now()).run();
      await db.prepare(`INSERT INTO z3_avail (date, user_id, yes) VALUES (?, ?, ?) ON CONFLICT (date, user_id) DO UPDATE SET yes = excluded.yes`).bind(date, w.id, reason === 'reassign' ? 1 : 0).run();
      await notify(db, { role: 'boss', kind: 'gap', data: { code: s.code, prev: w.name, reason, date }, site: s.id });
      return json({ ok: true });
    }
    case 'addSite': {
      if (!staff) return bad('forbidden', 403);
      const code = str(b.code, 40); if (!code) return bad('code');
      const id = uid('s');
      await db.prepare(`INSERT INTO z3_sites (id, code, name, time, req, note, active, created) VALUES (?, ?, ?, ?, ?, ?, 1, ?)`)
        .bind(id, code, str(b.name, 80) || code, str(b.time, 40), Math.max(1, Math.min(200, parseInt(b.req, 10) || 1)), str(b.note, 300), Date.now()).run();
      return json({ ok: true, id });
    }
    case 'editSite': {
      if (!staff) return bad('forbidden', 403);
      const s = await site(b.site); if (!s) return bad('notfound', 404);
      const f = { code: b.code != null ? str(b.code, 40) || s.code : s.code, name: b.name != null ? str(b.name, 80) : s.name, time: b.time != null ? str(b.time, 40) : s.time, req: b.req != null ? Math.max(1, Math.min(200, parseInt(b.req, 10) || s.req)) : s.req, note: b.note != null ? str(b.note, 300) : s.note };
      await db.prepare(`UPDATE z3_sites SET code = ?, name = ?, time = ?, req = ?, note = ? WHERE id = ?`).bind(f.code, f.name, f.time, f.req, f.note, s.id).run();
      if (b.note != null && f.note !== s.note) {
        const ws = (await db.prepare(`SELECT user_id FROM z3_assign WHERE date >= ? AND site_id = ?`).bind(today, s.id).all()).results;
        await notifyMany(db, [...new Set(ws.map(r => r.user_id))].map(u => ({ user: u, kind: 'note', data: { code: f.code, note: f.note }, site: s.id })));
      }
      return json({ ok: true });
    }
    case 'removeSite': {
      if (!boss) return bad('forbidden', 403);
      const s = await site(b.site); if (!s) return bad('notfound', 404);
      await db.batch([db.prepare(`UPDATE z3_sites SET active = 0 WHERE id = ?`).bind(s.id), db.prepare(`DELETE FROM z3_assign WHERE site_id = ? AND date >= ?`).bind(s.id, today), db.prepare(`DELETE FROM z3_gaps WHERE site_id = ? AND date >= ?`).bind(s.id, today)]);
      return json({ ok: true });
    }
    case 'roster': { // a pasted WhatsApp roster: many people to many sites at once
      if (!staff) return bad('forbidden', 403);
      const groups = Array.isArray(b.groups) ? b.groups.slice(0, 40) : [];
      const all = (await db.prepare(`SELECT id FROM z3_users WHERE active = 1 AND role = 'worker'`).all()).results.map(r => r.id);
      const sites = new Map((await db.prepare(`SELECT * FROM z3_sites WHERE active = 1`).all()).results.map(x => [x.id, x]));
      const known = new Set(all), touched = new Set(), rows = [], notes = [], seen = new Set();
      for (const g of groups) {
        let s = sites.get(String(g.site || ''));
        const users = (Array.isArray(g.users) ? g.users : []).map(String).filter(u => known.has(u) && !seen.has(u));
        users.forEach(u => seen.add(u));
        if (!s) {
          const code = str(g.code, 40); if (!code) continue;
          s = { id: uid('s'), code, name: str(g.name, 80) || code, time: str(g.time, 40), note: str(g.note, 300) };
          await db.prepare(`INSERT INTO z3_sites (id, code, name, time, req, note, active, created) VALUES (?, ?, ?, ?, ?, ?, 1, ?)`).bind(s.id, s.code, s.name, s.time, Math.max(1, users.length + (parseInt(g.missing, 10) || 0)), s.note, Date.now() + rows.length).run();
        } else if ((str(g.time, 40) && str(g.time, 40) !== s.time) || (str(g.note, 300) && str(g.note, 300) !== s.note)) {
          s = { ...s, time: str(g.time, 40) || s.time, note: str(g.note, 300) || s.note };
          await db.prepare(`UPDATE z3_sites SET time = ?, note = ? WHERE id = ?`).bind(s.time, s.note, s.id).run();
        }
        touched.add(s.id);
        for (const u of users) { rows.push({ u, s: s.id }); notes.push({ user: u, kind: 'assigned', data: siteInfo(s), site: s.id }) }
      }
      if (rows.length) await db.prepare(`INSERT INTO z3_assign (date, user_id, site_id, confirmed, absent) SELECT ?, json_extract(value,'$.u'), json_extract(value,'$.s'), 0, 0 FROM json_each(?) WHERE true ON CONFLICT (date, user_id) DO UPDATE SET site_id = excluded.site_id, confirmed = 0, absent = 0`).bind(date, JSON.stringify(rows)).run();
      if (touched.size) await db.prepare(`DELETE FROM z3_gaps WHERE date = ? AND site_id IN (SELECT value FROM json_each(?))`).bind(date, JSON.stringify([...touched])).run();
      await notifyMany(db, notes);
      return json({ ok: true, count: rows.length });
    }
    case 'adjust': { // boss corrects one day: man-days (0, 0.5, 1 ...) and overtime hours
      if (!boss) return bad('forbidden', 403);
      const w = await db.prepare(`SELECT id FROM z3_users WHERE id = ?`).bind(String(b.user)).first();
      if (!w || !DATE_RE.test(b.day || '') || b.day > today) return bad('notfound', 404);
      if (b.clear) { await db.prepare(`DELETE FROM z3_adjust WHERE date = ? AND user_id = ?`).bind(b.day, w.id).run(); return json({ ok: true }) }
      const d = Number(b.d), ot = Number(b.ot || 0);
      if (![0, 0.5, 1, 1.5, 2].includes(d) || !(ot >= 0 && ot <= 24)) return bad('value');
      await db.prepare(`INSERT INTO z3_adjust (date, user_id, d, ot, by_id, ts) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (date, user_id) DO UPDATE SET d = excluded.d, ot = excluded.ot, by_id = excluded.by_id, ts = excluded.ts`).bind(b.day, w.id, d, ot, me.id, Date.now()).run();
      return json({ ok: true });
    }
    case 'config': {
      if (!boss) return bad('forbidden', 403);
      const v = { otRate: Number(b.otRate), hours: Number(b.hours), halfUnder: Number(b.halfUnder || 0) };
      if (!(v.otRate >= 0 && v.otRate <= 1000 && v.hours >= 1 && v.hours <= 24 && v.halfUnder >= 0 && v.halfUnder <= 24)) return bad('value');
      await db.batch(Object.entries(v).map(([k, x]) => db.prepare(`INSERT INTO z3_config (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v`).bind(k, String(x))));
      return json({ ok: true });
    }
    case 'newTeam': {
      if (!boss) return bad('forbidden', 403);
      const name = str(b.name, 60), code = str(b.code, 16).toUpperCase();
      if (!name || !/^[A-Z0-9]{3,16}$/.test(code)) return bad('team');
      if (await db.prepare(`SELECT 1 FROM z3_teams WHERE code = ?`).bind(code).first()) return bad('codetaken');
      const n = (await db.prepare(`SELECT COUNT(*) AS n FROM z3_teams`).first()).n;
      await db.prepare(`INSERT INTO z3_teams (id, name, code, dot, created) VALUES (?, ?, ?, ?, ?)`).bind(uid('t'), name, code, DOTS[n % DOTS.length], Date.now()).run();
      return json({ ok: true });
    }
    case 'editTeam': {
      if (!boss) return bad('forbidden', 403);
      const t = await db.prepare(`SELECT * FROM z3_teams WHERE id = ?`).bind(String(b.team)).first(); if (!t) return bad('notfound', 404);
      const name = str(b.name, 60) || t.name, code = (str(b.code, 16) || t.code).toUpperCase();
      if (!/^[A-Z0-9]{3,16}$/.test(code)) return bad('team');
      if (code !== t.code && await db.prepare(`SELECT 1 FROM z3_teams WHERE code = ?`).bind(code).first()) return bad('codetaken');
      await db.prepare(`UPDATE z3_teams SET name = ?, code = ? WHERE id = ?`).bind(name, code, t.id).run();
      return json({ ok: true });
    }
    case 'editUser': {
      if (!boss) return bad('forbidden', 403);
      const w = await user(b.id); if (!w) return bad('notfound', 404);
      const role = ROLES.includes(b.role) ? b.role : w.role;
      if (w.id === me.id && role !== 'boss') return bad('self');
      const team = b.team === '' ? null : (b.team != null ? String(b.team) : w.team_id);
      const rate = b.rate != null && !isNaN(Number(b.rate)) ? Math.max(0, Math.min(100000, Number(b.rate))) : w.rate;
      await db.prepare(`UPDATE z3_users SET role = ?, team_id = ?, rate = ?, skill = ?, name = ?, phone = ?, is_new = 0 WHERE id = ?`)
        .bind(role, team, rate, b.skill != null ? str(b.skill, 40) : w.skill, str(b.name, 60) || w.name, b.phone != null ? str(b.phone, 30) : w.phone, w.id).run();
      return json({ ok: true });
    }
    case 'deactivate': {
      if (!boss) return bad('forbidden', 403);
      const w = await user(b.id); if (!w || w.id === me.id) return bad('notfound', 404);
      await db.batch([db.prepare(`UPDATE z3_users SET active = 0 WHERE id = ?`).bind(w.id), db.prepare(`DELETE FROM z3_creds WHERE user_id = ?`).bind(w.id), db.prepare(`DELETE FROM z3_sessions WHERE user_id = ?`).bind(w.id), db.prepare(`DELETE FROM z3_assign WHERE user_id = ? AND date >= ?`).bind(w.id, today)]);
      return json({ ok: true });
    }
    case 'resetPin': {
      if (!boss) return bad('forbidden', 403);
      const w = await user(b.id); if (!w) return bad('notfound', 404);
      if (!PIN_RE.test(b.pin || '')) return bad('pin');
      const f = await pinFields(b.pin);
      await db.batch([db.prepare(`UPDATE z3_users SET pin_hash = ?, pin_salt = ? WHERE id = ?`).bind(f.pin_hash, f.pin_salt, w.id), db.prepare(`DELETE FROM z3_creds WHERE user_id = ?`).bind(w.id), db.prepare(`DELETE FROM z3_sessions WHERE user_id = ? AND token != ?`).bind(w.id, me.tok)]);
      return json({ ok: true });
    }
    case 'changePin': {
      if (!PIN_RE.test(b.pin || '')) return bad('pin');
      if (!same(await pbkdf2(String(b.old || ''), me.pin_salt), me.pin_hash)) return bad('oldpin', 403);
      const f = await pinFields(b.pin);
      await db.batch([db.prepare(`UPDATE z3_users SET pin_hash = ?, pin_salt = ? WHERE id = ?`).bind(f.pin_hash, f.pin_salt, me.id), db.prepare(`DELETE FROM z3_sessions WHERE user_id = ? AND token != ?`).bind(me.id, me.tok)]);
      return json({ ok: true });
    }
    case 'avatar': {
      const w = await user(b.id); if (!w) return bad('notfound', 404);
      if (!(staff || w.id === me.id)) return bad('forbidden', 403);
      const data = String(b.data || '');
      if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(data) || data.length > 200000) return bad('image');
      await db.prepare(`UPDATE z3_users SET avatar = ?, avatar_v = avatar_v + 1 WHERE id = ?`).bind(data, w.id).run();
      return json({ ok: true });
    }
    case 'avail': {
      if (me.role !== 'worker') return bad('forbidden', 403);
      const d = DATE_RE.test(b.date || '') && b.date >= today ? b.date : addDays(today, 1);
      await db.prepare(`INSERT INTO z3_avail (date, user_id, yes) VALUES (?, ?, ?) ON CONFLICT (date, user_id) DO UPDATE SET yes = excluded.yes`).bind(d, me.id, b.yes ? 1 : 0).run();
      return json({ ok: true });
    }
    case 'confirm': case 'absent': {
      if (me.role !== 'worker') return bad('forbidden', 403);
      const a = await db.prepare(`SELECT * FROM z3_assign WHERE date = ? AND user_id = ?`).bind(date, me.id).first();
      if (!a) return bad('notassigned', 404);
      const abs = b.type === 'absent';
      await db.prepare(`UPDATE z3_assign SET confirmed = ?, absent = ? WHERE date = ? AND user_id = ?`).bind(abs ? 0 : 1, abs ? 1 : 0, date, me.id).run();
      if (abs) {
        const s = await site(a.site_id);
        for (const role of ['manager', 'boss']) await notify(db, { role, kind: 'absent', data: { code: s ? s.code : '', name: me.name, date }, site: a.site_id, worker: me.id });
      }
      return json({ ok: true });
    }
    case 'punch': {
      if (me.role !== 'worker') return bad('forbidden', 403);
      const p = await db.prepare(`SELECT * FROM z3_punch WHERE date = ? AND user_id = ?`).bind(today, me.id).first();
      if (!p) await db.prepare(`INSERT INTO z3_punch (date, user_id, t_in) VALUES (?, ?, ?)`).bind(today, me.id, Date.now()).run();
      else if (!p.t_out) await db.prepare(`UPDATE z3_punch SET t_out = ? WHERE date = ? AND user_id = ?`).bind(Date.now(), today, me.id).run();
      else return bad('done');
      return json({ ok: true, time: klTime() });
    }
    case 'readAll': {
      await db.prepare(`INSERT INTO z3_reads (user_id, ts) VALUES (?, ?) ON CONFLICT (user_id) DO UPDATE SET ts = excluded.ts`).bind(me.id, Date.now()).run();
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
async function pkLogin(db, url, b) {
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
  return json({ ok: true }, 200, { 'set-cookie': sessionCookie(await startSession(db, cred.user_id), SESSION_DAYS) });
}

/* ---------- routes ---------- */
async function api(req, env, url) {
  const db = env.DB, p = url.pathname, post = req.method === 'POST';
  if (post && req.headers.get('origin') && new URL(req.headers.get('origin')).host !== url.host) return bad('origin', 403);

  if (p === '/api/setup' && !post) return json({ needed: !(await db.prepare(`SELECT 1 FROM z3_users LIMIT 1`).first()) });
  if (p === '/api/setup' && post) {
    const b = await body(req);
    if (await locked(db, 'setup')) return bad('locked', 429);
    if (await db.prepare(`SELECT 1 FROM z3_users LIMIT 1`).first()) return bad('done', 409);
    if (!same(await sha256(str(b.code, 64).toUpperCase()), SETUP_HASH)) { await fail(db, 'setup'); return bad('setupcode', 403) }
    const acc = str(b.acc, 24), name = str(b.name, 60);
    if (!ACC_RE.test(acc)) return bad('acc');
    if (!name) return bad('name');
    if (!PIN_RE.test(b.pin || '')) return bad('pin');
    const id = uid('u');
    await db.prepare(`INSERT INTO z3_users (id, acc, name, phone, role, team_id, skill, rate, is_new, active, pin_hash, pin_salt, created) VALUES (?, ?, ?, ?, 'boss', NULL, '', 0, 0, 1, ?, ?, ?)`)
      .bind(id, acc, name, str(b.phone, 30), ...Object.values(await pinFields(b.pin)), Date.now()).run();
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
    if (await locked(db, key)) return bad('locked', 429);
    const u = await db.prepare(`SELECT * FROM z3_users WHERE acc = ?`).bind(acc).first();
    if (!u || !u.active || !same(await pbkdf2(String(b.pin || ''), u.pin_salt), u.pin_hash)) { await fail(db, key); return bad('wrong', 401) }
    await db.prepare(`DELETE FROM z3_fails WHERE k = ?`).bind(key).run();
    const tok = await startSession(db, u.id);
    return json({ ok: true }, 200, { 'set-cookie': sessionCookie(tok, SESSION_DAYS) });
  }
  if (p === '/api/invite' && !post) {
    const code = str(url.searchParams.get('code'), 16);
    const t = code ? await db.prepare(`SELECT name FROM z3_teams WHERE code = ?`).bind(code).first() : null;
    return t ? json({ team: t.name }) : bad('invite', 404);
  }
  if (p === '/api/signup' && post) {
    const b = await body(req);
    const ipKey = 'signup:' + (req.headers.get('cf-connecting-ip') || '');
    if (await locked(db, ipKey)) return bad('locked', 429);
    const t = await db.prepare(`SELECT * FROM z3_teams WHERE code = ?`).bind(str(b.invite, 16)).first();
    if (!t) { await fail(db, ipKey); return bad('invite') }
    const acc = str(b.acc, 24), name = str(b.name, 60), avatar = String(b.avatar || '');
    if (!ACC_RE.test(acc)) return bad('acc');
    if (!name) return bad('name');
    if (!PIN_RE.test(b.pin || '')) return bad('pin');
    if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(avatar) || avatar.length > 200000) return bad('image');
    if (await db.prepare(`SELECT 1 FROM z3_users WHERE acc = ?`).bind(acc).first()) return bad('acctaken', 409);
    const id = uid('u');
    await db.prepare(`INSERT INTO z3_users (id, acc, name, phone, role, team_id, skill, rate, avatar, avatar_v, is_new, active, pin_hash, pin_salt, created) VALUES (?, ?, ?, ?, 'worker', ?, '', 0, ?, 1, 1, 1, ?, ?, ?)`)
      .bind(id, acc, name, str(b.phone, 30), t.id, avatar, ...Object.values(await pinFields(b.pin)), Date.now()).run();
    await notify(db, { role: 'boss', kind: 'joined', data: { name, team: t.name }, worker: id });
    const tok = await startSession(db, id);
    return json({ ok: true, team: t.name }, 200, { 'set-cookie': sessionCookie(tok, SESSION_DAYS) });
  }

  if (p === '/api/pk/login-options' && post) return json({ ...(await challenge(db, 'auth', null)), rpId: url.hostname });
  if (p === '/api/pk/login' && post) return pkLogin(db, url, await body(req));

  const me = await whoami(req, db);
  if (!me) return bad('auth', 401);
  if (p === '/api/pk/reg-options' && post) {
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
    await db.prepare(`INSERT INTO z3_creds (id, user_id, pk, alg, label, created) VALUES (?, ?, ?, ?, ?, ?)`).bind(String(b.id).slice(0, 1400), me.id, String(b.pk), Number(b.alg), str(b.label, 40), Date.now()).run();
    return json({ ok: true });
  }
  if (p === '/api/pk/list' && !post) return json({ list: (await db.prepare(`SELECT id, label, created FROM z3_creds WHERE user_id = ? ORDER BY created`).bind(me.id).all()).results });
  if (p === '/api/pk/delete' && post) { await db.prepare(`DELETE FROM z3_creds WHERE id = ? AND user_id = ?`).bind(String((await body(req)).id || ''), me.id).run(); return json({ ok: true }) }
  if (p === '/api/month' && !post) {
    if (me.role === 'manager') return bad('forbidden', 403);
    const m = url.searchParams.get('m') || '';
    return json(await month(db, me, /^\d{4}-(0[1-9]|1[0-2])$/.test(m) ? m : klDate().slice(0, 7)));
  }
  if (p === '/api/logout' && post) { await db.prepare(`DELETE FROM z3_sessions WHERE token = ?`).bind(me.tok).run(); return json({ ok: true }, 200, { 'set-cookie': sessionCookie('', 0) }) }
  if (p === '/api/state' && !post) {
    const d = url.searchParams.get('date');
    return json(await state(db, me, DATE_RE.test(d || '') ? d : addDays(klDate(), 1)));
  }
  const av = p.match(/^\/api\/avatar\/([A-Za-z0-9_]+)$/);
  if (av && !post) {
    const u = await db.prepare(`SELECT avatar FROM z3_users WHERE id = ?`).bind(av[1]).first();
    if (!u || !u.avatar) return new Response(null, { status: 404 });
    const [, type, b64] = u.avatar.match(/^data:(image\/[a-z]+);base64,(.*)$/) || [];
    if (!b64) return new Response(null, { status: 404 });
    return new Response(Uint8Array.from(atob(b64), c => c.charCodeAt(0)), { headers: { 'content-type': type, 'cache-control': 'private, max-age=604800' } });
  }
  if (p === '/api/act' && post) return act(db, me, await body(req));
  return bad('notfound', 404);
}

export default {
  async fetch(req, env) {
    if (!env.DB) return new Response('Zenyf: please bind a D1 database as DB in this Worker’s settings.', { status: 500 });
    const url = new URL(req.url);
    try {
      if (url.pathname.startsWith('/api/')) {
        ready = ready || init(env.DB).catch(e => { ready = null; throw e });
        await ready;
        return await api(req, env, url);
      }
      if (ICONS[url.pathname]) return new Response(Uint8Array.from(atob(ICONS[url.pathname]), c => c.charCodeAt(0)), { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=604800' } });
      if (url.pathname === '/manifest.webmanifest') return new Response(MANIFEST, { headers: { 'content-type': 'application/manifest+json', 'cache-control': 'public, max-age=3600' } });
      if (url.pathname === '/sw.js') return new Response(SW, { headers: { 'content-type': 'text/javascript', 'cache-control': 'no-cache', 'service-worker-allowed': '/' } });
      if (url.pathname === '/logo.png') return new Response(Uint8Array.from(atob(LOGO_B64), c => c.charCodeAt(0)), { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' } });
      return new Response(HTML, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', 'x-frame-options': 'DENY', 'referrer-policy': 'same-origin' } });
    } catch (e) {
      console.error(e);
      return bad('server', 500);
    }
  },
};
