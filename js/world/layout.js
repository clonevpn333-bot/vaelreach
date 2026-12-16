// VAELREACH world layout: a 4 x 4 km island with six regions, towns, and hero landmarks.
// Coordinates are metres, x east, z south (−z is north). Shared by the main thread and workers.

export const WORLD = { size: 4096, half: 2048 };
export const SEA = 0;

// 12 terrain material layers (Material Maker-style graphs baked in mmtex.js, same order)
export const TEX = { GRASS: 0, ROCK: 1, DIRT: 2, SAND: 3, MOSS: 4, SNOW: 5, COBBLE: 6, PEBBLE: 7, REDROCK: 8, ASH: 9, DRYGRASS: 10, FOREST: 11 };

// Regions (soft Voronoi on domain-warped coordinates)
export const BIOME = { COAST: 0, VALLEY: 1, DESERT: 2, FOREST: 3, ALPINE: 4, ASH: 5 };
export const BIOMES = [
  { id: BIOME.COAST, name: 'Saltmere Coast', x: 150, z: 1450, rain: 0.8 },
  { id: BIOME.VALLEY, name: 'Brightwater Vale', x: 60, z: 380, rain: 1.0 },
  { id: BIOME.DESERT, name: 'Dustgate Canyons', x: -1300, z: 420, rain: 0.25 },
  { id: BIOME.FOREST, name: 'Hollowmere Woods', x: -900, z: -700, rain: 1.2 },
  { id: BIOME.ALPINE, name: 'Wyrmspine Peaks', x: 150, z: -1350, rain: 1.5 },
  { id: BIOME.ASH, name: 'Ashguard Wastes', x: 1350, z: -150, rain: 0.45 },
];

// Settlements. r = flattened core radius; kind drives the building generator.
export const TOWNS = [
  { id: 'saltmere', name: 'Saltmere', kind: 'port', x: 420, z: 1560, r: 120, houses: 30 },
  { id: 'brightwater', name: 'Brightwater', kind: 'market', x: 80, z: 360, r: 170, houses: 55, kit: true },
  { id: 'hollowmere', name: 'Hollowmere', kind: 'village', x: -860, z: -560, r: 95, houses: 16 },
  { id: 'dustgate', name: 'Dustgate', kind: 'frontier', x: -1180, z: 760, r: 90, houses: 18 },
  { id: 'ashguard', name: 'Ashguard', kind: 'citadel', x: 1220, z: -80, r: 190, houses: 60 },
  { id: 'fernhollow', name: 'Fernhollow', kind: 'hamlet', x: 640, z: 860, r: 50, houses: 7 },
  { id: 'reedmoor', name: 'Reedmoor', kind: 'hamlet', x: -420, z: 1080, r: 50, houses: 6 },
  { id: 'pinegate', name: 'Pinegate', kind: 'hamlet', x: -300, z: -300, r: 50, houses: 7 },
  { id: 'highwatch', name: 'Highwatch', kind: 'hamlet', x: 720, z: -720, r: 45, houses: 5 },
  { id: 'ironhaven', name: 'Ironhaven', kind: 'industrial', x: 1080, z: 700, r: 285, houses: 0, city: true },
];

// Ironhaven: a gridded industrial city. Grid lines every BLOCK metres, N blocks across; the centre lines are avenues.
// Gates are where the outside roads join the grid (west: country road, north: Ashguard highway, south: Saltmere highway).
export const CITY = { id: 'ironhaven', x: 1080, z: 700, block: 64, n: 6, avenue: 7.5, street: 5.5, walk: 3.4 };
CITY.half = CITY.block * CITY.n / 2;
CITY.gates = { ironhaven: { x: CITY.x - CITY.half, z: CITY.z }, ironhaven_n: { x: CITY.x, z: CITY.z - CITY.half }, ironhaven_s: { x: CITY.x, z: CITY.z + CITY.half } };

// Four-lane highways between the big towns (a loop through the south and east, spurs west)
export const HIGHWAYS = [['saltmere', 'brightwater'], ['brightwater', 'ashguard'], ['ashguard', 'ironhaven_n'], ['ironhaven_s', 'saltmere'], ['brightwater', 'dustgate'], ['brightwater', 'hollowmere']];

export const SITES = {
  start: { x: 150, z: 1885 },            // Rook washes ashore (south beach)
  hut: { x: -60, z: 1640 },              // Ilsa's cliff-top hut
  shrine: { x: 140, z: -1120, r: 30 },   // Wyrm shrine on the plateau rim, above the great falls
  plateau: { x: 140, z: -1260, r: 300, top: 175 },
  highLake: { x: 100, z: -1300, r: 95 },
  fallsLip: { x: 140, z: -985 },          // where the plateau lake spills south (great falls)
  fallsPool: { x: 140, z: -880, r: 70 },
  lair: { x: 860, z: -700 },              // Grothmaw's lair in the ash gorge
  volcano: { x: 1560, z: -520, r: 330, top: 300 },
};

// Race track loop around the Dustgate mesas (Chapter 1: Canyon Run)
export const TRACK_CTRL = [[-1180, 650], [-1020, 560], [-950, 380], [-1040, 200], [-1220, 140], [-1420, 220], [-1520, 420], [-1450, 600], [-1330, 700]];
// Colossus chase: from the lair up the gorge to the plateau rim at the shrine
export const GORGE_CTRL = [[860, -700], [760, -760], [640, -830], [520, -900], [400, -960], [300, -1010], [220, -1060], [170, -1100], [140, -1120]];
