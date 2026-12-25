// HR: sees wages and who was where, may correct days and mark as paid, nothing else.
// Usage: node --no-warnings test/hr_test.mjs <SETUPCODE> <db file>
import { DatabaseSync } from 'node:sqlite';
const B = 'http://localhost:8787', db = new DatabaseSync(process.argv[3]);
let bad = 0; const ok = (c, m, x) => { console.log((c ? 'ok   ' : 'FAIL ') + m + (c || x === undefined ? '' : ' got ' + JSON.stringify(x))); if (!c) bad++ };
const call = async (p, b, ck) => { const r = await fetch(B + p, b ? { method: 'POST', headers: { 'content-type': 'application/json', ...(ck ? { cookie: ck } : {}) }, body: JSON.stringify(b) } : { headers: { cookie: ck || '' } }); return { j: await r.json(), ck: (r.headers.get('set-cookie') || '').split(';')[0], s: r.status } };
const boss = (await call('/api/setup', { code: process.argv[2], acc: 'kuan', name: 'Kuan', pin: '246810' })).ck, act = (x, ck = boss) => call('/api/act', x, ck);
await act({ type: 'newTeam', name: 'T', code: 'T100' }); const IMG = 'data:image/jpeg;base64,' + 'A'.repeat(400), C = {};
for (const n of ['hana', 'ali', 'bob']) C[n] = (await call('/api/signup', { invite: 'T100', name: n, acc: n, phone: '01', pin: '123456', avatar: IMG })).ck;
await act({ type: 'addSite', code: 'A1', req: 2 });
const s = (await call('/api/state', null, boss)).j, id = n => s.users.find(u => u.acc === n).id, A = s.sites[0].id, T = s.today, M = T.slice(0, 7);
await act({ type: 'setPay', scope: 'all', id: '', start: '2000-01-01', rate: 100 });
const sh = (n, day) => db.prepare('insert into z3_shift(id,user_id,date,t_in,t_out,site_id) values(?,?,?,?,?,?)').run('x' + Math.random(), id(n), day, Date.now() - 9 * 36e5, Date.now() - 36e5, A);
sh('ali', T); sh('bob', T); sh('hana', T); await act({ type: 'assign', user: id('hana'), site: A, date: s.date });
await act({ type: 'editUser', id: id('hana'), role: 'hr' });
const H = C.hana, h = (await call('/api/state', null, H)).j; ok(h.me.role === 'hr', 'role is HR');
ok(db.prepare('select count(*) n from z3_assign where user_id=?').get(id('hana')).n === 0, 'HR is taken off tomorrow\'s site');
ok(h.live === undefined && h.mine === undefined && !h.assign.length && !h.gaps.length && !h.avail.length && h.teams.every(t => !t.code) && h.reviews === undefined && h.users.length === 1, 'HR gets no planning data, invite codes or raise reminders');
const m = (await call('/api/month?m=' + M, null, H)).j, mb = (await call('/api/month?m=' + M, null, boss)).j;
ok(JSON.stringify(m) === JSON.stringify(mb), 'HR sees the same wages and days as the boss'); ok(m.rows.find(r => r.acc === 'ali').cells[T.slice(8)].s[0][2] === 'A1', 'with the site of every clock-in');
for (const b of [{ type: 'assign', user: id('ali'), site: A }, { type: 'move', user: id('ali'), to: A }, { type: 'fill', date: s.date, pairs: [{ user: id('ali'), site: A }] }, { type: 'unassign', user: id('ali'), site: A }, { type: 'roster', groups: [] }, { type: 'addSite', code: 'Z' }, { type: 'editSite', site: A, code: 'Z' }, { type: 'removeSite', site: A }, { type: 'setPay', scope: 'user', id: id('hana'), start: T, rate: 999 }, { type: 'delPay', id: 'x' }, { type: 'followTeam', id: id('ali') }, { type: 'review', user: id('ali') }, { type: 'newTeam', name: 'x', code: 'XXX' }, { type: 'editTeam', team: s.teams[0].id }, { type: 'editUser', id: id('hana'), role: 'boss' }, { type: 'deactivate', id: id('ali') }, { type: 'resetPin', id: id('ali'), pin: '111111' }, { type: 'avatar', id: id('ali'), data: IMG }, { type: 'avail', yes: true, date: s.date }, { type: 'punch', op: 'in' }, { type: 'confirm' }, { type: 'absent' }]) { const r = await act(b, H); ok(r.s === 403, 'HR may not: ' + b.type, r.s) }
ok((await call('/api/pay?scope=all', null, H)).s === 403 && (await call('/api/habits', null, H)).s === 403 && (await call('/api/place', { text: '3,101' }, H)).s === 403, 'nor open pay rules, the smart plan or site locations');
ok((await act({ type: 'adjust', user: id('ali'), day: T, d: .5, ot: 0 }, H)).s === 200 && (await call('/api/month?m=' + M, null, boss)).j.rows.find(r => r.acc === 'ali').pay === 50, 'HR corrects a day');
ok((await act({ type: 'pay', user: id('bob'), month: M, amount: 100 }, H)).s === 200 && (await call('/api/month?m=' + M, null, boss)).j.rows.find(r => r.acc === 'bob').paid.amount === 100, 'HR marks as paid');
ok((await act({ type: 'pay', user: id('bob'), month: M, undo: 1 }, H)).s === 200, 'and undoes it');
ok((await act({ type: 'adjust', user: id('hana'), day: T, d: 2, ot: 0 }, H)).j.error === 'ownpay' && (await act({ type: 'pay', user: id('hana'), month: M, amount: 100 }, H)).j.error === 'ownpay', 'but not for herself');
ok((await act({ type: 'adjust', user: id('ali'), day: T, d: 1, ot: 0 }, C.bob)).s === 403 && (await call('/api/month?m=' + M, null, C.bob)).j.rows.length === 1, 'workers unchanged: own row only');
await act({ type: 'editUser', id: id('bob'), role: 'manager' }); ok((await call('/api/month?m=' + M, null, C.bob)).s === 403 && (await act({ type: 'pay', user: id('ali'), month: M }, C.bob)).s === 403 && (await act({ type: 'adjust', user: id('ali'), day: T, d: 1 }, C.bob)).s === 403, 'managers still see no wages');
db.prepare('update z3_shift set t_in=?, t_out=NULL, date=? where user_id=?').run(Date.now() - 24 * 36e5, new Date(Date.now() + 8 * 36e5 - 864e5).toISOString().slice(0, 10), id('ali')); db.prepare('delete from z3_adjust').run();
await act({ type: 'punch', op: 'in' }, C.ali); ok((await call('/api/state', null, H)).j.notifs.some(n => n.kind === 'missed'), 'HR hears about a forgotten clock-out');
// who leads a site
const st = async ck => (await call('/api/state', null, ck)).j; await act({ type: 'addSite', code: 'PM1' }, C.bob); let q = await st(boss);
ok(q.sites.find(x => x.code === 'PM1').lead === id('bob') && !q.sites.find(x => x.code === 'A1').lead, 'a PM leads the site he adds');
await act({ type: 'roster', groups: [{ code: 'PM2', users: [] }] }, C.bob); ok((await st(boss)).sites.find(x => x.code === 'PM2').lead === id('bob'), 'also from a pasted roster');
ok((await act({ type: 'editSite', site: A, lead: id('bob') })).s === 200, 'boss puts a PM in charge'); q = await st(C.bob); const a1 = q.sites.find(x => x.id === A);
ok(a1.lead === id('bob') && a1.code === 'A1' && a1.req === 2 && q.notifs.filter(n => n.kind === 'lead').length === 1, 'the PM is told, nothing else on the site changes');
ok((await act({ type: 'editSite', site: A, lead: id('ali') })).s === 400 && (await act({ type: 'editSite', site: A, lead: id('hana') })).s === 400, 'a worker or HR cannot lead');
ok((await act({ type: 'editSite', site: A, lead: null })).s === 200 && (await st(boss)).sites.find(x => x.id === A).lead === null, 'and it can be cleared');
ok((await st(C.ali)).sites.every(x => x.lead === undefined) && (await st(H)).sites.every(x => x.lead === undefined), 'workers and HR data unchanged');
console.log(bad ? bad + ' FAILED' : 'ALL PASSED'); process.exit(bad ? 1 : 0);
