// Graphics presets. "high" for desktop GPUs, "low" for Chromebooks / integrated graphics.
// Auto-detected from the GPU string, then adjusted at runtime by a frame-time governor.
export const PRESETS = {
  // RTX-class desktop GPUs (e.g. RTX 4070/5070 Ti and up): bigger shadow cascade, longer draw distances, denser city life
  ultra: {
    name: 'Ultra', pixelRatio: 1.5, renderScale: 1.0, shadows: true, shadowMap: 4096, shadowRange: 110, shadowRadius: 3, ao: true,
    fog: { density: 0.0007, falloff: 0.006, start: 90, base: 0 },
    terrainLods: 9, terrainMesh: 48, bloom: true, shafts: true, fxaa: true, stylize: true, halftone: true,
    waterDetail: 1, grassDensity: 1.35, treeDensity: 1.15, treeDistance: 2000, propDistance: 900, clouds: true,
    effects: true, maxNpcs: 64, traffic: 110, trafficRange: 560, peds: 64, rain: 14000, impostor: 256, ultra: true,
  },
  high: {
    name: 'High', pixelRatio: 1.5, renderScale: 1.0, shadows: true, shadowMap: 4096, shadowRange: 70, shadowRadius: 3, ao: true,
    fog: { density: 0.0008, falloff: 0.006, start: 70, base: 0 },
    terrainLods: 8, terrainMesh: 32, bloom: true, shafts: true, fxaa: true, stylize: true, halftone: true,
    waterDetail: 1, grassDensity: 1, treeDensity: 1, treeDistance: 1400, propDistance: 600, clouds: true,
    effects: true, maxNpcs: 40, traffic: 64, trafficRange: 440, peds: 36, rain: 8000, impostor: 192,
  },
  low: {
    name: 'Chromebook', pixelRatio: 1.0, renderScale: 0.7, shadows: true, shadowMap: 1024, shadowRange: 36, shadowRadius: 2, ao: true,
    fog: { density: 0.0014, falloff: 0.006, start: 40, base: 0 },
    terrainLods: 7, terrainMesh: 16, bloom: false, shafts: false, fxaa: true, stylize: true, halftone: false,
    waterDetail: 0, grassDensity: 0.25, treeDensity: 0.45, treeDistance: 700, propDistance: 300, clouds: false,
    effects: true, maxNpcs: 16, traffic: 26, trafficRange: 330, peds: 14, rain: 2500, impostor: 128,
  },
};

export function detectPreset(renderer) {
  try {
    const q = new URLSearchParams(location.search).get('quality') || location.hash.slice(1);
    if (q && PRESETS[q]) return q;
    const saved = localStorage.getItem('vaelreach.quality');
    if (saved && PRESETS[saved]) return saved;
  } catch (e) { /* storage may be blocked */ }
  const gl = renderer.getContext();
  let gpu = '';
  try { const ext = gl.getExtension('WEBGL_debug_renderer_info'); gpu = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER); } catch (e) { /* ignore */ }
  gpu = String(gpu).toLowerCase();
  const cros = /cros/i.test(navigator.userAgent);
  const weak = cros || /mali|adreno|powervr|swiftshader|llvmpipe|intel\(r\) (hd|uhd) graphics [0-9]{3}\b|intel.*(hd|uhd)/.test(gpu) || (navigator.deviceMemory && navigator.deviceMemory <= 4);
  if (weak) return 'low';
  // RTX 30/40/50 (60-class and up), RX 6800+/7800+/9070, Apple M-Max/Ultra: Ultra
  const big = /rtx\s*(30[6-9]0|40[6-9]0|50[6-9]0)|rtx\s*a[4-6]000|rx\s*(6[89]\d\d|7[89]\d\d|90[67]0)|apple m\d (max|ultra)/.test(gpu);
  return big ? 'ultra' : 'high';
}

export function savePreset(name) { try { localStorage.setItem('vaelreach.quality', name); } catch (e) { /* ignore */ } }

// Dynamic resolution: keeps frame time near the target by scaling the render resolution.
export class FrameGovernor {
  constructor(target = 1 / 55) { this.target = target; this.avg = target; this.scale = 1; this.cool = 0; }
  update(dt, preset) {
    this.avg = this.avg * 0.95 + Math.min(dt, 0.1) * 0.05;
    if ((this.cool -= dt) > 0) return false;
    const base = preset.renderScale;
    let changed = false;
    if (this.avg > this.target * 1.18 && this.scale > 0.55) { this.scale = Math.max(0.55, this.scale - 0.08); changed = true; }
    else if (this.avg < this.target * 0.8 && this.scale < 1) { this.scale = Math.min(1, this.scale + 0.05); changed = true; }
    if (changed) this.cool = 1.5;
    this.effective = base * this.scale;
    return changed;
  }
}
