import crypto from 'node:crypto';
const B='http://localhost:8787', sha=p=>crypto.createHash('sha256').update('zenyfuu:'+p).digest('hex');
const post=(path,body,ck)=>fetch(B+path,{method:'POST',headers:{'content-type':'application/json',...(ck?{cookie:ck}:{})},body:JSON.stringify(body)}).then(async r=>({s:r.status,j:await r.json(),ck:(r.headers.get('set-cookie')||'').split(';')[0]}));
const get=(path,ck)=>fetch(B+path,{headers:{cookie:ck}}).then(async r=>({s:r.status,j:await r.json()}));
const ok=(c,m)=>console.log((c?'PASS ':'FAIL ')+m);
const dev=await post('/api/login',{uid:'DEV',h:sha('test1234')});ok(dev.s===200,'DEV logs in by old name (no user ID yet)');
let r=await post('/api/signup',{fullName:'Mohd Arshad bin Ali',uid:'arshad88',h:sha('123456'),phone:'0123456789',birthday:'1995-04-02'});ok(r.s===200,'worker signs up');
ok((await post('/api/signup',{fullName:'Someone',uid:'ARSHAD88',h:sha('111111')})).j.error==='uidtaken','user ID must be unique (any case)');
ok((await post('/api/signup',{fullName:'X Y',uid:'dev',h:sha('111111')})).j.error==='uidtaken','cannot sign up as an existing login name (DEV)');
ok((await post('/api/signup',{fullName:'X Y',uid:'a b',h:sha('111111')})).j.error==='uid','bad user ID rejected');
ok((await post('/api/login',{uid:'arshad88',h:sha('123456')})).j.error==='pending','pending account cannot log in yet');
let s=(await get('/api/sync?since=0',dev.ck)).j; const pend=s.docs.find(d=>d.col==='pending');
ok(pend&&!('pwh' in pend.data),'GM sees the sign-up (no password hash)');
r=await post('/api/approve',{pid:pend.id,to:'worker',id:'w_arshad'},dev.ck);ok(r.s===200,'GM approves and links to existing worker Arshad');
const w=await post('/api/login',{uid:'Arshad88',h:sha('123456')});ok(w.s===200&&w.j.me==='w_arshad','Arshad logs in with user ID + 6 digits');
ok((await post('/api/approve',{pid:pend.id,to:'worker'},dev.ck)).s===404,'cannot approve twice');
// profile
ok((await post('/api/profile',{uid:'arshad',phone:'0199999999'},w.ck)).j.error==='oldpw','changing user ID needs current password');
ok((await post('/api/profile',{uid:'arshad',oldH:sha('123456'),phone:'0199999999',newH:sha('654321')},w.ck)).s===200,'worker updates ID, phone, password');
ok((await post('/api/login',{uid:'arshad',h:sha('654321')})).s===200,'new ID + password works');
let mine=(await get('/api/sync?since=0',w.ck)).j.docs.find(d=>d.id==='w_arshad').data;ok(mine.phone==='0199999999'&&mine.fullName==='Mohd Arshad bin Ali'&&!('rate' in mine),'worker sees own profile but not own rate');
// privacy: another worker
await post('/api/signup',{fullName:'Fahmi Bin Razak',uid:'fahmi',h:sha('222222')});
s=(await get('/api/sync?since=0',dev.ck)).j;const p2=s.docs.filter(d=>d.col==='pending'&&!d.del).pop();
await post('/api/approve',{pid:p2.id,to:'worker',id:'w_fahmi'},dev.ck);
const f=await post('/api/login',{uid:'fahmi',h:sha('222222')});
const other=(await get('/api/sync?since=0',f.ck)).j.docs.find(d=>d.id==='w_arshad').data;
ok(!other.phone&&!other.fullName&&!other.birthday,"workers can't see each other's phone, IC name or birthday");
// approve as staff
await post('/api/signup',{fullName:'Lim Ah Kow',uid:'limgm',h:sha('333333')});
s=(await get('/api/sync?since=0',dev.ck)).j;const p3=s.docs.filter(d=>d.col==='pending'&&!d.del).pop();
ok((await post('/api/approve',{pid:p3.id,to:'staff',role:'dev'},dev.ck)).s===400,'cannot approve someone as DEV');
ok((await post('/api/approve',{pid:p3.id,to:'staff',role:'boss'},dev.ck)).s===200,'approve as GM');
const gm=await post('/api/login',{uid:'limgm',h:sha('333333')});ok(gm.s===200,'new GM logs in');
ok((await post('/api/approve',{pid:'x',to:'worker'},w.ck)).s===403,'workers cannot approve');
ok((await post('/api/doc',{op:'set',col:'pending',id:'p_hack',data:{uid:'x'}},dev.ck)).s===403,'nobody can forge a pending sign-up');
