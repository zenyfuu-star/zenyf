// Local test server: runs dist/worker.js with node:sqlite standing in for Cloudflare D1.
import { DatabaseSync } from 'node:sqlite';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
const file = process.argv[2] || ':memory:';
const sq = new DatabaseSync(file);
class Stmt { constructor(sql, args = []) { this.sql = sql; this.args = args }
  bind(...a) { return new Stmt(this.sql, a) }
  async first() { return sq.prepare(this.sql).get(...this.args) ?? null }
  async all() { return { results: sq.prepare(this.sql).all(...this.args) } }
  async run() { sq.prepare(this.sql).run(...this.args); return { success: true } } }
const DB = { prepare: s => new Stmt(s), async batch(list) { sq.exec('BEGIN'); try { const r = []; for (const s of list) r.push(await s.run()); sq.exec('COMMIT'); return r } catch (e) { sq.exec('ROLLBACK'); throw e } } };
const worker = (await import(pathToFileURL(process.cwd() + '/dist/worker.js'))).default;
http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const r = new Request('http://localhost:8787' + req.url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) });
  const out = await worker.fetch(r, { DB });
  const h = {}; out.headers.forEach((v, k) => h[k] = v);
  res.writeHead(out.status, h); res.end(Buffer.from(await out.arrayBuffer()));
}).listen(8787, () => console.log('listening 8787'));
