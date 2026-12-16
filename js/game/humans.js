// Wicked Engine humans (github.com/turanszkij/WickedEngine Content, MIT), converted by tools/wiconv/to_glb.py and
// optimized with glTF-Transform. Animations: Wicked Engine's humanoid set + Quaternius Universal Animation Library (CC0),
// both retargeted onto each body with Wicked Engine's own retarget math.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clone as skeletonClone } from 'three/addons/utils/SkeletonUtils.js';

export const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder);
const UPPER = /Spine|Chest|Neck|Head|Shoulder|UpperArm|LowerArm|Hand|Thumb|Index|Middle|Ring|Little|Bust|FaceEye/;
const HIPS = /C_Hips/;

// state -> clip name (first one present wins)
export const CLIPS = {
  idle: ['idle', 'q_Idle_Loop'], idle_m: ['idle_male', 'idle'], talk: ['q_Idle_Talking_Loop', 'idle'],
  walk: ['walk', 'q_Walk_Loop'], walk_m: ['walk_male', 'walk'], jog: ['jog', 'q_Jog_Fwd_Loop'], jog_m: ['jog_male', 'jog'],
  run: ['run', 'q_Sprint_Loop'], run_m: ['run_male', 'run'], sprint: ['q_Sprint_Loop', 'run'],
  jump: ['q_Jump_Loop', 'jump'], jumpStart: ['q_Jump_Start'], land: ['q_Jump_Land'], fall: ['q_Jump_Loop'],
  swim: ['swim', 'q_Swim_Fwd_Loop'], swimIdle: ['swim_idle', 'q_Swim_Idle_Loop'], wave: ['wave'],
  crouch: ['q_Crouch_Idle_Loop'], crouchWalk: ['q_Crouch_Fwd_Loop'], drive: ['q_Driving_Loop'], sit: ['q_Sitting_Idle_Loop'],
  ride: ['q_Sitting_Idle_Loop'], roll: ['q_Roll'], death: ['q_Death01'], hitChest: ['q_Hit_Chest'], hitHead: ['q_Hit_Head'],
  pistolIdle: ['q_Pistol_Idle_Loop'], pistolAim: ['q_Pistol_Aim_Neutral'], pistolShoot: ['q_Pistol_Shoot'], pistolReload: ['q_Pistol_Reload'],
  punch: ['q_Punch_Jab'], cross: ['q_Punch_Cross'], sword: ['q_Sword_Attack'], swordIdle: ['q_Sword_Idle'], spell: ['q_Spell_Simple_Shoot'],
  interact: ['q_Interact'], pickup: ['q_PickUp_Table'], push: ['q_Push_Loop'], dance: ['q_Dance_Loop'], torch: ['q_Idle_Torch_Loop'], fix: ['q_Fixing_Kneeling'],
};
const ONESHOT = new Set(['jumpStart', 'land', 'roll', 'death', 'hitChest', 'hitHead', 'pistolShoot', 'pistolReload', 'punch', 'cross', 'sword', 'spell', 'interact', 'pickup', 'wave']);

export class HumanLib {
  constructor() { this.bodies = new Map(); }
  async load(name, url) {
    const g = await loader.loadAsync(url);
    const clips = new Map();
    for (const c of g.animations) {
      // drop root motion on the hips in X/Z (characters are moved by physics); keep vertical bob
      for (const t of c.tracks) if (HIPS.test(t.name) && t.name.endsWith('.position')) {
        const v = t.values, x0 = v[0], z0 = v[2];
        for (let i = 0; i < v.length; i += 3) { v[i] = x0; v[i + 2] = z0; }
      }
      clips.set(c.name, c);
    }
    g.scene.traverse(o => {
      if (!o.isMesh) return;
      o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false;
      const m = o.material; m.roughness = 0.82; m.metalness = 0; m.envMapIntensity = 0.6;
      m.defines = { ...(m.defines || {}), TOON_RIM: '' };
      if (m.transparent) { o.castShadow = false; m.depthWrite = false; }
      if (m.map) m.map.anisotropy = 4;
    });
    this.bodies.set(name, { scene: g.scene, clips, upper: new Map(), lower: new Map() });
    return this;
  }
  clip(body, state, part) {
    const B = this.bodies.get(body); const names = CLIPS[state] || [state];
    for (const n of names) {
      const c = B.clips.get(n); if (!c) continue;
      if (!part) return c;
      const cache = part === 'upper' ? B.upper : B.lower;
      if (!cache.has(n)) {
        const tracks = c.tracks.filter(t => part === 'upper' ? UPPER.test(t.name.split('.')[0]) : !UPPER.test(t.name.split('.')[0]));
        cache.set(n, new THREE.AnimationClip(n + ':' + part, c.duration, tracks));
      }
      return cache.get(n);
    }
    return null;
  }
  spawn(body, opts = {}) { return new Human(this, body, opts); }
}

const tmpC = new THREE.Color();
export class Human {
  constructor(lib, body, { tint = null, hair = null, skin = null, scale = 1, male = body !== 'rook' } = {}) {
    this.lib = lib; this.body = body; this.male = male;
    this.root = new THREE.Group();
    this.model = skeletonClone(lib.bodies.get(body).scene);
    this.model.scale.setScalar(scale);
    this.root.add(this.model);
    this.morphs = [];
    this.model.traverse(o => {
      if (!o.isMesh) return;
      const n = o.material.name || '';
      const col = /CLOTH/.test(n) ? tint : /HAIR/.test(n) ? hair : /SKIN/.test(n) ? skin : null;
      if (col) { o.material = o.material.clone(); o.material.color.copy(tmpC.set(col)); }
      if (o.morphTargetDictionary) this.morphs.push(o);
    });
    this.mixer = new THREE.AnimationMixer(this.model);
    this.base = null; this.baseState = ''; this.upper = null; this.upperState = '';
    this.shot = null; this.mouth = 0; this.blinkT = 2 + Math.random() * 3; this.expr = null; this.exprW = 0;
    this.speedScale = 1;
    this.mixer.addEventListener('finished', e => { if (this.shot && e.action === this.shot.action) { const cb = this.shot.done; this.shot.action.fadeOut(0.2); this.shot = null; cb && cb(); } });
  }
  _act(clip) { return this.mixer.clipAction(clip); }
  // full-body looping state; with an upper layer active the base only drives the legs
  play(state, fade = 0.25, timeScale = 1) {
    const key = state + (this.upper ? ':L' : '');
    if (this.baseState === key) { if (this.base) this.base.timeScale = timeScale; return; }
    const clip = this.lib.clip(this.body, this._g(state), this.upper ? 'lower' : null); if (!clip) return;
    const a = this._act(clip); a.enabled = true; a.setEffectiveWeight(1); a.timeScale = timeScale;
    if (this.base && this.base !== a) { a.reset().play(); a.crossFadeFrom(this.base, fade, false); }
    else a.reset().play();
    if (this.base && this.base !== a) a.time = (this.base.time / this.base.getClip().duration) * clip.duration; // keep gait phase
    this.base = a; this.baseState = key; this._bs = state;
  }
  _g(state) { return this.male && CLIPS[state + '_m'] ? state + '_m' : state; }
  // upper-body overlay (weapon poses); null clears it
  setUpper(state, fade = 0.2) {
    if (state === this.upperState) return;
    const prevBase = this._bs; this.upperState = state || '';
    if (this.upper) { this.upper.fadeOut(fade); this.upper = null; }
    if (state) { const c = this.lib.clip(this.body, state, 'upper'); if (c) { this.upper = this._act(c); this.upper.reset().setEffectiveWeight(1).fadeIn(fade).play(); } }
    if (prevBase) { this.baseState = ''; this.play(prevBase, fade); }
  }
  // one-shot full body (or upper) action, returns to looping state afterwards
  oneShot(state, { upper = false, fade = 0.12, done = null, timeScale = 1 } = {}) {
    const c = this.lib.clip(this.body, state, upper ? 'upper' : null); if (!c) { done && done(); return 0; }
    if (this.shot) this.shot.action.stop();
    const a = this._act(c); a.reset(); a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = state === 'death'; a.timeScale = timeScale;
    a.setEffectiveWeight(1); a.fadeIn(fade).play();
    if (!upper && this.base) this.base.fadeOut(fade), this.baseState = '';
    this.shot = { action: a, done: () => { if (!upper && this._bs && state !== 'death') { this.play(this._bs, 0.2); } done && done(); } };
    return c.duration / timeScale;
  }
  setMorph(name, w) { for (const m of this.morphs) { const i = m.morphTargetDictionary[name]; if (i !== undefined) m.morphTargetInfluences[i] = w; } }
  // lip-sync level 0..1 (from an AnalyserNode), vowel chosen from a simple spectral split
  speak(level, bright = 0.5) { this.mouth += (level - this.mouth) * 0.5; this._bright = bright; }
  update(dt) {
    this.mixer.update(dt);
    if (!this.morphs.length) return;
    this.blinkT -= dt; let blink = 0;
    if (this.blinkT < 0.12) blink = Math.sin(Math.max(0, this.blinkT) / 0.12 * Math.PI);
    if (this.blinkT < 0) this.blinkT = 2 + Math.random() * 4;
    this.setMorph('Blink', blink);
    const m = Math.min(1, this.mouth * 1.6), b = this._bright ?? 0.5;
    this.setMorph('Aa', m * (1 - Math.abs(b - 0.5) * 1.4)); this.setMorph('Oh', m * Math.max(0, 0.5 - b) * 1.6); this.setMorph('Ee', m * Math.max(0, b - 0.5) * 1.6);
    this.mouth *= Math.pow(0.02, dt);
    if (this.expr) this.setMorph(this.expr, this.exprW);
  }
  setExpression(name, w = 1) { if (this.expr && this.expr !== name) this.setMorph(this.expr, 0); this.expr = name; this.exprW = w; }
}
