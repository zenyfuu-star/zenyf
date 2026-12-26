# Builds dist/worker.js: one file you can paste into the Cloudflare dashboard.
import json, base64, pathlib, subprocess
root = pathlib.Path(__file__).parent
src = (root/'src/server.js').read_text(encoding='utf8')
html = (root/'src/index.html').read_text(encoding='utf8')
import re, tempfile
for n, code in [('server.js', src)] + [('index.html', x) for x in re.findall(r'<script>(.*?)</script>', html, re.S)]:  # a broken page must never be built
    with tempfile.NamedTemporaryFile('w', suffix='.mjs' if n == 'server.js' else '.js', encoding='utf8') as f:
        f.write(code); f.flush()
        r = subprocess.run(['node', '--check', f.name], capture_output=True, text=True)
        if r.returncode: raise SystemExit('syntax error in ' + n + '\n' + r.stderr[:600])
css = subprocess.run(['node', str(root/'tools/css.mjs')], capture_output=True, text=True, check=True, encoding='utf8').stdout
assert '<' not in css
assert html.count('__CSS__') == 1
html = html.replace('__CSS__', css)
for k in ('day', 'night'):  # the still pictures behind the background films (the films themselves are in public/bg)
    html = html.replace('__BG_%s__' % k.upper(), 'data:image/jpeg;base64,' + base64.b64encode((root/('src/bg/%s.jpg' % k)).read_bytes()).decode())
logo = base64.b64encode((root/'src/logo.png').read_bytes()).decode()
icons = {'/'+n: base64.b64encode((root/'src'/n).read_bytes()).decode() for n in ['icon-192.png','icon-512.png','apple-touch-icon.png']}
out = (src.replace('__HTML__', json.dumps(html, ensure_ascii=False))
          .replace('__ICONS__', json.dumps(icons))
          .replace('__LOGO__', json.dumps(logo)))
def ascii_js(t):
    # Every non-ASCII character becomes a \uXXXX escape, so copy/paste on Windows cannot damage it.
    o=[]
    for ch in t:
        c=ord(ch)
        if c<128: o.append(ch)
        elif c<0x10000: o.append('\\u%04x'%c)
        else:
            c-=0x10000; o.append('\\u%04x\\u%04x'%(0xD800+(c>>10),0xDC00+(c&0x3FF)))
    return ''.join(o)
import time
out=out.replace('__BUILD__', time.strftime('%Y%m%d%H%M%S'))
out=ascii_js(out)
(root/'dist').mkdir(exist_ok=True)
(root/'dist/worker.js').write_text(out, encoding='utf8')
print('dist/worker.js', len(out.encode()), 'bytes')
