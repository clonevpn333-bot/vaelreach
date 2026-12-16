// Dev boot: world + terrain + sky + post (replaced by the full game boot later)
import { Mirror } from './core/mirror.js';
import * as THREE from 'three';
import { installToon } from './core/toon.js';
import { PRESETS, detectPreset } from './core/quality.js';
installToon();
import { World, SITES, configureWorld } from './world/heightmap.js';
import { loadTerrainTextures } from './world/terraintex.js';
import { Terrain } from './world/terrain.js';
import { Sky, Sun, PostFX } from './core/pipeline.js';
import { Water } from './world/water.js';
import { Foliage, KIND } from './world/foliage.js';
import { Physics } from './game/physics.js';
import { Towns } from './world/towns.js';
import { TownKit } from './world/townkit.js';
import { Undergrowth } from './world/undergrowth.js';
import { HumanLib, loader as gltfLoader } from './game/humans.js';
import { RoadMeshes } from './world/roadmesh.js';
import { Story } from './game/story.js';
import { Multi } from './net/multi.js';
import { TitleScreen } from './ui/title.js';
import { savePreset } from './core/quality.js';
import { Wilds } from './world/wilds.js';
import { Traffic } from './game/traffic.js';
import { Input } from './game/input.js';
import { Game } from './game/game.js';
import { Audio } from './core/audio.js';
import { Vehicles, CAR_NAMES } from './game/vehicles.js';
import { rng } from './core/geo.js';
import { Weather } from './core/weather.js';
import { City } from './world/city.js';

const canvas = document.getElementById('c');
// Published build: 3D models live as uploaded assets; map their source paths to the served urls.
try { const r = location.protocol !== 'blob:' && !/^(localhost|127\.)/.test(location.hostname) && await fetch('assets/blobmap.json'); if (r && r.ok) { const m = await r.json(); THREE.DefaultLoadingManager.setURLModifier(u => m[u.replace(/^\.\//, '')] || u); } } catch (e) { /* dev server: files are served directly */ }
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(1);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, 1, 0.2, 9000);
const ctx = { renderer, scene, camera };
let _steps = 0;
const log = (...a) => { console.log(...a); try { _steps++; const m = { world: 'Carving rivers and roads', foliage: 'Growing forests', towns: 'Building towns', wilds: 'Raising forts and shrines', 'ez-tree': 'Planting trees', 'physics+humans+cars': 'Waking the townsfolk', ready: 'Ready' }[String(a[0])];
  const bar = document.getElementById('tt-prog'); if (bar) bar.style.width = Math.min(96, 6 + _steps * 8) + '%'; if (m) document.getElementById('tt-msg').textContent = m; } catch (e) { /* title gone */ } };

const presetName = detectPreset(renderer); const P = PRESETS[presetName]; log('preset', presetName);
if (P.ultra) renderer.setPixelRatio(Math.min(devicePixelRatio || 1, P.pixelRatio));
configureWorld(presetName);
const t0 = performance.now();
const world = new World(7);
await world.generate();
log('world', (performance.now() - t0) | 0, 'ms', JSON.stringify(world.stats));
const t1 = performance.now();
const tex = await loadTerrainTextures(renderer);
log('bake', (performance.now() - t1) | 0, 'ms');
const terrain = new Terrain(ctx, world, tex, { meshSize: P.terrainMesh, lods: P.terrainLods, spacing: presetName === 'low' ? 2 : 1 });
terrain.uniforms.uDebug.value = +(new URLSearchParams(location.search).get('dbg') || 0);
const qd = new URLSearchParams(location.search);
const sky = await Sky.load(renderer, scene, { quality: presetName });
// adapter for systems with their own shaders (water, grass): radiometric sun + measured sky colours
const atmo = { sunDir: sky.sunDir, sunColor: sky.sunColor.clone().multiplyScalar(sky.sunIntensity), zenithColor: sky.zenith, horizonColor: sky.horizon };
if (qd.get('kinds')) { const ks = qd.get('kinds').split(',').map(Number); terrain.meshes.forEach((m, k) => m.visible = ks.includes(k)); }
window.__dbg = { terrain, world, camera, renderer };
const post = new PostFX(renderer, scene, camera, { name: presetName, bloom: P.bloom, ao: P.ao }); window.__dbg.post = post;
post.setAtmosphere(sky, P.fog);
post.exposure = +(qd.get('exp') || 0.92);
const sunL = new Sun(scene, sky, { shadows: P.shadows, mapSize: P.shadowMap, range: P.shadowRange, radius: P.shadowRadius });
renderer.shadowMap.enabled = P.shadows;
const water = new Water(ctx, world, terrain, P);
log('water tris', water.freshTris, 'chunks', water.freshChunks, 'falls', world.waterfalls.length);
const t2 = performance.now();
const foliage = new Foliage(ctx, world, P, terrain);
log('foliage', foliage.total, 'instances', (performance.now() - t2) | 0, 'ms');
window.__dbg.foliage = foliage;
const t4 = performance.now(); const kit = await TownKit.load(gltfLoader, ['cottage', 'townhouse', 'milekhin', 'tavern', 'gatehouse', 'windmill']);
const propKit = await TownKit.load(gltfLoader, ['wooden_barrels_01_a', 'wooden_barrels_01_b', 'wooden_bucket_01', 'wooden_crate_01', 'wooden_crate_02', 'wooden_lantern_01',
  'painted_wooden_bench', 'planter_box_01', 'wine_barrel_01', 'wicker_basket_01', 'wooden_picnic_table', 'stall_food', 'stall_1', 'stall_3', 'stall_4', 'well_wood', 'lamp_post', 'stone_fire_pit'].map(n => 'props/' + n), 'models/', { lod: false, farCull: presetName === 'low' ? 70 : 140 });
const towns = new Towns(ctx, world, { ...P, name: P.name }, kit, propKit); window.__dbg.towns = towns;
const city = new City(ctx, world, towns, { ...P, name: presetName }); window.__dbg.city = city; for (const p of city.pois || []) towns.pois.push(p);
world.pois = towns.pois; for (const p of towns.pois) foliage.clearArea(p.x, p.z, p.type === 'cache' ? 4 : p.r * 0.8);
const wilds = (await Wilds.load(gltfLoader, { ...P, name: presetName })).place(world, towns, foliage); wilds.build(scene, P); propKit.rebuild(); towns.rebuildDynamic(); window.__dbg.wilds = wilds;
log('wilds', wilds.sites.length, 'sites', wilds.forts.length, 'forts', wilds.jumps.length, 'jumps', wilds.trials.length, 'trials', wilds.shards.length, 'shards', wilds.fills, 'gap fills');
log('towns', towns.houses.length, 'houses', towns.pois.length, 'pois', towns.parking.length, 'parking', (performance.now() - t4) | 0, 'ms');
log('ez-tree kinds', await foliage.useModels('models/trees.glb', gltfLoader));
{ const ts = city.treeSpots || []; foliage.addStatic(KIND.OAK, ts.filter((_, i) => i % 3 !== 2), 0.62, 0.78); foliage.addStatic(KIND.BIRCH, ts.filter((_, i) => i % 3 === 2), 0.8, 0.95); log('street trees', ts.length); }
log('impostors', foliage.bakeImpostors(renderer));
const under = await Undergrowth.load(gltfLoader, scene, world, terrain, P); window.__dbg.under = under;

const t3 = performance.now();
const physics = await Physics.create(world, foliage);
const roadMeshes = new RoadMeshes(scene, world, physics, P); window.__dbg.roads = roadMeshes;
const humans = new HumanLib();
const lo = presetName === 'low' ? '_lo' : '';
await Promise.all([humans.load('rook', `models/rook${lo}.glb`), humans.load('johnny', `models/johnny_lo.glb`)]);
const vehicles = await Vehicles.load(gltfLoader, scene, world, physics, { ...P, name: presetName });
{ const R = rng(4242); for (const s of towns.parking) vehicles.park(s.model || CAR_NAMES[Math.floor(R() * CAR_NAMES.length)], s.x, s.z, s.yaw, s.owner); }
window.__dbg.vehicles = vehicles;
const traffic = new Traffic({ scene, world, physics, vehicles, preset: { ...P, name: presetName } }); window.__dbg.traffic = traffic;
log('physics+humans+cars', (performance.now() - t3) | 0, 'ms', vehicles.parked.length, 'parked');
const input = new Input(canvas);
const spawnAt = (qd.get('spawn') || `${SITES.start.x},${SITES.start.z}`).split(',').map(Number);
const sp = new THREE.Vector3(spawnAt[0], world.sample(spawnAt[0], spawnAt[1]) + 0.2, spawnAt[1]);
physics.ensureAround([sp], 200);
const audio = new Audio();
const unlock = () => { audio.unlock(); removeEventListener('pointerdown', unlock); removeEventListener('keydown', unlock); };
addEventListener('pointerdown', unlock); addEventListener('keydown', unlock);
const game = await Game.create({ ctx, world, physics, humans, towns, foliage, input, audio, vehicles, wilds, preset: { ...P, name: presetName }, spawn: sp });
const player = game.player, followCam = game.cam;
game.traffic = traffic; traffic.onWreck = (a) => { game.cam.shake = Math.max(game.cam.shake, 1); audio.play('punch', a.pos, 1.4); };
const weather = new Weather({ scene, camera, world, sky, sun: sunL, post, audio, preset: { ...P, name: presetName }, atmo, towns }); window.__dbg.weather = weather; game.weather = weather; game.city = city;
const mirror = (presetName === 'ultra' || presetName === 'high') && city.streets ? new Mirror(renderer, scene, camera, { x: world.city.x, z: world.city.z, y: world.city.y + 0.07, radius: world.city.half + 80, scale: presetName === 'ultra' ? 0.5 : 0.33, hide: [weather.rainMesh, weather.splash, city.streets, foliage.grass?.mesh] }) : null; window.__dbg.mirror = mirror;
window.__dbg.game = game; game.post = post; post.grade.uniforms.get('uFlashCol').value.setRGB(0.7, 0.04, 0.06); window.__dbg.player = player; window.__dbg.input = input; window.__dbg.humans = humans; window.__dbg.physics = physics;
const freeView = qd.has('view');
game.story = new Story(game, { chapter: qd.get('chapter'), enabled: false }); window.__dbg.story = game.story;
// modes: story (chapters), explore (multiplayer free roam), free (dev: ?nostory / ?spawn / ?view)
function startGame(mode, o = {}) {
  game.paused = false; input.enabled = true; document.querySelector('.hud')?.classList.remove('hidden'); game.mode = mode;
  if (mode === 'story') { game.story.enabled = true; if (o.fresh) { game.story.ch = 'prologue'; try { localStorage.removeItem('vaelreach.save.v1'); } catch (e) { /* ignore */ } } game.story.begin(true); }
  if (mode === 'explore') {
    game.flags = { ...(game.flags || {}), dragon: true }; if (game.dragon) game.dragon.unlocked = true;
    const B = world.towns.find(t => t.id === 'brightwater') || world.towns[0], a = Math.random() * 6.28, x = B.x + Math.cos(a) * 12, z = B.z + Math.sin(a) * 12;
    game.respawnAt = new THREE.Vector3(x, world.sample(x, z) + 0.5, z); player.teleport(game.respawnAt.clone()); physics.ensureAround([player.position], 200);
    game.multi = new Multi(game, { name: o.name, room: o.room }); window.__dbg.multi = game.multi; game.multi.connect();
    game.hud.announce('Explore', 'Free roam · G calls Seren · T to chat', 4);
  }
}
const devMode = freeView || qd.has('nostory') || qd.has('spawn') || qd.has('chapter') || qd.has('auto');
game.paused = !devMode; input.enabled = devMode;
const title = new TitleScreen(document.getElementById('title'), { onQuality: (q) => { savePreset(q); location.reload(); }, preset: presetName });
if (devMode) { title.hide(); startGame(qd.get('auto') === 'explore' ? 'explore' : qd.has('chapter') ? 'story' : 'free', { name: 'Tester', room: qd.get('room') || 'open' }); }
else { document.querySelector('.hud')?.classList.add('hidden'); title.ready((choice) => { try { canvas.requestPointerLock?.()?.catch?.(() => {}); } catch (e) { /* refused */ } audio.unlock(); startGame(choice.mode, choice); }); }
// title cinematic: slow orbits around the falls, Brightwater and a bandit fort
const shots = [[SITES.fallsPool.x, SITES.fallsPool.z, 110, 55], ...world.towns.slice(0, 2).map(t => [t.x, t.z, t.r * 1.1, 60]), ...wilds.forts.slice(0, 1).map(f => [f.x, f.z, 70, 26])];
function titleCam(t) {
  const i = Math.floor(t / 14) % shots.length, [cx, cz, r, h] = shots[i], a = t * 0.035 + i * 2;
  const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r, y = Math.max(world.sample(x, z), world.water(x, z)) + h;
  camera.position.set(x, y, z); camera.lookAt(cx, world.sample(cx, cz) + h * 0.25, cz);
}

const q = new URLSearchParams(location.search);
const view = (q.get('view') || '150,30,846,40,10,700').split(',').map(Number);
camera.position.set(view[0], world.sample(view[0], view[2]) + view[1], view[2]);
camera.lookAt(view[3], world.sample(view[3], view[5]) + view[4], view[5]);

function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); post.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();

// simulation without rendering (also used by headless tests: __dbg.sim(steps, dt))
function logic(dt, n) {
  input.poll();
  if (input.hit('KeyY') && game.hud) { const m = weather.cycleMode(); game.hud.announce('Weather', m === 'auto' ? 'Following the sky' : m[0].toUpperCase() + m.slice(1), 2); }
  if (n % 15 === 0) { physics.ensureAround([player.position, ...vehicles.points()], 160); towns.syncPhysics(physics, player.position); }
  towns.updateDynamic(dt); kit.update(camera.position); propKit.update(camera.position);
  physics.step(Math.max(dt, 1 / 240));
  vehicles.update(dt, player.position, innerHeight);
  traffic.update(dt, { playerPos: player.position, playerCar: game.car, camera, horn: (c) => audio.play('horn', { x: c.x, y: c.y, z: c.z }, 0.6) });
  if (game.paused) { logic.t = (logic.t || 0) + dt; titleCam(logic.t); }
  else if (freeView) player.update(dt, input, followCam); else game.update(dt);
  input.endFrame();
}
window.__dbg.sim = (steps = 60, dt = 1 / 30) => { for (let i = 0; i < steps; i++) logic(dt, i); };
window.__dbg.simA = async (steps = 60, dt = 1 / 30) => { window.__dbg.hold = true; try { for (let i = 0; i < steps; i++) { logic(dt, i); if (i % 5 === 4) await new Promise(r => setTimeout(r, 0)); } } finally { window.__dbg.hold = false; } };
let frames = 0; const clock = new THREE.Clock(); let physT = 0;
function frame() {
  if (window.__dbg.hold) { frame.last = undefined; requestAnimationFrame(frame); return; }
  const t = clock.getElapsedTime(); const dt = Math.min(0.05, t - (frame.last ?? t)); frame.last = t;
  logic(dt, frames);
  terrain.update(camera.position);
  sky.update(camera);
  weather.update(dt, { playerPos: player.position, indoors: !game.paused && !!towns.insideHouse?.(player.position) });
  city.update(t, { signalState: (k, a) => traffic.signalState(k, a), sky: atmo.zenithColor, overcast: weather.overcast, camPos: camera.position });
  sunL.update(freeView || game.paused ? camera.position : player.position);
  water.update(camera, atmo, t, innerHeight);
  foliage.update(camera, t); under.update(camera.position);
  if (foliage.grass) { const pp = player.position; foliage.grass.pushers[0] = { x: pp.x, y: pp.y, z: pp.z, r: 0.9 }; }
  if (foliage.grass) foliage.grass.setLight(atmo.sunDir, atmo.sunColor, atmo.zenithColor);
  if (mirror) mirror.update(scene.fog?.density || 0);
  post.render(dt);
  if (frames % 30 === 0) game.hud.weather(weather.label());
  frames++; frame.acc = (frame.acc || 0) * 0.9 + dt * 0.1; window.__dbg.fps = 1 / frame.acc;
  if (frames === 3) { window.__ready = true; log('ready', (performance.now() - t0) | 0, 'ms'); }
  requestAnimationFrame(frame);
}
frame();
