// Pay calculations against real scenarios. Run on a fresh database file:
//   node --no-warnings test/dev.mjs /tmp/p.db &   then   node --no-warnings test/pay_test.mjs SETUPCODE /tmp/p.db
import { DatabaseSync } from 'node:sqlite';
const B = 'http://localhost:8787', [, , CODE, FILE] = process.argv;
let fails = 0; const ok = (c, m, x) => { if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + m + (c || x === undefined ? '' : ' got ' + JSON.stringify(x))) };
async function call(path, body, ck) { const r = await fetch(B + path, body ? { method: 'POST', headers: { 'content-type': 'application/json', ...(ck ? { cookie: ck } : {}) }, body: JSON.stringify(body) } : { headers: ck ? { cookie: ck } : {} }); const sc = r.headers.get('set-cookie'); return { s: r.status, j: await r.json(), ck: sc ? sc.split(';')[0] : null } }
const IMG = 'data:image/jpeg;base64,' + Buffer.from('x').toString('base64');
const bk = (await call('/api/setup', { code: CODE, acc: 'boss', name: 'Boss', pin: '246810' })).ck;
const act = b => call('/api/act', b, bk), month = async m => (await call('/api/month?m=' + m, null, bk)).j;
await act({ type: 'newTeam', name: 'A', code: 'AAA' }); await act({ type: 'newTeam', name: 'New', code: 'NEW' });
const ck = {}; for (const [n, inv] of [['alex', 'AAA'], ['newa', 'NEW'], ['newb', 'NEW'], ['mover', 'AAA']]) ck[n] = (await call('/api/signup', { invite: inv, name: n, acc: n, phone: '1', pin: '174925', avatar: IMG })).ck;
const s = (await call('/api/state', null, bk)).j, id = n => s.users.find(u => u.acc === n).id, team = n => s.teams.find(t => t.name === n).id;
const db = new DatabaseSync(FILE), today = s.today;
const add = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) };
const KL = (day, h) => Date.parse(day + 'T00:00:00Z') - 8 * 3600e3 + h * 3600e3;
let seq = 0; const shift = (n, day, a, b, extra = 0) => db.prepare('INSERT INTO z3_shift (id,user_id,date,t_in,t_out,extra) VALUES (?,?,?,?,?,?)').run('t' + ++seq, id(n), day, KL(day, a), b == null ? null : KL(day, b), extra);
const row = async (n, m) => (await month(m)).rows.find(r => r.acc === n);
// last month is used so every day is in the past
const M = add(today.slice(0, 8) + '01', -1).slice(0, 7), D = n => M + '-' + String(n).padStart(2, '0');

// A. Alex: RM120 from the start, raised to RM150 from the 16th. Works 1-20, 9:00-18:00
await act({ type: 'setPay', scope: 'user', id: id('alex'), start: '2000-01-01', rate: 120 });
for (let d = 1; d <= 20; d++) shift('alex', D(d), 9, 18);
let r = await row('alex', M); ok(r.pay === 2400 && r.days === 20 && r.ot === 0, 'Alex 20 days x 120 = 2400', r.pay);
await act({ type: 'setPay', scope: 'user', id: id('alex'), start: D(16), rate: 150 });
r = await row('alex', M); ok(r.pay === 15 * 120 + 5 * 150, 'raise from the 16th: 15 x 120 + 5 x 150 = 2550', r.pay);
ok(JSON.stringify(r.dayParts) === '[[120,15],[150,5]]', 'the breakdown shows both wages', r.dayParts);

// B. new team: RM100 a day, overtime RM20 for the first 3 weeks, then RM25 by itself
const day0 = D(1), day21 = add(day0, 21);
ok((await act({ type: 'setPay', scope: 'team', id: team('New'), start: day0, rate: 100, ot: 20, then: { start: day21, ot: 25 } })).s === 200, 'one save sets both steps');
for (const d of [day0, add(day0, 20), day21]) shift('newa', d, 9, 20); // 11 h = 2 h overtime
r = await row('newa', M); ok(r.pay === 300 + 2 * 20 + 2 * 20 + 2 * 25, 'OT 20 up to day 21, 25 from day 22: 300 + 40 + 40 + 50 = 430', r.pay);
await act({ type: 'setPay', scope: 'user', id: id('newb'), start: day0, rate: 130 }); shift('newb', D(2), 9, 20);
r = await row('newb', M); ok(r.pay === 130 + 40 && r.own, 'personal wage, team overtime: 130 + 2 x 20 = 170', r.pay);

// C. emergency call-out: 9-18 on site A, then 22:00-02:00
shift('mover', D(3), 9, 18); shift('mover', D(3), 22, 26, 1);
await act({ type: 'setPay', scope: 'team', id: team('A'), start: '2000-01-01', rate: 110 });
r = await row('mover', M); ok(r.days === 1 && r.ot === 4 && r.pay === 110 + 100, '9-18 plus 22-02 = 1 day + 4 h overtime = 210', [r.days, r.ot, r.pay]);
shift('mover', D(5), 8.5, null); r = await row('mover', M);
ok(r.cells['05'].d === 1 && r.cells['05'].ot === 0 && r.cells['05'].miss === 1, 'forgotten clock-out: counts 1 day, no overtime, flagged', r.cells['05']);

// D. first wage entered late still covers the days before it
await act({ type: 'editUser', id: id('mover'), team: team('New') });
r = await row('mover', M); ok(r.pay === 2 * 110 + 100, 'moving to another team today does not touch last month', r.pay);
db.prepare('DELETE FROM z3_pay WHERE target = ?').run(team('A'));
await act({ type: 'setPay', scope: 'team', id: team('A'), start: today, rate: 90 });
r = await row('mover', M); ok(r.pay === 2 * 90 + 100, 'a first wage entered today also counts for earlier days', r.pay);

// E. follow the team again
await act({ type: 'followTeam', id: id('alex') }); r = await row('alex', M);
ok(r.pay === 2550, 'back to team rules: the past stays 2550', r.pay);
let pi = (await call('/api/pay?scope=user&id=' + id('alex'), null, bk)).j; ok(pi.cur.rate === 90 && pi.cur.src.rate === 'team', 'from today Alex gets the team wage', pi.cur);
await act({ type: 'setPay', scope: 'user', id: id('alex'), start: today, rate: 155 }); pi = (await call('/api/pay?scope=user&id=' + id('alex'), null, bk)).j;
ok(pi.cur.rate === 155 && pi.cur.src.ot !== 'user', 'personal wage again, overtime still follows the team', pi.cur);

// F. planned change is shown and can be cancelled
await act({ type: 'setPay', scope: 'user', id: id('alex'), start: add(today, 21), rate: 170 }); pi = (await call('/api/pay?scope=user&id=' + id('alex'), null, bk)).j;
ok(pi.next && pi.next.start === add(today, 21) && pi.next.rate === 170, 'next automatic change is shown', pi.next);
await act({ type: 'delPay', id: pi.rules.find(x => x.start > today).id }); ok((await call('/api/pay?scope=user&id=' + id('alex'), null, bk)).j.next === null, 'and can be cancelled');
const all = (await call('/api/pay', null, bk)).j; ok(all.teams.length === 2 && all.users.some(u => u.id === id('alex')) && !all.users.some(u => u.id === id('newa')), 'rule list: 2 teams, only people with personal rules', all.users.length);

// G. paying
ok((await act({ type: 'pay', user: id('alex'), month: M, amount: 1 })).j.error === 'changed', 'an out-of-date amount is refused');
ok((await act({ type: 'pay', user: id('alex'), month: M, amount: 2550 })).j.amount === 2550, 'month marked as paid');
await act({ type: 'adjust', user: id('alex'), day: D(21), d: 1, ot: 0 }); r = await row('alex', M);
ok(r.paid.amount === 2550 && r.pay === 2700, 'paid amount stays 2550 after a later correction; 150 still to pay', [r.paid, r.pay]);
await act({ type: 'pay', user: id('alex'), month: M, amount: 2700 }); ok((await row('alex', M)).paid.amount === 2700, 'difference paid');
await act({ type: 'pay', user: id('alex'), month: M, undo: 1, back: 2550 }); ok((await row('alex', M)).paid.amount === 2550, 'undo goes one step back');
await act({ type: 'pay', user: id('alex'), month: M, undo: 1 }); ok((await row('alex', M)).paid === null, 'undo removes the payment');
const mine = (await call('/api/month?m=' + M, null, ck.alex)).j; ok(mine.rows.length === 1 && mine.rows[0].pay === 2700, 'worker sees the same amount as the boss', mine.rows[0].pay);
ok((await call('/api/act', { type: 'pay', user: id('alex'), month: M }, ck.alex)).s === 403 && (await call('/api/act', { type: 'setPay', scope: 'user', id: id('alex'), start: today, rate: 999 }, ck.alex)).s === 403, 'worker cannot pay or raise himself');
// H. raise from a future day: nothing before it moves
const w0 = (await row('newa', M)).pay; await act({ type: 'setPay', scope: 'user', id: id('newa'), start: add(today, 2), rate: 200 });
ok((await row('newa', M)).pay === w0, 'a raise set for the day after tomorrow changes no earlier pay');
// I. reminders
const rv = async () => (await call('/api/state', null, bk)).j.reviews; ok((await rv()).length === 0, 'no reminder for new people');
const joined = (n, d) => db.prepare('UPDATE z3_users SET created = ? WHERE id = ?').run(KL(d, 12), id(n));
joined('newb', add(today, -20)); ok((await rv()).length === 0, 'day 20: not yet');
db.prepare('DELETE FROM z3_pay WHERE target = ?').run(id('newb')); joined('newb', add(today, -21)); let q = await rv(); ok(q.length === 1 && q[0].n === 3 && q[0].unit === 'w', '3 weeks: reminder', q);
await act({ type: 'review', user: id('newb') }); ok((await rv()).length === 0, 'not now: quiet');
db.prepare('UPDATE z3_review SET day = ?').run(add(today, -150)); joined('newb', add(today, -200)); q = await rv(); ok(q.length === 1 && q[0].n === 6 && q[0].unit === 'm', '6 months: reminded again', q);
await act({ type: 'setPay', scope: 'user', id: id('newb'), start: today, rate: 140 }); ok((await rv()).length === 0, 'after a raise the reminder is gone');
ok((await call('/api/state', null, ck.newb)).j.reviews === undefined && (await call('/api/act', { type: 'review', user: id('newb') }, ck.newb)).s === 403, 'workers never see reminders');
console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
