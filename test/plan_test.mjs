// Smart plan, live board and "earned today". Usage: node --no-warnings test/plan_test.mjs <SETUPCODE> <db file>
import { DatabaseSync } from 'node:sqlite';
const B = 'http://localhost:8787', db = new DatabaseSync(process.argv[3]);
let bad = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++ };
const call = async (p, b, ck) => { const r = await fetch(B + p, b ? { method: 'POST', headers: { 'content-type': 'application/json', ...(ck ? { cookie: ck } : {}) }, body: JSON.stringify(b) } : { headers: { cookie: ck || '' } }); return { j: await r.json(), ck: (r.headers.get('set-cookie') || '').split(';')[0], s: r.status } };
const boss = (await call('/api/setup', { code: process.argv[2], acc: 'kuan', name: 'Kuan', pin: '246810' })).ck, act = (x, ck = boss) => call('/api/act', x, ck);
await act({ type: 'newTeam', name: 'T', code: 'T100' });
const IMG = 'data:image/jpeg;base64,/9j/4AAQSkZJRg' + 'A'.repeat(400), W = [];
for (let i = 0; i < 6; i++) { const r = await call('/api/signup', { invite: 'T100', name: 'W' + i, acc: 'w' + i, phone: '01', pin: '135246', avatar: IMG }); W.push(r.ck) }
for (const [c, req] of [['A1', 2], ['B1', 2]]) await act({ type: 'addSite', code: c, req });
let s = (await call('/api/state', null, boss)).j; const id = n => s.users.find(u => u.acc === 'w' + n).id, [A, Z] = s.sites.map(x => x.id), T = s.today, M = s.date;
ok(s.live === undefined, 'tomorrow has no clock-in list'); ok(/^\d{4}-\d\d-\d\d$/.test(s.users[0].joined), 'join date is sent');
await act({ type: 'editUser', id: id(5), role: 'manager' });
db.prepare('insert into z3_assign (date, user_id, site_id, confirmed, absent) values(?,?,?,0,0)').run(new Date(Date.parse(T) - 864e5).toISOString().slice(0, 10), id(1), Z);
const h = await call('/api/habits?date=' + M, null, boss); ok(h.s === 200 && h.j.rows.length === 1 && h.j.rows[0][1] === Z, 'habits: last site');
ok((await call('/api/habits', null, W[0])).s === 403, 'worker may not read habits'); ok((await call('/api/habits', null, W[5])).s === 200, 'manager may');
await act({ type: 'assign', user: id(0), site: A, date: M }); await act({ type: 'avail', date: M, yes: false }, W[4]);
db.prepare('insert or replace into z3_avail values(?,?,0)').run(M, id(4));
db.prepare('insert into z3_gaps (id, date, site_id, prev_name, reason, time, created) values(?,?,?,?,?,?,?)').run('g1', M, A, 'x', 'sick', '08:00', 1); db.prepare('insert into z3_gaps (id, date, site_id, prev_name, reason, time, created) values(?,?,?,?,?,?,?)').run('g2', M, A, 'y', 'sick', '08:00', 2);
ok((await act({ type: 'fill', date: M, pairs: [{ user: id(1), site: Z }] }, W[0])).s === 403, 'worker may not fill');
const f = await act({ type: 'fill', date: M, pairs: [{ user: id(0), site: Z }, { user: id(1), site: Z }, { user: id(1), site: A }, { user: id(2), site: A }, { user: id(4), site: A }, { user: 'nobody', site: A }, { user: id(3), site: 'nowhere' }, { user: id(5), site: A }] });
s = (await call('/api/state', null, boss)).j; const at = n => (s.assign.find(a => a.user === id(n)) || {}).site;
ok(f.j.count === 2, 'only free workers are placed: ' + f.j.count); ok(at(0) === A, 'nobody is moved away from a site'); ok(at(1) === Z && at(2) === A, 'right sites');
ok(!at(4), 'someone on leave stays free'); ok(!at(5), 'a manager is not a worker'); ok(s.gaps.length === 1, 'one gap is closed for one person: ' + s.gaps.length);
const n1 = (await call('/api/state', null, W[1])).j; ok(n1.notifs.filter(n => n.kind === 'assigned').length === 1, 'the worker is told once'); ok(n1.live === undefined, 'a worker gets no list of everyone');
ok((await act({ type: 'fill', date: '2020-01-01', pairs: [{ user: id(3), site: A }] })).s >= 400, 'not in the past'); ok((await act({ type: 'fill', date: M, pairs: 'x' })).j.count === 0, 'nonsense is ignored');
// earned today = payroll page
await act({ type: 'setPay', scope: 'all', id: '', start: '2000-01-01', rate: 120, ot: 20, hours: 8 });
await act({ type: 'punch', op: 'in' }, W[1]); let m = (await call('/api/state', null, W[1])).j.mine; ok(m.rate === 120 && m.hours === 8 && m.month === 1, 'own wage terms');
const day = db.prepare('select date from z3_shift').get().date;
db.prepare('update z3_shift set t_in = t_in - ?').run(10 * 3600e3); await act({ type: 'punch', op: 'out' }, W[1]);
m = (await call('/api/state', null, W[1])).j.mine; let pay = (await call('/api/month?m=' + day.slice(0, 7), null, W[1])).j.rows[0].pay; ok(m.earned === 160 && pay === 160, `earned today = payroll: ${m.earned} / ${pay}`);
await act({ type: 'adjust', user: id(1), day, d: .5, ot: 0 }); m = (await call('/api/state', null, W[1])).j.mine; pay = (await call('/api/month?m=' + day.slice(0, 7), null, W[1])).j.rows[0].pay; ok(m.earned === 60 && pay === 60 && m.fixed, `after a correction: ${m.earned} / ${pay}`);
const L = (await call('/api/state?date=' + T, null, W[5])).j; ok(L.live.length === 1 && L.live[0].user === id(1), 'manager sees who came'); ok(L.mine === undefined && !/"rate"|"earned"/.test(JSON.stringify(L)), 'manager sees no wages');
console.log(bad ? bad + ' FAILED' : 'ALL PASSED'); process.exit(bad ? 1 : 0);
