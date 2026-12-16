// Weather: clear → overcast → rain → storm → clearing, on a schedule derived from the wall clock so every player in a
// room sees the same sky. Drives:
//  - GPU rain streaks wrapped around the camera (one instanced quad per drop, no CPU work per drop) and ground splashes;
//  - wet materials everywhere (darker, glossier, puddles with ripples) through scene.fog, see toon.js;
//  - overcast lighting: dimmer sun and sky light, denser grey fog, a cloud deck on the sky dome, flatter grade;
//  - lightning (bolt mesh + flash) and thunder, and a rain bed in the audio mix.
import * as THREE from 'three';

const CYCLE = 1260; // seconds per weather cycle
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const hash = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

const RAIN_VERT = `
attribute vec3 aOff; attribute float aRnd;
uniform vec3 uCam; uniform float uTime; uniform vec3 uBox; uniform vec3 uVel; uniform float uLen; uniform float uWidth;
varying float vA; varying float vT;
void main(){
  vec3 p = aOff * uBox + uVel * uTime * (0.85 + 0.3 * aRnd);
  p = mod(p - uCam + uBox * 0.5, uBox) + uCam - uBox * 0.5;
  vec3 dir = normalize(uVel), toCam = normalize(uCam - p);
  vec3 side = normalize(cross(dir, toCam));
  vec3 wp = p + side * position.x * uWidth - dir * position.y * uLen * (0.7 + 0.6 * aRnd);
  vT = position.y;
  float d = length(p - uCam);
  vA = smoothstep(uBox.x * 0.5, uBox.x * 0.2, d) * smoothstep(0.4, 1.6, d);
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}`;
const RAIN_FRAG = `
uniform vec3 uColor; uniform float uAlpha; varying float vA; varying float vT;
void main(){ float a = uAlpha * vA * smoothstep(0.0, 0.25, vT) * (1.0 - vT); if (a < 0.004) discard; gl_FragColor = vec4(uColor, a); }`;
const SPLASH_VERT = `
attribute vec4 aSp; uniform float uTime; uniform float uLife; varying vec2 vUv; varying float vAge;
void main(){
  float age = (uTime - aSp.w) / uLife; vAge = age;
  float s = (0.03 + 0.11 * clamp(age, 0.0, 1.0)) * step(0.0, age) * step(age, 1.0);
  vUv = position.xz * 2.0;
  vec3 wp = aSp.xyz + vec3(position.x * s * 2.0, 0.02, position.z * s * 2.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}`;
const SPLASH_FRAG = `
uniform vec3 uColor; uniform float uAlpha; varying vec2 vUv; varying float vAge;
void main(){ float r = length(vUv); float ring = smoothstep(0.65, 0.85, r) * smoothstep(1.0, 0.88, r);
  float a = ring * (1.0 - vAge) * uAlpha; if (a < 0.01) discard; gl_FragColor = vec4(uColor, a); }`;

export class Weather {
  constructor({ scene, camera, world, sky, sun, post, audio, preset, atmo, towns }) {
    Object.assign(this, { scene, camera, world, sky, sun, post, audio, preset, atmo, towns });
    this.mode = new URLSearchParams(location.search).get('weather') || 'auto'; // auto | clear | rain | storm
    this.overcast = 0; this.rain = 0; this.wet = 0; this.puddles = 0; this.storm = 0; this.t = 0;
    this.flash = 0; this.nextBolt = 8; this.thunders = [];
    // carrier for the global wetness uniforms (see toon.js); the built-in fog itself is disabled
    scene.fog = new THREE.FogExp2(0x000000, 0);
    // remember the clear-sky lighting
    this.base = {
      sunI: sun.light.intensity, env: scene.environmentIntensity ?? 1,
      fogCol: post.fog.uniforms.get('uFogColor').value.clone(), fogSun: post.fog.uniforms.get('uSunCol').value.clone(),
      density: post.fog.uniforms.get('uDensity').value, start: post.fog.uniforms.get('uStart').value,
      sat: post.grade.uniforms.get('uSaturation').value, lift: post.grade.uniforms.get('uLift').value.clone(),
      atmoSun: atmo.sunColor.clone(), atmoSky: atmo.zenithColor.clone(),
    };
    const lum = this.base.fogCol.r * 0.3 + this.base.fogCol.g * 0.55 + this.base.fogCol.b * 0.15;
    this.stormFog = new THREE.Color(0.62, 0.66, 0.72).multiplyScalar(lum * 0.85 / 0.66);
    // sky dome: cloud deck that thickens with overcast
    const du = sky.dome.material.uniforms;
    du.uOvercast = { value: 0 }; du.uCloud = { value: this.stormFog.clone() }; du.uTime = { value: 0 }; du.uFlash = { value: 0 };
    sky.dome.material.fragmentShader = sky.dome.material.fragmentShader
      .replace('varying vec3 vDir;', `varying vec3 vDir; uniform float uOvercast; uniform vec3 uCloud; uniform float uTime; uniform float uFlash;
float wh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float wn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(wh(i), wh(i + vec2(1, 0)), f.x), mix(wh(i + vec2(0, 1)), wh(i + vec2(1, 1)), f.x), f.y); }
float wfbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * wn(p); p = p * 2.03 + 7.1; a *= 0.5; } return s; }`)
      .replace('gl_FragColor = vec4(col, 1.0);', `
  if (uOvercast > 0.001) {
    vec2 cp = d.xz / max(d.y + 0.12, 0.05) * 0.9 + uTime * vec2(0.012, 0.005);
    float cl = wfbm(cp), cl2 = wfbm(cp * 2.7 + 3.0);
    float deck = smoothstep(0.25 - uOvercast * 0.35, 0.75, cl);
    vec3 cloudCol = uCloud * mix(1.25, 0.55, cl2 * deck) * mix(0.8, 1.05, smoothstep(-0.05, 0.5, d.y));
    col = mix(col, cloudCol, clamp(uOvercast * (0.55 + 0.6 * deck), 0.0, 1.0));
    col += uFlash * vec3(0.9, 0.95, 1.2) * (0.4 + deck) * 3.0;
  }
  gl_FragColor = vec4(col, 1.0);`);
    sky.dome.material.needsUpdate = true;
    this._rainMesh(); this._splashes(); this._bolt();
    // start in the current weather (no fade-in at load)
    const t0 = this._target(Date.now() / 1000); this.overcast = t0.overcast; this.rain = t0.rain; this.storm = t0.storm;
    this.wet = Math.min(1, t0.rain * 1.4); this.puddles = t0.rain > 0.3 ? 0.8 : 0;
  }
  _target(now) { const m = this.mode; return m === 'auto' ? this._auto(now) : m === 'clear' ? { overcast: 0, rain: 0, storm: 0 } : m === 'rain' ? { overcast: 0.85, rain: 0.7, storm: 0 } : { overcast: 1, rain: 1, storm: 1 }; }
  _rainMesh() {
    const N = this.preset.rain || 6000;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const off = new Float32Array(N * 3), rnd = new Float32Array(N);
    for (let i = 0; i < N; i++) { off[i * 3] = Math.random(); off[i * 3 + 1] = Math.random(); off[i * 3 + 2] = Math.random(); rnd[i] = Math.random(); }
    g.setAttribute('aOff', new THREE.InstancedBufferAttribute(off, 3)); g.setAttribute('aRnd', new THREE.InstancedBufferAttribute(rnd, 1));
    g.instanceCount = 0; this.N = N;
    this.rainU = { uCam: { value: new THREE.Vector3() }, uTime: { value: 0 }, uBox: { value: new THREE.Vector3(44, 26, 44) }, uVel: { value: new THREE.Vector3(1.6, -13, 0.8) },
      uLen: { value: 0.9 }, uWidth: { value: 0.014 }, uColor: { value: new THREE.Color() }, uAlpha: { value: 0.5 } };
    const m = new THREE.ShaderMaterial({ vertexShader: RAIN_VERT, fragmentShader: RAIN_FRAG, uniforms: this.rainU, transparent: true, depthWrite: false });
    this.rainMesh = new THREE.Mesh(g, m); this.rainMesh.frustumCulled = false; this.rainMesh.renderOrder = 10; this.rainMesh.visible = false;
    this.scene.add(this.rainMesh);
  }
  _splashes() {
    const N = this.preset.ultra ? 700 : this.preset.name === 'low' ? 160 : 420;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5], 3));
    g.setIndex([0, 2, 1, 0, 3, 2]);
    this.sp = new Float32Array(N * 4).fill(-99); this.spAttr = new THREE.InstancedBufferAttribute(this.sp, 4); this.spAttr.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aSp', this.spAttr); g.instanceCount = N; this.spN = N; this.spI = 0;
    this.spU = { uTime: { value: 0 }, uLife: { value: 0.32 }, uColor: { value: new THREE.Color() }, uAlpha: { value: 0.5 } };
    const m = new THREE.ShaderMaterial({ vertexShader: SPLASH_VERT, fragmentShader: SPLASH_FRAG, uniforms: this.spU, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    this.splash = new THREE.Mesh(g, m); this.splash.frustumCulled = false; this.splash.visible = false; this.splash.renderOrder = 9;
    this.scene.add(this.splash);
  }
  _bolt() {
    const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(30, 32, 44), transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false });
    this.boltMesh = new THREE.Mesh(new THREE.BufferGeometry(), m); this.boltMesh.frustumCulled = false; this.boltMesh.visible = false; this.boltMesh.renderOrder = -900;
    this.scene.add(this.boltMesh);
  }
  _strike(cam) {
    // a jagged ribbon from the cloud base down to the ground, 350–1100 m away, with a couple of forks
    const a = Math.random() * Math.PI * 2, d = 350 + Math.random() * 750;
    const gx = cam.x + Math.cos(a) * d, gz = cam.z + Math.sin(a) * d, gy = this.world.sample(gx, gz);
    const top = Math.max(gy, cam.y) + 320 + Math.random() * 120;
    const pos = [];
    const strip = (x0, y0, z0, x1, y1, z1, w, segs) => {
      let px = x0, py = y0, pz = z0;
      for (let i = 1; i <= segs; i++) {
        const t = i / segs, j = i === segs ? 0 : 1;
        const nx = x0 + (x1 - x0) * t + (Math.random() - 0.5) * 34 * j, ny = y0 + (y1 - y0) * t, nz = z0 + (z1 - z0) * t + (Math.random() - 0.5) * 34 * j;
        // a quad facing the camera
        const dx = nx - px, dz = nz - pz, vx = cam.x - px, vz = cam.z - pz, l = Math.hypot(vx, vz) || 1;
        const sx = -vz / l * w, sz = vx / l * w; void dx; void dz;
        pos.push(px - sx, py, pz - sz, px + sx, py, pz + sz, nx + sx, ny, nz + sz, px - sx, py, pz - sz, nx + sx, ny, nz + sz, nx - sx, ny, nz - sz);
        if (j && Math.random() < 0.12 && w > 1.2) strip(nx, ny, nz, nx + (Math.random() - 0.5) * 160, ny - 60 - Math.random() * 80, nz + (Math.random() - 0.5) * 160, w * 0.5, 6);
        px = nx; py = ny; pz = nz;
      }
    };
    strip(gx + (Math.random() - 0.5) * 120, top, gz + (Math.random() - 0.5) * 120, gx, gy, gz, 2.6, 22);
    this.boltMesh.geometry.dispose();
    this.boltMesh.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    this.boltMesh.visible = true; this.boltT = 0.32;
    this.flashSeq = [[0, 1], [0.07, 0.15], [0.12, 0.85], [0.2, 0.25], [0.32, 0]]; this.flashT = 0;
    this.thunders.push({ t: Math.min(6, d / 343), vol: 1.4 - d / 1400, pos: { x: gx, y: gy, z: gz } });
  }
  // schedule from the wall clock: every cycle has a clear spell, a build-up, rain (sometimes a storm) and a clearing
  _auto(now) {
    const k = Math.floor(now / CYCLE), ph = now - k * CYCLE, r1 = hash(k), r2 = hash(k + 0.5);
    const start = 300 + r1 * 240, len = 360 + r2 * 300, peak = 0.55 + 0.45 * hash(k + 0.25), stormy = hash(k + 0.75) < 0.55;
    const oc = smooth(start - 90, start, ph) * smooth(start + len + 120, start + len, ph);
    const rn = smooth(start, start + 45, ph) * smooth(start + len, start + len - 40, ph) * (0.75 + 0.25 * Math.sin(ph * 0.05)) * peak;
    return { overcast: oc, rain: rn, storm: stormy ? smooth(0.45, 0.8, rn) : 0 };
  }
  setMode(m) { this.mode = m; }
  cycleMode() { const L = ['auto', 'clear', 'rain', 'storm']; this.mode = L[(L.indexOf(this.mode) + 1) % L.length]; return this.mode; }
  label() {
    if (this.storm > 0.3) return 'Thunderstorm'; if (this.rain > 0.5) return 'Heavy rain'; if (this.rain > 0.08) return 'Rain';
    if (this.overcast > 0.5) return 'Overcast'; return this.wet > 0.2 ? 'Clearing' : 'Clear';
  }
  update(dt, { playerPos, indoors = false } = {}) {
    this.t += dt;
    const now = Date.now() / 1000;
    const tgt = this._target(now);
    const ease = (cur, to, rate) => cur + (to - cur) * Math.min(1, dt * rate);
    this.overcast = ease(this.overcast, tgt.overcast, 0.25); this.rain = ease(this.rain, tgt.rain, 0.3); this.storm = ease(this.storm, tgt.storm, 0.3);
    // ground gets wet quickly in rain and dries slowly after
    this.wet = this.rain > this.wet ? Math.min(1, this.wet + dt * 0.04 * (0.4 + this.rain)) : Math.max(this.rain, this.wet - dt * 0.006);
    this.puddles = this.rain > 0.2 ? Math.min(1, this.puddles + dt * 0.012 * this.rain) : Math.max(0, this.puddles - dt * 0.004);
    const o = this.overcast, cam = this.camera.position;
    // global wetness uniforms: density = wet, colour = (time, puddles, rain)
    this.scene.fog.density = this.wet * 0.95; this.scene.fog.color.setRGB(this.t % 1000, this.puddles, this.rain);
    // lightning
    if (this.storm > 0.3) { this.nextBolt -= dt * this.storm; if (this.nextBolt <= 0) { this._strike(cam); this.nextBolt = 5 + Math.random() * 16; } }
    let flash = 0;
    if (this.flashSeq) { this.flashT += dt; const s = this.flashSeq; for (let i = 0; i < s.length - 1; i++) if (this.flashT >= s[i][0] && this.flashT < s[i + 1][0]) flash = s[i][1]; if (this.flashT > s[s.length - 1][0]) this.flashSeq = null; }
    if (this.boltT > 0) { this.boltT -= dt; this.boltMesh.material.opacity = Math.max(0, flash * 1.0 + 0.15); if (this.boltT <= 0) this.boltMesh.visible = false; }
    for (const th of this.thunders) { th.t -= dt; if (th.t <= 0) this.audio?.play('thunder', null, Math.max(0.35, th.vol)); }
    this.thunders = this.thunders.filter(t => t.t > 0);
    this.flash = flash;
    // lighting
    const B = this.base, sunK = 1 - 0.8 * o;
    this.sun.light.intensity = B.sunI * sunK;
    this.scene.environmentIntensity = B.env * (1 - 0.42 * o) + flash * 2.2;
    const fu = this.post.fog.uniforms;
    fu.get('uFogColor').value.copy(B.fogCol).lerp(this.stormFog, o);
    fu.get('uSunCol').value.copy(B.fogSun).multiplyScalar(1 - 0.85 * o);
    fu.get('uDensity').value = B.density * (1 + 2.2 * o + 2.8 * this.rain);
    fu.get('uStart').value = B.start * (1 - 0.6 * this.rain);
    const gu = this.post.grade.uniforms;
    gu.get('uSaturation').value = B.sat - 0.2 * o;
    gu.get('uLift').value.copy(B.lift).multiplyScalar(1 + o);
    this.post.flashBoost = flash * 1.6;
    this.atmo.sunColor.copy(B.atmoSun).multiplyScalar(sunK + flash);
    this.atmo.zenithColor.copy(B.atmoSky).lerp(this.stormFog, o * 0.7);
    const du = this.sky.dome.material.uniforms; du.uOvercast.value = o; du.uTime.value = this.t * (1 + this.storm); du.uFlash.value = flash;
    du.uCloud.value.copy(this.stormFog).multiplyScalar(1 - 0.35 * this.storm);
    // rain streaks + splashes
    const show = this.rain > 0.02 && !indoors;
    this.rainMesh.visible = show; this.splash.visible = show;
    if (show) {
      const R = this.rainU; R.uCam.value.copy(cam); R.uTime.value = this.t;
      this.rainMesh.geometry.instanceCount = Math.round(this.N * Math.min(1, this.rain * 1.1));
      R.uVel.value.set(1.6 + 5 * this.storm, -13 - 3 * this.storm, 0.8 + 3 * this.storm);
      R.uColor.value.copy(fu.get('uFogColor').value).multiplyScalar(1.5 + flash * 4);
      R.uAlpha.value = 0.35 + 0.3 * this.rain;
      const S = this.spU; S.uTime.value = this.t; S.uColor.value.copy(R.uColor.value); S.uAlpha.value = 0.35 * this.rain;
      // respawn a few splashes per frame on the ground around the camera
      const n = Math.min(this.spN, Math.ceil(this.spN * dt / S.uLife.value.valueOf() * this.rain));
      const p = playerPos || cam;
      for (let i = 0; i < n; i++) {
        const k = this.spI = (this.spI + 1) % this.spN, a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * 16;
        const x = p.x + Math.cos(a) * r, z = p.z + Math.sin(a) * r, y = this.groundAt ? this.groundAt(x, z) : this.world.sample(x, z);
        this.sp[k * 4] = x; this.sp[k * 4 + 1] = y; this.sp[k * 4 + 2] = z; this.sp[k * 4 + 3] = this.t - Math.random() * 0.05;
      }
      this.spAttr.needsUpdate = true;
    }
    this.audio?.setRain?.(this.rain * (indoors ? 0.45 : 1), this.storm);
  }
}
