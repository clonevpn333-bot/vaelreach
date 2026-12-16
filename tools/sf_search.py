# Sketchfab search -> labelled contact sheet (for picking assets by eye).
# usage: python3 tools/sf_search.py "query" out.jpg [maxFaces] [count] [extra-query-params]
# Only downloadable CC0 / CC-BY models. Prints uid, faces, license, author, name.
import sys, json, subprocess, urllib.parse, io, os
from PIL import Image, ImageDraw
q, out = sys.argv[1], sys.argv[2]
maxf = int(sys.argv[3]) if len(sys.argv) > 3 else 200000
count = int(sys.argv[4]) if len(sys.argv) > 4 else 24
extra = sys.argv[5] if len(sys.argv) > 5 else ''
def get(url):
    return subprocess.run(['curl', '-sf', '--max-time', '40', url], capture_output=True).stdout
res = []
for lic in ['cc0', 'by']:
    url = 'https://api.sketchfab.com/v3/search?' + urllib.parse.urlencode({'type': 'models', 'q': q, 'downloadable': 'true', 'license': lic, 'sort_by': '-likeCount', 'count': 24, 'max_face_count': maxf}) + extra
    try: d = json.loads(get(url))
    except Exception as e: print('search fail', lic, e); continue
    res += d.get('results', [])
res.sort(key=lambda m: -m.get('likeCount', 0)); res = res[:count]
W, cell = 6, 256; rows = (len(res) + W - 1) // W
sheet = Image.new('RGB', (W * cell, max(1, rows) * (cell + 28)), (25, 25, 25)); dr = ImageDraw.Draw(sheet)
meta = []
for i, m in enumerate(res):
    th = sorted(m['thumbnails']['images'], key=lambda t: abs(t['width'] - 256))[0]['url']
    try: im = Image.open(io.BytesIO(get(th))).convert('RGB'); im.thumbnail((cell, cell))
    except Exception: im = Image.new('RGB', (cell, cell))
    x, y = (i % W) * cell, (i // W) * (cell + 28)
    sheet.paste(im, (x, y))
    lic = (m.get('license') or {}).get('label', '?')
    dr.text((x + 3, y + cell + 2), f"{i}: {m['name'][:30]}", fill=(255, 255, 255))
    dr.text((x + 3, y + cell + 14), f"{m.get('faceCount')}f {lic[:14]}", fill=(180, 200, 255))
    meta.append({'i': i, 'uid': m['uid'], 'name': m['name'], 'faces': m.get('faceCount'), 'license': lic, 'author': m['user']['username'], 'url': m['viewerUrl']})
sheet.save(out, quality=85)
json.dump(meta, open(os.path.splitext(out)[0] + '.json', 'w'), indent=1)
for m in meta: print(m['i'], m['uid'], m['faces'], m['license'][:16], m['author'], '|', m['name'][:50])
