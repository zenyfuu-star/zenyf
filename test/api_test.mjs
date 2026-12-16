import crypto from 'node:crypto';
const B='http://localhost:8787', sha=p=>crypto.createHash('sha256').update('zenyfuu:'+p).digest('hex');
async function login(name,p){const r=await fetch(B+'/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name,h:sha(p)})});const ck=(r.headers.get('set-cookie')||'').split(';')[0];return {status:r.status,ck,body:await r.json()}}
const call=(ck,path,body)=>fetch(B+path,body?{method:'POST',headers:{'content-type':'application/json',cookie:ck},body:JSON.stringify(body)}:{headers:{cookie:ck}}).then(async r=>[r.status,await r.json()]);
const ok=(c,m)=>console.log((c?'PASS ':'FAIL ')+m);
const dev=await login('dev','test1234'); ok(dev.status===200,'DEV login');
ok((await login('dev','nope')).status===401,'DEV wrong pw rejected');
ok((await login('Arshad','anything')).body.error==='nopw','worker without password cannot claim account');
const pm=await login('ali','ali123'), adm=await login('amy','amy123'), wk=await login('saw','saw123');
ok(pm.status===200&&adm.status===200&&wk.status===200,'PM/Admin/worker login');
let [,sd]=await call(dev.ck,'/api/sync?since=0');
const g=(s,col,id)=>s.docs.find(d=>d.col===col&&d.id===id)?.data;
ok(g(sd,'workers','w_saw').rate===150 && !('pw' in g(sd,'workers','w_saw')) && !('pwh' in g(sd,'staff','st_kuan')),'DEV sees rates, never password hashes');
let [,sp]=await call(pm.ck,'/api/sync?since=0');
ok(!('rate' in g(sp,'workers','w_saw')) && !('adj' in g(sp,'days','2026-12-16')) && !('rate' in g(sp,'sites','s_my88')),'PM cannot see wages / adjustments');
let [,sw]=await call(wk.ck,'/api/sync?since=0');
ok(!('rate' in g(sw,'workers','w_saw')) && !('phone' in g(sw,'workers','w_arshad')),'worker sees names only');
// PM edits
ok((await call(pm.ck,'/api/doc',{op:'update',col:'days',id:'2026-12-16',data:{entries:{w_arshad:{g:'g5',d:1,ot:0}}}}))[0]===403,'PM cannot pull a worker out of KUL21 (not his site)');
ok((await call(pm.ck,'/api/doc',{op:'update',col:'days',id:'2026-12-16',data:{entries:{w_saw:{g:'g5',d:0.5,ot:2}}}}))[0]===200,'PM can edit his own MY88 group');
ok((await call(pm.ck,'/api/doc',{op:'update',col:'days',id:'2026-12-16',data:{groups:{g3:{site:'s_my88'}}}}))[0]===403,'PM cannot take over a KUL21 group');
ok((await call(pm.ck,'/api/doc',{op:'update',col:'days',id:'2026-12-16',data:{adj:{x:{w:'w_saw',amt:100}}}}))[0]===403,'PM cannot add pay adjustments');
ok((await call(pm.ck,'/api/doc',{op:'set',col:'workers',id:'w_saw',data:{name:'Saw',rate:999}}))[0]===403,'PM cannot change wages');
ok((await call(pm.ck,'/api/doc',{op:'set',col:'workers',id:'w_new1',data:{name:'New Guy',rate:999}}))[0]===200,'PM can add a new worker (rate forced to 0)');
let [,sd2]=await call(dev.ck,'/api/sync?since=0');ok(g(sd2,'workers','w_new1').rate===0,'new worker rate is 0');
ok(g(sd2,'days','2026-12-16').adj?.a1?.amt===-20,'PM save kept the GM adjustment');
// admin + worker read-only
ok((await call(adm.ck,'/api/doc',{op:'update',col:'days',id:'2026-12-16',data:{entries:{w_saw:null}}}))[0]===403,'Admin cannot change anything');
ok((await call(wk.ck,'/api/doc',{op:'update',col:'days',id:'2026-12-16',data:{entries:{w_saw:null}}}))[0]===403,'Worker cannot change schedule');
await call(adm.ck,'/api/doc',{op:'set',col:'staff',id:'st_amy',data:{name:'Amy',role:'boss',pw:sha('amy123')}});{const[,x]=await call(dev.ck,'/api/sync?since=0');ok(g(x,'staff','st_amy').role==='admin','Admin cannot promote herself (only her password can change)')}
// self password change
ok((await call(wk.ck,'/api/doc',{op:'set',col:'workers',id:'w_saw',data:{name:'Saw',rate:999,pw:sha('newpass')}}))[0]===403,'worker cannot rewrite own record directly');
ok((await call(wk.ck,'/api/profile',{newH:sha('newpass')}))[0]===403,'password change needs the current password');
ok((await call(wk.ck,'/api/profile',{newH:sha('newpass'),oldH:sha('saw123')}))[0]===200,'worker can change own password with the current one');
ok((await login('saw','newpass')).status===200,'new password works');
let [,sd3]=await call(dev.ck,'/api/sync?since=0');ok(g(sd3,'workers','w_saw').rate===150,'worker could not sneak a raise via password change');
// punch
ok((await call(wk.ck,'/api/punch',{type:'out'}))[0]===409,'cannot clock out before clocking in');
ok((await call(wk.ck,'/api/punch',{type:'in'}))[0]===200,'worker clock in');
ok((await call(wk.ck,'/api/punch',{type:'in'}))[0]===409,'no double clock in');
ok((await call(wk.ck,'/api/punch',{type:'out'}))[0]===200,'worker clock out');
ok((await call(pm.ck,'/api/punch',{type:'in'}))[0]===403,'staff cannot use worker clock');
let [,sp2]=await call(dev.ck,'/api/sync?since=0');ok(sp2.docs.some(d=>d.col==='punch'&&d.data.w==='w_saw'&&d.data.in&&d.data.out),'GM sees the punch');
let [,sw2]=await call((await login('hakim','x')).ck,'/api/sync?since=0');
// GM rules
ok((await call(dev.ck,'/api/doc',{op:'set',col:'staff',id:'st_gm',data:{name:'Boss Lim',role:'boss',pw:sha('gm123')}}))[0]===200,'DEV creates a GM with password');
const gm=await login('boss lim','gm123');ok(gm.status===200,'GM login');
ok((await call(gm.ck,'/api/doc',{op:'delete',col:'staff',id:'st_kuan'}))[0]===403,'GM cannot delete DEV');
ok((await call(gm.ck,'/api/doc',{op:'set',col:'staff',id:'st_x',data:{name:'X',role:'dev'}}))[0]===403,'GM cannot create a DEV');
// logout
await call(wk.ck,'/api/logout',{});ok((await call(wk.ck,'/api/session'))[0]===401,'logout ends session');
let fails=0;for(let i=0;i<9;i++){const r=await login('amy','bad');if(r.status===429)fails++}ok(fails>0,'login locks after many wrong tries');
