// Planar reflections for the wet city streets. When the streets are wet and the camera is in Ironhaven, the scene
// is rendered a second time from a camera mirrored about the street plane (oblique near plane, so nothing below the
// road leaks in) into a half-resolution HDR target with mip levels. The asphalt shader samples it, blurring by
// roughness and distorting by the rain-ripple normal, so neon, windows, cars and lamps smear across the road.
import * as THREE from 'three';

export const mirrorUniforms = {
  tRefl: { value: null }, uReflMat: { value: new THREE.Matrix4() }, uReflOn: { value: 0 },
};

// GLSL injected after <lights_fragment_end> in a material that has the global wetness patch (toon.js)
export const MIRROR_PARS = 'uniform sampler2D tRefl; uniform mat4 uReflMat; uniform float uReflOn;';
export const MIRROR_FRAG = `
#if defined( USE_FOG ) && defined( FOG_EXP2 )
  if (uReflOn > 0.5 && fogDensity > 0.02) {
    vec3 wpR = cameraPosition + transpose(mat3(viewMatrix)) * (-vViewPosition);
    vec4 rp = uReflMat * vec4(wpR, 1.0);
    vec3 upR = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
    vec2 ruv = rp.xy / rp.w + (normal.xy - upR.xy) * 0.35;
    float rough = clamp(roughnessFactor, 0.0, 1.0);
    vec3 rc = textureLod(tRefl, clamp(ruv, 0.001, 0.999), rough * 6.0).rgb;
    float nv = clamp(dot(normal, geometryViewDir), 0.0, 1.0);
    float F = 0.04 + 0.96 * pow(1.0 - nv, 5.0);
    float k = clamp(fogDensity * 1.2, 0.0, 1.0) * (1.0 - smoothstep(0.08, 0.6, rough));
    reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, rc * mix(F, 1.0, 0.25) * (1.0 - rough * 0.6), k);
  }
#endif
`;

export class Mirror {
  constructor(renderer, scene, camera, opts) {
    this.renderer = renderer; this.scene = scene; this.camera = camera;
    this.y = opts.y; this.cx = opts.x; this.cz = opts.z; this.radius = opts.radius; this.scale = opts.scale;
    this.hide = opts.hide || []; this.hideFn = opts.hideFn;
    this.rt = new THREE.WebGLRenderTarget(16, 16, {
      type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true,
    });
    this.vcam = new THREE.PerspectiveCamera();
    this.plane = new THREE.Plane(); this.clip = new THREE.Vector4(); this.q = new THREE.Vector4();
    this._v = new THREE.Vector3(); this._t = new THREE.Vector3(); this._c = new THREE.Vector3(); this._la = new THREE.Vector3();
    this._r = new THREE.Matrix4(); this._n = new THREE.Vector3(0, 1, 0); this._p = new THREE.Vector3();
    mirrorUniforms.tRefl.value = this.rt.texture;
    this.frame = 0;
  }
  update(wet) {
    const cam = this.camera, U = mirrorUniforms;
    this._c.setFromMatrixPosition(cam.matrixWorld);
    const inCity = Math.max(Math.abs(this._c.x - this.cx), Math.abs(this._c.z - this.cz)) < this.radius && this._c.y < this.y + 90 && this._c.y > this.y;
    if (!inCity || wet < 0.05) { U.uReflOn.value = 0; return; }
    const r = this.renderer, size = r.getDrawingBufferSize(this._v);
    const w = Math.max(64, Math.round(size.x * this.scale)), h = Math.max(64, Math.round(size.y * this.scale));
    if (this.rt.width !== w || this.rt.height !== h) this.rt.setSize(w, h);
    // mirror camera (three.js Reflector construction) about the plane y = this.y
    const n = this._n; this._p.set(this._c.x, this.y, this._c.z);
    const view = this._v.subVectors(this._p, this._c).reflect(n).negate().add(this._p);
    this._r.extractRotation(cam.matrixWorld);
    this._la.set(0, 0, -1).applyMatrix4(this._r).add(this._c);
    const tgt = this._t.subVectors(this._p, this._la).reflect(n).negate().add(this._p);
    const vc = this.vcam;
    vc.position.copy(view); vc.up.set(0, 1, 0).applyMatrix4(this._r).reflect(n); vc.lookAt(tgt);
    vc.near = cam.near; vc.far = Math.min(cam.far, 900); vc.updateMatrixWorld();
    vc.projectionMatrix.copy(cam.projectionMatrix);
    // oblique near plane = the street plane
    this.plane.setFromNormalAndCoplanarPoint(n, this._p).applyMatrix4(vc.matrixWorldInverse);
    const P = vc.projectionMatrix.elements, cp = this.clip.set(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z, this.plane.constant), q = this.q;
    q.x = (Math.sign(cp.x) + P[8]) / P[0]; q.y = (Math.sign(cp.y) + P[9]) / P[5]; q.z = -1; q.w = (1 + P[10]) / P[14];
    cp.multiplyScalar(2 / cp.dot(q));
    P[2] = cp.x; P[6] = cp.y; P[10] = cp.z + 1 - 0.003; P[14] = cp.w;
    vc.projectionMatrixInverse.copy(vc.projectionMatrix).invert();
    U.uReflMat.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(vc.projectionMatrix).multiply(vc.matrixWorldInverse);
    // render (no shadow-map refresh, without rain, grass and the mirror surface itself)
    const hidden = [];
    for (const o of [...this.hide, ...(this.hideFn ? this.hideFn() : [])]) if (o && o.visible) { o.visible = false; hidden.push(o); }
    const sm = r.shadowMap.autoUpdate, prevRT = r.getRenderTarget(), xr = r.xr.enabled;
    r.shadowMap.autoUpdate = false; r.xr.enabled = false; U.uReflOn.value = 0;
    r.setRenderTarget(this.rt); r.clear(); r.render(this.scene, vc);
    r.setRenderTarget(prevRT); r.shadowMap.autoUpdate = sm; r.xr.enabled = xr;
    for (const o of hidden) o.visible = true;
    U.uReflOn.value = 1;
  }
}
