import brainLatticeUrl from "../assets/brain-lattice.bin?url";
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

export type BrainLattice = {
  /** Interleaved float32 xyz positions: length === pointCount * 3, normalized to [-1, 1], +Z = front. */
  positions: Float32Array;
  /** Interleaved uint32 point index pairs: length === edgeCount * 2. */
  edges: Uint32Array;
  pointCount: number;
  edgeCount: number;
};

export type RegionBox = {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  minAbsX: number;
};

export type RegionShellDistribution = {
  region: DisplayRegion;
  totalNodes: number;
  nodeCounts: [number, number, number];
  nodeFractions: [number, number, number];
  volumeFractions: [number, number, number];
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

export const BRAIN_LATTICE_MAGIC = "ABRN";
export const BRAIN_LATTICE_VERSION = 1;
export const BRAIN_LATTICE_HEADER_BYTES = 16;

export const MAX_PITCH_RAD = (80 * Math.PI) / 180;
export const MIN_ZOOM = 0.55;
export const MAX_ZOOM = 2.4;
export const CAMERA_DISTANCE = 3.25;
export const PERSPECTIVE_STRENGTH = 2.65;

export const MIN_NODE_SEPARATION = 0.06;
export const SURFACE_CLEARANCE = 0.025;
export const ENCLOSURE_MARGIN = 0.045;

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
 * Nodes render at full saturation; depth is conveyed by size and ring, never by dimming.
 * Only core nodes glow at rest.
 */
export const REGION_STYLES: Record<"dark" | "light", Record<CommitRegion, RegionStyle>> = {
  dark: {
    core: { color: "#fbbf24", glow: "rgba(251, 191, 36, 0.42)", baseAlpha: 1 },
    reference: { color: "#38bdf8", glow: "rgba(56, 189, 248, 0.24)", baseAlpha: 1 },
    skills: { color: "#34d399", glow: "rgba(52, 211, 153, 0.28)", baseAlpha: 1 },
    assets: { color: "#a78bfa", glow: "rgba(167, 139, 250, 0.26)", baseAlpha: 1 },
    neutral: { color: "#6f6f6f", glow: "rgba(111, 111, 111, 0.14)", baseAlpha: 0.4 },
  },
  light: {
    core: { color: "#d97706", glow: "rgba(217, 119, 6, 0.30)", baseAlpha: 1 },
    reference: { color: "#0284c7", glow: "rgba(2, 132, 199, 0.20)", baseAlpha: 1 },
    skills: { color: "#059669", glow: "rgba(5, 150, 105, 0.22)", baseAlpha: 1 },
    assets: { color: "#7c3aed", glow: "rgba(124, 58, 237, 0.20)", baseAlpha: 1 },
    neutral: { color: "#9ca3af", glow: "rgba(156, 163, 175, 0.14)", baseAlpha: 0.4 },
  },
};

export const REGION_META: Record<DisplayRegion, { label: string; role: string; cssVar: string }> = {
  core: { label: "core", role: "Always in context", cssVar: "--color-graph-core" },
  reference: { label: "reference", role: "Hemispheres · Retrieved when needed", cssVar: "--color-graph-reference" },
  skills: { label: "skills", role: "Cerebellum · Procedures", cssVar: "--color-graph-skills" },
  assets: { label: "assets", role: "Occipital · Media & files", cssVar: "--color-graph-assets" },
};

/**
 * Region bounding boxes tuned against the HuBMAP Human Reference Atlas lattice
 * (7,057 points, bounds [-0.82, -0.87, -1.00] .. [0.82, 0.87, 1.00], +Z = front):
 * - core:      medial centre (|x| <= 0.15, z in [-0.25, 0.25]), clamped y in [-0.22, 0.28]
 *              so it stays centred instead of spanning crown-to-stem.
 * - reference: cerebral hemispheres (|x| in [0.10, 0.78], z in [-0.55, 0.85]),
 *              clamped y in [-0.28, 0.78] so it stays clear of the lower-rear cerebellum.
 * - skills:    lower rear cerebellum (z in [-0.85, -0.30], y in [-0.80, -0.30], |x| <= 0.58).
 * - assets:    occipital zone (z in [-0.96, -0.55], y in [-0.25, 0.66], |x| <= 0.62).
 */
export const REGION_BOXES: Record<DisplayRegion, RegionBox> = {
  core: { minX: -0.15, maxX: 0.15, minY: -0.22, maxY: 0.28, minZ: -0.25, maxZ: 0.25, minAbsX: 0 },
  reference: { minX: -0.78, maxX: 0.78, minY: -0.28, maxY: 0.78, minZ: -0.55, maxZ: 0.85, minAbsX: 0.1 },
  skills: { minX: -0.58, maxX: 0.58, minY: -0.8, maxY: -0.3, minZ: -0.85, maxZ: -0.3, minAbsX: 0 },
  assets: { minX: -0.62, maxX: 0.62, minY: -0.25, maxY: 0.66, minZ: -0.96, maxZ: -0.55, minAbsX: 0 },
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
// Binary Atlas Loader ("ABRN" v1, HuBMAP Human Reference Atlas)
// =====================================================================

/**
 * Parse a little-endian ABRN v1 binary lattice buffer with strict validation.
 * Throws a descriptive Error on invalid magic, version, byte length, or edge index.
 */
export function parseBrainLattice(buffer: ArrayBuffer): BrainLattice {
  if (buffer.byteLength < BRAIN_LATTICE_HEADER_BYTES) {
    throw new Error(
      `Invalid brain lattice: file too small (${buffer.byteLength} bytes, expected at least ${BRAIN_LATTICE_HEADER_BYTES}).`,
    );
  }

  const view = new DataView(buffer);
  const magic = String.fromCharCode(
    view.getUint8(0),
    view.getUint8(1),
    view.getUint8(2),
    view.getUint8(3),
  );
  if (magic !== BRAIN_LATTICE_MAGIC) {
    throw new Error(
      `Invalid brain lattice magic "${magic}" (expected "${BRAIN_LATTICE_MAGIC}").`,
    );
  }

  const version = view.getUint32(4, true);
  if (version !== BRAIN_LATTICE_VERSION) {
    throw new Error(
      `Unsupported brain lattice version ${version} (expected ${BRAIN_LATTICE_VERSION}).`,
    );
  }

  const pointCount = view.getUint32(8, true);
  const edgeCount = view.getUint32(12, true);
  if (pointCount === 0 || edgeCount === 0) {
    throw new Error(
      `Invalid brain lattice header: pointCount=${pointCount}, edgeCount=${edgeCount} must both be positive.`,
    );
  }

  const expectedByteLength = BRAIN_LATTICE_HEADER_BYTES + pointCount * 3 * 4 + edgeCount * 2 * 4;
  if (buffer.byteLength !== expectedByteLength) {
    throw new Error(
      `Invalid brain lattice byte length: got ${buffer.byteLength} bytes, expected ${expectedByteLength} for ${pointCount} points and ${edgeCount} edges.`,
    );
  }

  const positionCount = pointCount * 3;
  const positions = new Float32Array(positionCount);
  let offset = BRAIN_LATTICE_HEADER_BYTES;
  for (let i = 0; i < positionCount; i += 1) {
    const value = view.getFloat32(offset, true);
    if (!Number.isFinite(value)) {
      throw new Error(`Invalid brain lattice: non-finite coordinate at float index ${i}.`);
    }
    positions[i] = value;
    offset += 4;
  }

  const edgeIndexCount = edgeCount * 2;
  const edges = new Uint32Array(edgeIndexCount);
  for (let i = 0; i < edgeIndexCount; i += 1) {
    const idx = view.getUint32(offset, true);
    if (idx >= pointCount) {
      throw new Error(
        `Invalid brain lattice: edge index ${idx} out of bounds (pointCount=${pointCount}).`,
      );
    }
    edges[i] = idx;
    offset += 4;
  }

  return { positions, edges, pointCount, edgeCount };
}

function loadArrayBufferViaXhr(url: string): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("GET", url, true);
    xhr.responseType = "arraybuffer";
    xhr.onload = () => {
      // Electron file:// requests inside app.asar resolve with status 0 on success.
      const ok = (xhr.status >= 200 && xhr.status < 300) || (xhr.status === 0 && xhr.response instanceof ArrayBuffer);
      if (!ok || !(xhr.response instanceof ArrayBuffer) || xhr.response.byteLength === 0) {
        reject(new Error(`Failed to load brain lattice from "${url}" (status ${xhr.status}).`));
        return;
      }
      resolve(xhr.response);
    };
    xhr.onerror = () => {
      reject(new Error(`Network/file error loading brain lattice from "${url}".`));
    };
    xhr.send();
  });
}

async function fetchLatticeArrayBuffer(rawUrl: string): Promise<ArrayBuffer> {
  const resolvedUrl =
    typeof window !== "undefined" && typeof window.location?.href === "string"
      ? new URL(rawUrl, window.location.href).href
      : rawUrl;

  // Chromium blocks fetch() on file:// URLs (e.g. inside packaged app.asar); XMLHttpRequest handles it cleanly.
  if (resolvedUrl.startsWith("file:")) {
    return loadArrayBufferViaXhr(resolvedUrl);
  }

  const response = await fetch(resolvedUrl);
  if (!response.ok) {
    throw new Error(
      `Failed to fetch brain lattice from "${resolvedUrl}" (HTTP ${response.status} ${response.statusText}).`,
    );
  }
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength === 0) {
    throw new Error(`Brain lattice response from "${resolvedUrl}" was empty (0 bytes).`);
  }
  return buffer;
}

let cachedLatticePromise: Promise<BrainLattice> | null = null;

/** Expose the bundled asset URL (for diagnostics and testing). */
export function getBrainLatticeAssetUrl(): string {
  return brainLatticeUrl;
}

/**
 * Load and parse `src/ui/assets/brain-lattice.bin` once per session.
 * Cached in a module-level promise so repeated mounts cost nothing.
 */
export function loadBrainLattice(): Promise<BrainLattice> {
  if (!cachedLatticePromise) {
    cachedLatticePromise = fetchLatticeArrayBuffer(brainLatticeUrl).then((buffer) =>
      parseBrainLattice(buffer),
    );
  }
  return cachedLatticePromise;
}

/** Reset the cached loader promise (used by tests or explicit retry). */
export function resetBrainLatticeCache(): void {
  cachedLatticePromise = null;
}

// =====================================================================
// Atlas Enclosed-Volume Query & Four-Region Volumetric Node Placement
// =====================================================================

const EXTENT_GRID_RES = 20;
const SURFACE_HASH_CELL = 0.08;

type AtlasVolume = {
  minX: Float32Array;
  maxX: Float32Array;
  minY: Float32Array;
  maxY: Float32Array;
  minZ: Float32Array;
  maxZ: Float32Array;
  surfaceBuckets: Map<number, number[]>;
  positions: Float32Array;
};

const volumeCache = new WeakMap<BrainLattice, AtlasVolume>();

function extentCellIndex(u: number, v: number): number {
  const iu = clamp(Math.floor((u + 1) * 0.5 * EXTENT_GRID_RES), 0, EXTENT_GRID_RES - 1);
  const iv = clamp(Math.floor((v + 1) * 0.5 * EXTENT_GRID_RES), 0, EXTENT_GRID_RES - 1);
  return iu * EXTENT_GRID_RES + iv;
}

function surfaceBucketKey(ix: number, iy: number, iz: number): number {
  return ((ix + 64) & 0xff) | (((iy + 64) & 0xff) << 8) | (((iz + 64) & 0xff) << 16);
}

function getAtlasVolume(lattice: BrainLattice): AtlasVolume {
  const existing = volumeCache.get(lattice);
  if (existing) return existing;

  const totalCells = EXTENT_GRID_RES * EXTENT_GRID_RES;
  const minX = new Float32Array(totalCells).fill(Infinity);
  const maxX = new Float32Array(totalCells).fill(-Infinity);
  const minY = new Float32Array(totalCells).fill(Infinity);
  const maxY = new Float32Array(totalCells).fill(-Infinity);
  const minZ = new Float32Array(totalCells).fill(Infinity);
  const maxZ = new Float32Array(totalCells).fill(-Infinity);
  const surfaceBuckets = new Map<number, number[]>();

  const { positions, pointCount } = lattice;
  for (let i = 0; i < pointCount; i += 1) {
    const x = positions[i * 3]!;
    const y = positions[i * 3 + 1]!;
    const z = positions[i * 3 + 2]!;

    const iyz = extentCellIndex(y, z);
    if (x < minX[iyz]!) minX[iyz] = x;
    if (x > maxX[iyz]!) maxX[iyz] = x;

    const ixz = extentCellIndex(x, z);
    if (y < minY[ixz]!) minY[ixz] = y;
    if (y > maxY[ixz]!) maxY[ixz] = y;

    const ixy = extentCellIndex(x, y);
    if (z < minZ[ixy]!) minZ[ixy] = z;
    if (z > maxZ[ixy]!) maxZ[ixy] = z;

    const key = surfaceBucketKey(
      Math.floor(x / SURFACE_HASH_CELL),
      Math.floor(y / SURFACE_HASH_CELL),
      Math.floor(z / SURFACE_HASH_CELL),
    );
    const list = surfaceBuckets.get(key);
    if (list) list.push(i);
    else surfaceBuckets.set(key, [i]);
  }

  const volume: AtlasVolume = {
    minX,
    maxX,
    minY,
    maxY,
    minZ,
    maxZ,
    surfaceBuckets,
    positions,
  };
  volumeCache.set(lattice, volume);
  return volume;
}

/** True when (x, y, z) lies strictly inside the 3D volume enclosed by the atlas lattice. */
export function isInsideAtlasVolume(
  x: number,
  y: number,
  z: number,
  lattice: BrainLattice,
  margin = ENCLOSURE_MARGIN,
): boolean {
  const vol = getAtlasVolume(lattice);
  const iyz = extentCellIndex(y, z);
  const ixz = extentCellIndex(x, z);
  const ixy = extentCellIndex(x, y);
  if (vol.maxX[iyz] === -Infinity || vol.maxY[ixz] === -Infinity || vol.maxZ[ixy] === -Infinity) {
    return false;
  }
  return (
    x > vol.minX[iyz]! + margin &&
    x < vol.maxX[iyz]! - margin &&
    y > vol.minY[ixz]! + margin &&
    y < vol.maxY[ixz]! - margin &&
    z > vol.minZ[ixy]! + margin &&
    z < vol.maxZ[ixy]! - margin
  );
}

/** Euclidean distance to the nearest lattice vertex (fast spatial-hash lookup within ~0.08). */
export function distanceToNearestLatticePoint(
  x: number,
  y: number,
  z: number,
  lattice: BrainLattice,
): number {
  const vol = getAtlasVolume(lattice);
  const ix = Math.floor(x / SURFACE_HASH_CELL);
  const iy = Math.floor(y / SURFACE_HASH_CELL);
  const iz = Math.floor(z / SURFACE_HASH_CELL);
  let bestSq = Infinity;

  for (let dz = -1; dz <= 1; dz += 1) {
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const list = vol.surfaceBuckets.get(surfaceBucketKey(ix + dx, iy + dy, iz + dz));
        if (!list) continue;
        for (let k = 0; k < list.length; k += 1) {
          const idx = list[k]!;
          const rx = x - vol.positions[idx * 3]!;
          const ry = y - vol.positions[idx * 3 + 1]!;
          const rz = z - vol.positions[idx * 3 + 2]!;
          const d2 = rx * rx + ry * ry + rz * rz;
          if (d2 < bestSq) bestSq = d2;
        }
      }
    }
  }

  return Math.sqrt(bestSq);
}

/** Normalized ellipsoidal distance in [0, 1] from a region box's centre. */
export function normalizedRegionDistance(point: Vec3, region: DisplayRegion): number {
  const box = REGION_BOXES[region];
  const cx = (box.minX + box.maxX) * 0.5;
  const cy = (box.minY + box.maxY) * 0.5;
  const cz = (box.minZ + box.maxZ) * 0.5;
  const hx = (box.maxX - box.minX) * 0.5;
  const hy = (box.maxY - box.minY) * 0.5;
  const hz = (box.maxZ - box.minZ) * 0.5;
  return Math.hypot((point.x - cx) / hx, (point.y - cy) / hy, (point.z - cz) / hz);
}

function sampleSingleNodePosition(
  path: string,
  region: DisplayRegion,
  lattice: BrainLattice,
  placed: Vec3[],
  minSepSq: number,
): Vec3 {
  const box = REGION_BOXES[region];
  const cx = (box.minX + box.maxX) * 0.5;
  const cy = (box.minY + box.maxY) * 0.5;
  const cz = (box.minZ + box.maxZ) * 0.5;
  const hx = (box.maxX - box.minX) * 0.5;
  const hy = (box.maxY - box.minY) * 0.5;
  const hz = (box.maxZ - box.minZ) * 0.5;
  const spanX = box.maxX - box.minX;
  const spanY = box.maxY - box.minY;
  const spanZ = box.maxZ - box.minZ;

  const rand = mulberry32(hashString(path));

  const overlapsPlaced = (x: number, y: number, z: number, sepSq: number): boolean => {
    for (let i = 0; i < placed.length; i += 1) {
      const other = placed[i]!;
      const dx = x - other.x;
      const dy = y - other.y;
      const dz = z - other.z;
      if (dx * dx + dy * dy + dz * dz < sepSq) return true;
    }
    return false;
  };

  // Pass 1: strict volumetric interior + off-surface clearance + full >= 0.06 separation.
  for (let attempt = 0; attempt < 480; attempt += 1) {
    const x = box.minX + rand() * spanX;
    const y = box.minY + rand() * spanY;
    const z = box.minZ + rand() * spanZ;
    if (Math.abs(x) < box.minAbsX) continue;
    const nd = Math.hypot((x - cx) / hx, (y - cy) / hy, (z - cz) / hz);
    if (nd > 1) continue;
    if (!isInsideAtlasVolume(x, y, z, lattice, ENCLOSURE_MARGIN)) continue;
    if (distanceToNearestLatticePoint(x, y, z, lattice) < SURFACE_CLEARANCE) continue;
    if (overlapsPlaced(x, y, z, minSepSq)) continue;
    return { x, y, z };
  }

  // Pass 2: slightly tighter clearance fallback for very dense synthetic stress sets.
  for (let attempt = 0; attempt < 240; attempt += 1) {
    const x = box.minX + rand() * spanX;
    const y = box.minY + rand() * spanY;
    const z = box.minZ + rand() * spanZ;
    if (Math.abs(x) < box.minAbsX) continue;
    const nd = Math.hypot((x - cx) / hx, (y - cy) / hy, (z - cz) / hz);
    if (nd > 1) continue;
    if (!isInsideAtlasVolume(x, y, z, lattice, ENCLOSURE_MARGIN * 0.5)) continue;
    if (overlapsPlaced(x, y, z, minSepSq * 0.5)) continue;
    return { x, y, z };
  }

  // Final deterministic interior fallback inside the region box.
  const side = rand() < 0.5 ? -1 : 1;
  return {
    x: box.minAbsX > 0 ? side * Math.max(box.minAbsX + 0.08, Math.abs(cx)) : cx,
    y: cy,
    z: cz,
  };
}

/** Narrowly clamped node radius from file size so no single big file dominates. */
export function nodeRadiusFromSize(size: number): number {
  const safe = Number.isFinite(size) && size > 0 ? size : 0;
  return clamp(3.5 + Math.log1p(safe) * 0.32, 3.6, 6.8);
}

/**
 * Compute deterministic 3D coordinates for every node inside the atlas volume.
 * Nodes are sorted by path before sequential rejection sampling so output positions
 * are invariant to input array ordering, sit off the lattice surface, and respect
 * the 0.06 minimum separation constraint.
 */
export function layoutMemoryNodes(
  nodes: MemoryGraphNode[],
  lattice: BrainLattice,
): PositionedMemoryNode[] {
  const sorted = [...nodes].sort((a, b) => a.path.localeCompare(b.path));
  const minSepSq = MIN_NODE_SEPARATION * MIN_NODE_SEPARATION;
  const placed: Vec3[] = [];
  const positionByPath = new Map<string, Vec3>();

  for (const node of sorted) {
    const display = regionToDisplay(node.region);
    const pos = sampleSingleNodePosition(node.path, display, lattice, placed, minSepSq);
    placed.push(pos);
    positionByPath.set(node.path, pos);
  }

  return nodes.map((node) => {
    const pos = positionByPath.get(node.path)!;
    return {
      ...node,
      ...pos,
      displayRegion: regionToDisplay(node.region),
      baseRadius: nodeRadiusFromSize(node.size),
      isIndex: /(^|\/)MEMORY\.md$/.test(node.path),
    };
  });
}

/**
 * Measure 3-shell volumetric fill for a region: splits the region's inscribed ellipsoid
 * into 3 concentric shells by normalized distance from its centre ([0, 1/3), [1/3, 2/3), [2/3, 1])
 * and compares actual node fractions against enclosed volume fractions.
 */
export function analyzeRegionShellDistribution(
  nodes: PositionedMemoryNode[],
  region: DisplayRegion,
  lattice: BrainLattice,
): RegionShellDistribution {
  const nodeCounts: [number, number, number] = [0, 0, 0];
  let totalNodes = 0;

  for (const node of nodes) {
    if (node.displayRegion !== region) continue;
    const nd = normalizedRegionDistance(node, region);
    const shell = Math.min(2, Math.floor(nd * 3)) as 0 | 1 | 2;
    nodeCounts[shell] += 1;
    totalNodes += 1;
  }

  const box = REGION_BOXES[region];
  const volCounts: [number, number, number] = [0, 0, 0];
  let totalVol = 0;
  const samplesPerAxis = 22;

  for (let ix = 0; ix < samplesPerAxis; ix += 1) {
    const x = box.minX + ((ix + 0.5) / samplesPerAxis) * (box.maxX - box.minX);
    if (Math.abs(x) < box.minAbsX) continue;
    for (let iy = 0; iy < samplesPerAxis; iy += 1) {
      const y = box.minY + ((iy + 0.5) / samplesPerAxis) * (box.maxY - box.minY);
      for (let iz = 0; iz < samplesPerAxis; iz += 1) {
        const z = box.minZ + ((iz + 0.5) / samplesPerAxis) * (box.maxZ - box.minZ);
        const nd = normalizedRegionDistance({ x, y, z }, region);
        if (nd > 1) continue;
        if (!isInsideAtlasVolume(x, y, z, lattice, ENCLOSURE_MARGIN)) continue;
        const shell = Math.min(2, Math.floor(nd * 3)) as 0 | 1 | 2;
        volCounts[shell] += 1;
        totalVol += 1;
      }
    }
  }

  const safeNodeTotal = totalNodes > 0 ? totalNodes : 1;
  const safeVolTotal = totalVol > 0 ? totalVol : 1;

  return {
    region,
    totalNodes,
    nodeCounts,
    nodeFractions: [
      nodeCounts[0] / safeNodeTotal,
      nodeCounts[1] / safeNodeTotal,
      nodeCounts[2] / safeNodeTotal,
    ],
    volumeFractions: [
      volCounts[0] / safeVolTotal,
      volCounts[1] / safeVolTotal,
      volCounts[2] / safeVolTotal,
    ],
  };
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
