import type { MemoryGraph, MemoryGraphNode } from "../types";

export type Vec3 = {
  x: number;
  y: number;
  z: number;
};

export type DisplayRegion = "core" | "reference" | "skills" | "assets";
export type CommitRegion = DisplayRegion | "neutral";

export type PositionedMemoryNode = MemoryGraphNode & {
  x: number;
  y: number;
  z: number;
  displayRegion: DisplayRegion;
  baseRadius: number;
  isIndex: boolean;
};

export type GraphCamera = {
  rotX: number;
  rotY: number;
  zoom: number;
};

export type ProjectedPoint = {
  sx: number;
  sy: number;
  z: number;
  scale: number;
  depthFactor: number;
};

export type LatticeEdge = {
  a: number;
  b: number;
};

export type BrainMesh = {
  points: Vec3[];
  edges: LatticeEdge[];
  /** Flat typed arrays for zero-allocation per-frame projection and Path2D batching. */
  pointsX: Float32Array;
  pointsY: Float32Array;
  pointsZ: Float32Array;
  edgeA: Uint16Array;
  edgeB: Uint16Array;
};

export type RegionSummary = {
  region: DisplayRegion;
  label: string;
  role: string;
  fileCount: number;
  linkCount: number;
};

export type RegionStyle = {
  color: string;
  glow: string;
  baseAlpha: number;
};

export const MAX_PITCH_RAD = (80 * Math.PI) / 180;
export const MIN_ZOOM = 0.55;
export const MAX_ZOOM = 2.4;
export const CAMERA_DISTANCE = 3.25;
export const PERSPECTIVE_STRENGTH = 2.65;

/**
 * Three-quarter lateral-front default angle so the cerebral hemispheres,
 * longitudinal fissure, temporal bulge, cerebellum, and brain stem are
 * immediately recognizable at rest.
 */
export const DEFAULT_CAMERA: GraphCamera = {
  rotX: 0.12,
  rotY: 1.08,
  zoom: 1,
};

export const REGION_ORDER: readonly DisplayRegion[] = ["core", "reference", "skills", "assets"];

/**
 * Canonical region palette matching the CSS custom properties in index.css.
 * Brightness difference encodes permanence: core is brightest (and glows);
 * reference, skills, and assets do not glow at rest.
 */
export const REGION_STYLES: Record<"dark" | "light", Record<CommitRegion, RegionStyle>> = {
  dark: {
    core: { color: "#fbbf24", glow: "rgba(251, 191, 36, 0.42)", baseAlpha: 0.98 },
    reference: { color: "#38bdf8", glow: "rgba(56, 189, 248, 0.24)", baseAlpha: 0.56 },
    skills: { color: "#34d399", glow: "rgba(52, 211, 153, 0.28)", baseAlpha: 0.78 },
    assets: { color: "#a78bfa", glow: "rgba(167, 139, 250, 0.26)", baseAlpha: 0.68 },
    neutral: { color: "#6f6f6f", glow: "rgba(111, 111, 111, 0.14)", baseAlpha: 0.4 },
  },
  light: {
    core: { color: "#d97706", glow: "rgba(217, 119, 6, 0.30)", baseAlpha: 0.98 },
    reference: { color: "#0284c7", glow: "rgba(2, 132, 199, 0.20)", baseAlpha: 0.62 },
    skills: { color: "#059669", glow: "rgba(5, 150, 105, 0.22)", baseAlpha: 0.8 },
    assets: { color: "#7c3aed", glow: "rgba(124, 58, 237, 0.20)", baseAlpha: 0.72 },
    neutral: { color: "#9ca3af", glow: "rgba(156, 163, 175, 0.14)", baseAlpha: 0.4 },
  },
};

export const REGION_META: Record<DisplayRegion, { label: string; role: string; cssVar: string }> = {
  core: { label: "core", role: "Always in context", cssVar: "--color-graph-core" },
  reference: { label: "reference", role: "Hemispheres · Retrieved when needed", cssVar: "--color-graph-reference" },
  skills: { label: "skills", role: "Cerebellum · Procedures", cssVar: "--color-graph-skills" },
  assets: { label: "assets", role: "Occipital · Media & files", cssVar: "--color-graph-assets" },
};

export function regionToDisplay(region: string): DisplayRegion {
  if (region === "core") return "core";
  if (region === "skills") return "skills";
  if (region === "assets") return "assets";
  return "reference";
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function clampPitch(rotX: number): number {
  return clamp(rotX, -MAX_PITCH_RAD, MAX_PITCH_RAD);
}

export function clampZoom(zoom: number): number {
  return clamp(zoom, MIN_ZOOM, MAX_ZOOM);
}

/** Deterministic FNV-1a 32-bit hash for path-seeded placement. */
export function hashString(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Deterministic PRNG (Mulberry32). */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// =====================================================================
// Implicit Brain Surface (Signed Distance Field)
// Axes: X = left/right, Y = up/down, Z = front (+Z) / rear (-Z)
// =====================================================================

function sdEllipsoid(
  px: number,
  py: number,
  pz: number,
  cx: number,
  cy: number,
  cz: number,
  rx: number,
  ry: number,
  rz: number,
): number {
  const dx = px - cx;
  const dy = py - cy;
  const dz = pz - cz;
  const kx0 = dx / rx;
  const ky0 = dy / ry;
  const kz0 = dz / rz;
  const k0 = Math.hypot(kx0, ky0, kz0);
  if (k0 < 1e-6) return -Math.min(rx, ry, rz);
  const kx1 = dx / (rx * rx);
  const ky1 = dy / (ry * ry);
  const kz1 = dz / (rz * rz);
  const k1 = Math.hypot(kx1, ky1, kz1);
  return (k0 * (k0 - 1)) / k1;
}

function sdTaperedCapsule(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  r1: number,
  bx: number,
  by: number,
  bz: number,
  r2: number,
): number {
  const bax = bx - ax;
  const bay = by - ay;
  const baz = bz - az;
  const pax = px - ax;
  const pay = py - ay;
  const paz = pz - az;
  const baDot = bax * bax + bay * bay + baz * baz;
  const t = clamp((pax * bax + pay * bay + paz * baz) / baDot, 0, 1);
  const qx = pax - bax * t;
  const qy = pay - bay * t;
  const qz = paz - baz * t;
  const r = r1 + (r2 - r1) * t;
  return Math.hypot(qx, qy, qz) - r;
}

function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

function smax(a: number, b: number, k: number): number {
  return -smin(-a, -b, k);
}

/**
 * Signed distance field of the anatomical brain envelope in normalized [-1, 1]^3 space.
 * Negative inside the brain, zero on the surface, positive outside.
 */
export function brainSdf(x: number, y: number, z: number): number {
  // Two cerebral hemispheres set apart laterally along X, elongated front-to-back along Z.
  const hemiL = sdEllipsoid(x, y, z, -0.32, 0.06, 0, 0.6, 0.5, 0.76);
  const hemiR = sdEllipsoid(x, y, z, 0.32, 0.06, 0, 0.6, 0.5, 0.76);
  let d = smin(hemiL, hemiR, 0.12);

  // Temporal lobes — lower-side bulge.
  const tempL = sdEllipsoid(x, y, z, -0.54, -0.22, 0.1, 0.3, 0.26, 0.44);
  const tempR = sdEllipsoid(x, y, z, 0.54, -0.22, 0.1, 0.3, 0.26, 0.44);
  d = smin(d, tempL, 0.13);
  d = smin(d, tempR, 0.13);

  // Cerebellum — lower rear, visibly smaller and separated by a shallow notch.
  const cerebellum = sdEllipsoid(x, y, z, 0, -0.46, -0.62, 0.4, 0.24, 0.3);
  d = smin(d, cerebellum, 0.055);

  // Brain stem — tapered capsule emerging ventrally in front of the cerebellum.
  const stem = sdTaperedCapsule(x, y, z, 0, -0.5, -0.34, 0.11, 0, -0.86, -0.18, 0.07);
  d = smin(d, stem, 0.045);

  // Longitudinal fissure — shallow negative ellipsoid indenting the top midline.
  const fissure = sdEllipsoid(x, y, z, 0, 0.46, 0, 0.05, 0.26, 0.66);
  d = smax(d, -fissure, 0.035);

  return d;
}

const CELL_EDGE_CORNERS: ReadonlyArray<readonly [number, number]> = [
  [0, 1], [2, 3], [4, 5], [6, 7],
  [0, 2], [1, 3], [4, 6], [5, 7],
  [0, 4], [1, 5], [2, 6], [3, 7],
];

const CORNER_OFFSETS: ReadonlyArray<readonly [number, number, number]> = [
  [0, 0, 0],
  [1, 0, 0],
  [0, 1, 0],
  [1, 1, 0],
  [0, 0, 1],
  [1, 0, 1],
  [0, 1, 1],
  [1, 1, 1],
];

const SDF_GRID_RESOLUTION = 72;
const SURFACE_MIN_SPACING = 0.048;
const LATTICE_NEIGHBORS = 3;
const LATTICE_MAX_DIST = 0.102;
const MAX_LATTICE_EDGES = 4600;

/** Project a point tightly onto the zero level set with one Newton step along the SDF gradient. */
function projectToBrainSurface(x: number, y: number, z: number): Vec3 {
  const eps = 0.004;
  const d = brainSdf(x, y, z);
  const gx = (brainSdf(x + eps, y, z) - brainSdf(x - eps, y, z)) / (2 * eps);
  const gy = (brainSdf(x, y + eps, z) - brainSdf(x, y - eps, z)) / (2 * eps);
  const gz = (brainSdf(x, y, z + eps) - brainSdf(x, y, z - eps)) / (2 * eps);
  const g2 = gx * gx + gy * gy + gz * gz;
  if (g2 < 1e-8) return { x, y, z };
  const step = clamp(d / g2, -0.05, 0.05);
  return {
    x: x - gx * step,
    y: y - gy * step,
    z: z - gz * step,
  };
}

/**
 * Sample the brain SDF zero level set on a 72^3 grid, deduplicate with organic
 * deterministic jitter, and build a sparse nearest-neighbour surface lattice.
 * Pure & deterministic — identical output across repeated invocations.
 */
export function generateBrainMesh(
  resolution = SDF_GRID_RESOLUTION,
  minSpacing = SURFACE_MIN_SPACING,
): BrainMesh {
  const n = resolution;
  const step = 2 / (n - 1);
  const field = new Float32Array(n * n * n);

  // 1. Evaluate SDF across the 3D grid.
  let idx = 0;
  for (let iz = 0; iz < n; iz += 1) {
    const z = -1 + iz * step;
    for (let iy = 0; iy < n; iy += 1) {
      const y = -1 + iy * step;
      for (let ix = 0; ix < n; ix += 1) {
        const x = -1 + ix * step;
        field[idx++] = brainSdf(x, y, z);
      }
    }
  }

  const strideY = n;
  const strideZ = n * n;
  const cornerVals = new Float32Array(8);

  // 2. Extract zero-crossing surface points with Surface-Nets averaging + deterministic organic jitter.
  const cellSize = minSpacing;
  const minDistSq = minSpacing * minSpacing;
  const occupied = new Map<number, Vec3[]>();
  const points: Vec3[] = [];

  const bucketKey = (bx: number, by: number, bz: number) =>
    ((bx + 128) & 0xff) | (((by + 128) & 0xff) << 8) | (((bz + 128) & 0xff) << 16);

  const isTooClose = (px: number, py: number, pz: number): boolean => {
    const bx = Math.floor((px + 1.2) / cellSize);
    const by = Math.floor((py + 1.2) / cellSize);
    const bz = Math.floor((pz + 1.2) / cellSize);
    for (let dz = -1; dz <= 1; dz += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const list = occupied.get(bucketKey(bx + dx, by + dy, bz + dz));
          if (!list) continue;
          for (let k = 0; k < list.length; k += 1) {
            const other = list[k]!;
            const ox = px - other.x;
            const oy = py - other.y;
            const oz = pz - other.z;
            if (ox * ox + oy * oy + oz * oz < minDistSq) return true;
          }
        }
      }
    }
    return false;
  };

  for (let iz = 0; iz < n - 1; iz += 1) {
    const z0 = -1 + iz * step;
    for (let iy = 0; iy < n - 1; iy += 1) {
      const y0 = -1 + iy * step;
      for (let ix = 0; ix < n - 1; ix += 1) {
        const base = ix + iy * strideY + iz * strideZ;
        const v0 = field[base]!;
        const v1 = field[base + 1]!;
        const v2 = field[base + strideY]!;
        const v3 = field[base + strideY + 1]!;
        const v4 = field[base + strideZ]!;
        const v5 = field[base + strideZ + 1]!;
        const v6 = field[base + strideZ + strideY]!;
        const v7 = field[base + strideZ + strideY + 1]!;

        const allNeg = v0 <= 0 && v1 <= 0 && v2 <= 0 && v3 <= 0 && v4 <= 0 && v5 <= 0 && v6 <= 0 && v7 <= 0;
        const allPos = v0 > 0 && v1 > 0 && v2 > 0 && v3 > 0 && v4 > 0 && v5 > 0 && v6 > 0 && v7 > 0;
        if (allNeg || allPos) continue;

        cornerVals[0] = v0;
        cornerVals[1] = v1;
        cornerVals[2] = v2;
        cornerVals[3] = v3;
        cornerVals[4] = v4;
        cornerVals[5] = v5;
        cornerVals[6] = v6;
        cornerVals[7] = v7;

        const x0 = -1 + ix * step;
        let sx = 0;
        let sy = 0;
        let sz = 0;
        let crossings = 0;

        for (let e = 0; e < 12; e += 1) {
          const [cA, cB] = CELL_EDGE_CORNERS[e]!;
          const a = cornerVals[cA]!;
          const b = cornerVals[cB]!;
          if ((a <= 0 && b > 0) || (a > 0 && b <= 0)) {
            const t = a / (a - b);
            const oA = CORNER_OFFSETS[cA]!;
            const oB = CORNER_OFFSETS[cB]!;
            sx += x0 + (oA[0] + (oB[0] - oA[0]) * t) * step;
            sy += y0 + (oA[1] + (oB[1] - oA[1]) * t) * step;
            sz += z0 + (oA[2] + (oB[2] - oA[2]) * t) * step;
            crossings += 1;
          }
        }
        if (crossings === 0) continue;

        let px = sx / crossings;
        let py = sy / crossings;
        let pz = sz / crossings;

        // Deterministic organic jitter so the surface reads as tissue rather than a regular grid.
        const cellSeed = (ix * 73856093) ^ (iy * 19349663) ^ (iz * 83492791);
        const rand = mulberry32(cellSeed >>> 0);
        const jitter = step * 0.42;
        px += (rand() - 0.5) * 2 * jitter;
        py += (rand() - 0.5) * 2 * jitter;
        pz += (rand() - 0.5) * 2 * jitter;

        // Reject crowded cells before projecting onto the zero level set.
        if (isTooClose(px, py, pz)) continue;

        // Re-snap onto the zero level set after jittering.
        const snapped = projectToBrainSurface(px, py, pz);
        if (Math.abs(brainSdf(snapped.x, snapped.y, snapped.z)) > 0.015) continue;
        if (isTooClose(snapped.x, snapped.y, snapped.z)) continue;

        points.push(snapped);
        const bx = Math.floor((snapped.x + 1.2) / cellSize);
        const by = Math.floor((snapped.y + 1.2) / cellSize);
        const bz = Math.floor((snapped.z + 1.2) / cellSize);
        const key = bucketKey(bx, by, bz);
        const bucket = occupied.get(key);
        if (bucket) bucket.push(snapped);
        else occupied.set(key, [snapped]);
      }
    }
  }

  // 3. Build sparse nearest-neighbour lattice edges via spatial hashing (O(N)).
  const edgeBucketSize = LATTICE_MAX_DIST;
  const maxDistSq = LATTICE_MAX_DIST * LATTICE_MAX_DIST;
  const indexGrid = new Map<number, number[]>();
  for (let i = 0; i < points.length; i += 1) {
    const p = points[i]!;
    const key = bucketKey(
      Math.floor((p.x + 1.2) / edgeBucketSize),
      Math.floor((p.y + 1.2) / edgeBucketSize),
      Math.floor((p.z + 1.2) / edgeBucketSize),
    );
    const list = indexGrid.get(key);
    if (list) list.push(i);
    else indexGrid.set(key, [i]);
  }

  const seenEdges = new Set<number>();
  const edges: LatticeEdge[] = [];
  const pointCount = points.length;

  for (let i = 0; i < pointCount; i += 1) {
    const p = points[i]!;
    const bx = Math.floor((p.x + 1.2) / edgeBucketSize);
    const by = Math.floor((p.y + 1.2) / edgeBucketSize);
    const bz = Math.floor((p.z + 1.2) / edgeBucketSize);
    const candidates: Array<{ j: number; d2: number }> = [];

    for (let dz = -1; dz <= 1; dz += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const list = indexGrid.get(bucketKey(bx + dx, by + dy, bz + dz));
          if (!list) continue;
          for (const j of list) {
            if (j === i) continue;
            const q = points[j]!;
            const rx = p.x - q.x;
            const ry = p.y - q.y;
            const rz = p.z - q.z;
            const d2 = rx * rx + ry * ry + rz * rz;
            if (d2 <= maxDistSq) candidates.push({ j, d2 });
          }
        }
      }
    }

    candidates.sort((a, b) => a.d2 - b.d2);
    const take = Math.min(LATTICE_NEIGHBORS, candidates.length);
    for (let k = 0; k < take; k += 1) {
      const j = candidates[k]!.j;
      const lo = i < j ? i : j;
      const hi = i < j ? j : i;
      const pairId = lo * pointCount + hi;
      if (seenEdges.has(pairId)) continue;
      seenEdges.add(pairId);
      edges.push({ a: lo, b: hi });
    }
  }

  // Deterministic uniform decimation if edge count exceeds cap, preserving even coverage.
  let finalEdges = edges;
  if (edges.length > MAX_LATTICE_EDGES) {
    const stride = edges.length / MAX_LATTICE_EDGES;
    finalEdges = [];
    for (let i = 0; i < MAX_LATTICE_EDGES; i += 1) {
      finalEdges.push(edges[Math.floor(i * stride)]!);
    }
  }

  const pointsX = new Float32Array(pointCount);
  const pointsY = new Float32Array(pointCount);
  const pointsZ = new Float32Array(pointCount);
  for (let i = 0; i < pointCount; i += 1) {
    const p = points[i]!;
    pointsX[i] = p.x;
    pointsY[i] = p.y;
    pointsZ[i] = p.z;
  }

  const edgeA = new Uint16Array(finalEdges.length);
  const edgeB = new Uint16Array(finalEdges.length);
  for (let i = 0; i < finalEdges.length; i += 1) {
    const e = finalEdges[i]!;
    edgeA[i] = e.a;
    edgeB[i] = e.b;
  }

  return { points, edges: finalEdges, pointsX, pointsY, pointsZ, edgeA, edgeB };
}

let cachedBrainMesh: BrainMesh | null = null;

/** Cached once per session — never regenerated per frame. */
export function getBrainMesh(): BrainMesh {
  if (!cachedBrainMesh) {
    cachedBrainMesh = generateBrainMesh();
  }
  return cachedBrainMesh;
}

// =====================================================================
// Four-Region Deterministic Node Placement Inside the Brain Envelope
// =====================================================================

const CORE_CENTER: Vec3 = { x: 0, y: -0.02, z: 0.04 };
const SKILLS_CENTER: Vec3 = { x: 0, y: -0.46, z: -0.62 };
const ASSETS_CENTER: Vec3 = { x: 0, y: -0.04, z: -0.56 };

function randomInEllipsoid(rand: () => number, center: Vec3, radii: Vec3, minFill = 0.25, maxFill = 0.92): Vec3 {
  const u = rand();
  const v = rand();
  const w = rand();
  const cosTheta = 2 * u - 1;
  const sinTheta = Math.sqrt(Math.max(0, 1 - cosTheta * cosTheta));
  const phi = 2 * Math.PI * v;
  const r = minFill + Math.cbrt(w) * (maxFill - minFill);
  return {
    x: center.x + sinTheta * Math.cos(phi) * radii.x * r,
    y: center.y + cosTheta * radii.y * r,
    z: center.z + sinTheta * Math.sin(phi) * radii.z * r,
  };
}

/**
 * Place a single node deterministically INSIDE its anatomical region volume
 * within the brain envelope (`brainSdf(p) < 0`).
 */
export function positionForNode(path: string, region: string): Vec3 {
  const display = regionToDisplay(region);
  const rand = mulberry32(hashString(path));

  if (display === "core") {
    // Anchor root MEMORY.md near the exact center of the medial core.
    if (path === "MEMORY.md") {
      return {
        x: CORE_CENTER.x + (rand() - 0.5) * 0.02,
        y: CORE_CENTER.y + (rand() - 0.5) * 0.02,
        z: CORE_CENTER.z + (rand() - 0.5) * 0.02,
      };
    }
    return randomInEllipsoid(rand, CORE_CENTER, { x: 0.16, y: 0.14, z: 0.18 }, 0.45, 0.92);
  }

  if (display === "skills") {
    // Cerebellum — compact lower-rear volume strictly inside the cerebellar lobe.
    for (let attempt = 0; attempt < 24; attempt += 1) {
      const candidate = randomInEllipsoid(rand, SKILLS_CENTER, { x: 0.32, y: 0.17, z: 0.22 }, 0.2, 0.9);
      if (brainSdf(candidate.x, candidate.y, candidate.z) < -0.025) return candidate;
    }
    return { ...SKILLS_CENTER };
  }

  if (display === "assets") {
    // Occipital / rear — behind the hemispheres, near the cerebellum.
    for (let attempt = 0; attempt < 32; attempt += 1) {
      const side = rand() < 0.5 ? -1 : 1;
      const candidate = randomInEllipsoid(
        rand,
        { x: side * 0.22, y: -0.02, z: -0.56 },
        { x: 0.26, y: 0.22, z: 0.16 },
        0.15,
        0.92,
      );
      if (brainSdf(candidate.x, candidate.y, candidate.z) < -0.035) return candidate;
    }
    return { ...ASSETS_CENTER };
  }

  // Reference — the two cerebral hemispheres and temporal lobes (outer mass around core).
  for (let attempt = 0; attempt < 48; attempt += 1) {
    const side = rand() < 0.5 ? -1 : 1;
    const inTemporal = rand() < 0.2;
    const candidate = inTemporal
      ? randomInEllipsoid(rand, { x: side * 0.52, y: -0.2, z: 0.1 }, { x: 0.23, y: 0.18, z: 0.34 }, 0.2, 0.9)
      : randomInEllipsoid(rand, { x: side * 0.34, y: 0.07, z: 0.06 }, { x: 0.5, y: 0.42, z: 0.64 }, 0.35, 0.92);

    // Keep clear of the central core and the occipital rear assets zone.
    const distFromCore = Math.hypot(
      candidate.x - CORE_CENTER.x,
      candidate.y - CORE_CENTER.y,
      candidate.z - CORE_CENTER.z,
    );
    if (distFromCore < 0.24) continue;
    if (candidate.z < -0.44) continue;
    if (brainSdf(candidate.x, candidate.y, candidate.z) < -0.045) return candidate;
  }

  return { x: 0.36, y: 0.14, z: 0.18 };
}

/** Narrowly clamped node radius from file size so no single big file dominates. */
export function nodeRadiusFromSize(size: number): number {
  const safe = Number.isFinite(size) && size > 0 ? size : 0;
  return clamp(3.5 + Math.log1p(safe) * 0.32, 3.6, 6.8);
}

/** Compute deterministic 3D coordinates for every node in the graph. */
export function layoutMemoryNodes(nodes: MemoryGraphNode[]): PositionedMemoryNode[] {
  return nodes.map((node) => {
    const pos = positionForNode(node.path, node.region);
    return {
      ...node,
      ...pos,
      displayRegion: regionToDisplay(node.region),
      baseRadius: nodeRadiusFromSize(node.size),
      isIndex: /(^|\/)MEMORY\.md$/.test(node.path),
    };
  });
}

// =====================================================================
// Projection, Summaries, and Adjacency
// =====================================================================

/**
 * Project a 3D point in normalized cube space to 2D canvas coordinates.
 * Rotates around Y by `rotY`, around X by clamped `rotX` (±80°), then applies perspective divide.
 */
export function projectPoint(
  point: Vec3,
  camera: GraphCamera,
  width: number,
  height: number,
): ProjectedPoint {
  const rotY = camera.rotY;
  const rotX = clampPitch(camera.rotX);
  const zoom = clampZoom(camera.zoom);

  const cosY = Math.cos(rotY);
  const sinY = Math.sin(rotY);
  const cosX = Math.cos(rotX);
  const sinX = Math.sin(rotX);

  const x1 = point.x * cosY + point.z * sinY;
  const z1 = -point.x * sinY + point.z * cosY;

  const y2 = point.y * cosX - z1 * sinX;
  const z2 = point.y * sinX + z1 * cosX;

  const depth = Math.max(0.6, CAMERA_DISTANCE - z2);
  const perspective = PERSPECTIVE_STRENGTH / depth;
  const fitScale = Math.min(width, height) * 0.44;
  const totalScale = perspective * fitScale * zoom;

  return {
    sx: width * 0.5 + x1 * totalScale,
    sy: height * 0.5 - y2 * totalScale,
    z: z2,
    scale: perspective,
    depthFactor: clamp((z2 + 1.1) / 2.2, 0, 1),
  };
}

/** Compute honest file and link counts for each of the four regions. */
export function summarizeRegions(graph: MemoryGraph): RegionSummary[] {
  const nodeRegionByPath = new Map<string, DisplayRegion>();
  const fileCounts: Record<DisplayRegion, number> = { core: 0, reference: 0, skills: 0, assets: 0 };
  const linkCounts: Record<DisplayRegion, number> = { core: 0, reference: 0, skills: 0, assets: 0 };

  for (const node of graph.nodes) {
    const display = regionToDisplay(node.region);
    nodeRegionByPath.set(node.path, display);
    fileCounts[display] += 1;
  }

  for (const edge of graph.edges) {
    const srcRegion = nodeRegionByPath.get(edge.source);
    const tgtRegion = nodeRegionByPath.get(edge.target);
    if (srcRegion) linkCounts[srcRegion] += 1;
    if (tgtRegion && tgtRegion !== srcRegion) linkCounts[tgtRegion] += 1;
  }

  return REGION_ORDER.map((region) => ({
    region,
    label: REGION_META[region].label,
    role: REGION_META[region].role,
    fileCount: fileCounts[region],
    linkCount: linkCounts[region],
  }));
}

/** Build an undirected adjacency lookup for hover neighbour highlighting. */
export function buildAdjacencyMap(graph: MemoryGraph): Map<string, Set<string>> {
  const adjacency = new Map<string, Set<string>>();
  for (const node of graph.nodes) {
    adjacency.set(node.path, new Set());
  }
  for (const edge of graph.edges) {
    if (!adjacency.has(edge.source)) adjacency.set(edge.source, new Set());
    if (!adjacency.has(edge.target)) adjacency.set(edge.target, new Set());
    adjacency.get(edge.source)!.add(edge.target);
    adjacency.get(edge.target)!.add(edge.source);
  }
  return adjacency;
}

// =====================================================================
// Stage 1 — Silhouette-Driven Folded Brain Mesh (Catmull-Rom + Ridged fBm)
// =====================================================================

export type BrainLatticeEdge = {
  a: number;
  b: number;
  chord: boolean;
};

export type FoldedBrainMesh = {
  points: Vec3[];
  edges: BrainLatticeEdge[];
  surfaceCount: number;
  interiorCount: number;
  hubIndices: Uint16Array;
  pointsX: Float32Array;
  pointsY: Float32Array;
  pointsZ: Float32Array;
  isInterior: Uint8Array;
  shortEdgeA: Uint16Array;
  shortEdgeB: Uint16Array;
  chordEdgeA: Uint16Array;
  chordEdgeB: Uint16Array;
  /** Deterministic pre-assigned rank in [0, 1) so LOD reduction preserves spatial coverage. */
  lodRank: Float32Array;
};

export type SideSilhouetteMetrics = {
  width: number;
  height: number;
  lengthPx: number;
  heightPx: number;
  aspectRatio: number;
  cerebrumAspectRatio: number;
  cerebrumCentroidY: number;
  cerebrumCentroidZ: number;
  cerebellumCentroidY: number;
  cerebellumCentroidZ: number;
  cerebellumBottomY: number;
  stemBottomY: number;
  curvatureInflections: number;
};

export type CorticalDensityStats = {
  meanCellCount: number;
  stdDevCellCount: number;
  flatMeanCellCount: number;
  flatStdDevCellCount: number;
  ratio: number;
};

function sdCapsule(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  r: number,
): number {
  const bax = bx - ax;
  const bay = by - ay;
  const baz = bz - az;
  const pax = px - ax;
  const pay = py - ay;
  const paz = pz - az;
  const t = clamp((pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz), 0, 1);
  return Math.hypot(pax - bax * t, pay - bay * t, paz - baz * t) - r;
}

const FOLD_PERM = new Uint8Array(512);
(() => {
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i += 1) p[i] = i;
  const rand = mulberry32(0x416c6963);
  for (let i = 255; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = p[i]!;
    p[i] = p[j]!;
    p[j] = tmp;
  }
  for (let i = 0; i < 512; i += 1) FOLD_PERM[i] = p[i & 255]!;
})();

function fadeQuintic(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function grad3(hash: number, x: number, y: number, z: number): number {
  const h = hash & 15;
  const u = h < 8 ? x : y;
  const v = h < 4 ? y : h === 12 || h === 14 ? x : z;
  return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
}

/** Deterministic 3D gradient noise in roughly [-1, 1] (no Math.random). */
export function noise3D(x: number, y: number, z: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const X = xi & 255;
  const Y = yi & 255;
  const Z = zi & 255;

  const xf = x - xi;
  const yf = y - yi;
  const zf = z - zi;
  const u = fadeQuintic(xf);
  const v = fadeQuintic(yf);
  const w = fadeQuintic(zf);

  const A = FOLD_PERM[X]! + Y;
  const AA = FOLD_PERM[A]! + Z;
  const AB = FOLD_PERM[A + 1]! + Z;
  const B = FOLD_PERM[X + 1]! + Y;
  const BA = FOLD_PERM[B]! + Z;
  const BB = FOLD_PERM[B + 1]! + Z;

  const x1 =
    grad3(FOLD_PERM[AA]!, xf, yf, zf) +
    u * (grad3(FOLD_PERM[BA]!, xf - 1, yf, zf) - grad3(FOLD_PERM[AA]!, xf, yf, zf));
  const x2 =
    grad3(FOLD_PERM[AB]!, xf, yf - 1, zf) +
    u * (grad3(FOLD_PERM[BB]!, xf - 1, yf - 1, zf) - grad3(FOLD_PERM[AB]!, xf, yf - 1, zf));
  const y1 = x1 + v * (x2 - x1);

  const x3 =
    grad3(FOLD_PERM[AA + 1]!, xf, yf, zf - 1) +
    u * (grad3(FOLD_PERM[BA + 1]!, xf - 1, yf, zf - 1) - grad3(FOLD_PERM[AA + 1]!, xf, yf, zf - 1));
  const x4 =
    grad3(FOLD_PERM[AB + 1]!, xf, yf - 1, zf - 1) +
    u * (grad3(FOLD_PERM[BB + 1]!, xf - 1, yf - 1, zf - 1) - grad3(FOLD_PERM[AB + 1]!, xf, yf - 1, zf - 1));
  const y2 = x3 + v * (x4 - x3);

  return y1 + w * (y2 - y1);
}

function fbm3(x: number, y: number, z: number, octaves = 3): number {
  let sum = 0;
  let amp = 0.55;
  let freq = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o += 1) {
    sum += amp * noise3D(x * freq, y * freq, z * freq);
    norm += amp;
    amp *= 0.5;
    freq *= 2.04;
  }
  return sum / norm;
}

/**
 * Ridged domain-warped cortical fold function in [0, 1].
 * Peaks sharply along meandering sulcal creases (`noise ~ 0`) and stays low on gyral domes.
 */
function corticalSulcusRidge(x: number, y: number, z: number): number {
  const warpScale = 2.4;
  const wx = x + 0.15 * fbm3(x * warpScale + 11.3, y * warpScale - 4.7, z * warpScale + 2.1, 2);
  const wy = y + 0.15 * fbm3(x * warpScale - 7.1, y * warpScale + 9.4, z * warpScale - 3.6, 2);
  const wz = z + 0.15 * fbm3(x * warpScale + 3.8, y * warpScale + 1.9, z * warpScale + 13.7, 2);

  const k = 5.3;
  let sum = 0;
  let amp = 0.62;
  let freq = 1;
  let norm = 0;
  for (let o = 0; o < 3; o += 1) {
    const n = noise3D(wx * k * freq, wy * k * freq, wz * k * freq);
    const ridge = 1 - Math.abs(n);
    sum += amp * ridge * ridge;
    norm += amp;
    amp *= 0.46;
    freq *= 2.02;
  }
  return clamp(sum / norm, 0, 1);
}

/** 24-point closed sagittal outline in (z, y) space (+z = front, +y = up). */
export const SAGITTAL_CONTROL_POINTS: ReadonlyArray<readonly [number, number]> = [
  [0.85, 0.02], // frontal pole
  [0.81, 0.17],
  [0.74, 0.30],
  [0.61, 0.42],
  [0.44, 0.51],
  [0.24, 0.57],
  [0.02, 0.59], // dorsal crown
  [-0.20, 0.57],
  [-0.44, 0.49],
  [-0.64, 0.37],
  [-0.78, 0.22],
  [-0.87, 0.03], // occipital pole
  [-0.82, -0.14],
  [-0.68, -0.20], // occipital base above cerebellum
  [-0.50, -0.20], // tentorial shelf
  [-0.30, -0.22],
  [-0.08, -0.26],
  [0.10, -0.35], // posterior temporal lobe
  [0.27, -0.40], // inferior temporal bulge
  [0.42, -0.34], // temporal pole bottom
  [0.50, -0.21], // temporal pole anterior
  [0.53, -0.10], // Sylvian notch
  [0.67, -0.12], // orbital frontal base
  [0.79, -0.07],
];

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

const SAGITTAL_POLY: Array<[number, number]> = (() => {
  const pts = SAGITTAL_CONTROL_POINTS;
  const n = pts.length;
  const sub = 8;
  const out: Array<[number, number]> = [];
  for (let i = 0; i < n; i += 1) {
    const a = pts[(i - 1 + n) % n]!;
    const b = pts[i]!;
    const c = pts[(i + 1) % n]!;
    const d = pts[(i + 2) % n]!;
    for (let s = 0; s < sub; s += 1) {
      const t = s / sub;
      out.push([catmullRom(a[0], b[0], c[0], d[0], t), catmullRom(a[1], b[1], c[1], d[1], t)]);
    }
  }
  return out;
})();

function exactSagittalDistance2D(pz: number, py: number): number {
  const poly = SAGITTAL_POLY;
  const n = poly.length;
  let minD2 = Infinity;
  let inside = false;

  for (let i = 0, j = n - 1; i < n; j = i++) {
    const az = poly[i]![0];
    const ay = poly[i]![1];
    const bz = poly[j]![0];
    const by = poly[j]![1];

    const ez = bz - az;
    const ey = by - ay;
    const wz = pz - az;
    const wy = py - ay;
    const lenSq = ez * ez + ey * ey;
    const t = lenSq > 0 ? clamp((wz * ez + wy * ey) / lenSq, 0, 1) : 0;
    const dz = wz - ez * t;
    const dy = wy - ey * t;
    const d2 = dz * dz + dy * dy;
    if (d2 < minD2) minD2 = d2;

    if (ay > py !== by > py && pz < ((bz - az) * (py - ay)) / (by - ay) + az) {
      inside = !inside;
    }
  }

  const dist = Math.sqrt(minD2);
  return inside ? -dist : dist;
}

const LUT_RES = 256;
const SAGITTAL_LUT = new Float32Array(LUT_RES * LUT_RES);
(() => {
  const step = 2 / (LUT_RES - 1);
  let k = 0;
  for (let iy = 0; iy < LUT_RES; iy += 1) {
    const py = -1 + iy * step;
    for (let iz = 0; iz < LUT_RES; iz += 1) {
      const pz = -1 + iz * step;
      SAGITTAL_LUT[k++] = exactSagittalDistance2D(pz, py);
    }
  }
})();

/** Bilinear lookup of the 2D Catmull-Rom sagittal signed distance in (z, y). */
export function sdSagittal2D(z: number, y: number): number {
  if (z <= -1 || z >= 1 || y <= -1 || y >= 1) {
    return exactSagittalDistance2D(z, y);
  }
  const u = (z + 1) * 0.5 * (LUT_RES - 1);
  const v = (y + 1) * 0.5 * (LUT_RES - 1);
  const ix = Math.min(LUT_RES - 2, Math.floor(u));
  const iy = Math.min(LUT_RES - 2, Math.floor(v));
  const tx = u - ix;
  const ty = v - iy;
  const row0 = iy * LUT_RES + ix;
  const row1 = row0 + LUT_RES;
  const d00 = SAGITTAL_LUT[row0]!;
  const d10 = SAGITTAL_LUT[row0 + 1]!;
  const d01 = SAGITTAL_LUT[row1]!;
  const d11 = SAGITTAL_LUT[row1 + 1]!;
  return (d00 * (1 - tx) + d10 * tx) * (1 - ty) + (d01 * (1 - tx) + d11 * tx) * ty;
}

/** Lateral half-width w(z, y): max ~0.50 mid-brain, narrower toward poles and temporal tip. */
export function cerebrumHalfWidth(z: number, y: number): number {
  const zNorm = clamp((z + 0.02) / 0.88, -1, 1);
  const zTaper = Math.sqrt(Math.max(0.08, 1 - 0.78 * zNorm * zNorm));
  const frontalNarrow = z > 0.25 ? 1 - 0.22 * ((z - 0.25) / 0.62) : 1;
  const occipitalNarrow = z < -0.35 ? 1 - 0.24 * ((-z - 0.35) / 0.54) : 1;
  const yNorm = clamp((y - 0.04) / 0.6, -1, 1);
  const yTaper = Math.sqrt(Math.max(0.18, 1 - 0.58 * yNorm * yNorm));
  const temporalNarrow = y < -0.18 && z > 0.05 ? 1 - 0.16 * clamp((-y - 0.18) / 0.24, 0, 1) : 1;
  return clamp(0.5 * zTaper * frontalNarrow * occipitalNarrow * yTaper * temporalNarrow, 0.12, 0.51);
}

/** Smooth envelope of the cerebrum (sagittal silhouette + superellipse p=2.5 + longitudinal fissure). */
export function cerebrumEnvelopeSdf(x: number, y: number, z: number): number {
  const ax = Math.abs(x);
  if (ax > 0.72 || y > 0.76 || y < -0.58 || Math.abs(z) > 1.04) {
    return Math.max(ax - 0.51, y - 0.6, -0.4 - y, Math.abs(z) - 0.87) + 0.08;
  }

  const d2d = sdSagittal2D(z, y);
  const w = cerebrumHalfWidth(z, y);
  const bevel = 0.22;

  const a = Math.max(0, d2d + bevel) / bevel;
  const b = ax / w;
  let d = (Math.pow(Math.pow(a, 2.5) + Math.pow(b, 2.5), 1 / 2.5) - 1) * bevel;

  if (d2d < -bevel && ax < w) {
    d = Math.min(d, Math.max(d2d, ax - w));
  }

  // Smooth anatomical longitudinal fissure along the dorsal & polar midline:
  // deepest (~0.15) at the crown, fading smoothly down toward the poles with zero flat shelf.
  const yFade = clamp((y + 0.06) / 0.44, 0, 1);
  const ySmooth = yFade * yFade * (3 - 2 * yFade);
  const rimFade = clamp((d2d + 0.28) / 0.28, 0, 1);
  const fissureDepth = 0.15 * ySmooth * rimFade * Math.exp(-(ax * ax) / (0.048 * 0.048));
  d += fissureDepth;

  return d;
}

/** Cerebellum envelope: tucked under occipital pole, separated by a tentorial notch. */
export function cerebellumEnvelopeSdf(x: number, y: number, z: number): number {
  if (Math.abs(x) > 0.52 || y > -0.06 || y < -0.58 || z > -0.14 || z < -0.84) {
    return 0.22;
  }
  const left = sdEllipsoid(x, y, z, -0.14, -0.33, -0.51, 0.23, 0.135, 0.205);
  const right = sdEllipsoid(x, y, z, 0.14, -0.33, -0.51, 0.23, 0.135, 0.205);
  return smin(left, right, 0.065);
}

/** Brain stem envelope: tapered capsule angled backward-down from cerebellum/temporal junction. */
export function brainStemSdf(x: number, y: number, z: number): number {
  if (Math.abs(x) > 0.25 || y > -0.08 || y < -0.72 || z > -0.05 || z < -0.52) {
    return 0.22;
  }
  return sdTaperedCapsule(x, y, z, 0, -0.24, -0.21, 0.088, 0, -0.55, -0.31, 0.044);
}

/**
 * Folded Stage 1 implicit brain surface f'(x, y, z).
 * Combines the folded cerebrum (ridged domain-warped fbm + explicit sulci),
 * the foliated cerebellum (fine horizontal ridges), and the smooth tapered stem.
 */
export function foldedBrainSdf(x: number, y: number, z: number): number {
  if (Math.abs(x) > 0.72 || y > 0.76 || y < -0.74 || Math.abs(z) > 1.04) {
    return Math.max(Math.abs(x) - 0.54, y - 0.62, -0.6 - y, Math.abs(z) - 0.88) + 0.08;
  }

  let dCerebrum = cerebrumEnvelopeSdf(x, y, z);

  if (Math.abs(dCerebrum) < 0.12) {
    const ridge = corticalSulcusRidge(x, y, z);
    const midlineFactor = clamp((Math.abs(x) - 0.025) / 0.075, 0.2, 1);
    dCerebrum += 0.052 * (ridge - 0.34) * midlineFactor;

    const ax = Math.abs(x);
    const centralSulcus = sdCapsule(ax, y, z, 0.08, 0.55, 0.01, 0.48, 0.15, 0.14, 0.027);
    const sylvianFissure = sdCapsule(ax, y, z, 0.38, -0.1, 0.47, 0.5, 0.07, -0.14, 0.03);
    const parietoOccipital = sdCapsule(ax, y, z, 0.07, 0.44, -0.48, 0.39, 0.15, -0.59, 0.024);

    const grooves = Math.min(centralSulcus, Math.min(sylvianFissure, parietoOccipital));
    dCerebrum = smax(dCerebrum, -grooves, 0.018);
  }

  let dCerebellum = cerebellumEnvelopeSdf(x, y, z);
  if (Math.abs(dCerebellum) < 0.065) {
    const warp = 1.4 * noise3D(x * 3.5, y * 3.5, z * 3.5);
    const folia = Math.sin(y * 56 + warp);
    dCerebellum += 0.015 * folia;
  }

  const dStem = brainStemSdf(x, y, z);

  let d = smin(dCerebrum, dCerebellum, 0.022);
  d = smin(d, dStem, 0.026);
  return d;
}

function projectOntoFoldedSurface(x: number, y: number, z: number): Vec3 {
  let px = x;
  let py = y;
  let pz = z;
  const eps = 0.0025;
  for (let iter = 0; iter < 2; iter += 1) {
    const f = foldedBrainSdf(px, py, pz);
    if (Math.abs(f) < 0.0005) break;
    const gx = (foldedBrainSdf(px + eps, py, pz) - foldedBrainSdf(px - eps, py, pz)) / (2 * eps);
    const gy = (foldedBrainSdf(px, py + eps, pz) - foldedBrainSdf(px, py - eps, pz)) / (2 * eps);
    const gz = (foldedBrainSdf(px, py, pz + eps) - foldedBrainSdf(px, py, pz - eps)) / (2 * eps);
    const g2 = gx * gx + gy * gy + gz * gz;
    if (g2 < 1e-8) break;
    const step = clamp(f / g2, -0.04, 0.04);
    px -= gx * step;
    py -= gy * step;
    pz -= gz * step;
  }
  return { x: px, y: py, z: pz };
}

/**
 * Sample the Stage 1 folded brain SDF on a 112^3 grid, project surface points,
 * add 800-1500 interior depth points, and construct the short + chord lattice.
 *
 * Edge budget decision:
 * With ~5,400 surface + ~1,050 interior (~6,450 total points), connecting 3 nearest
 * short neighbours + ~15% chord edges (2.5x radius) yields ~14,000-18,000 edges.
 * We set MAX_SHORT_EDGES = 17,000 and MAX_CHORD_EDGES = 3,000 (20,000 total cap)
 * so the lattice remains hole-free and strokes cleanly in two Path2D batches.
 */
const FOLDED_GRID_RES = 112;
const FOLDED_SURFACE_SPACING = 0.0265;
const FOLDED_INTERIOR_SPACING = 0.056;
const FOLDED_TARGET_INTERIOR = 1050;
const FOLDED_SHORT_RADIUS = 0.058;
const FOLDED_CHORD_RADIUS = FOLDED_SHORT_RADIUS * 2.5;
const FOLDED_SHORT_NEIGHBORS = 4;
const FOLDED_MAX_SHORT_EDGES = 17_000;
const FOLDED_MAX_CHORD_EDGES = 3_000;
const FOLDED_HUB_COUNT = 60;

export function generateFoldedBrainMesh(
  resolution = FOLDED_GRID_RES,
  surfaceMinSpacing = FOLDED_SURFACE_SPACING,
): FoldedBrainMesh {
  const n = resolution;
  const step = 2 / (n - 1);
  const field = new Float32Array(n * n * n);

  let idx = 0;
  for (let iz = 0; iz < n; iz += 1) {
    const z = -1 + iz * step;
    for (let iy = 0; iy < n; iy += 1) {
      const y = -1 + iy * step;
      for (let ix = 0; ix < n; ix += 1) {
        const x = -1 + ix * step;
        field[idx++] = foldedBrainSdf(x, y, z);
      }
    }
  }

  const strideY = n;
  const strideZ = n * n;
  const cornerVals = new Float32Array(8);

  const bucketKey = (bx: number, by: number, bz: number) =>
    ((bx + 128) & 0xff) | (((by + 128) & 0xff) << 8) | (((bz + 128) & 0xff) << 16);

  const occupied = new Map<number, Vec3[]>();
  const minDistSq = surfaceMinSpacing * surfaceMinSpacing;
  const isTooClose = (
    map: Map<number, Vec3[]>,
    px: number,
    py: number,
    pz: number,
    cell: number,
    d2Thresh: number,
  ): boolean => {
    const bx = Math.floor((px + 1.2) / cell);
    const by = Math.floor((py + 1.2) / cell);
    const bz = Math.floor((pz + 1.2) / cell);
    for (let dz = -1; dz <= 1; dz += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const list = map.get(bucketKey(bx + dx, by + dy, bz + dz));
          if (!list) continue;
          for (let k = 0; k < list.length; k += 1) {
            const other = list[k]!;
            const ox = px - other.x;
            const oy = py - other.y;
            const oz = pz - other.z;
            if (ox * ox + oy * oy + oz * oz < d2Thresh) return true;
          }
        }
      }
    }
    return false;
  };

  const points: Vec3[] = [];
  const interiorFlags: number[] = [];

  for (let iz = 0; iz < n - 1; iz += 1) {
    const z0 = -1 + iz * step;
    for (let iy = 0; iy < n - 1; iy += 1) {
      const y0 = -1 + iy * step;
      for (let ix = 0; ix < n - 1; ix += 1) {
        const base = ix + iy * strideY + iz * strideZ;
        const v0 = field[base]!;
        const v1 = field[base + 1]!;
        const v2 = field[base + strideY]!;
        const v3 = field[base + strideY + 1]!;
        const v4 = field[base + strideZ]!;
        const v5 = field[base + strideZ + 1]!;
        const v6 = field[base + strideZ + strideY]!;
        const v7 = field[base + strideZ + strideY + 1]!;

        const allNeg = v0 <= 0 && v1 <= 0 && v2 <= 0 && v3 <= 0 && v4 <= 0 && v5 <= 0 && v6 <= 0 && v7 <= 0;
        const allPos = v0 > 0 && v1 > 0 && v2 > 0 && v3 > 0 && v4 > 0 && v5 > 0 && v6 > 0 && v7 > 0;
        if (allNeg || allPos) continue;

        cornerVals[0] = v0;
        cornerVals[1] = v1;
        cornerVals[2] = v2;
        cornerVals[3] = v3;
        cornerVals[4] = v4;
        cornerVals[5] = v5;
        cornerVals[6] = v6;
        cornerVals[7] = v7;

        const x0 = -1 + ix * step;
        let sx = 0;
        let sy = 0;
        let sz = 0;
        let crossings = 0;

        for (let e = 0; e < 12; e += 1) {
          const [cA, cB] = CELL_EDGE_CORNERS[e]!;
          const a = cornerVals[cA]!;
          const b = cornerVals[cB]!;
          if ((a <= 0 && b > 0) || (a > 0 && b <= 0)) {
            const t = a / (a - b);
            const oA = CORNER_OFFSETS[cA]!;
            const oB = CORNER_OFFSETS[cB]!;
            sx += x0 + (oA[0] + (oB[0] - oA[0]) * t) * step;
            sy += y0 + (oA[1] + (oB[1] - oA[1]) * t) * step;
            sz += z0 + (oA[2] + (oB[2] - oA[2]) * t) * step;
            crossings += 1;
          }
        }
        if (crossings === 0) continue;

        const cx = sx / crossings;
        const cy = sy / crossings;
        const cz = sz / crossings;

        if (isTooClose(occupied, cx, cy, cz, surfaceMinSpacing, minDistSq * 0.8)) continue;

        const snapped = projectOntoFoldedSurface(cx, cy, cz);
        const cellSeed = (ix * 73856093) ^ (iy * 19349663) ^ (iz * 83492791);
        const rand = mulberry32(cellSeed >>> 0);
        const jitterAmp = 0.0045; // max Euclidean offset <= 0.0078 <= 0.008
        const px = snapped.x + (rand() - 0.5) * 2 * jitterAmp;
        const py = snapped.y + (rand() - 0.5) * 2 * jitterAmp;
        const pz = snapped.z + (rand() - 0.5) * 2 * jitterAmp;

        if (Math.abs(foldedBrainSdf(px, py, pz)) > 0.015) continue;
        if (isTooClose(occupied, px, py, pz, surfaceMinSpacing, minDistSq)) continue;

        const p = { x: px, y: py, z: pz };
        points.push(p);
        interiorFlags.push(0);

        const bx = Math.floor((px + 1.2) / surfaceMinSpacing);
        const by = Math.floor((py + 1.2) / surfaceMinSpacing);
        const bz = Math.floor((pz + 1.2) / surfaceMinSpacing);
        const key = bucketKey(bx, by, bz);
        const bucket = occupied.get(key);
        if (bucket) bucket.push(p);
        else occupied.set(key, [p]);
      }
    }
  }

  const surfaceCount = points.length;

  // Interior depth points placed 0.05..0.25 below the surface.
  const interiorOccupied = new Map<number, Vec3[]>();
  const intMinSq = FOLDED_INTERIOR_SPACING * FOLDED_INTERIOR_SPACING;
  const intRand = mulberry32(0x13572468);
  let interiorCount = 0;

  for (let attempt = 0; attempt < 36_000 && interiorCount < FOLDED_TARGET_INTERIOR; attempt += 1) {
    const px = (intRand() * 2 - 1) * 0.56;
    const py = -0.52 + intRand() * 1.12;
    const pz = (intRand() * 2 - 1) * 0.86;
    const d = foldedBrainSdf(px, py, pz);
    if (d > -0.05 || d < -0.25) continue;

    if (isTooClose(interiorOccupied, px, py, pz, FOLDED_INTERIOR_SPACING, intMinSq)) continue;

    const p = { x: px, y: py, z: pz };
    points.push(p);
    interiorFlags.push(1);
    interiorCount += 1;

    const bx = Math.floor((px + 1.2) / FOLDED_INTERIOR_SPACING);
    const by = Math.floor((py + 1.2) / FOLDED_INTERIOR_SPACING);
    const bz = Math.floor((pz + 1.2) / FOLDED_INTERIOR_SPACING);
    const key = bucketKey(bx, by, bz);
    const bucket = interiorOccupied.get(key);
    if (bucket) bucket.push(p);
    else interiorOccupied.set(key, [p]);
  }

  const pointCount = points.length;
  const edgeBucket = FOLDED_CHORD_RADIUS;
  const indexGrid = new Map<number, number[]>();
  for (let i = 0; i < pointCount; i += 1) {
    const p = points[i]!;
    const key = bucketKey(
      Math.floor((p.x + 1.2) / edgeBucket),
      Math.floor((p.y + 1.2) / edgeBucket),
      Math.floor((p.z + 1.2) / edgeBucket),
    );
    const list = indexGrid.get(key);
    if (list) list.push(i);
    else indexGrid.set(key, [i]);
  }

  const shortDistSq = FOLDED_SHORT_RADIUS * FOLDED_SHORT_RADIUS;
  const chordMinSq = FOLDED_SHORT_RADIUS * 1.15 * (FOLDED_SHORT_RADIUS * 1.15);
  const chordMaxSq = FOLDED_CHORD_RADIUS * FOLDED_CHORD_RADIUS;

  const seenEdges = new Set<number>();
  const shortEdges: BrainLatticeEdge[] = [];
  const chordEdges: BrainLatticeEdge[] = [];
  const edgeRand = mulberry32(0x9e3779b9);

  for (let i = 0; i < pointCount; i += 1) {
    const p = points[i]!;
    const bx = Math.floor((p.x + 1.2) / edgeBucket);
    const by = Math.floor((p.y + 1.2) / edgeBucket);
    const bz = Math.floor((p.z + 1.2) / edgeBucket);

    const shortCandidates: Array<{ j: number; d2: number }> = [];
    const chordCandidates: Array<{ j: number; d2: number }> = [];

    for (let dz = -1; dz <= 1; dz += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const list = indexGrid.get(bucketKey(bx + dx, by + dy, bz + dz));
          if (!list) continue;
          for (let li = 0; li < list.length; li += 1) {
            const j = list[li]!;
            if (j === i) continue;
            const q = points[j]!;
            const rx = p.x - q.x;
            const ry = p.y - q.y;
            const rz = p.z - q.z;
            const d2 = rx * rx + ry * ry + rz * rz;
            if (d2 <= shortDistSq) shortCandidates.push({ j, d2 });
            else if (d2 >= chordMinSq && d2 <= chordMaxSq) chordCandidates.push({ j, d2 });
          }
        }
      }
    }

    shortCandidates.sort((a, b) => a.d2 - b.d2);
    const isInt = interiorFlags[i] === 1;
    const takeShort = Math.min(isInt ? 2 : FOLDED_SHORT_NEIGHBORS, shortCandidates.length);
    for (let k = 0; k < takeShort; k += 1) {
      const j = shortCandidates[k]!.j;
      const lo = i < j ? i : j;
      const hi = i < j ? j : i;
      const pairId = lo * pointCount + hi;
      if (seenEdges.has(pairId)) continue;
      seenEdges.add(pairId);
      shortEdges.push({ a: lo, b: hi, chord: false });
    }

    if (!isInt && chordCandidates.length > 0 && edgeRand() < 0.36) {
      const pick = chordCandidates[Math.floor(edgeRand() * chordCandidates.length)]!;
      const j = pick.j;
      const lo = i < j ? i : j;
      const hi = i < j ? j : i;
      const pairId = lo * pointCount + hi;
      if (!seenEdges.has(pairId)) {
        seenEdges.add(pairId);
        chordEdges.push({ a: lo, b: hi, chord: true });
      }
    }
  }

  const decimate = <T,>(arr: T[], maxLen: number): T[] => {
    if (arr.length <= maxLen) return arr;
    const stride = arr.length / maxLen;
    const out: T[] = [];
    for (let i = 0; i < maxLen; i += 1) out.push(arr[Math.floor(i * stride)]!);
    return out;
  };

  const finalShort = decimate(shortEdges, FOLDED_MAX_SHORT_EDGES);
  const targetChords = Math.min(FOLDED_MAX_CHORD_EDGES, Math.round(finalShort.length * 0.175));
  const finalChords = decimate(chordEdges, targetChords);
  const edges = [...finalShort, ...finalChords];

  const hubIndices = new Uint16Array(Math.min(FOLDED_HUB_COUNT, surfaceCount));
  const hubStep = surfaceCount / Math.max(1, hubIndices.length);
  for (let h = 0; h < hubIndices.length; h += 1) {
    hubIndices[h] = Math.min(surfaceCount - 1, Math.floor((h + 0.37) * hubStep));
  }

  const pointsX = new Float32Array(pointCount);
  const pointsY = new Float32Array(pointCount);
  const pointsZ = new Float32Array(pointCount);
  const isInterior = new Uint8Array(pointCount);
  const lodRank = new Float32Array(pointCount);
  const lodRand = mulberry32(0x7f4a7c15);

  for (let i = 0; i < pointCount; i += 1) {
    const p = points[i]!;
    pointsX[i] = p.x;
    pointsY[i] = p.y;
    pointsZ[i] = p.z;
    isInterior[i] = interiorFlags[i]!;
    lodRank[i] = lodRand();
  }

  const shortEdgeA = new Uint16Array(finalShort.length);
  const shortEdgeB = new Uint16Array(finalShort.length);
  for (let i = 0; i < finalShort.length; i += 1) {
    shortEdgeA[i] = finalShort[i]!.a;
    shortEdgeB[i] = finalShort[i]!.b;
  }

  const chordEdgeA = new Uint16Array(finalChords.length);
  const chordEdgeB = new Uint16Array(finalChords.length);
  for (let i = 0; i < finalChords.length; i += 1) {
    chordEdgeA[i] = finalChords[i]!.a;
    chordEdgeB[i] = finalChords[i]!.b;
  }

  return {
    points,
    edges,
    surfaceCount,
    interiorCount,
    hubIndices,
    pointsX,
    pointsY,
    pointsZ,
    isInterior,
    shortEdgeA,
    shortEdgeB,
    chordEdgeA,
    chordEdgeB,
    lodRank,
  };
}

let cachedFoldedMesh: FoldedBrainMesh | null = null;

/** Cached once per session — never regenerated per frame. */
export function getFoldedBrainMesh(): FoldedBrainMesh {
  if (!cachedFoldedMesh) {
    cachedFoldedMesh = generateFoldedBrainMesh();
  }
  return cachedFoldedMesh;
}

/**
 * Render an offscreen 2D side-view silhouette mask of `foldedBrainSdf` and compute
 * bounding aspect ratio, cerebrum/cerebellum centroids, stem bottom, and
 * outline curvature inflections. Pure & headless.
 */
export function analyzeSideSilhouette(gridSize = 220): SideSilhouetteMetrics {
  const minZ = -0.95;
  const maxZ = 0.95;
  const minY = -0.68;
  const maxY = 0.68;
  const stepZ = (maxZ - minZ) / (gridSize - 1);
  const stepY = (maxY - minY) / (gridSize - 1);

  const mask = new Uint8Array(gridSize * gridSize);
  let minFilledZ = gridSize;
  let maxFilledZ = -1;
  let minFilledY = gridSize;
  let maxFilledY = -1;
  let minCerY = gridSize;
  let maxCerY = -1;

  let cerebrumY = 0;
  let cerebrumZ = 0;
  let cerebrumN = 0;
  let cerebellumY = 0;
  let cerebellumZ = 0;
  let cerebellumN = 0;
  let cerebellumBottomY = Infinity;
  let stemBottomY = Infinity;

  for (let iy = 0; iy < gridSize; iy += 1) {
    const y = maxY - iy * stepY;
    for (let iz = 0; iz < gridSize; iz += 1) {
      const z = minZ + iz * stepZ;
      let filled = false;
      for (let ix = -14; ix <= 14; ix += 1) {
        const x = (ix / 14) * 0.54;
        if (foldedBrainSdf(x, y, z) <= 0) {
          filled = true;
          break;
        }
      }
      if (!filled) continue;
      mask[iy * gridSize + iz] = 1;
      if (iz < minFilledZ) minFilledZ = iz;
      if (iz > maxFilledZ) maxFilledZ = iz;
      if (iy < minFilledY) minFilledY = iy;
      if (iy > maxFilledY) maxFilledY = iy;

      if (cerebrumEnvelopeSdf(0.22, y, z) <= 0 || cerebrumEnvelopeSdf(0.4, y, z) <= 0) {
        cerebrumY += y;
        cerebrumZ += z;
        cerebrumN += 1;
        if (iy < minCerY) minCerY = iy;
        if (iy > maxCerY) maxCerY = iy;
      }
      if (cerebellumEnvelopeSdf(0.14, y, z) <= 0) {
        cerebellumY += y;
        cerebellumZ += z;
        cerebellumN += 1;
        if (y < cerebellumBottomY) cerebellumBottomY = y;
      }
      if (brainStemSdf(0, y, z) <= 0 && y < stemBottomY) {
        stemBottomY = y;
      }
    }
  }

  const lengthPx = maxFilledZ - minFilledZ + 1;
  const heightPx = maxFilledY - minFilledY + 1;
  const lengthWorld = lengthPx * stepZ;
  const heightWorld = heightPx * stepY;
  const cerebrumHeightWorld = (maxCerY - minCerY + 1) * stepY;

  const topHeights: number[] = [];
  for (let iz = 0; iz < gridSize; iz += 1) {
    const z = minZ + iz * stepZ;
    if (z < -0.82 || z > 0.82) continue;
    for (let iy = 0; iy < gridSize; iy += 1) {
      if (mask[iy * gridSize + iz]) {
        topHeights.push(maxY - iy * stepY);
        break;
      }
    }
  }

  const bottomHeights: number[] = [];
  for (let iz = 0; iz < gridSize; iz += 1) {
    const z = minZ + iz * stepZ;
    if (z < -0.82 || z > 0.82) continue;
    for (let iy = gridSize - 1; iy >= 0; iy -= 1) {
      const y = maxY - iy * stepY;
      if (mask[iy * gridSize + iz] && y > -0.44) {
        bottomHeights.push(y);
        break;
      }
    }
  }

  const countCurveInflections = (samples: number[]): number => {
    if (samples.length < 12) return 0;
    const smooth: number[] = [];
    for (let i = 1; i < samples.length - 1; i += 1) {
      smooth.push((samples[i - 1]! + samples[i]! + samples[i + 1]!) / 3);
    }
    let inflections = 0;
    let prevSign = 0;
    for (let i = 2; i < smooth.length - 2; i += 1) {
      const d2 = smooth[i + 1]! - 2 * smooth[i]! + smooth[i - 1]!;
      if (Math.abs(d2) < 0.0018) continue;
      const sign = d2 > 0 ? 1 : -1;
      if (prevSign !== 0 && sign !== prevSign) inflections += 1;
      prevSign = sign;
    }
    return inflections;
  };

  return {
    width: gridSize,
    height: gridSize,
    lengthPx,
    heightPx,
    aspectRatio: lengthWorld / Math.max(1e-6, heightWorld),
    cerebrumAspectRatio: lengthWorld / Math.max(1e-6, cerebrumHeightWorld),
    cerebrumCentroidY: cerebrumY / Math.max(1, cerebrumN),
    cerebrumCentroidZ: cerebrumZ / Math.max(1, cerebrumN),
    cerebellumCentroidY: cerebellumY / Math.max(1, cerebellumN),
    cerebellumCentroidZ: cerebellumZ / Math.max(1, cerebellumN),
    cerebellumBottomY,
    stemBottomY,
    curvatureInflections: countCurveInflections(topHeights) + countCurveInflections(bottomHeights),
  };
}

/**
 * Measure point-density standard deviation across cortical bins vs a smooth flat surface
 * to verify ridged displacement creates genuine folding texture.
 */
export function analyzeCorticalSurfaceDensity(mesh: FoldedBrainMesh): CorticalDensityStats {
  const bins = new Map<string, number>();
  const binSize = 0.24;
  for (let i = 0; i < mesh.surfaceCount; i += 1) {
    const p = mesh.points[i]!;
    if (p.y < -0.15) continue;
    const key = `${Math.floor(p.x / binSize)},${Math.floor(p.y / binSize)},${Math.floor(p.z / binSize)}`;
    bins.set(key, (bins.get(key) ?? 0) + 1);
  }
  const counts = [...bins.values()];
  const mean = counts.reduce((a, b) => a + b, 0) / Math.max(1, counts.length);
  const variance =
    counts.reduce((acc, c) => acc + (c - mean) * (c - mean), 0) / Math.max(1, counts.length);
  const stdDev = Math.sqrt(variance);

  const flatBins = new Map<string, number>();
  const flatSpacing = 0.028;
  for (let x = -0.45; x <= 0.45; x += flatSpacing) {
    for (let z = -0.65; z <= 0.65; z += flatSpacing) {
      const key = `${Math.floor(x / binSize)},0,${Math.floor(z / binSize)}`;
      flatBins.set(key, (flatBins.get(key) ?? 0) + 1);
    }
  }
  const flatCounts = [...flatBins.values()];
  const flatMean = flatCounts.reduce((a, b) => a + b, 0) / Math.max(1, flatCounts.length);
  const flatVar =
    flatCounts.reduce((acc, c) => acc + (c - flatMean) * (c - flatMean), 0) /
    Math.max(1, flatCounts.length);
  const flatStdDev = Math.sqrt(flatVar);

  return {
    meanCellCount: mean,
    stdDevCellCount: stdDev,
    flatMeanCellCount: flatMean,
    flatStdDevCellCount: flatStdDev,
    ratio: stdDev / Math.max(0.1, flatStdDev),
  };
}
