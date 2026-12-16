#!/usr/bin/env python3
"""Download Poly Haven models (CC0) as glTF 1k into build/ph/models/<id>/. Usage: ph_models.py id [id...]"""
import json, os, sys, time, urllib.request
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
import subprocess
def get(u):
    return subprocess.run(['curl', '-sfL', '--retry', '4', u], check=True, capture_output=True).stdout
for mid in sys.argv[1:]:
    d = os.path.join(ROOT, 'build/ph/models', mid); os.makedirs(d, exist_ok=True)
    f = json.loads(get(f'https://api.polyhaven.com/files/{mid}'))['gltf']['1k']['gltf']
    for rel, e in [(os.path.basename(f['url']), f)] + list(f.get('include', {}).items()):
        p = os.path.join(d, rel); os.makedirs(os.path.dirname(p), exist_ok=True)
        if not os.path.exists(p): open(p, 'wb').write(get(e['url']))
    print(mid, 'ok', flush=True)
