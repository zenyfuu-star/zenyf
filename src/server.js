// Zenyf — Cloudflare Worker (server side)
// Needs one D1 database bound as DB. Tables are created automatically on first use.
// Zeni v5

const HTML = __HTML__;
const ZEN_AUDIO = __ZENAUDIO__;
const LOGO_B64 = __LOGO__;
const ICONS = __ICONS__;
const MANIFEST = JSON.stringify({
  name: 'Zenyf', short_name: 'Zenyf', id: '/', start_url: '/', scope: '/', display: 'standalone', orientation: 'portrait',
  background_color: '#05070d', theme_color: '#05070d', description: 'Crew schedule, attendance and wages',
  icons: [
    { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
});
// Service worker: lets phones install Zenyf as an app. Pages always come from the network first
// (so updates show at once); the last copy is kept only for when there is no signal.
const SW = `const C='zenyf-app';
self.addEventListener('install',e=>{self.skipWaiting();e.waitUntil(caches.open(C).then(c=>c.addAll(['/','/icon-192.png','/logo.png'])).catch(()=>{}))});
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',e=>{const r=e.request;if(r.method!=='GET')return;const u=new URL(r.url);
 if(u.origin!==location.origin||u.pathname.startsWith('/api/'))return;
 if(r.mode==='navigate'){e.respondWith(fetch(r).then(res=>{const cp=res.clone();caches.open(C).then(c=>c.put('/',cp));return res}).catch(()=>caches.match('/').then(x=>x||new Response('Offline',{status:503}))));return}
 if(u.pathname.endsWith('.png'))e.respondWith(caches.match(r).then(x=>x||fetch(r).then(res=>{const cp=res.clone();caches.open(C).then(c=>c.put(r,cp));return res})));
});`;
const SEED = __SEED__;

const COLS = ['sites', 'workers', 'staff', 'days', 'punch', 'pending'];
const GM = ['dev', 'boss'];
const SESSION_DAYS = 30;
const TZ_OFFSET_H = 8; // Malaysia

let ready = null;

async function init(db) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS docs (col TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, rev INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (col, id))`),
    db.prepare(`CREATE INDEX IF NOT EXISTS docs_rev ON docs (rev)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, uid TEXT NOT NULL, col TEXT NOT NULL, expires INTEGER NOT NULL)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS fails (name TEXT PRIMARY KEY, n INTEGER NOT NULL, ts INTEGER NOT NULL)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS creds (id TEXT PRIMARY KEY, uid TEXT NOT NULL, col TEXT NOT NULL, pk TEXT NOT NULL, alg INTEGER NOT NULL, label TEXT, created INTEGER NOT NULL)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS challenges (id TEXT PRIMARY KEY, ch TEXT NOT NULL, uid TEXT, col TEXT, kind TEXT NOT NULL, exp INTEGER NOT NULL)`),
    db.prepare(`INSERT OR IGNORE INTO meta (k, v) VALUES ('rev', 0)`),
  ]);
  const c = await db.prepare(`SELECT COUNT(*) AS n FROM docs`).first();
  if (!c.n) {
    const st = [];
    let rev = 0;
    for (const col of Object.keys(SEED)) for (const [id, data] of Object.entries(SEED[col])) {
      rev++;
      st.push(db.prepare(`INSERT OR IGNORE INTO docs (col, id, data, rev) VALUES (?, ?, ?, ?)`).bind(col, id, JSON.stringify(data), rev));
    }
    st.push(db.prepare(`UPDATE meta SET v = ? WHERE k = 'rev'`).bind(rev));
    await db.batch(st);
  }
}

/* ---------- helpers ---------- */
const json = (o, status = 200, headers = {}) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
const bad = (msg, status = 400) => json({ error: msg }, status);
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9À-￿]/g, '');
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
function merge(a, b) { for (const k in b) { const v = b[k]; if (v === null) delete a[k]; else if (isObj(v)) a[k] = merge(isObj(a[k]) ? a[k] : {}, v); else a[k] = v } return a }
const clone = o => JSON.parse(JSON.stringify(o));
const hex = buf => [...new Uint8Array(buf)].map(x => x.toString(16).padStart(2, '0')).join('');
const rand = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const klDate = (ms = Date.now()) => new Date(ms + TZ_OFFSET_H * 3600e3).toISOString().slice(0, 10);

async function pbkdf2(secret, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 100000 }, key, 256);
  return hex(bits);
}
function same(a, b) { if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0 }

const UID_RE = /^[A-Za-z0-9_.]{3,20}$/;
async function accounts(db) {
  return (await db.prepare(`SELECT col, id, data FROM docs WHERE col IN ('staff','workers','pending') AND deleted = 0`).all()).results.map(r => ({ col: r.col, id: r.id, d: JSON.parse(r.data) }));
}
async function uidTaken(db, uid, exceptId) {
  const n = norm(uid);
  return (await accounts(db)).some(a => a.id !== exceptId && (norm(a.d.uid) === n || (!a.d.uid && a.col !== 'pending' && (a.d.pw || a.d.pwh) && norm(a.d.name) === n)));
}
async function getDoc(db, col, id) {
  const r = await db.prepare(`SELECT data FROM docs WHERE col = ? AND id = ? AND deleted = 0`).bind(col, id).first();
  return r ? JSON.parse(r.data) : null;
}
async function nextRev(db) { const r = await db.prepare(`UPDATE meta SET v = v + 1 WHERE k = 'rev' RETURNING v`).first(); return r.v }
async function putDoc(db, col, id, data) {
  const rev = await nextRev(db);
  await db.prepare(`INSERT INTO docs (col, id, data, rev, deleted) VALUES (?, ?, ?, ?, 0) ON CONFLICT (col, id) DO UPDATE SET data = excluded.data, rev = excluded.rev, deleted = 0`).bind(col, id, JSON.stringify(data), rev).run();
}
async function delDoc(db, col, id) {
  const rev = await nextRev(db);
  await db.prepare(`UPDATE docs SET deleted = 1, data = '{}', rev = ? WHERE col = ? AND id = ?`).bind(rev, col, id).run();
}

async function session(db, id, col) {
  const tok = rand(32), exp = Date.now() + SESSION_DAYS * 864e5;
  await db.batch([
    db.prepare(`DELETE FROM sessions WHERE expires < ?`).bind(Date.now()),
    db.prepare(`INSERT INTO sessions (token, uid, col, expires) VALUES (?, ?, ?, ?)`).bind(tok, id, col, exp),
  ]);
  return json({ me: id }, 200, { 'set-cookie': `zf_s=${tok}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}` });
}
async function locked(db, name) { const f = await db.prepare(`SELECT n, ts FROM fails WHERE name = ?`).bind(name).first(); return !!(f && f.n >= 8 && Date.now() - f.ts < 10 * 60e3) }
async function fail(db, name) { await db.prepare(`INSERT INTO fails (name, n, ts) VALUES (?, 1, ?) ON CONFLICT (name) DO UPDATE SET n = CASE WHEN ? - ts > 600000 THEN 1 ELSE n + 1 END, ts = ?`).bind(name, Date.now(), Date.now(), Date.now()).run() }

/* ---------- passkeys (fingerprint / face) ---------- */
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
  return alg === -7 ? crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, derToRaw(sig), data)
    : crypto.subtle.verify({ name: 'RSASSA-PKCS1-v1_5' }, key, sig, data);
}

/* ---------- who is asking ---------- */
function cookie(req, name) { const m = (req.headers.get('cookie') || '').match(new RegExp('(?:^|; )' + name + '=([^;]+)')); return m ? m[1] : null }
async function whoami(req, db) {
  const tok = cookie(req, 'zf_s'); if (!tok) return null;
  const s = await db.prepare(`SELECT uid, col, expires FROM sessions WHERE token = ?`).bind(tok).first();
  if (!s || s.expires < Date.now()) return null;
  const doc = await getDoc(db, s.col, s.uid);
  if (!doc || (s.col === 'workers' && doc.active === false)) return null;
  const role = s.col === 'staff' ? (['dev', 'boss', 'admin', 'pm'].includes(doc.role) ? doc.role : 'pm') : 'worker';
  return { id: s.uid, col: s.col, role, gm: GM.includes(role), doc, tok };
}

/* ---------- what each role may read ---------- */
const SECRET = ['pw', 'pwh', 'salt'];
const PROFILE = ['fullName', 'uid', 'birthday', 'email', 'emerg', 'emergPhone'];
function view(u, col, id, d) {
  if (!d) return null;
  const o = clone(d);
  for (const k of SECRET) delete o[k];
  if (col === 'pending') return u.gm ? o : null;
  if (col === 'punch') return (u.role === 'worker' && o.w !== u.id) ? null : o;
  if (u.gm) return o;
  if (col === u.col && id === u.id) { delete o.rate; delete o.ot; delete o.siteRates; return o }
  if (col === 'staff' || col === 'workers') for (const k of PROFILE) delete o[k];
  if (col === 'staff') return { name: o.name, role: o.role };
  if (col === 'workers') {
    if (u.role === 'worker') return { name: o.name, trade: o.trade, lvl: o.lvl, active: o.active };
    delete o.rate; delete o.ot; delete o.siteRates; return o;
  }
  if (col === 'sites') { delete o.rate; return o }
  if (col === 'days') { delete o.adj; return o }
  return o;
}

/* ---------- what each role may write ---------- */
async function withPassword(incoming, existing) {
  const out = { ...incoming };
  for (const k of SECRET) delete out[k];
  if (typeof incoming.pw === 'string' && incoming.pw.length >= 16) {
    out.salt = rand(16); out.pwh = await pbkdf2(incoming.pw, out.salt);
  } else if (existing) { if (existing.pwh) { out.pwh = existing.pwh; out.salt = existing.salt } else if (existing.pw) out.pw = existing.pw }
  return out;
}
function pmOwnsSite(db, u) { return async sid => { if (!sid) return false; const s = await getDoc(db, 'sites', sid); return !!s && s.pm === u.id } }

async function write(db, u, { op, col, id, data }) {
  if (!COLS.includes(col) || col === 'punch') return 'collection';
  if (typeof id !== 'string' || !/^[A-Za-z0-9_\-.:@+~]{1,120}$/.test(id)) return 'id';
  if (op !== 'delete' && !isObj(data)) return 'data';
  const existing = await getDoc(db, col, id);

  // Own password changes go through /api/profile, which checks the current password first.

  if (col === 'pending' && op !== 'delete') return 'forbidden';
  if (u.gm && (col === 'staff' || col === 'workers') && op !== 'delete' && data.uid !== undefined && data.uid !== (existing && existing.uid)) {
    if (data.uid && !UID_RE.test(data.uid)) return 'uid';
    if (data.uid && await uidTaken(db, data.uid, id)) return 'uidtaken';
  }
  if (u.gm) {
    if (col === 'staff') {
      const touchesDev = (existing && existing.role === 'dev') || (data && data.role === 'dev');
      if (touchesDev && u.role !== 'dev') return 'forbidden';
      if (op === 'delete' && id === u.id) return 'forbidden';
    }
    if (op === 'delete') { await delDoc(db, col, id); return null }
    if (op === 'set') {
      const d = (col === 'staff' || col === 'workers') ? await withPassword(data, existing) : data;
      await putDoc(db, col, id, d); return null;
    }
    if (op === 'update') { await putDoc(db, col, id, merge(existing ? clone(existing) : (col === 'days' ? { date: id, groups: {}, entries: {} } : {}), data)); return null }
    return 'op';
  }

  if (u.role === 'pm') {
    const owns = pmOwnsSite(db, u);
    if (col === 'workers') {
      if (op !== 'set' || existing) return 'forbidden';
      await putDoc(db, col, id, { name: String(data.name || '').slice(0, 80), phone: '', trade: String(data.trade || '').slice(0, 60), lvl: data.lvl === 'sup' ? 'sup' : 'wk', rate: 0, ot: 0, siteRates: {}, active: true });
      return null;
    }
    if (col === 'sites') {
      if (op !== 'set' || existing) return 'forbidden';
      await putDoc(db, col, id, { name: String(data.name || '').slice(0, 80), code: String(data.code || '').slice(0, 30), loc: '', pm: u.id, rate: 0, active: true });
      return null;
    }
    if (col === 'days') {
      if (op === 'delete') return 'forbidden';
      const patch = op === 'set' ? { groups: data.groups || {}, entries: data.entries || {} } : data;
      if ('adj' in patch) return 'forbidden';
      for (const k of Object.keys(patch)) if (!['groups', 'entries', 'date'].includes(k)) return 'forbidden';
      const cur = existing ? clone(existing) : { date: id, groups: {}, entries: {} };
      const after = merge(clone(cur), patch);
      // groups: both old and new site must be the PM's own
      for (const gid of Object.keys(patch.groups || {})) {
        const was = cur.groups && cur.groups[gid], now = after.groups && after.groups[gid];
        if (was && !(await owns(was.site))) return 'forbidden';
        if (now && !(await owns(now.site))) return 'forbidden';
      }
      // entries: may only move people out of/into the PM's own groups (or unassigned / leave)
      const siteOf = (day, e) => e && e.g && day.groups && day.groups[e.g] ? day.groups[e.g].site : null;
      for (const wid of Object.keys(patch.entries || {})) {
        const was = cur.entries && cur.entries[wid], now = after.entries && after.entries[wid];
        const ws = siteOf(cur, was), ns = siteOf(after, now);
        if (ws && !(await owns(ws))) return 'forbidden';
        if (ns && !(await owns(ns))) return 'forbidden';
        if (now && now.g && !ns) return 'forbidden';
      }
      if (existing && existing.adj) after.adj = existing.adj;
      await putDoc(db, col, id, after);
      return null;
    }
    return 'forbidden';
  }
  return 'forbidden'; // admin and workers are read-only
}

/* ---------- routes ---------- */
async function api(req, env, url) {
  const db = env.DB;
  const p = url.pathname;
  if (req.method === 'POST' && !(req.headers.get('content-type') || '').includes('application/json')) return bad('json only', 415);
  const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {};

  if (p === '/api/login' && req.method === 'POST') {
    const name = norm(body.uid || body.name), h = String(body.h || '');
    if (!name || h.length < 16) return bad('missing', 400);
    if (await locked(db, name)) return bad('locked', 429);
    const all = await accounts(db);
    const hit = all.filter(r => (r.d.uid ? norm(r.d.uid) === name : (r.col !== 'pending' && norm(r.d.name) === name)) && !(r.col === 'workers' && r.d.active === false));
    let ok = null;
    for (const r of hit) {
      if (r.d.pwh && same(await pbkdf2(h, r.d.salt), r.d.pwh)) { ok = r; break }
      if (!r.d.pwh && r.d.pw && same(r.d.pw, h)) { // older account: upgrade the stored password
        const salt = rand(16), pwh = await pbkdf2(h, salt), d = { ...r.d, salt, pwh }; delete d.pw;
        await putDoc(db, r.col, r.id, d); ok = r; break;
      }
    }
    if (!ok) {
      await fail(db, name);
      const noPw = hit.length && hit.every(r => !r.d.pwh && !r.d.pw);
      return bad(noPw ? 'nopw' : 'bad', 401);
    }
    if (ok.col === 'pending') return bad('pending', 403);
    await db.prepare(`DELETE FROM fails WHERE name = ?`).bind(name).run();
    return session(db, ok.id, ok.col);
  }

  if (p === '/api/signup' && req.method === 'POST') {
    const ip = 'su:' + (req.headers.get('cf-connecting-ip') || 'local');
    const f = await db.prepare(`SELECT n, ts FROM fails WHERE name = ?`).bind(ip).first();
    if (f && f.n >= 5 && Date.now() - f.ts < 3600e3) return bad('locked', 429);
    const fullName = String(body.fullName || '').trim().replace(/\s+/g, ' '), uid = String(body.uid || '').trim(), h = String(body.h || '');
    if (fullName.length < 2 || fullName.length > 100) return bad('fullname');
    if (!UID_RE.test(uid)) return bad('uid');
    if (h.length < 16) return bad('missing');
    if (await uidTaken(db, uid, null)) return bad('uidtaken', 409);
    const salt = rand(16), pwh = await pbkdf2(h, salt);
    const clean = (v, n) => String(v || '').trim().slice(0, n);
    await putDoc(db, 'pending', 'p_' + rand(8), { fullName, uid, phone: clean(body.phone, 30), birthday: clean(body.birthday, 10), created: Date.now(), salt, pwh });
    await db.prepare(`INSERT INTO fails (name, n, ts) VALUES (?, 1, ?) ON CONFLICT (name) DO UPDATE SET n = CASE WHEN ? - ts > 3600000 THEN 1 ELSE n + 1 END, ts = ?`).bind(ip, Date.now(), Date.now(), Date.now()).run();
    return json({ ok: true });
  }

  if (p === '/api/pk/login-options' && req.method === 'POST') {
    const cid = rand(12), ch = b64u(crypto.getRandomValues(new Uint8Array(32)));
    await db.batch([db.prepare(`DELETE FROM challenges WHERE exp < ?`).bind(Date.now()), db.prepare(`INSERT INTO challenges (id, ch, kind, exp) VALUES (?, ?, 'auth', ?)`).bind(cid, ch, Date.now() + 120e3)]);
    return json({ cid, challenge: ch, rpId: url.hostname });
  }

  if (p === '/api/pk/login' && req.method === 'POST') {
    const c = await db.prepare(`SELECT ch, exp FROM challenges WHERE id = ? AND kind = 'auth'`).bind(String(body.cid || '')).first();
    await db.prepare(`DELETE FROM challenges WHERE id = ?`).bind(String(body.cid || '')).run();
    if (!c || c.exp < Date.now()) return bad('expired', 401);
    const cred = await db.prepare(`SELECT uid, col, pk, alg FROM creds WHERE id = ?`).bind(String(body.id || '')).first();
    if (!cred) return bad('nocred', 401);
    try {
      const cdjB = ub64u(body.cdj), ad = ub64u(body.ad), sig = ub64u(body.sig);
      const cd = JSON.parse(new TextDecoder().decode(cdjB));
      if (cd.type !== 'webauthn.get' || cd.challenge !== c.ch || cd.origin !== url.origin) return bad('bad', 401);
      const rpHash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url.hostname)));
      if (!rpHash.every((v, i) => v === ad[i]) || !(ad[32] & 1) || !(ad[32] & 4)) return bad('bad', 401);
      const signed = new Uint8Array([...ad, ...new Uint8Array(await crypto.subtle.digest('SHA-256', cdjB))]);
      if (!(await verifySig(cred.alg, ub64u(cred.pk), sig, signed))) return bad('bad', 401);
    } catch (e) { return bad('bad', 401) }
    const doc = await getDoc(db, cred.col, cred.uid);
    if (!doc || (cred.col === 'workers' && doc.active === false)) return bad('bad', 401);
    return session(db, cred.uid, cred.col);
  }

  const u = await whoami(req, db);
  if (!u) return bad('login', 401);

  if (p === '/api/session') return json({ me: u.id, role: u.role });

  if (p === '/api/profile' && req.method === 'POST') {
    const d = clone(u.doc);
    if (body.newH || (body.uid !== undefined && body.uid !== d.uid)) {
      const oldH = String(body.oldH || '');
      const okOld = d.pwh ? same(await pbkdf2(oldH, d.salt), d.pwh) : (d.pw ? same(d.pw, oldH) : false);
      if (!okOld) { await fail(db, 'pf:' + u.id); return bad('oldpw', 403) }
    }
    if (body.uid !== undefined && body.uid !== d.uid) {
      if (!UID_RE.test(body.uid)) return bad('uid');
      if (await uidTaken(db, body.uid, u.id)) return bad('uidtaken', 409);
      d.uid = body.uid;
    }
    for (const [k, n] of [['phone', 30], ['birthday', 10], ['email', 80], ['emerg', 80], ['emergPhone', 30]]) if (body[k] !== undefined) d[k] = String(body[k] || '').trim().slice(0, n);
    if (typeof body.newH === 'string' && body.newH.length >= 16) { d.salt = rand(16); d.pwh = await pbkdf2(body.newH, d.salt); delete d.pw }
    await putDoc(db, u.col, u.id, d);
    return json({ ok: true });
  }

  if (p === '/api/approve' && req.method === 'POST') {
    if (!u.gm) return bad('forbidden', 403);
    const pend = await getDoc(db, 'pending', String(body.pid || ''));
    if (!pend) return bad('gone', 404);
    const link = { uid: pend.uid, fullName: pend.fullName, phone: pend.phone, birthday: pend.birthday, salt: pend.salt, pwh: pend.pwh };
    let col, id, doc;
    if (body.to === 'worker' && body.id) {
      col = 'workers'; id = String(body.id); doc = await getDoc(db, col, id);
      if (!doc) return bad('gone', 404);
      if (doc.uid) return bad('linked', 409);
      doc = { ...doc, ...link, phone: pend.phone || doc.phone || '' }; delete doc.pw;
    } else if (body.to === 'worker') {
      col = 'workers'; id = 'w_' + rand(6);
      doc = { name: pend.fullName, trade: '', lvl: 'wk', rate: 0, ot: 0, siteRates: {}, active: true, ...link };
    } else if (body.to === 'staff' && ['pm', 'admin', 'boss'].includes(body.role)) {
      col = 'staff'; id = 'st_' + rand(6);
      doc = { name: pend.fullName, role: body.role, ...link };
    } else return bad('to');
    await putDoc(db, col, id, doc);
    await delDoc(db, 'pending', String(body.pid));
    return json({ ok: true, col, id });
  }

  if (p === '/api/pk/reg-options' && req.method === 'POST') {
    const ch = b64u(crypto.getRandomValues(new Uint8Array(32))), cid = rand(12);
    await db.prepare(`INSERT INTO challenges (id, ch, uid, col, kind, exp) VALUES (?, ?, ?, ?, 'reg', ?)`).bind(cid, ch, u.id, u.col, Date.now() + 120e3).run();
    const mine = (await db.prepare(`SELECT id FROM creds WHERE uid = ? AND col = ?`).bind(u.id, u.col).all()).results.map(r => r.id);
    return json({ cid, challenge: ch, rp: { name: 'Zenyf', id: url.hostname }, user: { id: b64u(new TextEncoder().encode(u.col + ':' + u.id)), name: u.doc.uid || u.doc.name, displayName: u.doc.fullName || u.doc.name }, exclude: mine });
  }

  if (p === '/api/pk/register' && req.method === 'POST') {
    const c = await db.prepare(`SELECT ch, uid, col, exp FROM challenges WHERE id = ? AND kind = 'reg'`).bind(String(body.cid || '')).first();
    await db.prepare(`DELETE FROM challenges WHERE id = ?`).bind(String(body.cid || '')).run();
    if (!c || c.exp < Date.now() || c.uid !== u.id || c.col !== u.col) return bad('expired', 400);
    const cd = JSON.parse(new TextDecoder().decode(ub64u(body.cdj)));
    if (cd.type !== 'webauthn.create' || cd.challenge !== c.ch || cd.origin !== url.origin) return bad('bad', 400);
    const alg = Number(body.alg);
    if (![-7, -257].includes(alg)) return bad('alg', 400);
    try { await importKey(alg, ub64u(body.pk)) } catch (e) { return bad('pk', 400) }
    await db.prepare(`INSERT OR REPLACE INTO creds (id, uid, col, pk, alg, label, created) VALUES (?, ?, ?, ?, ?, ?, ?)`).bind(String(body.id), u.id, u.col, String(body.pk), alg, String(body.label || '').slice(0, 60), Date.now()).run();
    return json({ ok: true });
  }

  if (p === '/api/pk/list') {
    const r = (await db.prepare(`SELECT id, label, created FROM creds WHERE uid = ? AND col = ? ORDER BY created`).bind(u.id, u.col).all()).results;
    return json({ list: r });
  }

  if (p === '/api/pk/delete' && req.method === 'POST') {
    await db.prepare(`DELETE FROM creds WHERE id = ? AND uid = ? AND col = ?`).bind(String(body.id || ''), u.id, u.col).run();
    return json({ ok: true });
  }

  if (p === '/api/logout' && req.method === 'POST') {
    await db.prepare(`DELETE FROM sessions WHERE token = ?`).bind(u.tok).run();
    return json({ ok: true }, 200, { 'set-cookie': 'zf_s=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0' });
  }

  if (p === '/api/sync') {
    const since = Math.max(0, parseInt(url.searchParams.get('since') || '0', 10) || 0);
    const rows = (await db.prepare(`SELECT col, id, data, rev, deleted FROM docs WHERE rev > ? ORDER BY rev`).bind(since).all()).results;
    const now = (await db.prepare(`SELECT v FROM meta WHERE k = 'rev'`).first()).v;
    const docs = [];
    for (const r of rows) {
      if (r.deleted) { docs.push({ col: r.col, id: r.id, del: 1 }); continue }
      const v = view(u, r.col, r.id, JSON.parse(r.data));
      docs.push(v ? { col: r.col, id: r.id, data: v } : { col: r.col, id: r.id, del: 1 });
    }
    return json({ now, docs, ver: '__BUILD__' });
  }

  if (p === '/api/doc' && req.method === 'POST') {
    const err = await write(db, u, body);
    return err ? bad(err, err === 'forbidden' ? 403 : 400) : json({ ok: true });
  }

  if (p === '/api/punch' && req.method === 'POST') {
    if (u.col !== 'workers') return bad('forbidden', 403);
    const type = body.type === 'out' ? 'out' : 'in';
    const now = Date.now(), d = klDate(now), id = d + '_' + u.id;
    const cur = (await getDoc(db, 'punch', id)) || { w: u.id, d };
    if (type === 'in' && cur.in) return bad('already', 409);
    if (type === 'out' && !cur.in) return bad('notin', 409);
    cur[type] = now;
    await putDoc(db, 'punch', id, cur);
    return json({ ok: true, at: now });
  }

  return bad('not found', 404);
}

export default {
  async fetch(req, env) {
    const clip = new URL(req.url).pathname.match(/^\/zeni-v5\/([a-z]{2}\d+)\.mp3$/);
    if(clip){
      const data=ZEN_AUDIO[clip[1]];
      if(!data)return new Response(null,{status:404});
      const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0));
      const headers={'Content-Type':'audio/mpeg','Cache-Control':'public,max-age=86400','Accept-Ranges':'bytes'};
      const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.get('Range')||'');
      if(!range)return new Response(bytes,{headers});
      const start=+range[1],end=range[2]?Math.min(+range[2],bytes.length-1):bytes.length-1;
      if(start>end)return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+bytes.length}});
      headers['Content-Range']='bytes '+start+'-'+end+'/'+bytes.length;
      return new Response(bytes.slice(start,end+1),{status:206,headers});
    }
    if (!env.DB) return new Response('Zenyfuu: please bind a D1 database as DB in this Worker’s settings.', { status: 500 });
    ready = ready || init(env.DB).catch(e => { ready = null; throw e });
    await ready;
    const url = new URL(req.url);
    try {
      if (url.pathname.startsWith('/api/')) return await api(req, env, url);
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
