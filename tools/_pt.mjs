import { World, W, configureWorld } from '/home/user/game/js/world/heightmap.js';
configureWorld('low'); const w = new World(7); await w.generate(() => {});
for (const [x, z] of [[-700, -400], [-600, -300], [-1000, -900], [-800, -1100], [300, 1000], [-200,-200]]) {
  const G = w.hydro.G, c = Math.floor((x + W.half) / w.hydro.cell), r = Math.floor((z + W.half) / w.hydro.cell);
  const lid = w.hydro.lakeId[r * G + c];
  console.log(x, z, 'h', w.sample(x, z).toFixed(1), 'wl', w.water(x, z).toFixed(1), 'lake', lid, lid >= 0 ? w.lakes[lid].level.toFixed(1) + ' cells ' + w.lakes[lid].cells : '', 'Hc', w.hydro.Hc[r * G + c].toFixed(1));
}
