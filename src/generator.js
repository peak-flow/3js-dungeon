import { RNG } from './rng.js';
import { delaunay } from './delaunay.js';
import { dungeonName } from './names.js';

export const CELL = { EMPTY: 0, ROOM: 1, CORRIDOR: 2 };

export const TYPE_COLORS = {
  entrance: 0x3de8b0,
  combat: 0x9aa1ad,
  elite: 0xb878e8,
  treasure: 0xe8b84b,
  shrine: 0x6f8cff,
  boss: 0xe85555,
};

const MAX_LIGHTS = 14;

// ---------------------------------------------------------------- pipeline

export function generateDungeon({ seed, roomCount, loopiness, decorDensity }) {
  const t0 = performance.now();
  const rng = new RNG(seed);

  const rooms = scatter(rng, roomCount);          // 1. SCATTER
  separate(rooms);                                 // 2. SEPARATE
  snapToGrid(rooms);

  const centers = rooms.map((r) => ({ x: r.cx, y: r.cy }));
  const tri = delaunay(centers);                   // 3. DELAUNAY
  const edges = selectEdges(rng, centers, tri.edges, loopiness); // 4. MST+LOOPS

  const world = carve(rng, rooms, edges);          // 5. CARVE
  const theme = themeRooms(rng, rooms, edges);     // 6. THEME
  const decor = placeDecor(rng, rooms, theme.types, decorDensity);
  const flow = floodFromEntrance(world, rooms[theme.entrance]);
  const lights = pickLights(rng, rooms, theme.types, decor);

  const nameRng = new RNG(seed ^ 0x51ed270b);
  const genTime = performance.now() - t0;

  return {
    seed,
    name: dungeonName(nameRng),
    floor: (seed % 12) + 1,
    rooms,
    edges,
    triEdges: tri.edges,
    ...world,   // grid, gridW, gridH, tiles
    ...theme,   // types, depth, entrance, boss, critPath
    ...flow,    // dist, maxDist, connected
    decor,
    lights,
    stats: {
      rooms: rooms.length,
      links: edges.length,
      loops: edges.filter((e) => e.kind === 'loop').length,
      critPath: theme.critPath.length,
      floorTiles: world.tiles.length,
      lights: lights.length,
      genTime,
    },
  };
}

// ------------------------------------------------------------- 1. scatter

function scatter(rng, count) {
  const rooms = [];
  const spread = Math.sqrt(count) * 6.5;
  for (let i = 0; i < count; i++) {
    const big = rng.chance(0.18);
    const w = big ? rng.int(9, 14) : rng.int(5, 9);
    const h = big ? rng.int(8, 13) : rng.int(4, 8);
    const a = rng.next() * Math.PI * 2;
    const r = Math.sqrt(rng.next()) * spread;
    rooms.push({ id: i, w, h, cx: Math.cos(a) * r * 1.3, cy: Math.sin(a) * r });
  }
  return rooms;
}

// ------------------------------------------------------------ 2. separate

function separate(rooms) {
  const pad = 3; // min gap between room rects, keeps corridors readable
  for (let iter = 0; iter < 400; iter++) {
    let moved = false;
    for (let i = 0; i < rooms.length; i++) {
      for (let j = i + 1; j < rooms.length; j++) {
        const A = rooms[i], B = rooms[j];
        const dx = B.cx - A.cx;
        const dy = B.cy - A.cy;
        const ox = (A.w + B.w) / 2 + pad - Math.abs(dx);
        const oy = (A.h + B.h) / 2 + pad - Math.abs(dy);
        if (ox <= 0 || oy <= 0) continue;
        moved = true;
        if (dx === 0 && dy === 0) {
          B.cx += (i * 7 + j) % 3 - 1 || 1; // deterministic nudge for stacked rooms
          B.cy += (i + j * 5) % 3 - 1;
          continue;
        }
        if (ox < oy) {
          const s = dx >= 0 ? 1 : -1;
          A.cx -= s * (ox / 2 + 0.05);
          B.cx += s * (ox / 2 + 0.05);
        } else {
          const s = dy >= 0 ? 1 : -1;
          A.cy -= s * (oy / 2 + 0.05);
          B.cy += s * (oy / 2 + 0.05);
        }
      }
    }
    if (!moved) break;
  }
}

function snapToGrid(rooms) {
  const taken = new Set();
  for (const r of rooms) {
    r.cx = Math.round(r.cx);
    r.cy = Math.round(r.cy);
    while (taken.has(`${r.cx},${r.cy}`)) r.cx += 1; // Delaunay needs distinct points
    taken.add(`${r.cx},${r.cy}`);
  }
}

// ----------------------------------------------------------- 4. mst+loops

function selectEdges(rng, centers, triEdges, loopiness) {
  const len = ([a, b]) =>
    Math.hypot(centers[a].x - centers[b].x, centers[a].y - centers[b].y);
  const sorted = [...triEdges].sort((e1, e2) => len(e1) - len(e2));

  const parent = centers.map((_, i) => i);
  const find = (x) => (parent[x] === x ? x : (parent[x] = find(parent[x])));

  const edges = [];
  const rest = [];
  for (const [a, b] of sorted) {
    const ra = find(a), rb = find(b);
    if (ra !== rb) {
      parent[ra] = rb;
      edges.push({ a, b, kind: 'mst' });
    } else {
      rest.push([a, b]);
    }
  }
  // Re-add a fraction of the discarded Delaunay edges as loops, shortest
  // first so loops stay local instead of cutting across the whole map.
  for (const [a, b] of rest) {
    if (rng.chance(loopiness)) edges.push({ a, b, kind: 'loop' });
  }
  return edges;
}

// ---------------------------------------------------------------- 5. carve

function carve(rng, rooms, edges) {
  const margin = 4;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const r of rooms) {
    minX = Math.min(minX, r.cx - Math.ceil(r.w / 2));
    maxX = Math.max(maxX, r.cx + Math.ceil(r.w / 2));
    minY = Math.min(minY, r.cy - Math.ceil(r.h / 2));
    maxY = Math.max(maxY, r.cy + Math.ceil(r.h / 2));
  }
  const ox = minX - margin;
  const oy = minY - margin;
  const gridW = maxX - minX + margin * 2 + 1;
  const gridH = maxY - minY + margin * 2 + 1;
  const grid = new Uint8Array(gridW * gridH);
  const roomAt = new Int16Array(gridW * gridH).fill(-1);

  for (const r of rooms) {
    r.gx = r.cx - Math.floor(r.w / 2) - ox;
    r.gy = r.cy - Math.floor(r.h / 2) - oy;
    r.gcx = r.cx - ox;
    r.gcy = r.cy - oy;
    for (let y = r.gy; y < r.gy + r.h; y++) {
      for (let x = r.gx; x < r.gx + r.w; x++) {
        grid[y * gridW + x] = CELL.ROOM;
        roomAt[y * gridW + x] = r.id;
      }
    }
  }

  const dig = (x, y) => {
    if (x < 0 || y < 0 || x >= gridW || y >= gridH) return;
    if (grid[y * gridW + x] === CELL.EMPTY) grid[y * gridW + x] = CELL.CORRIDOR;
  };
  const digH = (y, x0, x1, w) => {
    for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++)
      for (let k = 0; k < w; k++) dig(x, y + k);
  };
  const digV = (x, y0, y1, w) => {
    for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++)
      for (let k = 0; k < w; k++) dig(x + k, y);
  };

  for (const e of edges) {
    const A = rooms[e.a], B = rooms[e.b];
    const w = rng.chance(0.3) ? 2 : 1;
    if (rng.chance(0.5)) {
      digH(A.gcy, A.gcx, B.gcx, w);
      digV(B.gcx, A.gcy, B.gcy, w);
    } else {
      digV(A.gcx, A.gcy, B.gcy, w);
      digH(B.gcy, A.gcx, B.gcx, w);
    }
  }

  const tiles = [];
  for (let y = 0; y < gridH; y++) {
    for (let x = 0; x < gridW; x++) {
      const c = grid[y * gridW + x];
      if (c !== CELL.EMPTY) tiles.push({ x, y, cell: c, room: roomAt[y * gridW + x] });
    }
  }

  return { grid, gridW, gridH, ox, oy, tiles, roomAt };
}

// ---------------------------------------------------------------- 6. theme

function themeRooms(rng, rooms, edges) {
  const n = rooms.length;
  const adj = Array.from({ length: n }, () => []);
  for (const { a, b } of edges) {
    adj[a].push(b);
    adj[b].push(a);
  }

  const bfs = (start) => {
    const dist = new Array(n).fill(-1);
    const parent = new Array(n).fill(-1);
    const q = [start];
    dist[start] = 0;
    for (let h = 0; h < q.length; h++) {
      const u = q[h];
      for (const v of adj[u]) {
        if (dist[v] === -1) {
          dist[v] = dist[u] + 1;
          parent[v] = u;
          q.push(v);
        }
      }
    }
    let far = start;
    for (let i = 0; i < n; i++) if (dist[i] > dist[far]) far = i;
    return { dist, parent, far };
  };

  // Graph diameter endpoints: entrance at one end, boss at the other.
  const p1 = bfs(0);
  const entrance = p1.far;
  const p2 = bfs(entrance);
  const boss = p2.far;
  const depth = p2.dist;

  const critPath = [];
  for (let v = boss; v !== -1; v = p2.parent[v]) critPath.unshift(v);

  const maxDepth = Math.max(1, depth[boss]);
  const types = new Array(n).fill('combat');
  types[entrance] = 'entrance';
  types[boss] = 'boss';

  // Guard room right before the boss.
  const preBoss = critPath[critPath.length - 2];
  if (preBoss !== undefined && preBoss !== entrance) types[preBoss] = 'elite';

  // Dead ends become rewards — deepest ones first.
  const deadEnds = [];
  for (let i = 0; i < n; i++) {
    if (i !== entrance && i !== boss && adj[i].length === 1) deadEnds.push(i);
  }
  deadEnds.sort((a, b) => depth[b] - depth[a]);
  deadEnds.forEach((i, k) => {
    if (types[i] !== 'combat') return;
    if (k === 0) types[i] = 'treasure';
    else if (k === 1) types[i] = 'shrine';
    else types[i] = rng.chance(0.5) ? 'treasure' : rng.chance(0.5) ? 'shrine' : 'combat';
  });

  // A few deep non-dead-end rooms get elites too, capped so big maps
  // don't drown in purple.
  let eliteBudget = Math.max(1, Math.floor(n / 8));
  for (let i = 0; i < n && eliteBudget > 0; i++) {
    if (types[i] === 'combat' && depth[i] >= maxDepth * 0.65 && rng.chance(0.3)) {
      types[i] = 'elite';
      eliteBudget--;
    }
  }

  for (let i = 0; i < n; i++) {
    rooms[i].type = types[i];
    rooms[i].depth = depth[i] === -1 ? 0 : depth[i];
    rooms[i].difficulty = Math.min(1, rooms[i].depth / maxDepth);
  }

  return { types, depth, maxDepth, entrance, boss, critPath };
}

// ---------------------------------------------------------------- decor

function placeDecor(rng, rooms, types, density) {
  const decor = [];
  const CENTERPIECE = {
    boss: 'altar',
    treasure: 'chest',
    shrine: 'brazier',
    entrance: 'portal',
  };

  for (const r of rooms) {
    const used = new Set();
    const claim = (x, y) => used.add(`${x},${y}`);
    const free = (x, y) => !used.has(`${x},${y}`);

    const cp = CENTERPIECE[r.type];
    if (cp) {
      decor.push({ type: cp, x: r.gcx, y: r.gcy, room: r.id });
      claim(r.gcx, r.gcy);
    }
    if (r.type === 'elite') {
      decor.push({ type: 'totem', x: r.gcx, y: r.gcy, room: r.id });
      claim(r.gcx, r.gcy);
    }

    // Pillar quads in large rooms.
    if (r.w >= 7 && r.h >= 6 && rng.chance(0.35 + density * 0.6)) {
      for (const [px, py] of [
        [r.gx + 1, r.gy + 1],
        [r.gx + r.w - 2, r.gy + 1],
        [r.gx + 1, r.gy + r.h - 2],
        [r.gx + r.w - 2, r.gy + r.h - 2],
      ]) {
        decor.push({ type: 'pillar', x: px, y: py, room: r.id });
        claim(px, py);
      }
    }

    // Scatter clutter (crates / rubble).
    const clutter = Math.round(((r.w * r.h) / 20) * density * rng.range(0.4, 1.4));
    for (let k = 0; k < clutter; k++) {
      const x = rng.int(r.gx + 1, r.gx + r.w - 2);
      const y = rng.int(r.gy + 1, r.gy + r.h - 2);
      if (!free(x, y)) continue;
      if (Math.abs(x - r.gcx) <= 1 && Math.abs(y - r.gcy) <= 1) continue; // keep centers walkable
      decor.push({ type: rng.chance(0.7) ? 'crate' : 'rubble', x, y, room: r.id });
      claim(x, y);
    }

    // Wall torches on the top and bottom walls.
    for (let x = r.gx + 1; x < r.gx + r.w - 1; x += rng.int(3, 5)) {
      if (rng.chance(density * 0.8) && free(x, r.gy)) {
        decor.push({ type: 'torch', x, y: r.gy, room: r.id });
        claim(x, r.gy);
      }
      if (rng.chance(density * 0.8) && free(x, r.gy + r.h - 1)) {
        decor.push({ type: 'torch', x, y: r.gy + r.h - 1, room: r.id });
        claim(x, r.gy + r.h - 1);
      }
    }
  }
  return decor;
}

// ---------------------------------------------------------------- lights

function pickLights(rng, rooms, types, decor) {
  const lights = [];
  const priority = ['boss', 'entrance', 'shrine', 'treasure', 'elite'];
  const byType = [...rooms].sort(
    (a, b) => priority.indexOf(a.type) - priority.indexOf(b.type));

  for (const r of byType) {
    if (lights.length >= MAX_LIGHTS - 3) break;
    if (!priority.includes(r.type)) continue;
    lights.push({
      x: r.gcx,
      y: r.gcy,
      color: TYPE_COLORS[r.type],
      intensity: r.type === 'boss' ? 26 : 16,
      range: Math.max(r.w, r.h) * 1.6,
    });
  }

  const torches = rng.shuffle(decor.filter((d) => d.type === 'torch'));
  for (const t of torches) {
    if (lights.length >= MAX_LIGHTS) break;
    lights.push({ x: t.x, y: t.y, color: 0xff9a3d, intensity: 7, range: 7 });
  }
  return lights;
}

// ------------------------------------------------- flood fill / difficulty

function floodFromEntrance(world, entranceRoom) {
  const { grid, gridW, gridH } = world;
  const dist = new Int32Array(gridW * gridH).fill(-1);
  const start = entranceRoom.gcy * gridW + entranceRoom.gcx;
  const q = [start];
  dist[start] = 0;
  let maxDist = 0;
  for (let h = 0; h < q.length; h++) {
    const i = q[h];
    const x = i % gridW, y = (i / gridW) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= gridW || ny >= gridH) continue;
      const j = ny * gridW + nx;
      if (grid[j] === CELL.EMPTY || dist[j] !== -1) continue;
      dist[j] = dist[i] + 1;
      maxDist = Math.max(maxDist, dist[j]);
      q.push(j);
    }
  }
  const connected = world.tiles.every((t) => dist[t.y * gridW + t.x] !== -1);
  return { dist, maxDist: Math.max(1, maxDist), connected };
}
