// Local test server: runs dist/worker.js with node:sqlite standing in for Cloudflare D1.
import { DatabaseSync } from 'node:sqlite';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
const file = process.argv[2] || ':memory:';
const sq = new DatabaseSync(file);
let nQ = 0; // queries of the running request, sent back as x-queries (Cloudflare's free plan allows 50); only exact while one request runs at a time
class Stmt { constructor(sql, args = []) { this.sql = sql; this.args = args }
  bind(...a) { return new Stmt(this.sql, a) }
  async first() { nQ++; return sq.prepare(this.sql).get(...this.args) ?? null }
  async all() { nQ++; return { results: sq.prepare(this.sql).all(...this.args) } }
  async run() { nQ++; if (/\bRETURNING\b|^\s*SELECT\b/.test(this.sql)) return { success: true, results: sq.prepare(this.sql).all(...this.args) }; const r = sq.prepare(this.sql).run(...this.args); return { success: true, results: [], meta: { changes: Number(r.changes) } } } }
const DB = { prepare: s => new Stmt(s), async batch(list) { sq.exec('BEGIN'); try { const r = []; for (const s of list) r.push(await s.run()); sq.exec('COMMIT'); return r } catch (e) { sq.exec('ROLLBACK'); throw e } } };
if (process.env.MOCK_MAPS) { // stand-in for Google's short links, so tests need no internet
  const real = globalThis.fetch, to = {
    'https://maps.app.goo.gl/KEPONG': 'https://www.google.com/maps/place/AEON+Mall+Kepong/@3.2101,101.6301,17z/data=!3m1!4b1!4m6!3m5!1s0x31cc:0x1!8m2!3d3.210555!4d101.633777!16s%2Fg%2F1',
    'https://maps.app.goo.gl/CHERAS': 'https://maps.google.com/maps?q=Cheras+LeisureMall,+Jalan+Manis+6,+56100+Kuala+Lumpur&ftid=0x31cc:0x2',
    'https://maps.app.goo.gl/ROBOT': 'https://www.google.com/sorry/index?continue=' + encodeURIComponent('https://www.google.com/maps/place/Mid+Valley/@3.1,101.6,17z/data=!8m2!3d3.1178!4d101.6774') + '&q=EgSsRVWe', 'https://maps.app.goo.gl/EVIL': 'https://evil.example/x', 'https://goo.gl/maps/OLD': 'https://consent.google.com/m?continue=' + encodeURIComponent('https://www.google.com/maps/@3.05,101.75,15z') };
  globalThis.fetch = async (u, o) => { u = String(u); if (u.startsWith('http://localhost')) return real(u, o); globalThis.__asked = (globalThis.__asked || []).concat(u); if (/^https:\/\/(www\.|maps\.)?google\./.test(u)) return new Response(null, { status: 302, headers: { location: 'https://www.google.com/sorry/index?continue=' + encodeURIComponent(u) + '&q=EgSsRVWeGPbctNkGIjBQ08ZSAdKrhVAQspIKtDAj' } }); if (u.includes('evil')) { console.log('ESCAPED TO ' + u) } return to[u] ? new Response(null, { status: 302, headers: { location: to[u] } }) : new Response('page', { status: u.includes('DEAD') ? 404 : 200 }) };
}
const worker = (await import(pathToFileURL(process.cwd() + '/dist/worker.js'))).default;
http.createServer(async (req, res) => {
  if (/^\/bg\/[\w-]+\.mp4$/.test(req.url)) { try { const f = (await import('node:fs')).readFileSync('public' + req.url); res.writeHead(200, { 'content-type': 'video/mp4' }); return res.end(f) } catch (_) {} } // Cloudflare serves public/ by itself
  const chunks = []; for await (const c of req) chunks.push(c);
  const r = new Request('http://localhost:8787' + req.url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) });
  nQ = 0; const out = await worker.fetch(r, { DB }, { waitUntil() {} });
  const h = { 'x-queries': String(nQ) }; out.headers.forEach((v, k) => h[k] = v);
  res.writeHead(out.status, h); res.end(Buffer.from(await out.arrayBuffer()));
}).listen(8787, () => console.log('listening 8787'));
