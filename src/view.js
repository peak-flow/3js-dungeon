import * as THREE from 'three';
import { CELL, TYPE_COLORS } from './generator.js';

const REVEAL_MS = 380;          // per-instance pop duration
const STAGGER_MS = 26;          // delay per flood-fill step, drives the build wave
const tmpMat = new THREE.Matrix4();
const tmpPos = new THREE.Vector3();
const tmpQuat = new THREE.Quaternion();
const tmpScale = new THREE.Vector3();

function easeOutBack(t) {
  const c1 = 1.35;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

// An InstancedMesh whose instances pop in one by one on a per-instance delay.
class RevealMesh {
  constructor(geometry, material, items) {
    this.items = items; // {x, y, z, rotY, scale, delay}
    this.mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, items.length));
    this.mesh.count = items.length;
    this.done = new Uint8Array(items.length);
    this.setAll(1);
  }

  writeInstance(i, s) {
    const it = this.items[i];
    tmpPos.set(it.x, it.z ?? 0, it.y);
    tmpQuat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), it.rotY ?? 0);
    const base = it.scale ?? 1;
    tmpScale.set(base * s, base * Math.max(s, 0.001), base * s);
    tmpMat.compose(tmpPos, tmpQuat, tmpScale);
    this.mesh.setMatrixAt(i, tmpMat);
  }

  setAll(s) {
    for (let i = 0; i < this.items.length; i++) {
      this.writeInstance(i, s);
      this.done[i] = s >= 1 ? 1 : 0;
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  update(elapsed) {
    let allDone = true;
    let touched = false;
    for (let i = 0; i < this.items.length; i++) {
      if (this.done[i]) continue;
      const t = (elapsed - this.items[i].delay) / REVEAL_MS;
      if (t >= 1) {
        this.writeInstance(i, 1);
        this.done[i] = 1;
        touched = true;
      } else if (t > 0) {
        this.writeInstance(i, easeOutBack(t));
        touched = true;
        allDone = false;
      } else {
        allDone = false;
      }
    }
    if (touched) this.mesh.instanceMatrix.needsUpdate = true;
    return allDone;
  }
}

export class DungeonView {
  constructor(scene) {
    this.scene = scene;
    this.group = null;
    this.reveals = [];
    this.lights = [];
    this.fadeMats = [];
    this.graphGroup = null;
    this.building = false;
    this.buildStart = 0;
    this.buildDuration = 1;
    this.heatmap = false;
    this.showGraph = false;
  }

  dispose() {
    if (!this.group) return;
    this.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose());
    });
    this.scene.remove(this.group);
    this.group = null;
  }

  build(dungeon, animate) {
    this.dispose();
    this.dungeon = dungeon;
    this.reveals = [];
    this.lights = [];
    this.fadeMats = [];
    this.group = new THREE.Group();
    this.scene.add(this.group);

    const { gridW, gridH, dist, maxDist } = dungeon;
    const wx = (x) => x - gridW / 2 + 0.5;
    const wz = (y) => y - gridH / 2 + 0.5;
    const delayOf = (x, y) => {
      const d = dist[y * gridW + x];
      return (d === -1 ? maxDist : d) * STAGGER_MS;
    };
    this.buildDuration = maxDist * STAGGER_MS + REVEAL_MS + 700;

    this.buildFloors(dungeon, wx, wz, delayOf);
    this.buildWallsAndOutlines(dungeon, wx, wz, delayOf);
    this.buildRoomInsets(dungeon, wx, wz);
    this.buildDecor(dungeon, wx, wz, delayOf);
    this.buildMarkers(dungeon, wx, wz, delayOf);
    this.buildLights(dungeon, wx, wz, delayOf);
    this.buildGraph(dungeon, wx, wz);

    this.setHeatmap(this.heatmap);
    this.setGraphOverlay(this.showGraph);

    this.building = true;
    this.buildStart = performance.now();
    if (!animate) this.skipBuild();
  }

  // ------------------------------------------------------------- floors

  buildFloors(dungeon, wx, wz, delayOf) {
    const { tiles, rooms, dist, maxDist, gridW } = dungeon;
    const geo = new THREE.BoxGeometry(0.96, 0.14, 0.96);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0.08 });
    const items = tiles.map((t) => ({
      x: wx(t.x), y: wz(t.y), z: 0.07, delay: delayOf(t.x, t.y),
    }));
    const rm = new RevealMesh(geo, mat, items);
    rm.mesh.name = 'floors';

    const base = new Float32Array(tiles.length * 3);
    const heat = new Float32Array(tiles.length * 3);
    const cRoom = new THREE.Color(0x28324c);
    const cCorr = new THREE.Color(0x1d2538);
    const tint = new THREE.Color();
    const heatC = new THREE.Color();
    tiles.forEach((t, i) => {
      const c = t.cell === CELL.ROOM ? tint.copy(cRoom) : tint.copy(cCorr);
      if (t.room >= 0) {
        const type = rooms[t.room].type;
        if (type !== 'combat') c.lerp(new THREE.Color(TYPE_COLORS[type]), 0.07);
      }
      base.set([c.r, c.g, c.b], i * 3);
      const d = Math.max(0, dist[t.y * gridW + t.x]) / maxDist;
      heatColor(heatC, d);
      heat.set([heatC.r, heatC.g, heatC.b], i * 3);
    });
    this.floorColors = { base, heat };
    this.floorMesh = rm.mesh;
    tiles.forEach((_, i) => rm.mesh.setColorAt(i, tint.setRGB(base[i * 3], base[i * 3 + 1], base[i * 3 + 2])));
    rm.mesh.instanceColor.needsUpdate = true;

    this.reveals.push(rm);
    this.group.add(rm.mesh);
  }

  // --------------------------------------------------- walls + neon edges

  buildWallsAndOutlines(dungeon, wx, wz, delayOf) {
    const { grid, gridW, gridH } = dungeon;
    const solid = (x, y) =>
      x >= 0 && y >= 0 && x < gridW && y < gridH && grid[y * gridW + x] !== CELL.EMPTY;

    const walls = [];
    const linePts = [];
    const rimPts = [];
    const H = 0.78;

    for (let y = 0; y < gridH; y++) {
      for (let x = 0; x < gridW; x++) {
        if (!solid(x, y)) continue;
        const cx = wx(x), cy = wz(y);
        const delay = delayOf(x, y);
        // For each open side: a low wall slab plus glow lines at floor + rim.
        const sides = [
          { dx: 0, dy: -1, px: cx, py: cy - 0.5, rotY: 0 },
          { dx: 0, dy: 1, px: cx, py: cy + 0.5, rotY: 0 },
          { dx: -1, dy: 0, px: cx - 0.5, py: cy, rotY: Math.PI / 2 },
          { dx: 1, dy: 0, px: cx + 0.5, py: cy, rotY: Math.PI / 2 },
        ];
        for (const s of sides) {
          if (solid(x + s.dx, y + s.dy)) continue;
          walls.push({ x: s.px, y: s.py, z: H / 2, rotY: s.rotY, delay });
          const horiz = s.rotY === 0;
          const ax = horiz ? s.px - 0.5 : s.px;
          const az = horiz ? s.py : s.py - 0.5;
          const bx = horiz ? s.px + 0.5 : s.px;
          const bz = horiz ? s.py : s.py + 0.5;
          linePts.push(ax, 0.17, az, bx, 0.17, bz);
          rimPts.push(ax, H + 0.02, az, bx, H + 0.02, bz);
        }
      }
    }

    const wallGeo = new THREE.BoxGeometry(1.001, H, 0.14);
    const wallMat = new THREE.MeshStandardMaterial({
      color: 0x0c101a, roughness: 0.85, metalness: 0.15,
    });
    const rm = new RevealMesh(wallGeo, wallMat, walls);
    this.reveals.push(rm);
    this.group.add(rm.mesh);

    const mkLines = (pts, color, opacity) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      const m = new THREE.LineBasicMaterial({
        color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false,
      });
      m.userData.targetOpacity = opacity;
      this.fadeMats.push(m);
      return new THREE.LineSegments(g, m);
    };
    this.group.add(mkLines(linePts, 0xb4c6ec, 1.0));
    this.group.add(mkLines(rimPts, 0x6d82ad, 0.5));
  }

  // Faint inset rectangle inside each room, like a blueprint.
  buildRoomInsets(dungeon, wx, wz) {
    const pts = [];
    for (const r of dungeon.rooms) {
      if (r.w < 4 || r.h < 4) continue;
      const x0 = wx(r.gx) + 0.6, x1 = wx(r.gx + r.w - 1) - 0.6;
      const y0 = wz(r.gy) + 0.6, y1 = wz(r.gy + r.h - 1) - 0.6;
      const yl = 0.16;
      pts.push(
        x0, yl, y0, x1, yl, y0,
        x1, yl, y0, x1, yl, y1,
        x1, yl, y1, x0, yl, y1,
        x0, yl, y1, x0, yl, y0,
      );
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const m = new THREE.LineBasicMaterial({
      color: 0x39455f, transparent: true, opacity: 0.55,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    m.userData.targetOpacity = 0.55;
    this.fadeMats.push(m);
    this.group.add(new THREE.LineSegments(g, m));
  }

  // ------------------------------------------------------------- decor

  buildDecor(dungeon, wx, wz, delayOf) {
    const byType = {};
    for (const d of dungeon.decor) (byType[d.type] ??= []).push(d);

    const add = (type, geo, mat, z, scale = 1) => {
      const list = byType[type];
      if (!list?.length) return;
      const items = list.map((d) => ({
        x: wx(d.x), y: wz(d.y), z, scale,
        rotY: ((d.x * 7 + d.y * 13) % 8) * (Math.PI / 8),
        delay: delayOf(d.x, d.y) + 240,
      }));
      const rm = new RevealMesh(geo, mat, items);
      this.reveals.push(rm);
      this.group.add(rm.mesh);
    };

    const std = (color, emissive = 0x000000, ei = 0) =>
      new THREE.MeshStandardMaterial({
        color, roughness: 0.8, metalness: 0.2, emissive, emissiveIntensity: ei,
      });

    add('pillar', new THREE.CylinderGeometry(0.2, 0.26, 1.35, 8), std(0x1a2130), 0.74);
    add('crate', new THREE.BoxGeometry(0.5, 0.42, 0.5), std(0x232b3d), 0.35);
    add('rubble', new THREE.DodecahedronGeometry(0.24, 0), std(0x1c2434), 0.24);
    add('torch', new THREE.OctahedronGeometry(0.13, 0), std(0xff9a3d, 0xff8a2d, 2.4), 0.65);
    add('chest', new THREE.BoxGeometry(0.62, 0.45, 0.44), std(0x6b5220, 0xe8b84b, 0.55), 0.36);
    add('altar', new THREE.CylinderGeometry(0.42, 0.55, 0.5, 6), std(0x2a1418, 0xe85555, 0.8), 0.39);
    add('brazier', new THREE.ConeGeometry(0.3, 0.7, 5), std(0x18203a, 0x6f8cff, 1.1), 0.49);
    add('totem', new THREE.CylinderGeometry(0.14, 0.2, 1.1, 5), std(0x241a30, 0xb878e8, 0.9), 0.69);
    add('portal', new THREE.TorusGeometry(0.42, 0.07, 8, 24), std(0x0f2a22, 0x3de8b0, 1.6), 0.75);
  }

  // Small glowing dot at each room center, colored by room type.
  buildMarkers(dungeon, wx, wz, delayOf) {
    const geo = new THREE.SphereGeometry(0.14, 12, 10);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const items = dungeon.rooms.map((r) => ({
      x: wx(r.gcx), y: wz(r.gcy), z: r.type === 'combat' ? 0.3 : 1.3,
      delay: delayOf(r.gcx, r.gcy) + 300,
    }));
    const rm = new RevealMesh(geo, mat, items);
    const c = new THREE.Color();
    dungeon.rooms.forEach((r, i) => rm.mesh.setColorAt(i, c.set(TYPE_COLORS[r.type])));
    rm.mesh.instanceColor.needsUpdate = true;
    this.reveals.push(rm);
    this.group.add(rm.mesh);
  }

  // ------------------------------------------------------------- lights

  buildLights(dungeon, wx, wz, delayOf) {
    for (const l of dungeon.lights) {
      const light = new THREE.PointLight(l.color, 0, l.range, 1.8);
      light.position.set(wx(l.x), 1.4, wz(l.y));
      this.lights.push({ light, target: l.intensity, delay: delayOf(l.x, l.y) + 200 });
      this.group.add(light);
    }
  }

  // --------------------------------------------------------- graph overlay

  buildGraph(dungeon, wx, wz) {
    const g = new THREE.Group();
    const Y = 2.3;
    const seg = (list, color, opacity) => {
      if (!list.length) return;
      const pts = [];
      for (const [a, b] of list) {
        const A = dungeon.rooms[a], B = dungeon.rooms[b];
        pts.push(wx(A.gcx), Y, wz(A.gcy), wx(B.gcx), Y, wz(B.gcy));
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      const mat = new THREE.LineBasicMaterial({
        color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false,
      });
      g.add(new THREE.LineSegments(geo, mat));
    };

    const finalKeys = new Set(dungeon.edges.map((e) => key(e.a, e.b)));
    seg(dungeon.triEdges.filter(([a, b]) => !finalKeys.has(key(a, b))), 0x2b3550, 0.35);
    seg(dungeon.edges.filter((e) => e.kind === 'mst').map((e) => [e.a, e.b]), 0x8ea4cf, 0.8);
    seg(dungeon.edges.filter((e) => e.kind === 'loop').map((e) => [e.a, e.b]), 0xe8a33d, 0.9);

    const crit = [];
    for (let i = 0; i + 1 < dungeon.critPath.length; i++) {
      crit.push([dungeon.critPath[i], dungeon.critPath[i + 1]]);
    }
    seg(crit, 0xffb347, 1);

    // Vertical stems tying the overlay down to each room.
    const stems = [];
    for (const r of dungeon.rooms) {
      stems.push(wx(r.gcx), 0.3, wz(r.gcy), wx(r.gcx), Y, wz(r.gcy));
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(stems, 3));
    g.add(new THREE.LineSegments(sg, new THREE.LineBasicMaterial({
      color: 0x2b3550, transparent: true, opacity: 0.3,
      blending: THREE.AdditiveBlending, depthWrite: false,
    })));

    this.graphGroup = g;
    this.group.add(g);
  }

  // ------------------------------------------------------------- toggles

  setHeatmap(on) {
    this.heatmap = on;
    if (!this.floorMesh) return;
    const src = on ? this.floorColors.heat : this.floorColors.base;
    this.floorMesh.instanceColor.array.set(src);
    this.floorMesh.instanceColor.needsUpdate = true;
  }

  setGraphOverlay(on) {
    this.showGraph = on;
    if (this.graphGroup) this.graphGroup.visible = on;
  }

  // ------------------------------------------------------------- ticking

  skipBuild() {
    for (const rm of this.reveals) rm.setAll(1);
    for (const { light, target } of this.lights) light.intensity = target;
    for (const m of this.fadeMats) m.opacity = m.userData.targetOpacity;
    this.building = false;
  }

  buildProgress() {
    if (!this.building) return 1;
    return Math.min(1, (performance.now() - this.buildStart) / this.buildDuration);
  }

  update() {
    if (!this.building) return;
    const elapsed = performance.now() - this.buildStart;
    let allDone = true;
    for (const rm of this.reveals) {
      if (!rm.update(elapsed)) allDone = false;
    }
    for (const { light, target, delay } of this.lights) {
      const t = Math.min(1, Math.max(0, (elapsed - delay) / 600));
      light.intensity = target * t;
      if (t < 1) allDone = false;
    }
    const p = this.buildProgress();
    for (const m of this.fadeMats) {
      m.opacity = m.userData.targetOpacity * Math.min(1, Math.max(0, (p - 0.1) / 0.6));
    }
    if (allDone && p >= 1) this.building = false;
  }
}

function key(a, b) {
  return a < b ? `${a},${b}` : `${b},${a}`;
}

// teal -> amber -> red difficulty ramp
function heatColor(out, t) {
  const stops = [
    [0.0, 0x1fbf95],
    [0.5, 0xe8c84b],
    [1.0, 0xe85555],
  ];
  for (let i = 0; i + 1 < stops.length; i++) {
    const [t0, c0] = stops[i];
    const [t1, c1] = stops[i + 1];
    if (t <= t1 || i === stops.length - 2) {
      const k = Math.min(1, Math.max(0, (t - t0) / (t1 - t0)));
      out.set(c0).lerp(new THREE.Color(c1), k);
      return out;
    }
  }
  return out;
}
