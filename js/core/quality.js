// Graphics presets. "high" for desktop GPUs, "low" for Chromebooks / integrated graphics.
// Auto-detected from the GPU string, then adjusted at runtime by a frame-time governor.
export const PRESETS = {
  high: {
    name: 'High', pixelRatio: 1.5, renderScale: 1.0, shadows: true, shadowMap: 4096, shadowRange: 70, shadowRadius: 3, ao: true,
    fog: { density: 0.0008, falloff: 0.006, start: 70, base: 0 },
    terrainLods: 8, terrainMesh: 32, bloom: true, shafts: true, fxaa: true, stylize: true, halftone: true,
    waterDetail: 1, grassDensity: 1, treeDensity: 1, treeDistance: 1400, propDistance: 600, clouds: true,
    effects: true, maxNpcs: 40,
  },
  low: {
    name: 'Chromebook', pixelRatio: 1.0, renderScale: 0.7, shadows: true, shadowMap: 1024, shadowRange: 36, shadowRadius: 2, ao: true,
    fog: { density: 0.0014, falloff: 0.006, start: 40, base: 0 },
    terrainLods: 7, terrainMesh: 16, bloom: false, shafts: false, fxaa: true, stylize: true, halftone: false,
    waterDetail: 0, grassDensity: 0.25, treeDensity: 0.45, treeDistance: 700, propDistance: 300, clouds: false,
    effects: true, maxNpcs: 16,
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
  return weak ? 'low' : 'high';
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
