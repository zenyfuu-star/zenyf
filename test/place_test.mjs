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
