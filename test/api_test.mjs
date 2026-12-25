// API checks for Zenyf 3. Run against a fresh database:
//   node --no-warnings test/dev.mjs /tmp/t.db &   then   node test/api_test.mjs SETUPCODE
const B = 'http://localhost:8787';
const CODE = process.argv[2];
let fails = 0;
const ok = (c, m) => { if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + m) };
async function call(path, body, ck) {
  const r = await fetch(B + path, body ? { method: 'POST', headers: { 'content-type': 'application/json', ...(ck ? { cookie: ck } : {}) }, body: JSON.stringify(body) } : { headers: ck ? { cookie: ck } : {} });
  const sc = r.headers.get('set-cookie'); let j = {}; try { j = await r.json() } catch {}
  return { s: r.status, j, ck: sc ? sc.split(';')[0] : null };
}
const IMG = 'data:image/jpeg;base64,' + Buffer.from('fakejpeg').toString('base64');
const act = (ck, b) => call('/api/act', b, ck);
const st = (ck, d) => call('/api/state' + (d ? '?date=' + d : ''), null, ck);

ok((await call('/api/setup')).j.needed === true, 'fresh install asks for owner setup');
ok((await call('/api/setup', { code: 'WRONG', acc: 'kuan', name: 'Kuan', pin: '174925' })).s === 403, 'wrong setup code refused');
const boss = await call('/api/setup', { code: CODE.toLowerCase(), acc: 'kuan', name: 'Kuan', pin: '246810' });
ok(boss.s === 200 && boss.ck, 'owner created with setup code (any letter case)');
ok((await call('/api/setup', { code: CODE, acc: 'x2', name: 'X', pin: '174925' })).s === 409, 'setup cannot run twice');
ok((await call('/api/setup')).j.needed === false, 'setup no longer needed');
ok((await call('/api/login', { acc: 'kuan', pin: '000000' })).s === 401, 'wrong PIN refused');
const B1 = (await call('/api/login', { acc: 'KUAN', pin: '246810' }));
ok(B1.s === 200, 'boss logs in (account ID not case sensitive)');
const bk = B1.ck;
ok((await st(null)).s === 401, 'state needs login');

ok((await act(bk, { type: 'newTeam', name: 'Team A', code: 'a888' })).s === 200, 'boss creates team');
ok((await act(bk, { type: 'newTeam', name: 'Team X', code: 'A888' })).j.error === 'codetaken', 'duplicate invite code refused');
ok((await call('/api/invite?code=A888')).j.team === 'Team A', 'invite code resolves to team');
ok((await call('/api/signup', { invite: 'NOPE', name: 'Ali', acc: 'ali', phone: '01', pin: '135246', avatar: IMG })).j.error === 'invite', 'signup needs valid invite');
ok((await call('/api/signup', { invite: 'A888', name: 'Ali', acc: 'ali', phone: '01', pin: '135246' })).j.error === 'image', 'signup needs face photo');
const w1 = await call('/api/signup', { invite: 'a888', name: 'Ali <b>', acc: 'ali', phone: '012', pin: '135246', avatar: IMG });
ok(w1.s === 200 && w1.ck, 'worker signs up with invite + photo');
ok((await call('/api/signup', { invite: 'A888', name: 'Ali2', acc: 'ALI', phone: '01', pin: '135246', avatar: IMG })).j.error === 'acctaken', 'account ID unique');
const w2 = await call('/api/signup', { invite: 'A888', name: 'Bala', acc: 'bala', phone: '013', pin: '642975', avatar: IMG });
const w3 = await call('/api/signup', { invite: 'A888', name: 'Chen', acc: 'chen', phone: '014', pin: '417283', avatar: IMG });

let s = (await st(bk)).j;
const ali = s.users.find(u => u.acc === 'ali'), bala = s.users.find(u => u.acc === 'bala'), chen = s.users.find(u => u.acc === 'chen');
ok(s.users.length === 4 && ali.teamId === s.teams[0].id, 'boss sees everyone, worker in the invite team');
ok(s.notifs.some(n => n.kind === 'joined'), 'boss notified of new member');
ok(s.teams[0].code === 'A888', 'boss sees invite codes');

ok((await act(w1.ck, { type: 'addSite', code: 'KUL21' })).s === 403, 'worker cannot add site');
ok((await act(bk, { type: 'addSite', code: 'KUL21', name: 'Oracle', time: '08:30', req: 2, note: 'PPE' })).s === 200, 'boss adds site');
ok((await act(bk, { type: 'addSite', code: 'MY352', name: 'Hall B', req: 1 })).s === 200, 'boss adds second site');
s = (await st(bk)).j;
const [s1, s2] = s.sites;
const d = s.date;
ok((await act(w1.ck, { type: 'assign', user: bala.id, site: s1.id, date: d })).s === 403, 'worker cannot assign');
ok((await act(bk, { type: 'assign', user: ali.id, site: s1.id, date: d })).s === 200, 'boss assigns Ali to KUL21');
ok((await act(bk, { type: 'assign', user: bala.id, site: s1.id, date: d })).s === 200, 'boss assigns Bala to KUL21');
ok((await act(bk, { type: 'assign', user: chen.id, site: s2.id, date: d })).s === 200, 'boss assigns Chen to MY352');

// promote Chen to manager, check manager limits
ok((await act(bk, { type: 'editUser', id: chen.id, role: 'manager' })).s === 200, 'boss promotes Chen to manager');
const mk = (await call('/api/login', { acc: 'chen', pin: '417283' })).ck;
let ms = (await st(mk, d)).j;
ok(ms.me.role === 'manager' && (await call('/api/month', null, mk)).s === 403 && ms.users.every(u => u.rate === undefined || u.id === ms.me.id), 'manager sees no wages');
ok(ms.teams.every(t => t.code === undefined), 'manager does not see invite codes');
ok((await act(mk, { type: 'newTeam', name: 'T', code: 'TTT' })).s === 403, 'manager cannot create teams');
ok((await act(mk, { type: 'setPay', scope: 'user', id: ali.id, start: '2026-01-01', rate: 999 })).s === 403 && (await call('/api/pay', null, mk)).s === 403, 'manager cannot see or change wages');
ok((await act(mk, { type: 'move', user: bala.id, from: s1.id, to: s2.id, date: d })).s === 200, 'manager moves Bala to MY352');

// worker view is limited
let ws = (await st(w1.ck, d)).j;
ok(ws.me.acc === 'ali' && ws.users.every(u => u.id === ali.id || ws.assign.some(a => a.user === u.id)), 'worker only sees self and site teammates');
ok(ws.teams.every(t => t.code === undefined) && ws.gaps.length === 0, 'worker sees no codes or gaps');
ok(ws.notifs.some(n => n.kind === 'assigned'), 'worker notified of assignment');
const { mine, ...others } = ws; // `mine` = the worker's own wage terms, which he also sees on his pay page
ok(mine && !JSON.stringify(others).includes('"rate"') && (await call('/api/pay?scope=user&id=' + ali.id, null, w1.ck)).s === 403, 'the worker page holds nobody else\'s wages');

// worker actions
ok((await act(w1.ck, { type: 'confirm', date: d })).s === 200, 'worker confirms shift');
ok((await act(w1.ck, { type: 'absent', date: d })).s === 200, 'worker reports absent');
ms = (await st(mk, d)).j;
ok(ms.notifs.some(n => n.kind === 'absent'), 'manager notified of absence');
ok((await act(w1.ck, { type: 'avail', yes: true })).s === 200, 'worker books tomorrow');
ok((await st(w1.ck)).j.availTomorrow === true, 'booking saved');
const inn = x => act(w1.ck, { type: 'punch', op: 'in', ...x }), out = () => act(w1.ck, { type: 'punch', op: 'out' });
ok((await out()).j.error === 'noshift', 'cannot clock out before clocking in');
const p1 = await inn(), p1b = await inn(); ws = (await st(w1.ck)).j;
ok(p1.s === 200 && p1b.j.already && ws.shifts.length === 1 && !ws.shifts[0].out, 'double tap makes one clock-in only');
const two = await Promise.all([out(), out()]);
ok(two.some(x => x.s === 200) && (await st(w1.ck)).j.shifts[0].out, 'clock out');
ok((await inn()).j.extra === false, 'back on the same site soon after = carried on, not an emergency'); await out();
const p2 = await inn({ site: s2.id }); ws = (await st(w1.ck)).j;
ok(p2.j.extra === true && ws.shifts.length === 3 && ws.shifts[2].code === 'MY352' && ws.shifts[2].extra, 'worker clocks in again at another site without approval');
s = (await st(bk)).j; ms = (await st(mk)).j;
ok(s.notifs.some(n => n.kind === 'extra' && n.data.code === 'MY352') && ms.notifs.some(n => n.kind === 'extra'), 'boss and manager are told about the extra clock-in'); await out();
ok((await inn({ place: 'Shah Alam <b>' })).j.extra === true && (await st(w1.ck)).j.shifts.pop().code === 'Shah Alam <b>', 'a place that is not in the list can be typed'); await out();
let mo = (await call('/api/month', null, w1.ck)).j;
ok(mo.rows.length === 1 && mo.rows[0].days === 1 && mo.rows[0].next === null, 'several clock-ins = one worked day; worker sees only own month');
const today = ws.today;
ok((await act(w1.ck, { type: 'adjust', user: ali.id, day: today, d: 2, ot: 5 })).s === 403, 'worker cannot change attendance');
ok((await act(mk, { type: 'adjust', user: ali.id, day: today, d: 2, ot: 5 })).s === 403, 'manager cannot change attendance');
ok((await act(bk, { type: 'setPay', scope: 'user', id: ali.id, start: '2000-01-01', rate: 100 })).s === 200, 'boss sets a daily wage');
ok((await act(bk, { type: 'adjust', user: ali.id, day: today, d: 0.5, ot: 3 })).s === 200, 'boss corrects a day to half + 3h OT');
ok((await act(bk, { type: 'adjust', user: ali.id, day: today, d: 0.7, ot: 0 })).j.error === 'value', 'odd day values refused');
ok((await act(bk, { type: 'setPay', scope: 'all', start: '2000-01-01', ot: 20, hours: 8, half: 4 })).s === 200, 'boss sets the default pay rules');
ok((await act(bk, { type: 'setPay', scope: 'all', start: 'soon', ot: 20 })).j.error === 'value' && (await act(bk, { type: 'setPay', scope: 'user', id: ali.id, start: '2026-01-01', rate: -5 })).j.error === 'value', 'bad dates and negative wages refused');
mo = (await call('/api/month', null, bk)).j;
let row = mo.rows.find(r => r.id === ali.id);
ok(row.days === 0.5 && row.ot === 3 && row.pay === 110, 'pay = 0.5 x 100 + 3 x 20 = 110');
await act(bk, { type: 'adjust', user: ali.id, day: today, clear: 1 });
row = (await call('/api/month', null, bk)).j.rows.find(r => r.id === ali.id);
ok(row.days === 0.5 && row.ot === 0, 'undo returns to clock data (seconds of work = half day under the new rule)');
ok((await act(w1.ck, { type: 'roster', groups: [] })).s === 403, 'worker cannot paste a roster');
let ro = await act(mk, { type: 'roster', date: '2027-01-05', groups: [{ site: s1.id, users: [ali.id], time: '9:00am' }, { code: 'KUL99 night', users: [bala.id, ali.id, 'nobody'], missing: 1 }] });
let rs = (await st(mk, '2027-01-05')).j;
ok(ro.j.count === 2 && rs.sites.some(x => x.code === 'KUL99 night' && x.req === 2) && rs.assign.find(a => a.user === ali.id).site === s1.id && rs.sites.find(x => x.id === s1.id).time === '9:00am', 'pasted roster assigns people, makes the new site, ignores strangers and repeats');
ok((await act(mk, { type: 'punch', op: 'in' })).s === 403, 'manager has no clock-in');

// unassign -> gap -> fill
ok((await act(bk, { type: 'unassign', user: ali.id, site: s1.id, reason: 'sick', date: d })).s === 200, 'boss removes Ali (sick)');
s = (await st(bk, d)).j;
ok(s.gaps.length === 1 && s.gaps[0].reason === 'sick' && s.avail.find(a => a.user === ali.id).yes === false, 'gap opened, Ali marked off');
ok(s.notifs.some(n => n.kind === 'gap'), 'boss gets gap alert');
const r = await act(bk, { type: 'assign', user: ali.id, site: s1.id, date: d });
ok(r.j.filled === true && (await st(bk, d)).j.gaps.length === 0, 'assigning fills the gap');

// avatar, PINs, deactivate
ok((await act(w1.ck, { type: 'avatar', id: bala.id, data: IMG })).s === 403, 'worker cannot change others\' photo');
ok((await act(mk, { type: 'avatar', id: ali.id, data: IMG })).s === 200, 'manager can update a photo');
ok((await call('/api/avatar/' + ali.id, null, w1.ck)).s === 200, 'avatar served to signed-in users');
ok((await call('/api/avatar/' + ali.id)).s === 401, 'avatar needs login');
ok((await act(w1.ck, { type: 'changePin', old: '000000', pin: '926481' })).j.error === 'oldpin', 'change PIN needs current PIN');
ok((await act(w1.ck, { type: 'changePin', old: '135246', pin: '926481' })).s === 200, 'worker changes own PIN');
ok((await call('/api/login', { acc: 'ali', pin: '926481' })).s === 200, 'new PIN works');
ok((await act(bk, { type: 'resetPin', id: ali.id, pin: '739164' })).s === 200 && (await call('/api/login', { acc: 'ali', pin: '739164' })).s === 200, 'boss resets PIN');
ok((await act(bk, { type: 'editUser', id: s.me.id, role: 'worker' })).j.error === 'self', 'boss cannot demote self');
ok((await act(bk, { type: 'deactivate', id: bala.id })).s === 200, 'boss deactivates Bala');
ok((await call('/api/login', { acc: 'bala', pin: '642975' })).s === 401 && (await st(w2.ck)).s === 401, 'deactivated account is signed out');

// lockout
for (let i = 0; i < 8; i++) await call('/api/login', { acc: 'ali', pin: '000000' });
ok((await call('/api/login', { acc: 'ali', pin: '739164' })).j.error === 'locked', 'too many wrong PINs locks the account for a while');
ok((await call('/api/act', { type: 'readAll' }, bk)).s === 200, 'mark all read');
{ // swiping a notification away: only for this person, and it can come back
  const all = (await st(bk)).j.notifs, one = all[0];
  ok(all.length > 0 && (await act(bk, { type: 'hideNotif', id: one.id })).s === 200, 'notification swiped away');
  ok(!(await st(bk)).j.notifs.some(n => n.id === one.id), 'it stays away');
  ok((await act(bk, { type: 'hideNotif', id: one.id, off: true })).s === 200 && (await st(bk)).j.notifs[0].id === one.id, 'undo brings it back');
  ok((await act(bk, { type: 'hideNotif', id: 'nope' })).s === 400, 'unknown notification refused');
}
ok((await fetch(B + '/api/act', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example', cookie: bk }, body: '{"type":"readAll"}' })).status === 403, 'cross-site POST refused');
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);
