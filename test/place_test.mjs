// Site locations. Fresh database:  MOCK_MAPS=1 node --no-warnings test/dev.mjs /tmp/l.db   then   node test/place_test.mjs SETUPCODE
const B = 'http://localhost:8787', CODE = process.argv[2]; let fails = 0;
const ok = (c, m, x) => { if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + m + (c ? '' : ' got ' + JSON.stringify(x))) };
async function call(p, b, ck) { const r = await fetch(B + p, b ? { method: 'POST', headers: { 'content-type': 'application/json', ...(ck ? { cookie: ck } : {}) }, body: JSON.stringify(b) } : { headers: ck ? { cookie: ck } : {} }); const sc = r.headers.get('set-cookie'); return { s: r.status, j: await r.json(), ck: sc ? sc.split(';')[0] : null } }
const bk = (await call('/api/setup', { code: CODE, acc: 'boss', name: 'B', pin: '246810' })).ck, act = b => call('/api/act', b, bk), place = async t => (await call('/api/place', { text: t }, bk)).j;
await act({ type: 'newTeam', name: 'A', code: 'AAA' }); const wk = (await call('/api/signup', { invite: 'AAA', name: 'w', acc: 'ww', phone: '1', pin: '111111', avatar: 'data:image/jpeg;base64,eA==' })).ck;
let r = await place('AEON Mall Kepong\nhttps://maps.app.goo.gl/KEPONG'); ok(r.lat === 3.210555 && r.lng === 101.633777 && r.place === 'AEON Mall Kepong' && !r.approx, 'short link: exact pin, not the middle of the map', r);
r = await place('https://maps.app.goo.gl/CHERAS'); ok(r.lat === null && r.link === 'https://maps.app.goo.gl/CHERAS' && r.place.startsWith('Cheras LeisureMall, Jalan Manis 6'), 'link without coordinates keeps the link and the address', r);
r = await place('https://goo.gl/maps/OLD'); ok(r.lat === 3.05 && r.approx, 'map view only: marked as not exact', r);
r = await place('3.139003, 101.686855'); ok(r.lat === 3.139003 && r.lng === 101.686855, 'coordinates', r);
r = await place('https://www.google.com/maps?q=-8.65,115.21'); ok(r.lat === -8.65, 'q=lat,lng', r);
r = await place('https://waze.com/ul?ll=3.1%2C101.7&navigate=yes'); ok(r.lat === 3.1 && r.lng === 101.7, 'Waze link', r);
r = await place('Jalan Kepong 52100'); ok(r.loose && r.place === 'Jalan Kepong 52100', 'plain address: marked as text only', r);
for (const x of ['https://evil.example/maps/@3.1,101.7', 'http://169.254.169.254/latest', 'https://google.com.evil.example/maps', 'https://goo.gl/other', 'https://maps.app.goo.gl/DEAD']) ok((await place(x)).error === 'maplink', 'refused: ' + x);
r = await place('https://maps.app.goo.gl/EVIL'); ok(r.lat === null, 'a redirect away from Google is not followed', r);
// every shape of link people really paste; [text, lat, lng, name, exact?]
const D = '/@3.2130859,101.6389548,17z/data=!3m1!4b1!4m6!3m5!1s0x31cc:0x5c!8m2!3d3.2130859!4d101.6389548!16s%2Fg%2F1x';
for (const [t, la, ln, nm, exact] of [
  ['https://www.google.com/maps/place/AEON+Mall+Metro+Prima' + D + '?entry=ttu&g_ep=EgoyMDI2', 3.213086, 101.638955, 'AEON Mall Metro Prima', 1],
  ['www.google.com/maps/place/AEON+Mall+Metro+Prima' + D, 3.213086, 101.638955, 'AEON Mall Metro Prima', 1],
  ['google.com.my/maps/place/AEON' + D, 3.213086, 101.638955, 'AEON', 1],
  ['maps.app.goo.gl/KEPONG', 3.210555, 101.633777, 'AEON Mall Kepong', 1],
  ['https://maps.app.goo.gl/ROBOT', 3.1178, 101.6774, 'Mid Valley', 1],
  ["https://www.google.com/maps/place/3%C2%B012'47.1%22N+101%C2%B038'20.2%22E" + D, 3.213086, 101.638955, '', 1],
  ["https://www.google.com/maps/place/McDonald's+Kepong" + D, 3.213086, 101.638955, "McDonald's Kepong", 1],
  ['https://www.google.com/maps/dir//AEON+Mall/@3.2,101.6,14z/data=!4m8!4m7!1m0!1m5!1m1!1s0x31cc:0x5!2m2!1d101.638955!2d3.213086', 3.213086, 101.638955, '', 1],
  ['https://www.google.com/maps/@3.2130859,101.6389548,17z', 3.213086, 101.638955, '', 0],
  ['https://www.google.com/maps/search/kepong/@3.2,101.63,15z?entry=ttu', 3.2, 101.63, 'kepong', 0],
  ['<iframe src="https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3983.5!2d101.6389548!3d3.2130859!2m3!1f0" width="600"></iframe>', 3.213086, 101.638955, '', 0],
  ['https://www.google.com/maps/place/Kepong,+Kuala+Lumpur/', null, null, 'Kepong, Kuala Lumpur', 0],
  ['https://www.google.com/maps/search/?api=1&query=AEON+Mall+Kepong', null, null, 'AEON Mall Kepong', 0],
  ['https://maps.google.com/?cid=6682512345', null, null, '', 0]]) {
  r = await place(t); ok(!r.error && r.lat === la && r.lng === ln && r.place === nm && (exact ? !r.approx : r.approx || r.lat === null) && !/EgSs/.test(JSON.stringify(r)), 'reads ' + t.slice(0, 66), r);
}
for (const t of ['https://share.google/abc123', 'https://g.co/kgs/abc', 'https://www.google.com/search?q=aeon']) ok((await place(t)).error === 'searchlink', 'explains a Google Search link: ' + t);
for (const t of ['https://www.google.com/maps', 'https://www.google.com/', 'hello.com']) ok(!!(await place(t)).error, 'refused: ' + t);
ok((await call('/api/place', { text: '3.1,101.7' }, wk)).s === 403, 'workers cannot use it');
const kep = await place('https://maps.app.goo.gl/KEPONG'), che = await place('https://maps.app.goo.gl/CHERAS');
await act({ type: 'addSite', code: 'A1', name: 'Site A', loc: kep }); await act({ type: 'addSite', code: 'B1', name: 'Site B', loc: che }); await act({ type: 'addSite', code: 'C1', name: 'none' });
let s = (await call('/api/state', null, bk)).j; const [A, Bb, C] = s.sites; ok(A.loc.lat === 3.210555 && Bb.loc.place.startsWith('Cheras') && C.loc === null, 'locations are kept with the site', s.sites);
const w = s.users.find(u => u.acc === 'ww').id;
await act({ type: 'assign', user: w, site: A.id, date: s.today }); await act({ type: 'assign', user: w, site: Bb.id, date: s.date });
let ws = (await call('/api/state', null, wk)).j; ok(ws.siteToday === A.id && ws.assign[0].site === Bb.id && ws.sites.find(x => x.id === ws.siteToday).loc.place === 'AEON Mall Kepong', 'worker: today Kepong, tomorrow Cheras');
await act({ type: 'editSite', site: A.id, time: '9:00' }); ok((await call('/api/state', null, bk)).j.sites[0].loc.lat === 3.210555, 'editing something else keeps the location');
ok(!(await call('/api/state', null, wk)).j.notifs.some(n => n.kind === 'moved'), 'no false alarm');
await act({ type: 'editSite', site: A.id, loc: { lat: 3.3, lng: 101.5, place: 'New gate', link: 'javascript:alert(1)' } });
s = (await call('/api/state', null, wk)).j; ok(s.notifs.some(n => n.kind === 'moved' && n.data.place === 'New gate') && s.sites[0].loc.link === '', 'location changed: assigned worker is told; bad link dropped', s.sites[0].loc);
await act({ type: 'removeSite', site: A.id }); await act({ type: 'addSite', code: 'a1', name: 'again' }); s = (await call('/api/state', null, bk)).j; ok(s.sites.find(x => x.code === 'a1').loc.place === 'New gate', 'same code used again: location comes back');
await act({ type: 'removeSite', site: Bb.id }); await act({ type: 'roster', date: s.date, groups: [{ code: 'B1', users: [w] }] }); ok((await call('/api/state', null, bk)).j.sites.find(x => x.code === 'B1').loc.place.startsWith('Cheras'), 'also when the site comes from a pasted roster');
console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
