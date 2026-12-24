// Clock-in with photo + position. Fresh database:
//   node --no-warnings test/dev.mjs /tmp/c.db &   then   node --no-warnings test/clock_test.mjs SETUPCODE /tmp/c.db
import { DatabaseSync } from 'node:sqlite';
const B = 'http://localhost:8787', [, , CODE, FILE] = process.argv; let fails = 0;
const ok = (c, m, x) => { if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + m + (c || x === undefined ? '' : ' got ' + JSON.stringify(x))) };
async function call(p, b, ck) { const r = await fetch(B + p, b ? { method: 'POST', headers: { 'content-type': 'application/json', ...(ck ? { cookie: ck } : {}) }, body: JSON.stringify(b) } : { headers: ck ? { cookie: ck } : {} }); const sc = r.headers.get('set-cookie'); let j = {}; try { j = await r.clone().json() } catch {} return { s: r.status, j, type: r.headers.get('content-type'), size: (await r.arrayBuffer()).byteLength, ck: sc ? sc.split(';')[0] : null } }
const IMG = 'data:image/jpeg;base64,' + Buffer.from('fakejpeg').toString('base64'), act = (ck, b) => call('/api/act', b, ck);
const bk = (await call('/api/setup', { code: CODE, acc: 'boss', name: 'Boss', pin: '246810' })).ck;
await act(bk, { type: 'newTeam', name: 'A', code: 'AAA' });
const ck = {}; for (const n of ['ali', 'bala', 'chen', 'dan', 'mgr']) ck[n] = (await call('/api/signup', { invite: 'AAA', name: n, acc: n, phone: '1', pin: '111111', avatar: IMG })).ck;
let s = (await call('/api/state', null, bk)).j; const id = n => s.users.find(u => u.acc === n).id, today = s.today;
await act(bk, { type: 'editUser', id: id('mgr'), role: 'manager' });
const ago = m => new Date(Date.now() + 8 * 3600e3 - m * 60e3), hm = d => d.toISOString().slice(11, 16), sameDay = ago(25).toISOString().slice(0, 10) === today;
await act(bk, { type: 'addSite', code: 'KEP', name: 'Kepong', time: hm(ago(25)) + ' Meet', req: 3, loc: { lat: 3.21, lng: 101.63, place: 'Kepong' } });
await act(bk, { type: 'addSite', code: 'NOLOC', name: 'x', time: 'morning', req: 1 });
s = (await call('/api/state', null, bk)).j; const kep = s.sites.find(x => x.code === 'KEP').id, nol = s.sites.find(x => x.code === 'NOLOC').id;
for (const n of ['ali', 'bala', 'dan']) await act(bk, { type: 'assign', user: id(n), site: kep, date: today });
await act(bk, { type: 'assign', user: id('chen'), site: nol, date: today });
await act(bk, { type: 'setPay', scope: 'all', start: '2000-01-01', rate: 100 });
const log = async (who = bk, d = '') => (await call('/api/clock' + (d && '?date=' + d), null, who)).j, near = { lat: 3.2105, lng: 101.6305, acc: 20 }, away = { lat: 3.139, lng: 101.6869, acc: 30 };

// consent first
ok((await call('/api/state', null, ck.ali)).j.consent === false, 'a new worker has not agreed yet');
let r = await act(ck.ali, { type: 'punch', op: 'in', photo: IMG, ...near }); let L = await log(); let row = L.rows.find(x => x.name === 'ali');
ok(r.s === 200 && row && !row.pin.took && row.pin.lat === null && row.pin.acc === null, 'without agreeing: clock-in works, photo and position are not stored', row);
await act(ck.ali, { type: 'punch', op: 'out' });
for (const n of ['ali', 'bala', 'chen']) await act(ck[n], { type: 'consent' });
ok((await call('/api/state', null, ck.ali)).j.consent === true && (await act(ck.mgr, { type: 'consent' })).s === 403, 'agreeing is kept; only for workers');

// at the site
r = await act(ck.bala, { type: 'punch', op: 'in', photo: IMG, ...near }); L = await log(); row = L.rows.find(x => x.name === 'bala');
ok(r.j.far === false && row.pin.shot && row.pin.dist > 50 && row.pin.dist < 100, 'at the site: photo kept, about 78 m, not red', row.pin);
if (sameDay) ok(row.late >= 25 && row.late <= 26, '25 minutes after the start time is noted as late', row.late);
ok(!(await call('/api/state', null, bk)).j.notifs.some(n => n.kind === 'far'), 'no alarm for someone at the site');
// far away on the way out
r = await act(ck.bala, { type: 'punch', op: 'out', photo: IMG, ...away }); row = (await log()).rows.find(x => x.name === 'bala');
ok(r.s === 200 && r.j.far === true && row.out && row.pout.far && !row.pin.far && row.pout.dist > 9000 && row.pout.dist < 11000, 'clocking out 10 km away works but is red', r.j);
for (const [n, k] of [['boss', bk], ['manager', ck.mgr]]) { const x = (await call('/api/state', null, k)).j.notifs.filter(q => q.kind === 'far'); ok(x.length === 1 && x[0].data.op === 'out' && x[0].data.code === 'KEP', n + ' is told once', x) }
ok((await call('/api/state', null, ck.bala)).j.shifts[0].far === true, 'the worker sees the red mark too');
// far in + far out = one message
await act(ck.ali, { type: 'punch', op: 'in', site: kep, photo: IMG, ...away }); await act(ck.ali, { type: 'punch', op: 'out', photo: IMG, ...away });
ok((await call('/api/state', null, bk)).j.notifs.filter(q => q.kind === 'far' && q.data.name === 'ali').length === 1, 'far away for in and out = one message');
// poor GPS counts in the worker's favour; no site location; rubbish
await act(ck.ali, { type: 'punch', op: 'in', site: kep, lat: 3.225, lng: 101.63, acc: 900 }); row = (await log()).rows.filter(x => x.name === 'ali').pop();
ok(row.pin.dist > 1000 && !row.pin.far && !row.pin.took, 'weak GPS (1.7 km, +-900 m) is not called far; missing photo is noted', row.pin); await act(ck.ali, { type: 'punch', op: 'out' });
r = await act(ck.chen, { type: 'punch', op: 'in', photo: 'data:text/html;base64,PHNjcmlwdD4=', lat: 999, lng: 'x', acc: -5 }); row = (await log()).rows.find(x => x.name === 'chen');
ok(r.s === 200 && !row.pin.took && row.pin.lat === null && row.noLoc && row.late === 0, 'bad photo and bad position are dropped, clock-in still counts', row);
const big = 'data:image/jpeg;base64,' + 'A'.repeat(90000); await act(ck.chen, { type: 'punch', op: 'out', photo: big, ...near }); row = (await log()).rows.find(x => x.name === 'chen');
ok(row.out && !row.pout.took && row.pout.dist === null && row.pout.lat, 'an oversized photo is dropped; a site without location has no distance', row.pout);
// who is missing
L = await log(ck.mgr); ok(L.none.length === 1 && L.none[0].name === 'dan' && (!sameDay || L.none[0].late >= 25), 'manager sees who has not clocked in', L.none);
ok((await log(bk, '2020-01-01')).rows.length === 0 && (await log(bk, "x' OR 1=1")).date === today, 'other days; a bad date means today');
// two taps at once
const two = await Promise.all([1, 2].map(() => act(ck.dan, { type: 'punch', op: 'in' }))); ok(two.every(x => x.s === 200) && (await log()).rows.filter(x => x.name === 'dan').length === 1, 'double tap = one clock-in');
// who may look at photos
const sid = (await log()).rows.find(x => x.name === 'bala').id, shot = k => call(`/api/shot/${sid}/in`, null, k);
ok((await shot(bk)).type === 'image/jpeg' && (await shot(ck.mgr)).s === 200 && (await shot(ck.bala)).size === 8, 'boss, manager and the worker himself can open the photo');
ok((await shot(ck.ali)).s === 403 && (await shot(null)).s === 401 && (await call('/api/clock', null, ck.ali)).s === 403, 'other workers and strangers cannot');
// money: a late, far, photo-less clock-in is worth the same day as before
const m = (await call('/api/month', null, bk)).j; const pay = n => m.rows.find(x => x.name === n);
ok(['ali', 'bala', 'chen', 'dan'].every(n => pay(n).days === 1 && pay(n).pay === 100), 'pay is not touched by late or far', m.rows.map(x => [x.name, x.days, x.pay]));
ok(pay('bala').cells[today.slice(8)].far === 1 && pay('bala').cells[today.slice(8)].s[0][4] === 1 && !pay('chen').cells[today.slice(8)].far, 'the attendance sheet has the red mark');
// 3 months
const db = new DatabaseSync(FILE), old = Date.now() - 91 * 864e5; db.prepare("UPDATE z3_proof SET ts = ? WHERE shift_id = ? AND op = 'out'").run(old, sid);
await fetch(B + '/__cron'); row = (await log()).rows.find(x => x.name === 'bala');
ok(!row.pout.shot && row.pout.took && row.pout.lat === null && row.pout.far && row.pin.shot, 'after 90 days photo and position are gone, the red mark stays, newer ones stay', row);
// upgrade must not bring back pay rules the boss deleted
db.prepare("UPDATE z3_users SET rate = 55 WHERE acc = 'ali'").run(); db.prepare("UPDATE z3_config SET v = '6' WHERE k = 'schema'").run(); await fetch(B + '/__cron');
ok(db.prepare("SELECT COUNT(*) n FROM z3_pay WHERE id LIKE 'm_%'").get().n === 0 && db.prepare("SELECT v FROM z3_config WHERE k = 'schema'").get().v === '7', 'upgrading does not bring old pay rules back');
console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
