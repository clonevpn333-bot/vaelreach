// Tileable noise textures baked on the CPU with FastNoiseLite (github.com/Auburn/FastNoiseLite).
// Tiling uses the 4-corner blend trick, so any FNL noise/fractal setup can be wrapped.
import * as THREE from 'three';
import FastNoiseLite from '../gen/FastNoiseLite.js';

export function fnl(seed, { type = 'OpenSimplex2', fractal = 'FBm', octaves = 4, freq = 0.02, cellular } = {}) {
  const n = new FastNoiseLite(seed);
  n.SetNoiseType(FastNoiseLite.NoiseType[type]);
  n.SetFractalType(FastNoiseLite.FractalType[fractal]);
  n.SetFractalOctaves(octaves); n.SetFrequency(freq);
  if (cellular) n.SetCellularReturnType(FastNoiseLite.CellularReturnType[cellular]);
  return n;
}

// Returns a Float32Array size*size of tileable noise in [-1, 1]
export function tileable(noise, size) {
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size;
    const w00 = (1 - u) * (1 - v), w10 = u * (1 - v), w01 = (1 - u) * v, w11 = u * v;
    const s = w00 * noise.GetNoise(x, y) + w10 * noise.GetNoise(x - size, y) + w01 * noise.GetNoise(x, y - size) + w11 * noise.GetNoise(x - size, y - size);
    out[y * size + x] = s / Math.sqrt(w00 * w00 + w10 * w10 + w01 * w01 + w11 * w11);
  }
  return out;
}

export function toTexture(channels, size, { srgb = false } = {}) {
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) for (let c = 0; c < 4; c++) {
    const ch = channels[c];
    data[i * 4 + c] = ch ? Math.max(0, Math.min(255, Math.round((ch[i] * 0.5 + 0.5) * 255))) : 255;
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.needsUpdate = true;
  return t;
}

// Water normal texture: RG = surface slope (from a tileable FBM height), B = height, A = cellular foam pattern
export function waterNormalTexture(size = 256) {
  const h = tileable(fnl(77, { type: 'OpenSimplex2', octaves: 4, freq: 6 / size }), size);
  const foam = tileable(fnl(91, { type: 'Cellular', fractal: 'FBm', octaves: 3, freq: 10 / size, cellular: 'Distance2Sub' }), size);
  const nx = new Float32Array(size * size), nz = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const l = h[y * size + ((x - 1 + size) % size)], r = h[y * size + (x + 1) % size];
    const d = h[((y - 1 + size) % size) * size + x], u = h[((y + 1) % size) * size + x];
    nx[y * size + x] = Math.max(-1, Math.min(1, (l - r) * 6)); nz[y * size + x] = Math.max(-1, Math.min(1, (d - u) * 6));
  }
  return toTexture([nx, nz, h, foam], size);
}
