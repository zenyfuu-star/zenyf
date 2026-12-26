// Compiles the Tailwind classes used in the page into plain CSS, so phones do not have to do it at start-up.
// Usage: node tools/css.mjs > file.css   (called by build.py)
import { createRequire } from 'node:module';
import fs from 'node:fs';
const T = '/opt/npm-tools/node_modules/';
const { compile } = await import(T + 'tailwindcss/dist/lib.mjs');
const esbuild = createRequire(import.meta.url)(T + 'esbuild');
const root = new URL('..', import.meta.url).pathname;
const read = f => fs.readFileSync(root + f, 'utf8');
const html = read('src/index.html'), srv = read('src/server.js');
const cands = [...new Set([...html.split(/[\s"'`<>={}()]+/), ...html.split(/[\s"'`<>{}]+/), ...srv.split(/[\s"'`,]+/)].filter(x => x && x.length < 90))];
const input = `@import "tailwindcss" theme(static);
@custom-variant dark (&:where(.dark, .dark *));
@theme inline { --color-obsidian:#040711; --color-gold-200:#f5dc93; --color-gold-300:#ebd07c; --color-gold-400:#e0b84c; --color-gold-500:#d4a531; --color-gold-600:#9c7112;
 --color-slate-100:#f1f5f9;--color-slate-200:#e2e8f0;--color-slate-300:#cbd5e1;--color-slate-400:#94a3b8;--color-slate-500:#64748b;--color-slate-600:#475569;
 --color-orange-200:#fed7aa;--color-orange-300:#fdba74;--color-orange-400:#fb923c;--color-orange-500:#f97316;--color-amber-400:#fbbf24;--color-lime-400:#a3e635;
 --color-emerald-300:#6ee7b7;--color-emerald-400:#34d399;--color-emerald-500:#10b981;--color-teal-700:#0f766e;--color-cyan-400:#22d3ee;--color-blue-400:#60a5fa;--color-violet-400:#a78bfa;--color-fuchsia-400:#e879f9;--color-rose-300:#fda4af;--color-rose-400:#fb7185;--color-rose-500:#f43f5e;--color-black:#000000;--color-white:#ffffff;
 --text-xs:13px; --text-xs--line-height:18px; --text-sm:15px; --text-sm--line-height:21px; --text-base:15px; --text-base--line-height:22px; --text-lg:18px; --text-lg--line-height:25px; --text-xl:21px; --text-xl--line-height:28px; --text-2xl:21px; --text-2xl--line-height:28px;
 --font-sans: var(--f-text), -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif; --font-mono: var(--f-text), "PingFang SC", "Microsoft YaHei", sans-serif; }
@layer base { button, [role=button] { cursor: pointer } }`.replace(' theme(static)', '');
const c = await compile(input, { base: '/', loadStylesheet: async (id, base) => ({ path: id, base, content: fs.readFileSync(T + 'tailwindcss/' + (id === 'tailwindcss' ? 'index.css' : id.replace('tailwindcss/', '')), 'utf8') }) });
let css = c.build(cands);
// unwrap @layer blocks: older phones ignore them, and the order is already right
function unwrap(s) {
  let o = '', i = 0;
  while (i < s.length) {
    const m = /@layer\s+([\w-]+(?:\s*,\s*[\w-]+)*)\s*([;{])/g; m.lastIndex = i; const r = m.exec(s);
    if (!r) { o += s.slice(i); break }
    o += s.slice(i, r.index);
    if (r[2] === ';') { i = m.lastIndex; continue }
    let d = 1, j = m.lastIndex; while (d && j < s.length) { if (s[j] === '{') d++; else if (s[j] === '}') d--; j++ }
    if (r[1] === 'properties') o += s.slice(m.lastIndex, j - 1).replace(/@supports[^{]*\{([\s\S]*)\}\s*$/, '$1'); // initial values for everyone
    else o += s.slice(m.lastIndex, j - 1);
    i = j;
  }
  return o;
}
css = unwrap(css);
// plain colours only: drop color-mix() and @property, which older phones do not know
function dropBlocks(s, re) { let m; while ((m = re.exec(s))) { let d = 1, j = m.index + m[0].length; while (d && j < s.length) { if (s[j] === '{') d++; else if (s[j] === '}') d--; j++ } s = s.slice(0, m.index) + s.slice(j) } return s }
css = dropBlocks(css, /@supports \(color: color-mix[^{]*\{/);
css = dropBlocks(css, /@property [^{]*\{/);
const hexA = (h, a) => { h = h.length === 4 ? h.replace(/[0-9a-f]/gi, x => x + x) : h; return `rgba(${parseInt(h.slice(1, 3), 16)},${parseInt(h.slice(3, 5), 16)},${parseInt(h.slice(5, 7), 16)},${a})` };
css = css.replace(/color-mix\(in (?:oklab|srgb), ?(#[0-9a-fA-F]{3,6}) ([\d.]+)%, transparent\)/g, (_, h, a) => hexA(h, +(a / 100).toFixed(4))).replace(/ in oklab/g, '');
css = css.replace('</style', '');
const out = esbuild.transformSync(css, { loader: 'css', minify: true, target: ['safari14', 'chrome90', 'firefox90'], logLevel: 'error' });
// Day mode: every plain colour class gets a second rule under html.day (values: Gemini). Anything inside .kd stays dark.
const alpha = (h) => { h = h.slice(1); if (h.length < 5) h = h.replace(/./g, x => x + x); return [h.slice(0, 6).toLowerCase(), h.length > 6 ? parseInt(h.slice(6), 16) / 255 : 1] };
const TEXT = { ffffff: '#0b1630', f1f5f9: '#0b1630', e2e8f0: '#1b2c4d', cbd5e1: '#2b3e60', '94a3b8': '#4b5d7a', f5dc93: '#855a06', ebd07c: '#855a06', '6ee7b7': '#03694a', '34d399': '#03694a', fed7aa: '#b0390a', fdba74: '#b0390a', fb923c: '#b0390a', fbbf24: '#92400e', fda4af: '#be123c', '22d3ee': '#0e7490' };
const DARK = { '0a1326': '#fffefa', '0a1428': '#fffefa', '0c162b': '#fffefa', '0f1f3e': '#fffefa', '13213f': '#fffefa', '071120': '#f3f8f2', '040711': '#fffefa', '091e1a': '#ecfdf5', '1e1608': '#fff7e6', '200c14': '#fff1f2' };
const rgba = (r, g, b, a) => `rgba(${r},${g},${b},${+a.toFixed(3)})`;
function dayColour(prop, v) {
  const [h, a] = alpha(v);
  if (prop === 'color') return TEXT[h];
  if (prop === 'border-color') return h === 'ffffff' ? rgba(11, 22, 48, a * .9 + .06) : ['d4a531', 'e0b84c', 'ebd07c'].includes(h) ? rgba(168, 122, 20, Math.min(1, a + .12)) : null;
  if (h === '000000') return a > .7 ? 'rgba(11,22,48,.5)' : a > .48 ? '#ece6d8' : '#f7f3e9';
  if (h === 'ffffff') return a < 1 ? rgba(11, 22, 48, a * .8 + .015) : null;
  return DARK[h] && a < 1 ? 'rgba(255,254,250,.94)' : DARK[h];
}
let day = '';
for (const m of out.code.matchAll(/([.][^{}@,]+)\{(color|background-color|border-color|--tw-ring-color): ?(#[0-9a-f]{3,8})\}/g)) {
  const c = dayColour(m[2], m[3]); if (!c || m[1].includes('selection')) continue;
  const [, cls, pseudo] = m[1].match(/^(.*?)((?:(?<!\\):[a-z-]+)*)$/);
  day += `html.day ${cls}:not(.kd *)${pseudo}{${m[2]}:${c}}`;
}
day += 'html.day .bg-orange-500.text-white{background-color:#c2410c}html.day .bg-rose-500.text-white{background-color:#e11d48}html.day .bg-orange-500.text-white,html.day .bg-rose-500.text-white,html.day .hover\\:bg-orange-500:hover{color:#fff}';
process.stdout.write(out.code + day);
