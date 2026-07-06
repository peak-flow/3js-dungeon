// Bowyer–Watson Delaunay triangulation. Small point counts (dungeon room
// centers), so the O(n^2) incremental form is plenty fast.

function circumcircle(pts, [a, b, c]) {
  const A = pts[a], B = pts[b], C = pts[c];
  const d = 2 * (A.x * (B.y - C.y) + B.x * (C.y - A.y) + C.x * (A.y - B.y));
  if (Math.abs(d) < 1e-9) return null;
  const a2 = A.x * A.x + A.y * A.y;
  const b2 = B.x * B.x + B.y * B.y;
  const c2 = C.x * C.x + C.y * C.y;
  const x = (a2 * (B.y - C.y) + b2 * (C.y - A.y) + c2 * (A.y - B.y)) / d;
  const y = (a2 * (C.x - B.x) + b2 * (A.x - C.x) + c2 * (B.x - A.x)) / d;
  return { x, y, r2: (A.x - x) ** 2 + (A.y - y) ** 2 };
}

// Returns { edges, triangles } where edges are unique [i, j] index pairs into
// `points`. Falls back to a nearest-neighbor chain for degenerate input
// (e.g. collinear centers).
export function delaunay(points) {
  const n = points.length;
  if (n < 2) return { edges: [], triangles: [] };
  if (n === 2) return { edges: [[0, 1]], triangles: [] };

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  }
  const span = Math.max(maxX - minX, maxY - minY, 1) * 16;
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  const pts = points.concat([
    { x: midX - span, y: midY - span },
    { x: midX + span, y: midY - span },
    { x: midX, y: midY + span },
  ]);

  let tris = [{ v: [n, n + 1, n + 2], cc: circumcircle(pts, [n, n + 1, n + 2]) }];

  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const bad = [];
    const good = [];
    for (const t of tris) {
      const cc = t.cc;
      if (cc && (p.x - cc.x) ** 2 + (p.y - cc.y) ** 2 <= cc.r2) bad.push(t);
      else good.push(t);
    }

    // Boundary of the "bad" cavity = edges that appear exactly once.
    const edgeCount = new Map();
    for (const t of bad) {
      const [a, b, c] = t.v;
      for (const [u, v] of [[a, b], [b, c], [c, a]]) {
        const key = u < v ? `${u},${v}` : `${v},${u}`;
        const e = edgeCount.get(key);
        if (e) e.count++;
        else edgeCount.set(key, { u, v, count: 1 });
      }
    }

    tris = good;
    for (const { u, v, count } of edgeCount.values()) {
      if (count !== 1) continue;
      const tri = [u, v, i];
      tris.push({ v: tri, cc: circumcircle(pts, tri) });
    }
  }

  const edgeSet = new Set();
  const triangles = [];
  for (const t of tris) {
    const [a, b, c] = t.v;
    if (a >= n || b >= n || c >= n) continue;
    triangles.push([a, b, c]);
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      edgeSet.add(u < v ? `${u},${v}` : `${v},${u}`);
    }
  }

  let edges = [...edgeSet].map((k) => k.split(',').map(Number));

  if (edges.length === 0) {
    // Degenerate (collinear) input: chain neighbors along the dominant axis.
    const order = points.map((p, i) => i).sort((a, b) =>
      (points[a].x - points[b].x) || (points[a].y - points[b].y));
    edges = [];
    for (let i = 0; i + 1 < order.length; i++) edges.push([order[i], order[i + 1]]);
  }

  return { edges, triangles };
}
