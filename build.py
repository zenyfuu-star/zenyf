# Builds dist/worker.js: one file you can paste into the Cloudflare dashboard.
import json, base64, pathlib
root = pathlib.Path(__file__).parent
src = (root/'src/server.js').read_text(encoding='utf8')
html = (root/'src/index.html').read_text(encoding='utf8')
logo = base64.b64encode((root/'src/logo.png').read_bytes()).decode()
seed = json.loads((root/'src/seed.json').read_text(encoding='utf8'))
icons = {'/'+n: base64.b64encode((root/'src'/n).read_bytes()).decode() for n in ['icon-192.png','icon-512.png','apple-touch-icon.png']}
out = (src.replace('__HTML__', json.dumps(html, ensure_ascii=False))
          .replace('__ICONS__', json.dumps(icons))
          .replace('__ZENAUDIO__', (root/'src/zeni-audio.json').read_text())
          .replace('__LOGO__', json.dumps(logo))
          .replace('__SEED__', json.dumps(seed, ensure_ascii=False)))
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
