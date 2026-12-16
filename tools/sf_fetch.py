# Download Sketchfab models (glTF archive) by uid into build/sf/<uid>/ and record attribution in assets/credits.json.
# usage: python3 tools/sf_fetch.py <name>=<uid> [...]
import sys, json, subprocess, os, zipfile, time
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CRED = os.path.join(ROOT, 'assets', 'credits.json')
credits = json.load(open(CRED)) if os.path.exists(CRED) else {}
def get(u, out=None):
    args = ['curl', '-sfL', '--retry', '3', '--max-time', '600', u] + (['-o', out] if out else [])
    r = subprocess.run(args, capture_output=True)
    if r.returncode: raise RuntimeError(f'curl {r.returncode} {u[:80]}')
    return r.stdout
for arg in sys.argv[1:]:
    name, uid = arg.split('=')
    d = os.path.join(ROOT, 'build', 'sf', name)
    have = os.path.exists(os.path.join(d, 'scene.gltf'))
    if have and name in credits: print('have', name); continue
    os.makedirs(d, exist_ok=True)
    try: info = json.loads(get(f'https://api.sketchfab.com/v3/models/{uid}'))
    except Exception as e: print('FAIL info', name, e); time.sleep(20); continue
    lic = info.get('license') or {}
    slug = lic.get('slug') if isinstance(lic, dict) else str(lic)
    if slug not in ('cc0', 'by'): print('SKIP license', name, slug); continue
    if not have:
        try:
            dl = json.loads(get(f'https://api.sketchfab.com/v3/models/{uid}/download'))
            z = os.path.join(d, 'a.zip'); get(dl['gltf']['url'], z)
            zipfile.ZipFile(z).extractall(d); os.remove(z)
        except Exception as e: print('FAIL download', name, e); time.sleep(30); continue
    credits[name] = {'title': info['name'], 'author': info['user']['displayName'] or info['user']['username'], 'url': info['viewerUrl'], 'license': lic.get('label') if isinstance(lic, dict) else slug}
    json.dump(credits, open(CRED, 'w'), indent=1)
    print('got', name, info['name'], info['user']['username'], slug, info.get('faceCount'))
json.dump(credits, open(CRED, 'w'), indent=1)
