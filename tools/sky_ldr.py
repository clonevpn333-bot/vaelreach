# Converts a Poly Haven pure-sky HDRI into:
#  assets/sky_4k.jpg  - upper hemisphere (equirect rows 0..H/2), linear radiance * k encoded as sRGB, sun disc clipped
#  assets/sky.json    - decode scale k, sun direction (three.js world, equirect u=0 at -X like three's mapping),
#                       sun radiance estimate, average horizon / zenith colours (linear)
import sys, json, struct, numpy as np
from PIL import Image

def read_hdr(fn):
    f = open(fn, 'rb'); data = f.read(); f.close()
    p = data.index(b'\n\n') + 2
    nl = data.index(b'\n', p); res = data[p:nl].decode().split(); p = nl + 1
    H, W = int(res[1]), int(res[3])
    img = np.zeros((H, W, 4), np.uint8)
    for y in range(H):
        if data[p] == 2 and data[p + 1] == 2:
            p += 4
            for c in range(4):
                x = 0
                while x < W:
                    n = data[p]; p += 1
                    if n > 128:
                        n -= 128; img[y, x:x + n, c] = data[p]; p += 1
                    else:
                        img[y, x:x + n, c] = np.frombuffer(data, np.uint8, n, p); p += n
                    x += n
        else:
            img[y] = np.frombuffer(data, np.uint8, W * 4, p).reshape(W, 4); p += W * 4
    e = img[..., 3].astype(np.float32)
    f = np.where(img[..., 3] > 0, np.ldexp(1.0, (e - 136).astype(np.int32)), 0.0).astype(np.float32)
    return img[..., :3].astype(np.float32) * f[..., None]

src = sys.argv[1]; out = sys.argv[2] if len(sys.argv) > 2 else 'assets'
rad = read_hdr(src); H, W, _ = rad.shape
lum = rad @ np.array([0.2126, 0.7152, 0.0722], np.float32)
y, x = np.unravel_index(np.argmax(lum), lum.shape)
# equirect -> direction, matching three.js equirectUv: u = atan(dir.z, dir.x) / (2pi) + 0.5, v = asin(dir.y)/pi + 0.5 (v up)
u = (x + 0.5) / W; v = 1 - (y + 0.5) / H
phi = (u - 0.5) * 2 * np.pi; th = (v - 0.5) * np.pi
sun = [float(np.cos(th) * np.cos(phi)), float(np.sin(th)), float(np.cos(th) * np.sin(phi))]
# sun disc: pixels much brighter than the surrounding sky
sky = lum[: H // 2]
thr = np.percentile(sky, 99.5) * 4
disc = lum > thr
pix_sr = (2 * np.pi / W) * (np.pi / H) * np.cos((0.5 - (np.arange(H) + 0.5) / H) * np.pi)
sun_irr = (rad * disc[..., None] * pix_sr[:, None, None]).sum((0, 1))
up = rad[: H // 2].copy()
k = 1.0 / np.percentile(up[..., 1], 99.0)  # put bright cloud tops near 1.0
enc = np.clip(up * k, 0, 1)
srgb = np.where(enc <= 0.0031308, enc * 12.92, 1.055 * np.power(enc, 1 / 2.4) - 0.055)
Image.fromarray((srgb * 255 + 0.5).astype(np.uint8)).save(f'{out}/sky_4k.jpg', quality=88, optimize=True)
Image.fromarray((srgb * 255 + 0.5).astype(np.uint8)).resize((W // 2, H // 4), Image.LANCZOS).save(f'{out}/sky_2k.jpg', quality=86, optimize=True)
band = lambda a, b: rad[int(H * a):int(H * b)].reshape(-1, 3).mean(0).tolist()
meta = {'decode': float(1 / k), 'sunDir': sun, 'sunIrradiance': sun_irr.tolist(), 'sunPixel': [int(x), int(y)],
        'horizon': band(0.46, 0.5), 'zenith': band(0.0, 0.08), 'ground': band(0.52, 0.6)}
json.dump(meta, open(f'{out}/sky.json', 'w'), indent=1)
print(json.dumps(meta))
