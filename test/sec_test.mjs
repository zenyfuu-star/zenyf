// Attack and conflict checks: who may do what, odd input, two people at once. Fresh database:
//   MOCK_MAPS=1 node --no-warnings test/dev.mjs /tmp/s.db   then   node --no-warnings test/sec_test.mjs <SETUPCODE> /tmp/s.db
import { DatabaseSync } from 'node:sqlite';
const B = 'http://localhost:8787', CODE = process.argv[2]; let fails = 0;
const ok = (c, m) => { if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + m) };
const call = async (path, body, ck, h = {}, raw) => { const r = await fetch(B + path, body !== undefined && body !== null || raw ? { method: 'POST', headers: { 'content-type': 'application/json', ...(ck ? { cookie: ck } : {}), ...h }, body: raw ?? JSON.stringify(body) } : { headers: { ...(ck ? { cookie: ck } : {}), ...h } }); const sc = r.headers.get('set-cookie'); let j = {}; try { j = await r.json() } catch {} return { s: r.status, j, ck: sc ? sc.split(';')[0] : null, h: r.headers } };
const act = (ck, type, d = {}) => call('/api/act', { type, ...d }, ck), IMG = 'data:image/jpeg;base64,' + Buffer.from('x').toString('base64');
const K = (n) => new Date(Date.now() + 8 * 36e5 + n * 864e5).toISOString().slice(0, 10), T = K(0), M = K(1), Y = K(-1);
const boss = (await call('/api/setup', { code: CODE, acc: 'kuan', name: 'Kuan', pin: '246810' })).ck;
await act(boss, 'newTeam', { name: 'A', code: 'A888' });
const join = async (acc, name = acc) => { const r = await call('/api/signup', { invite: 'A888', acc, name, pin: '135246', phone: '012', avatar: IMG }); const me = (await call('/api/state', null, r.ck)).j.me; return { ck: r.ck, id: me.id } };
const w1 = await join('w1'), w2 = await join('w2'), w3 = await join('w3'), pm = await join('pm'), hr = await join('hr'), pm2 = await join('pm2');
await act(boss, 'editUser', { id: pm.id, role: 'manager' }); await act(boss, 'editUser', { id: pm2.id, role: 'manager' }); await act(boss, 'editUser', { id: hr.id, role: 'hr' });
const bossId = (await call('/api/state', null, boss)).j.me.id, st = async (ck, d = M) => (await call('/api/state?date=' + d, null, ck)).j;
const s1 = (await act(boss, 'addSite', { code: 'S1', req: 2 })).j.id, s2 = (await act(boss, 'addSite', { code: 'S2', req: 1 })).j.id;

// ---- who may do what: every action, every role
const may = { assign: 'bm', move: 'bm', fill: 'bm', unassign: 'bm', addSite: 'bm', editSite: 'bm', removeSite: 'b', roster: 'bm', adjust: 'bh', setPay: 'b', delPay: 'b', followTeam: 'b', review: 'b', pay: 'bh', newTeam: 'b', editTeam: 'b', editUser: 'b', deactivate: 'b', resetPin: 'b', avail: 'w', confirm: 'w', absent: 'w', punch: 'w' };
const who = { b: boss, m: pm.ck, h: hr.ck, w: w3.ck }; let wrong = [];
for (const [type, roles] of Object.entries(may)) for (const [r, ck] of Object.entries(who)) if (!roles.includes(r)) { const x = await act(ck, type, { date: M, user: w1.id, id: w1.id, site: s1, to: s1, pin: '926481', month: M.slice(0, 7), day: T, d: 1 }); if (x.s !== 403) wrong.push(type + '/' + r + '=' + x.s) }
ok(!wrong.length, 'every action refuses the wrong role (' + (wrong.join(' ') || '23 actions x 4 roles') + ')');
wrong = []; for (const p of ['/api/state', '/api/month', '/api/pay', '/api/habits', '/api/pk/list', '/api/avatar/' + w1.id]) if ((await call(p)).s !== 401) wrong.push(p);
ok(!wrong.length, 'nothing can be read without signing in ' + wrong);
ok((await call('/api/month', null, pm.ck)).s === 403 && (await call('/api/pay', null, hr.ck)).s === 403 && (await call('/api/pay', null, w1.ck)).s === 403 && (await call('/api/habits', null, w1.ck)).s === 403, 'wages: PM none, pay rules only the boss');
{ const m = (await call('/api/month', null, w1.ck)).j; ok(m.rows.length === 1 && m.rows[0].id === w1.id, 'a worker only gets his own month') }
{ const p = JSON.stringify(await st(pm.ck)); ok(!/"rate"|"amount"|"earned"/.test(p), 'no wage figure reaches the PM') }
ok((await act(pm.ck, 'avatar', { id: bossId, data: IMG })).s === 403 && (await act(pm.ck, 'avatar', { id: w1.id, data: IMG })).s === 200 && (await act(w1.ck, 'avatar', { id: w2.id, data: IMG })).s === 403, 'photos: PM only for workers, worker only his own');
ok((await act(boss, 'avatar', { id: w1.id, data: 'data:image/svg+xml;base64,PHN2Zz4=' })).s === 400, 'a drawing with code inside is not accepted as a photo');

// ---- odd input never breaks the server
wrong = []; for (const raw of ['null', '[]', '"x"', '5', '{', '', '{"type":null}', '{"type":{"a":1}}', '{"type":"assign","user":{"a":1},"site":[1]}', '{"type":"roster","groups":[null,5,{"users":"x"},{"code":{"a":1}}]}', '{"type":"fill","pairs":[1,null]}', '{"type":"setPay","scope":"user","then":5}', '{"type":"pay","month":7}', '{"type":"editSite"}', '{"type":"hideNotif","id":{}}']) { const x = await call('/api/act', null, boss, {}, raw || ' '); if (x.s >= 500) wrong.push(raw + '=' + x.s) }
for (const p of ['/api/state?date=2026-99-99', '/api/habits?date=2026-02-31', '/api/month?m=2026-13', '/api/pay?scope=user&id=zz', '/api/avatar/zz', '/api/zz']) { const x = await call(p, null, boss); if (x.s >= 500) wrong.push(p + '=' + x.s) }
for (const p of ['/api/login', '/api/signup', '/api/pk/login', '/api/pk/register', '/api/place']) { const x = await call(p, null, boss, {}, 'null'); if (x.s >= 500) wrong.push(p + '=' + x.s) }
ok(!wrong.length, 'nonsense gets a clean answer, never a crash ' + wrong);
ok((await act(boss, 'assign', { user: w1.id, site: s1, date: '2026-02-31' })).j.error === 'value' && (await act(boss, 'adjust', { user: w1.id, day: '2026-02-31', d: 1 })).s === 404 && (await act(boss, 'setPay', { scope: 'user', id: w1.id, start: '2026-02-31', rate: 5 })).j.error === 'value', 'a day that does not exist is refused');
ok((await call('/api/act', { type: 'readAll' }, boss, { origin: 'null' })).s === 403 && (await call('/api/act', { type: 'readAll' }, boss, { origin: 'http://localhost:8787.evil.com' })).s === 403 && (await call('/api/act', { type: 'readAll' }, boss, { origin: 'http://localhost:8787' })).s === 200, 'other websites cannot press buttons here');
ok((await act(boss, 'editUser', { id: w1.id, team: 'nope' })).j.error === 'value', 'a team that does not exist is refused');

// ---- two people at once
ok((await act(boss, 'assign', { user: w1.id, site: s1, date: M })).s === 200, 'boss sends w1 to S1');
ok((await act(w1.ck, 'confirm', { date: M })).s === 200 && (await act(pm.ck, 'assign', { user: w1.id, site: s1, date: M })).j.same === true && (await st(boss)).assign.find(a => a.user === w1.id).confirmed, 'sending him there again keeps his confirmation');
ok((await act(pm.ck, 'assign', { user: w1.id, site: s2, date: M })).j.error === 'stale', 'PM with an old screen cannot pull him away without knowing');
ok((await act(pm.ck, 'move', { user: w1.id, from: s1, to: s2, date: M })).s === 200 && (await act(boss, 'move', { user: w1.id, from: s1, to: s1, date: M })).j.error === 'stale' , 'two moves at once: the second one is told');
ok((await act(boss, 'unassign', { user: w1.id, site: s1, reason: 'sick', date: M })).j.error === 'stale', 'taking off from the wrong site is refused');
{ const r = await Promise.all([1, 2, 3].map(() => act(boss, 'unassign', { user: w1.id, site: s2, reason: 'reassign', date: M }))); const g = (await st(boss)).gaps.length; ok(r.some(x => x.s === 200) && g >= 1, 'three taps on remove') }
{ const n = (await st(w1.ck)).notifs.filter(n => n.kind === 'off'); ok(n.length >= 1 && n[0].data.date === M && n[0].data.code === 'S2', 'the worker is told that he need not go') }
await act(w2.ck, 'avail', { yes: false, date: M }); await act(boss, 'assign', { user: w2.id, site: s1, date: M }); await act(boss, 'unassign', { user: w2.id, site: s1, reason: 'reassign', date: M });
ok((await st(boss)).avail.find(a => a.user === w2.id).yes === false, 'his "I rest tomorrow" survives being sent and taken back');
await act(boss, 'assign', { user: w1.id, site: s2, date: M }); await act(boss, 'assign', { user: w2.id, site: s2, date: M }); { const g0 = (await st(boss)).gaps.filter(g => g.site === s2).length; await act(boss, 'unassign', { user: w2.id, site: s2, reason: 'reassign', date: M }); ok((await st(boss)).gaps.filter(g => g.site === s2).length === g0, 'one too many taken off: nobody is reported missing') }
{ const a = (await st(boss)).notifs.filter(n => n.kind === 'absent').length; await act(w1.ck, 'absent', { date: M }); await act(w1.ck, 'absent', { date: M }); ok((await st(boss)).notifs.filter(n => n.kind === 'absent').length === a + 1, 'calling off twice tells the boss once'); }
ok((await act(w1.ck, 'absent', { date: Y })).s === 409 && (await act(w1.ck, 'confirm', { date: Y })).s === 409, 'a past day cannot be confirmed or called off');
{ const n0 = (await st(w3.ck)).notifs.length; ok((await act(boss, 'assign', { user: w3.id, site: s1, date: Y })).s === 200 && (await st(w3.ck)).notifs.length === n0, 'correcting yesterday sends no message') }
await act(boss, 'assign', { user: w3.id, site: s1, date: M }); const x3 = (await act(boss, 'addSite', { code: 'GONE' })).j.id; await act(boss, 'move', { user: w3.id, from: s1, to: x3, date: M }); await act(boss, 'removeSite', { site: x3 });
ok((await st(w3.ck)).notifs[0].kind === 'off', 'a removed site: the people sent there are told');
{ const r = await Promise.all([1, 2, 3, 4].map(() => act(w3.ck, 'punch', { op: 'in', site: s1 }))); const n = (await st(w3.ck)).shifts.length; ok(n === 1 && r.every(x => x.s === 200), 'four taps on clock-in: one entry') }
{ await act(w3.ck, 'punch', { op: 'out' }); ok((await act(w3.ck, 'punch', { op: 'out' })).j.error === 'noshift', 'clocking out twice is harmless') }

// ---- a long roster in one go
{ const groups = Array.from({ length: 40 }, (_, i) => ({ code: 'R' + i, name: 'Site ' + i, time: '8am', users: i ? [] : [w1.id, w2.id], missing: 1 })); const r = await act(pm.ck, 'roster', { groups, date: K(2) }), x = await st(pm.ck, K(2)); ok(r.j.count === 2 && x.sites.filter(s => /^R\d+$/.test(s.code) && s.lead === pm.id).length === 40 && x.assign.length === 2, '40 new sites at once, all led by the PM who pasted them');
  await act(w1.ck, 'confirm', { date: K(2) }); const id = x.sites.find(s => s.code === 'R0').id; const n0 = (await st(w1.ck)).notifs.length; await act(pm.ck, 'roster', { groups: [{ site: id, time: '9am', note: 'bring boots', users: [w1.id, w2.id] }], date: K(2) }); const y = await st(boss, K(2)), z = y.sites.find(s => s.id === id); ok(z.time === '9am' && z.note === 'bring boots' && y.assign.find(a => a.user === w1.id).confirmed && (await st(w1.ck)).notifs.length === n0 + 2, 'the same roster again: times updated and told, confirmations stay') }

// ---- signing in
{ const r = await Promise.all(Array.from({ length: 30 }, (_, i) => call('/api/login', { acc: 'w2', pin: String(100000 + i) }))); ok(r.filter(x => x.s === 401).length <= 8 && r.filter(x => x.s === 429).length >= 22, '30 guesses at the same moment: at most 8 are looked at (' + r.filter(x => x.s === 401).length + ')') }
ok((await call('/api/login', { acc: 'w2', pin: '135246' })).s === 429, 'then even the right PIN has to wait'); await act(boss, 'resetPin', { id: w2.id, pin: '739164' }); ok((await call('/api/login', { acc: 'w2', pin: '739164' })).s === 200, 'a new PIN from the boss opens the account at once');
{ let last; for (let i = 0; i < 9; i++) last = await act(w1.ck, 'changePin', { old: '00000' + i, pin: '285317' }); ok(last.s === 429, 'the old PIN cannot be guessed on a phone left open') }
{ let last; for (let i = 0; i < 42; i++) last = await call('/api/invite?code=ZZ' + i); ok(last.s === 429, 'invite codes cannot be tried out') }
{ const db = new DatabaseSync(process.argv[3], { readOnly: true }), rows = db.prepare('SELECT token FROM z3_sessions').all(), raw = boss.split('=')[1]; ok(rows.every(r => r.token.startsWith('h:')) && !rows.some(r => r.token.includes(raw)) && (await call('/api/state', null, 'zf3=' + rows[0].token)).s === 401 && (await call('/api/state', null, 'zf3=' + rows[0].token.slice(2))).s === 401, 'the database holds no usable sign-in'); db.close() }
{ const db = new DatabaseSync(process.argv[3]), tok = 'ab'.repeat(32); db.prepare('INSERT INTO z3_sessions (token, user_id, expires) VALUES (?, ?, ?)').run(tok, w3.id, Date.now() + 5 * 864e5); const r = await call('/api/state', null, 'zf3=' + tok), n = db.prepare('SELECT COUNT(*) AS n FROM z3_sessions WHERE token = ?').get(tok).n; ok(r.s === 200 && n === 0 && r.ck === 'zf3=' + tok && (await call('/api/state', null, 'zf3=' + tok)).s === 200, 'people signed in before the change stay signed in, and for another 30 days'); db.close() }
await act(boss, 'deactivate', { id: pm2.id }); ok((await call('/api/state', null, pm2.ck)).s === 401 && (await act(pm2.ck, 'assign', { user: w1.id, site: s1 })).s === 401, 'a deactivated PM is out at once');
await act(boss, 'editSite', { site: s1, lead: pm.id }); await act(boss, 'editUser', { id: pm.id, role: 'worker' }); ok((await st(boss)).sites.find(s => s.id === s1).lead === null, 'someone who is no PM any more leads no site');
{ const r = await fetch(B + '/'), h = r.headers; ok(/frame-ancestors 'none'/.test(h.get('content-security-policy')) && h.get('x-content-type-options') === 'nosniff' && h.get('strict-transport-security') && (await call('/api/state', null, boss)).h.get('x-content-type-options') === 'nosniff', 'safety headers on page and data') }
{ const u = (await st(w1.ck, K(2))).users.filter(x => x.id !== w1.id); ok(u.length && u.every(x => x.acc === ''), 'crew mates do not see each other\'s sign-in name') }
// ---- found by Gemini's review (2026-12-25)
const sql = (q, ...a) => { const db = new DatabaseSync(process.argv[3]); db.exec('PRAGMA busy_timeout = 3000'); const r = /^\s*SELECT/i.test(q) ? db.prepare(q).all(...a) : db.prepare(q).run(...a); db.close(); return r };
{ const D = K(3), g1 = await join('g1'), g2 = await join('g2'), g3 = await join('g3'), a = (await act(boss, 'addSite', { code: 'GA', req: 3, time: '08:30 Meet' })).j.id, b = (await act(boss, 'addSite', { code: 'GB', req: 3 })).j.id;
  const two = async (...f) => (await Promise.all(f.map(x => x()))).map(x => x.s).sort().join();
  let bad = 0; for (let i = 0; i < 6; i++) { if (await two(() => act(boss, 'assign', { user: g1.id, site: a, date: D }), () => act(boss, 'assign', { user: g1.id, site: b, date: D })) !== '200,409') bad++; const at = (await st(boss, D)).assign.find(x => x.user === g1.id).site; if (await two(() => act(boss, 'unassign', { user: g1.id, site: at, reason: 'reassign', date: D }), () => act(boss, 'unassign', { user: g1.id, site: at, reason: 'reassign', date: D })) !== '200,409') bad++ }
  ok(!bad, 'two people at the same moment: one is done, the other one is told');
  sql('DELETE FROM z3_gaps WHERE date = ?', D);
  for (const g of [g1, g2, g3]) await act(boss, 'assign', { user: g.id, site: a, date: D });
  await act(boss, 'unassign', { user: g1.id, site: a, reason: 'sick', date: D }); await act(boss, 'unassign', { user: g2.id, site: a, reason: 'reassign', date: D }); await act(boss, 'unassign', { user: g3.id, site: a, reason: 'reassign', date: D });
  const n0 = (await st(g2.ck)).notifs.length, r = await act(boss, 'roster', { date: D, groups: [{ code: 'ga', users: [g1.id, g2.id] }] }), x = await st(boss, D);
  ok(r.j.count === 1 && r.j.away.join() === g1.id && x.gaps.filter(g => g.site === a).length === 2 && x.sites.filter(s => /^ga$/i.test(s.code)).length === 1 && !x.assign.some(q => q.user === g1.id), 'roster: the sick one is not sent, one newcomer closes one open place, no second site of the same name');
  await Promise.all([act(boss, 'fill', { date: D, pairs: [{ user: g3.id, site: a }] }), act(boss, 'fill', { date: D, pairs: [{ user: g3.id, site: b }] })]);
  ok((await st(g3.ck)).notifs.filter(n => n.kind === 'assigned' && n.data.date === D).length === 2 && (await st(boss, D)).assign.filter(q => q.user === g3.id).length === 1, 'two smart plans at once: he is told about one site only');
  await act(boss, 'move', { user: g2.id, from: a, to: b, date: D }); ok((await act(g2.ck, 'confirm', { date: D, site: a })).s === 409 && (await act(g2.ck, 'confirm', { date: D, site: b })).s === 200, 'nobody confirms a site he was just moved away from');
  // pay: the page cannot choose an amount
  const m = T.slice(0, 7); await act(boss, 'setPay', { scope: 'all', start: m + '-01', rate: 100, ot: 10, hours: 8, half: 0 }); await act(boss, 'adjust', { user: g1.id, day: T, d: 1, ot: 0 }); await act(hr.ck, 'pay', { user: g1.id, month: m });
  const paid = async () => (await call('/api/month?m=' + m, null, boss)).j.rows.find(q => q.id === g1.id)?.paid?.amount;
  const r1 = await act(hr.ck, 'pay', { user: g1.id, month: m, undo: 1, back: 9999 }); ok(r1.s === 409 && await paid() === 100, 'undo cannot write an amount of one\'s own');
  await act(boss, 'adjust', { user: g1.id, day: T, d: 1, ot: 2 }); await act(hr.ck, 'pay', { user: g1.id, month: m }); const p2 = await paid(); await act(hr.ck, 'pay', { user: g1.id, month: m, undo: 1, back: 5 }); ok(p2 === 120 && await paid() === 100, 'undo goes back to what was really paid before');
  await act(boss, 'editUser', { id: g1.id, role: 'manager' }); ok((await call('/api/month?m=' + m, null, boss)).j.rows.some(q => q.id === g1.id && q.pay === 120), 'a worker who became PM keeps his row in the pay list');
  // fingerprint
  ok((await call('/api/pk/reg-options', {}, g2.ck)).s === 200, 'right after typing the PIN a fingerprint can be added'); sql('UPDATE z3_sessions SET pin_ts = ? WHERE user_id = ?', Date.now() - 11 * 60e3, g2.id);
  const q = [await call('/api/pk/reg-options', {}, g2.ck), await call('/api/pk/reg-options', { pin: '000000' }, g2.ck), await call('/api/pk/reg-options', { pin: '135246' }, g2.ck)]; ok(q.map(x => x.j.error || x.s).join() === 'needpin,oldpin,200', 'later only with the PIN');
  sql('INSERT INTO z3_creds (id, user_id, pk, alg, label, created) VALUES (?, ?, ?, ?, ?, ?)', 'evil', g2.id, 'x', -7, 'x', 1); const c = await act(g2.ck, 'changePin', { old: '135246', pin: '135790' }); ok(c.j.quick === 1 && !sql('SELECT id FROM z3_creds WHERE user_id = ?', g2.id).length, 'a new PIN removes every fingerprint');
  { let last; for (let i = 0; i < 245; i++) last = await call('/api/pk/login-options', {}); ok(last.s === 429, 'fingerprint calls are limited') }
  // half day longer than the normal day
  await act(boss, 'setPay', { scope: 'user', id: g3.id, start: m + '-01', hours: 8, half: 9 }); const d0 = K(T.endsWith('-01') ? 0 : -1); const tIn = Date.parse(d0 + 'T08:00:00+08:00'); sql('INSERT INTO z3_shift (id, user_id, date, t_in, t_out, site_id, place, extra) VALUES (?, ?, ?, ?, ?, NULL, ?, 0)', 'hx', g3.id, d0, tIn, tIn + 8.5 * 36e5, 'x');
  const cell = (await call('/api/month?m=' + m, null, boss)).j.rows.find(q => q.id === g3.id); ok(cell && cell.pay === 105, 'never half a day and overtime on the same day (' + (cell && cell.pay) + ')');
}
// ---- easy PINs (owner's rule, 2026-12-25)
{ const src = await import('node:fs').then(f => ['src/server.js', 'src/index.html'].map(p => f.readFileSync(p, 'utf8').match(/const EASY = [^\n]+\n\s*const weakPin = [^\n]+/)[0].replace(/\n\s*/, '\n'))); ok(src[0] === src[1], 'page and server have the same rule for easy PINs');
  const weak = new Function(src[0] + '; return weakPin')(), no = ['123456', '111111', '000000', '654321', '012345', '890123', '121212', '112112', '123123', '112233', '147258', '456789'], yes = ['246810', '135246', '190587', '837261', '104207'];
  ok(no.every(p => weak(p)) && !yes.some(p => weak(p)) && weak('345678', '') && weak('773912', '+60 12-773 912') && !weak('773913', '+60 12-773 912'), 'which PINs count as easy'); let all = 0; for (let i = 0; i < 1e6; i++) if (weak(String(i).padStart(6, '0'))) all++; ok(all < 10000, 'more than 99% of all PINs stay possible (' + all + ' refused)');
  const e = await call('/api/signup', { invite: 'A888', acc: 'easy', name: 'E', pin: '123456', phone: '012', avatar: IMG }), n = await join('easy2'); ok(e.j.error === 'weakpin' && (await call('/api/signup', { invite: 'A888', acc: 'easy', name: 'E', pin: '773912', phone: '012-773912', avatar: IMG })).j.error === 'weakpin', 'sign-up refuses them');
  ok((await act(n.ck, 'changePin', { old: '135246', pin: '111111' })).j.error === 'weakpin' && (await act(boss, 'resetPin', { id: n.id, pin: '123123' })).j.error === 'weakpin', 'changing and resetting too'); ok((await call('/api/login', { acc: 'easy2', pin: '135246' })).j.weak === false, 'a good PIN signs in as before'); }
// ---- second deep check with Gemini, 2026-12-26
{ const T0 = T.slice(0, 7), g = await join('gx1'), h = await join('gx2'), sx = (await act(boss, 'addSite', { code: 'GX1', req: 1 })).j.id, sy = (await act(boss, 'addSite', { code: 'GX2', req: 1 })).j.id;
  ok((await act(boss, 'resetPin', { id: bossId, pin: '739154' })).s === 403 && (await call('/api/login', { acc: 'kuan', pin: '246810' })).s === 200, 'the boss changes his own PIN only with the old one');
  await act(boss, 'assign', { user: g.id, site: sx, date: M }); const n0 = (await st(boss)).notifs.filter(n => n.kind === 'absent').length;
  const r = await Promise.all([1, 2, 3].map(() => act(g.ck, 'absent', { date: M, site: sx }))); ok(r.every(x => x.s === 200) && (await st(boss)).notifs.filter(n => n.kind === 'absent').length === n0 + 1, 'cannot come, sent three times at once: one message');
  // a team wage from the 10th and a raise planned for next year: the days before the 10th get the team wage
  const tm = (await act(boss, 'newTeam', { name: 'GX', code: 'GXGX' })).s === 200 && (await st(boss)).teams.find(t => t.code === 'GXGX').id; await act(boss, 'editUser', { id: h.id, team: tm });
  sql('DELETE FROM z3_pay'); sql('UPDATE z3_member SET start = ? WHERE user_id = ? AND team_id = ?', '2000-01-02', h.id, tm);
  for (const [sc, tg, day, rate] of [['team', tm, '2026-11-10', 120], ['user', h.id, '2099-01-01', 150]]) sql('INSERT INTO z3_pay (id, scope, target, start, rate, created) VALUES (?, ?, ?, ?, ?, ?)', sc + tg, sc, tg, day, rate, 1);
  sql('INSERT INTO z3_shift (id, user_id, date, t_in, t_out) VALUES (?, ?, ?, ?, ?)', 'gxs', h.id, '2026-11-05', Date.parse('2026-11-05T08:00:00+08:00'), Date.parse('2026-11-05T17:00:00+08:00'));
  const w = (await call('/api/month?m=2026-11', null, boss)).j.rows.find(q => q.id === h.id); ok(w && w.pay === 120, 'a raise planned for later never reaches back past the first wage (' + (w && w.pay) + ')');
  // same invite code from two phones
  const c = await Promise.all([1, 2].map(i => act(boss, 'newTeam', { name: 'Z' + i, code: 'ZZ11' }))); ok(c.filter(x => x.s === 200).length === 1 && c.some(x => x.j.error === 'codetaken'), 'one invite code, two teams at once: a clean answer');
  // sign-up on a weak signal: sent twice at once and once more later = one account, the same person comes in; somebody else does not
  const su = (pin = '135246', acc = 'dup') => call('/api/signup', { invite: 'A888', acc, name: 'Dup', pin, phone: '012', avatar: IMG }), d2 = [...await Promise.all([su(), su()]), await su(), await su('739154'), await su('135246', 'gx1')];
  sql('UPDATE z3_users SET created = created - 1000000 WHERE acc = ?', 'dup'); d2.push(await su());
  ok(d2.map(x => x.s).join() === '200,200,200,409,409,409' && sql('SELECT id FROM z3_users WHERE acc = ?', 'dup').length === 1 && (await st(boss)).notifs.filter(n => n.kind === 'joined' && n.data.name === 'Dup').length === 1, 'sign-up sent again after a lost answer: ' + d2.map(x => x.s));
  // two people and the pay list: an old "undo" does not remove what somebody else marked later
  const mm = T.slice(0, 7), P = { user: g.id, month: mm }, amt = () => sql('SELECT amount FROM z3_paid WHERE user_id = ? AND month = ?', g.id, mm)[0]?.amount; await act(boss, 'setPay', { scope: 'user', id: g.id, start: mm + '-01', rate: 100, ot: 10, hours: 8, half: 0 });
  await act(boss, 'adjust', { user: g.id, day: T, d: 1, ot: 0 }); await act(boss, 'pay', { ...P, amount: 100 }); await act(boss, 'adjust', { user: g.id, day: T, d: 1, ot: 3 }); await act(hr.ck, 'pay', { ...P, amount: 130 });
  const u1 = await act(boss, 'pay', { ...P, undo: 1, seen: 100 }), a1 = amt(), u2 = await act(hr.ck, 'pay', { ...P, undo: 1, back: 100, seen: 130 }), a2 = amt(), u3 = await act(boss, 'pay', { ...P, undo: 1, seen: 100 }), u4 = await act(boss, 'pay', { ...P, undo: 1, seen: 100 });
  ok([u1.s, a1, u2.s, a2, u3.s, amt(), u4.s].join() === '409,130,200,100,200,,200', 'undo only takes back what was on the screen'); ok((await act(boss, 'pay', { ...P, amount: 'x' })).j.error === 'changed', 'an amount that is no number marks nothing as paid');
  // the same new site pasted by two people at the same moment
  await Promise.all([act(boss, 'roster', { date: K(3), groups: [{ code: 'TWIN', users: [g.id] }] }), act(boss, 'roster', { date: K(3), groups: [{ code: 'twin', users: [h.id] }] })]);
  { const x = await st(boss, K(3)), tw = x.sites.filter(q => /^twin$/i.test(q.code)); ok(tw.length === 1 && x.assign.filter(q => q.site === tw[0].id).length === 2, 'one new site in two pasted texts at once = one site, nobody lost') }
  // one address for the whole crew: 200 fingerprint calls long ago in this window do not add up for ever
  sql('DELETE FROM z3_fails'); sql('INSERT INTO z3_fails (k, n, ts) VALUES (?, ?, ?)', 'pk:', 239, Date.now() - 9 * 60e3); await call('/api/pk/login-options', {}); const t9 = sql('SELECT ts FROM z3_fails WHERE k = ?', 'pk:')[0]; ok(t9 && Date.now() - t9.ts > 8 * 60e3, 'the 10 minutes run from the first call'); sql('DELETE FROM z3_fails');
  // reading the time of a site, the same on page and server
  const so = await import('node:fs').then(f => ['src/server.js', 'src/index.html'].map(p => f.readFileSync(p, 'utf8').match(/const startOf = [^\n]+/)[0])), read = new Function(so[0] + '; return startOf')(), want = { '08:30 Meet': 510, '08:30 集合': 510, '8.30集合': 510, '7am': 420, '7 AM Oracle': 420, '08:30 Berkumpul': 510, '12am': 0, '12:15pm': 735, '10pm': 1320, 'Gate 2 06:00': 360, 'Hall 3 5:30am': 330, '1st shift 6am': 360, 'Meet 15 min before 06:00': 360, '24:00': null, '08:75': null, '': null, 'Hall 3': null, '9 amber': null, '早上 8:00': 480, '0830': null, '27.12 06:00': 360, 'Level 2.01 06:00': 360, 'B2.03 5am': 300, '8.30pm': 1230 };
  const off = Object.entries(want).filter(([k, v]) => read(k) !== v).map(([k]) => k + '=' + read(k)); ok(so[0] === so[1] && !off.length, 'start times are read right ' + off);
  // Cloudflare allows 50 queries per call
  const many = async (p, b, ck = boss) => +(await fetch(B + p, b ? { method: 'POST', headers: { 'content-type': 'application/json', cookie: ck }, body: JSON.stringify(b) } : { headers: { cookie: ck } })).headers.get('x-queries');
  const big = Array.from({ length: 40 }, (_, i) => ({ code: 'Q' + i, time: '08:00', note: 'n', users: i ? [] : [g.id, h.id] })), q = [await many('/api/state?date=' + M), await many('/api/month?m=' + T0), await many('/api/habits'), await many('/api/act', { type: 'roster', date: M, groups: big }), await many('/api/act', { type: 'punch', op: 'in' }, h.ck)];
  ok(q.every(n => n > 0 && n < 30), 'queries per call: ' + q.join(' ')); }
// ---- third deep check (Gemini, Codex, own), 2026-12-27
{ const a = await join('tx1'), b = await join('tx2'), c = await join('tx3'), D1 = K(1), nb = async (ck, kind) => (await st(ck)).notifs.filter(n => n.kind === kind);
  const s1 = (await act(boss, 'addSite', { code: 'TT1', req: 2, time: '08:30' })).j.id, s2 = (await act(boss, 'addSite', { code: 'TT2', req: 1 })).j.id;
  for (const w of [a, b]) await act(boss, 'assign', { user: w.id, site: s1, date: D1 }); await act(a.ck, 'confirm', { date: D1, site: s1 });
  await act(boss, 'editSite', { site: s1, time: '07:00' }); const t1 = await nb(a.ck, 'time'); ok(t1.length === 1 && t1[0].data.time === '07:00' && t1[0].data.was === '08:30' && !(await nb(c.ck, 'time')).length, 'a new meeting time is told to those already sent there, to nobody else');
  await act(boss, 'editSite', { site: s1, time: '07:00', name: 'x' }); ok((await nb(a.ck, 'time')).length === 1, 'nothing changed = no message');
  // tomorrow off although already planned
  const n0 = (await nb(boss, 'absent')).length; await act(a.ck, 'avail', { date: D1, yes: false }); await act(a.ck, 'avail', { date: D1, yes: false });
  let x = (await st(boss, D1)).assign.find(q => q.user === a.id); ok(x.absent && !x.confirmed && (await nb(boss, 'absent')).length === n0 + 1, 'day off although planned: shown as absent, the boss is told once');
  ok((await act(a.ck, 'confirm', { date: D1, site: s1 })).s === 200, 'comes after all'); x = (await st(boss, D1)); ok(x.assign.find(q => q.user === a.id).confirmed && x.avail.find(q => q.user === a.id).yes && (await nb(boss, 'back')).length === 1, 'comes after all: the boss is told, the day is open again');
  await act(b.ck, 'absent', { date: D1, site: s1 }); await act(boss, 'unassign', { user: b.id, site: s1, date: D1, reason: 'reassign' }); ok((await st(boss, D1)).avail.find(q => q.user === b.id)?.yes === false, 'cannot come, then taken off: not "free" that day');
  // a pasted text changes the time: those already there hear it, newcomers only get their job
  await act(boss, 'roster', { date: D1, groups: [{ site: s1, code: 'TT1', time: '06:30', users: [a.id, c.id] }] }); ok((await nb(a.ck, 'time')).length === 2 && !(await nb(c.ck, 'time')).length && (await nb(c.ck, 'assigned')).length === 1, 'new time in a pasted text');
  await Promise.all([1, 2].map(() => act(boss, 'roster', { date: D1, groups: [{ site: s2, code: 'TT2', users: [c.id] }] }))); ok((await nb(c.ck, 'assigned')).length === 2, 'the same text pasted twice at once: one message');
  await Promise.all([1, 2].map(() => act(boss, 'removeSite', { site: s2 }))); ok((await nb(c.ck, 'off')).length === 1, 'a site removed twice at once: one message');
  // forgotten clock-out before a day off
  sql('INSERT INTO z3_shift (id, user_id, date, t_in) VALUES (?, ?, ?, ?)', 'txm', c.id, K(-3), Date.now() - 3 * 86400e3); const m0 = (await nb(boss, 'missed')).length; await act(c.ck, 'punch', { op: 'in' }); const m1 = await nb(boss, 'missed'); await act(c.ck, 'punch', { op: 'out' }); await act(c.ck, 'punch', { op: 'in' });
  ok(m1.length === m0 + 1 && m1[0].data.date === K(-3) && (await nb(boss, 'missed')).length === m0 + 1, 'forgot to clock out before days off: told once when he is back');
  // team changed by two bosses at once: the team shown is the team that pays
  const T2 = []; for (const q of ['TXA', 'TXB']) { await act(boss, 'newTeam', { name: q, code: q }); T2.push((await st(boss)).teams.find(t => t.code === q).id) }
  for (let i = 0; i < 6; i++) await Promise.all(T2.map(t => act(boss, 'editUser', { id: b.id, team: t }))); const shown = sql('SELECT team_id FROM z3_users WHERE id = ?', b.id)[0].team_id, pays = sql('SELECT team_id FROM z3_member WHERE user_id = ? ORDER BY start DESC LIMIT 1', b.id)[0].team_id; ok(shown === pays, 'team shown = team that pays');
  // left in the middle of a shift
  await act(boss, 'deactivate', { id: c.id }); ok(sql('SELECT COUNT(*) AS n FROM z3_shift WHERE user_id = ? AND t_out IS NULL AND id != ?', c.id, 'txm')[0].n === 0, 'deactivated during a shift: the shift ends now');
  // a worker only reads his own site, HR no plan at all
  const wa = (await st(a.ck, D1)).assign, all = (await st(boss, D1)).assign; ok(wa.length && wa.every(q => q.site === s1) && wa.length === all.filter(q => q.site === s1).length && !(await st(hr.ck, D1)).assign.length, 'crew list of the own site complete');
  ok((await act(boss, 'pay', { user: a.id, month: T.slice(0, 7), undo: 1, seen: 'x' })).s === 400, 'undo with nonsense is refused'); }
// ---- found by Codex's own tests, 2026-12-27
{ const a = await join('cx1'), b = await join('cx2'), m = T.slice(0, 7), row = async id => (await call('/api/month?m=' + m, null, boss)).j.rows.find(q => q.id === id), nb = async (ck, kind) => (await st(ck)).notifs.filter(n => n.kind === kind), D1 = K(1), D2 = K(2);
  await act(boss, 'setPay', { scope: 'user', id: a.id, start: m + '-01', rate: 128.17, ot: 10, hours: 8, half: 0 });
  // two people correct the same day
  await act(boss, 'adjust', { user: a.id, day: T, d: 0.5, ot: 0, at: 0 }); const at = (await row(a.id)).cells[T.slice(8)].at, s1 = await act(hr.ck, 'adjust', { user: a.id, day: T, d: 1, ot: 0, at: 0 }), s2 = await act(boss, 'adjust', { user: a.id, day: T, d: 1.5, ot: 0, at }), s3 = await act(hr.ck, 'adjust', { user: a.id, day: T, at, clear: 1 });
  ok(at > 0 && [s1.s, s2.s, s3.s].join() === '409,200,409' && (await row(a.id)).days === 1.5, 'a day corrected by two people: the second one has to look again');
  // sen: the month is the sum of its lines
  if (T.slice(8) > '01') { const at2 = (await row(a.id)).cells[T.slice(8)].at; await act(boss, 'adjust', { user: a.id, day: T, d: 0.5, ot: 0, at: at2 }); await act(boss, 'adjust', { user: a.id, day: Y, d: 0.5, ot: 0 }); const r = await row(a.id); ok(r.pay === 128.17 && Math.round((r.cells[T.slice(8)].w + r.cells[Y.slice(8)].w) * 100) === 12817, 'two half days of 128.17 = 128.17, also day by day (' + r.pay + ')') }
  // paid twice with the same amount keeps the first day
  const p0 = (await row(a.id)).pay; await act(boss, 'pay', { user: a.id, month: m, amount: p0 }); sql('UPDATE z3_paid SET ts = ts - 86400000 WHERE user_id = ?', a.id); const on = (await row(a.id)).paid.on; await act(hr.ck, 'pay', { user: a.id, month: m, amount: p0 }); ok((await row(a.id)).paid.on === on && on === Y, 'marked as paid again: the first date stays');
  // the first wage also pays earlier days; following the team from today must not take that away
  await act(boss, 'editUser', { id: b.id, team: '' }); sql("DELETE FROM z3_pay WHERE scope = 'all' OR (scope = 'user' AND target = ?)", b.id); sql('DELETE FROM z3_member WHERE user_id = ?', b.id); if (T.slice(8) > '01') { await act(boss, 'adjust', { user: b.id, day: Y, d: 1, ot: 0 }); await act(boss, 'setPay', { scope: 'user', id: b.id, start: T, rate: 90 }); const p1 = (await row(b.id)).pay; await act(boss, 'followTeam', { id: b.id }); ok(p1 === 90 && (await row(b.id)).pay === 90, 'first wage, then back to the team: the days before keep their pay') }
  // 60 sites in one text
  const many = await act(boss, 'roster', { date: K(9), groups: Array.from({ length: 60 }, (_, i) => ({ code: 'BIG' + i, users: i === 59 ? [a.id] : [] })) }); ok(many.j.count === 1 && (await st(boss, K(9))).assign.some(q => q.user === a.id), 'the 60th site of a long text is not lost'); for (const q of sql("SELECT id FROM z3_sites WHERE code LIKE 'BIG%'")) sql('UPDATE z3_sites SET active = 0 WHERE id = ?', q.id);
  // a site taken away: he hears about each of his days
  const s = (await act(boss, 'addSite', { code: 'CXA', req: 1 })).j.id; for (const d of [D1, D2]) await act(boss, 'assign', { user: b.id, site: s, date: d }); await act(boss, 'removeSite', { site: s }); ok((await nb(b.ck, 'off')).map(n => n.data.date).sort().join() === [D1, D2].join(), 'site removed: told for every planned day');
  // read = only what was on the screen
  const seen = Math.max(...(await st(b.ck)).notifs.map(n => n.created)); await new Promise(r => setTimeout(r, 5)); const s9 = (await act(boss, 'addSite', { code: 'CXB', req: 1 })).j.id; await act(boss, 'assign', { user: b.id, site: s9, date: D1 }); await act(b.ck, 'readAll', { ts: seen }); const nn = (await st(b.ck)).notifs; ok(nn.filter(n => !n.read).length === 1 && nn.find(n => !n.read).kind === 'assigned', 'a message that came in meanwhile stays unread');
  await act(b.ck, 'avail', { date: D2, yes: false }); ok((await act(boss, 'fill', { date: D2, pairs: [{ user: b.id, site: s9 }] })).j.count === 0, 'the smart plan never places somebody who is off'); }
// ---- Gemini on the changes themselves, 2026-12-27
{ const a = await join('gz1'), D1 = K(1), nb = async (ck, kind) => (await st(ck)).notifs.filter(n => n.kind === kind);
  const sA = (await act(boss, 'addSite', { code: 'GXA', req: 1, time: '08:00' })).j.id, sB = (await act(boss, 'addSite', { code: 'GXB', req: 1, time: '08:00' })).j.id;
  await act(boss, 'assign', { user: a.id, site: sB, date: T }); await act(boss, 'roster', { date: D1, groups: [{ site: sA, code: 'GXA', users: [a.id] }, { site: sB, code: 'GXB', time: '06:30', users: [] }] });
  const tm = await nb(a.ck, 'time'); ok(tm.length === 1 && tm[0].data.code === 'GXB' && (await st(boss, D1)).assign.some(q => q.user === a.id && q.site === sA), 'placed on A tomorrow, on B today: still hears that B starts earlier');
  await act(boss, 'adjust', { user: a.id, day: T, d: 1, ot: 0 }); const r = async () => (await call('/api/month?m=' + T.slice(0, 7), null, boss)).j.rows.find(q => q.id === a.id).cells[T.slice(8)], at = (await r()).at;
  await act(hr.ck, 'adjust', { user: a.id, day: T, d: 0.5, ot: 0, at }); ok((await act(boss, 'adjust', { user: a.id, day: T, clear: 1, at })).s === 409 && (await r()).at > at, 'clearing a day somebody just corrected is refused');
  ok((await act(boss, 'adjust', { user: a.id, day: T, clear: 1, at: (await r()).at })).s === 200, 'clearing with the newest figures works'); }
console.log(fails ? `${fails} FAILED` : 'ALL PASSED'); process.exit(fails ? 1 : 0);
