# Dungeon Forge

A Three.js procedural dungeon generator with an isometric, glowing-blueprint
look. Every dungeon is fully deterministic from its seed and is forged through
the classic six-stage procgen pipeline:

1. **SCATTER** — rooms of random sizes are dropped in an ellipse around the origin
2. **SEPARATE** — overlapping rooms push each other apart until nothing intersects
3. **DELAUNAY** — room centers are triangulated (Bowyer–Watson) to find candidate connections
4. **MST+LOOPS** — a minimum spanning tree guarantees connectivity, then a slice of the
   discarded Delaunay edges is re-added as loops (the *loopiness* slider)
5. **CARVE** — rooms and L-shaped corridors are rasterized onto a tile grid
6. **THEME** — the graph diameter picks the entrance and boss, dead ends become
   treasure and shrines, deep rooms spawn elites, and decor/lights/difficulty
   are assigned

## Running

```sh
npm install
npm run dev     # http://localhost:5173
```

## Controls

| Input | Action |
| --- | --- |
| drag / scroll / right-drag | orbit / zoom / pan |
| `G` | toggle graph overlay (Delaunay + MST + loops + critical path) |
| `H` | toggle difficulty heatmap (flood-fill distance from the entrance) |
| `SPACE` | skip the build animation |
| `R` | random seed + forge |
| Enter in seed box | forge with that seed (words work too — they get hashed) |

## Notes

- Rendering is instanced (floors, walls, decor), with additive line segments for
  the neon outlines and an UnrealBloom pass for the glow.
- The build animation replays the flood fill from the entrance, so the dungeon
  assembles outward the way a player would explore it.
- Room-type lights are capped at 14 point lights; leftover torches render as
  emissive geometry only.
