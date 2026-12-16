// Hydrology: priority-flood depression filling (Barnes et al. 2014, with epsilon), D8 flow directions,
// rain-weighted flow accumulation, lake/pond detection and river network extraction.
// Runs on a coarse grid (8 m cells on High, 16 m on Chromebook) and returns smooth polylines.

class MinHeap {
  constructor(cap) { this.k = new Float64Array(cap); this.v = new Int32Array(cap); this.n = 0; }
  push(key, val) {
    let i = this.n++; const k = this.k, v = this.v;
    while (i > 0) { const p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; }
    k[i] = key; v[i] = val;
  }
  pop() {
    const k = this.k, v = this.v, top = v[0], n = --this.n;
    if (n > 0) {
      const key = k[n], val = v[n]; let i = 0;
      for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && k[c + 1] < k[c]) c++; if (k[c] >= key) break; k[i] = k[c]; v[i] = v[c]; i = c; }
      k[i] = key; v[i] = val;
    }
    return top;
  }
}

const DX = [1, -1, 0, 0, 1, 1, -1, -1], DZ = [0, 0, 1, -1, 1, -1, 1, -1];

/**
 * @param {Float32Array} H  coarse heights G*G
 * @param {number} G grid size, @param {number} cell metres per cell, @param {number} half world half size
 * @param {Float32Array} rain per-cell rain weight
 * @param {object} opt { sea, riverThreshold, lakeMinDepth }
 */
export function hydrology(H, G, cell, half, rain, opt = {}) {
  const sea = opt.sea ?? 0, T = opt.riverThreshold ?? 120, lakeMin = opt.lakeMinDepth ?? 0.9;
  const N = G * G;
  const F = new Float32Array(N), down = new Int32Array(N).fill(-1), order = new Int32Array(N);
  const closed = new Uint8Array(N);
  const heap = new MinHeap(N);
  // seed: map border
  for (let i = 0; i < G; i++) for (const idx of [i, (G - 1) * G + i, i * G, i * G + G - 1]) {
    if (closed[idx]) continue; closed[idx] = 1; F[idx] = H[idx]; heap.push(F[idx], idx);
  }
  let on = 0;
  const eps = 1e-3;
  while (heap.n) {
    const c = heap.pop(); order[on++] = c;
    const cx = c % G, cz = (c / G) | 0;
    for (let k = 0; k < 8; k++) {
      const nx = cx + DX[k], nz = cz + DZ[k];
      if (nx < 0 || nz < 0 || nx >= G || nz >= G) continue;
      const n = nz * G + nx; if (closed[n]) continue;
      closed[n] = 1;
      F[n] = Math.max(H[n], F[c] + eps);
      down[n] = c;
      heap.push(F[n], n);
    }
  }
  // flow accumulation (reverse topological order), only over land
  const acc = new Float32Array(N);
  for (let i = 0; i < N; i++) acc[i] = H[i] > sea ? rain[i] : 0;
  for (let o = on - 1; o >= 0; o--) { const i = order[o], d = down[i]; if (d >= 0 && F[i] > sea) acc[d] += acc[i]; }

  // lakes & ponds: filled depressions above sea level
  const lakeId = new Int32Array(N).fill(-1);
  const lakes = [];
  for (let i = 0; i < N; i++) {
    if (lakeId[i] !== -1 || F[i] - H[i] < 0.25 || F[i] <= sea + 0.5) continue;
    // flood the connected depression
    const stack = [i], cells = []; lakeId[i] = -2;
    let maxDepth = 0, level = 0;
    while (stack.length) {
      const c = stack.pop(); cells.push(c);
      maxDepth = Math.max(maxDepth, F[c] - H[c]); level = Math.max(level, F[c]);
      const cx = c % G, cz = (c / G) | 0;
      for (let k = 0; k < 4; k++) {
        const nx = cx + DX[k], nz = cz + DZ[k];
        if (nx < 0 || nz < 0 || nx >= G || nz >= G) continue;
        const n = nz * G + nx;
        if (lakeId[n] !== -1 || F[n] - H[n] < 0.25 || F[n] <= sea + 0.5) continue;
        lakeId[n] = -2; stack.push(n);
      }
    }
    // evaporation: a basin only holds water if its catchment feeds it enough (dry basins stay playas)
    let inflow = 0; for (const c of cells) inflow = Math.max(inflow, acc[c]);
    let keep = maxDepth >= lakeMin && cells.length >= 2 && inflow >= cells.length * (opt.evaporation ?? 1.2);
    let members = cells;
    // breached outlets: an oversized basin has cut its outlet down, leaving a smaller, lower lake.
    // The dry part of the old basin and the sill get the new level, so the outflow river carves through.
    if (keep && opt.maxArea) {
      let mx = 0, mz = 0; for (const c of cells) { mx += c % G; mz += (c / G) | 0; }
      const maxCells = Math.max(2, Math.floor(opt.maxArea(mx / cells.length * cell - half, mz / cells.length * cell - half) / (cell * cell)));
      if (cells.length > maxCells) {
        const hs = cells.map(c => H[c]).sort((a, b) => a - b);
        const Lp = Math.max(hs[maxCells - 1] + 0.3, level - (opt.maxLower ?? 8));
        members = []; let md = 0;
        for (const c of cells) {
          if (H[c] < Lp - 0.25) { members.push(c); md = Math.max(md, Lp - H[c]); } else lakeId[c] = -3;
          F[c] = Lp;
        }
        level = Lp + eps * 2; maxDepth = md;
        keep = maxDepth >= lakeMin && members.length >= 2;
      }
    }
    const id = keep ? lakes.length : -3;
    let sx = 0, sz = 0;
    for (const c of members) { lakeId[c] = id; sx += c % G; sz += (c / G) | 0; }
    if (keep) lakes.push({ id, level: level - eps * 2, cells: members.length, depth: maxDepth, x: (sx / members.length) * cell - half + cell / 2, z: (sz / members.length) * cell - half + cell / 2, areaM2: members.length * cell * cell });
  }

  // river cells
  const isRiver = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (acc[i] >= T && H[i] > sea - 1 && lakeId[i] < 0) isRiver[i] = 1;
  const upCount = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (isRiver[i] && down[i] >= 0 && isRiver[down[i]]) upCount[down[i]]++;
  // trace polylines from heads; stop at junctions, lakes or the sea
  const visited = new Uint8Array(N), rivers = [];
  const toW = (i) => [(i % G) * cell - half + cell / 2, ((i / G) | 0) * cell - half + cell / 2];
  const startAt = (i) => {
    const pts = [], accs = [], surf = [];
    let c = i;
    for (;;) {
      const [x, z] = toW(c); pts.push([x, z]); accs.push(acc[c]); surf.push(F[c]);
      if (visited[c]) break;           // joined an existing river: include the junction point
      visited[c] = 1;
      const d = down[c];
      if (d < 0) break;
      if (!isRiver[d]) { const [x2, z2] = toW(d); pts.push([x2, z2]); accs.push(acc[c]); surf.push(Math.min(F[c], F[d])); break; }
      c = d;
    }
    if (pts.length >= 3) rivers.push({ pts, acc: accs, surf });
  };
  for (let i = 0; i < N; i++) if (isRiver[i] && upCount[i] === 0) startAt(i);
  for (let i = 0; i < N; i++) if (isRiver[i] && !visited[i]) startAt(i); // loops/remaining
  return { F, down, acc, lakeId, lakes, rivers, isRiver };
}

// Chaikin smoothing for a polyline with attached scalar arrays; keeps endpoints.
export function chaikin(pts, attrs, iters = 2) {
  for (let it = 0; it < iters; it++) {
    const np = [pts[0]], na = attrs.map(a => [a[0]]);
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      np.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
      attrs.forEach((arr, k) => na[k].push(arr[i] * 0.75 + arr[i + 1] * 0.25, arr[i] * 0.25 + arr[i + 1] * 0.75));
    }
    np.push(pts[pts.length - 1]); attrs.forEach((arr, k) => na[k].push(arr[arr.length - 1]));
    pts = np; attrs = na;
  }
  return { pts, attrs };
}

// A* on a coarse cost grid (8-connected). cost(i) returns Infinity for blocked cells.
export function astar(G, start, goal, costFn, heur) {
  const N = G * G;
  const g = new Float32Array(N).fill(Infinity), from = new Int32Array(N).fill(-1), closed = new Uint8Array(N);
  const heap = new MinHeap(N * 4);
  g[start] = 0; heap.push(heur(start), start);
  while (heap.n) {
    const c = heap.pop();
    if (c === goal) break;
    if (closed[c]) continue; closed[c] = 1;
    const cx = c % G, cz = (c / G) | 0;
    for (let k = 0; k < 8; k++) {
      const nx = cx + DX[k], nz = cz + DZ[k];
      if (nx < 0 || nz < 0 || nx >= G || nz >= G) continue;
      const n = nz * G + nx; if (closed[n]) continue;
      const step = costFn(c, n, k >= 4 ? 1.4142 : 1);
      if (!isFinite(step)) continue;
      const ng = g[c] + step;
      if (ng < g[n]) { g[n] = ng; from[n] = c; heap.push(ng + heur(n), n); }
    }
  }
  if (from[goal] < 0 && goal !== start) return null;
  const path = []; for (let c = goal; c >= 0; c = from[c]) { path.push(c); if (c === start) break; }
  return path.reverse();
}
