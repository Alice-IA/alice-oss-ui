import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  BRAIN_LATTICE_HEADER_BYTES,
  DEFAULT_CAMERA,
  MAX_PITCH_RAD,
  MAX_ZOOM,
  MIN_NODE_SEPARATION,
  MIN_ZOOM,
  REGION_BOXES,
  REGION_ORDER,
  SURFACE_CLEARANCE,
  analyzeRegionShellDistribution,
  clampPitch,
  clampZoom,
  distanceToNearestLatticePoint,
  isInsideAtlasVolume,
  layoutMemoryNodes,
  loadBrainLattice,
  nodeRadiusFromSize,
  parseBrainLattice,
  projectPoint,
  regionToDisplay,
  resetBrainLatticeCache,
  summarizeRegions,
  type BrainLattice,
  type DisplayRegion,
} from "../../src/ui/lib/memory-graph";
import type { MemoryGraphNode } from "../../src/ui/types";

const ASSET_PATH = resolve(process.cwd(), "src/ui/assets/brain-lattice.bin");

function loadAtlasBuffer(): ArrayBuffer {
  const bytes = readFileSync(ASSET_PATH);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

let cachedAtlas: BrainLattice | null = null;
function getAtlas(): BrainLattice {
  if (!cachedAtlas) {
    cachedAtlas = parseBrainLattice(loadAtlasBuffer());
  }
  return cachedAtlas;
}

describe("HuBMAP brain lattice binary parser", () => {
  it("parses brain-lattice.bin with verified magic, version, counts, byte length, and bounds", () => {
    const buffer = loadAtlasBuffer();
    expect(buffer.byteLength).toBe(187_996);

    const lattice = parseBrainLattice(buffer);
    expect(lattice.pointCount).toBe(7057);
    expect(lattice.edgeCount).toBe(12_912);
    expect(lattice.positions.length).toBe(7057 * 3);
    expect(lattice.edges.length).toBe(12_912 * 2);
    expect(
      BRAIN_LATTICE_HEADER_BYTES + lattice.pointCount * 12 + lattice.edgeCount * 8,
    ).toBe(buffer.byteLength);

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (let i = 0; i < lattice.pointCount; i += 1) {
      const x = lattice.positions[i * 3]!;
      const y = lattice.positions[i * 3 + 1]!;
      const z = lattice.positions[i * 3 + 2]!;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }

    expect(minX).toBeCloseTo(-0.82, 1);
    expect(maxX).toBeCloseTo(0.82, 1);
    expect(minY).toBeCloseTo(-0.87, 1);
    expect(maxY).toBeCloseTo(0.87, 1);
    expect(minZ).toBeCloseTo(-1.0, 1);
    expect(maxZ).toBeCloseTo(1.0, 1);

    for (let i = 0; i < lattice.edges.length; i += 1) {
      expect(lattice.edges[i]!).toBeLessThan(lattice.pointCount);
    }
  });

  it("rejects wrong magic and unsupported version loudly", () => {
    const valid = loadAtlasBuffer();

    const badMagic = valid.slice(0);
    new Uint8Array(badMagic, 0, 4).set([0x58, 0x58, 0x58, 0x58]); // "XXXX"
    expect(() => parseBrainLattice(badMagic)).toThrow(/magic/i);

    const badVersion = valid.slice(0);
    new DataView(badVersion).setUint32(4, 2, true);
    expect(() => parseBrainLattice(badVersion)).toThrow(/version/i);
  });

  it("rejects truncated buffers, zero counts, non-finite coordinates, and out-of-range edges", () => {
    const valid = loadAtlasBuffer();

    const truncated = valid.slice(0, valid.byteLength - 8);
    expect(() => parseBrainLattice(truncated)).toThrow(/byte length/i);

    const tooSmall = new ArrayBuffer(8);
    expect(() => parseBrainLattice(tooSmall)).toThrow(/too small/i);

    const zeroPoints = new ArrayBuffer(BRAIN_LATTICE_HEADER_BYTES);
    new Uint8Array(zeroPoints, 0, 4).set([0x41, 0x42, 0x52, 0x4e]); // "ABRN"
    const zv = new DataView(zeroPoints);
    zv.setUint32(4, 1, true);
    zv.setUint32(8, 0, true);
    zv.setUint32(12, 1, true);
    expect(() => parseBrainLattice(zeroPoints)).toThrow(/must both be positive/i);

    const nanCoord = valid.slice(0);
    new DataView(nanCoord).setFloat32(BRAIN_LATTICE_HEADER_BYTES, Number.NaN, true);
    expect(() => parseBrainLattice(nanCoord)).toThrow(/non-finite/i);

    const badEdge = valid.slice(0);
    const edgeOffset = BRAIN_LATTICE_HEADER_BYTES + 7057 * 12;
    new DataView(badEdge).setUint32(edgeOffset, 99_999, true);
    expect(() => parseBrainLattice(badEdge)).toThrow(/out of bounds/i);
  });

  it("verifies every tuned region box contains dense real atlas lattice points", () => {
    const atlas = getAtlas();
    const counts: Record<DisplayRegion, number> = {
      core: 0,
      reference: 0,
      skills: 0,
      assets: 0,
    };

    for (let i = 0; i < atlas.pointCount; i += 1) {
      const x = atlas.positions[i * 3]!;
      const y = atlas.positions[i * 3 + 1]!;
      const z = atlas.positions[i * 3 + 2]!;
      for (const region of REGION_ORDER) {
        const box = REGION_BOXES[region];
        if (
          x >= box.minX &&
          x <= box.maxX &&
          Math.abs(x) >= box.minAbsX &&
          y >= box.minY &&
          y <= box.maxY &&
          z >= box.minZ &&
          z <= box.maxZ
        ) {
          counts[region] += 1;
        }
      }
    }

    expect(counts.core).toBeGreaterThan(100);
    expect(counts.reference).toBeGreaterThan(2000);
    expect(counts.skills).toBeGreaterThan(400);
    expect(counts.assets).toBeGreaterThan(500);
  });

  it("caches loadBrainLattice() in a single module-level promise across repeated calls", async () => {
    resetBrainLatticeCache();
    const buffer = loadAtlasBuffer();
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      statusText: "OK",
      arrayBuffer: async () => buffer,
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      const p1 = loadBrainLattice();
      const p2 = loadBrainLattice();
      expect(p2).toBe(p1);
      const [first, second] = await Promise.all([p1, p2]);
      expect(second).toBe(first);
      expect(first.pointCount).toBe(7057);
      expect(first.edgeCount).toBe(12_912);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
      resetBrainLatticeCache();
    }
  });
});

describe("memory-graph volumetric node placement", () => {
  it("produces deterministic, order-invariant positions inside the enclosed volume and off the surface", () => {
    const atlas = getAtlas();
    const entries: Array<[string, DisplayRegion]> = [
      ["MEMORY.md", "core"],
      ["persona.md", "core"],
      ["conduct.md", "core"],
      ["human.md", "core"],
      ["reference/architecture.md", "reference"],
      ["reference/decisions.md", "reference"],
      ["reference/api.md", "reference"],
      ["reference/notes.md", "reference"],
      ["skills/pdf/SKILL.md", "skills"],
      ["skills/writer/SKILL.md", "skills"],
      ["skills/browser/SKILL.md", "skills"],
      ["profile.png", "assets"],
      ["reference/assets/diagram.png", "assets"],
    ];

    const nodes: MemoryGraphNode[] = entries.map(([path, region]) => ({
      path,
      label: path,
      region,
      size: 1024,
      isSystem: region === "core",
      linkCount: 1,
    }));

    const first = layoutMemoryNodes(nodes, atlas);
    const second = layoutMemoryNodes(nodes, atlas);
    expect(second).toEqual(first);

    // Reversing input order must yield identical coordinates for every path.
    const reversed = layoutMemoryNodes([...nodes].reverse(), atlas);
    for (const node of first) {
      const match = reversed.find((n) => n.path === node.path);
      expect(match).toBeDefined();
      expect({ x: match!.x, y: match!.y, z: match!.z }).toEqual({
        x: node.x,
        y: node.y,
        z: node.z,
      });
    }

    // Every node sits inside its tuned region box, inside the enclosed atlas volume, and off the surface.
    for (const node of first) {
      const box = REGION_BOXES[node.displayRegion];
      expect(node.x).toBeGreaterThanOrEqual(box.minX);
      expect(node.x).toBeLessThanOrEqual(box.maxX);
      expect(Math.abs(node.x)).toBeGreaterThanOrEqual(box.minAbsX);
      expect(node.y).toBeGreaterThanOrEqual(box.minY);
      expect(node.y).toBeLessThanOrEqual(box.maxY);
      expect(node.z).toBeGreaterThanOrEqual(box.minZ);
      expect(node.z).toBeLessThanOrEqual(box.maxZ);

      expect(isInsideAtlasVolume(node.x, node.y, node.z, atlas)).toBe(true);
      expect(distanceToNearestLatticePoint(node.x, node.y, node.z, atlas)).toBeGreaterThanOrEqual(
        SURFACE_CLEARANCE,
      );
    }

    // No two nodes overlap by less than 0.06.
    for (let i = 0; i < first.length; i += 1) {
      for (let j = i + 1; j < first.length; j += 1) {
        const a = first[i]!;
        const b = first[j]!;
        const dist = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
        expect(dist).toBeGreaterThanOrEqual(MIN_NODE_SEPARATION - 1e-9);
      }
    }
  });

  it("fills each region's 3 concentric shells proportionally to enclosed volume", () => {
    const atlas = getAtlas();

    for (const region of REGION_ORDER) {
      const count = region === "core" ? 45 : 160;
      const synthetic: MemoryGraphNode[] = Array.from({ length: count }, (_, idx) => ({
        path: `${region}/synthetic-node-${String(idx).padStart(3, "0")}.md`,
        label: `node-${idx}`,
        region,
        size: 512,
        isSystem: region === "core",
        linkCount: 0,
      }));

      const positioned = layoutMemoryNodes(synthetic, atlas);
      const dist = analyzeRegionShellDistribution(positioned, region, atlas);

      expect(dist.totalNodes).toBe(count);
      // True 3D volumetric fill grows monotonically across inner -> middle -> outer shells.
      expect(dist.nodeCounts[0]).toBeLessThan(dist.nodeCounts[1]);
      expect(dist.nodeCounts[1]).toBeLessThan(dist.nodeCounts[2]);

      // Node fraction in every shell tracks enclosed shell volume fraction closely.
      for (let s = 0; s < 3; s += 1) {
        expect(Math.abs(dist.nodeFractions[s]! - dist.volumeFractions[s]!)).toBeLessThan(0.08);
      }
    }
  });
});

describe("memory-graph summaries, clamps, and projection", () => {
  it("summarizes all four regions including empty state counts", () => {
    expect(regionToDisplay("core")).toBe("core");
    expect(regionToDisplay("skills")).toBe("skills");
    expect(regionToDisplay("assets")).toBe("assets");
    expect(regionToDisplay("reference")).toBe("reference");
    expect(regionToDisplay("projects")).toBe("reference");

    const emptySummary = summarizeRegions({ nodes: [], edges: [] });
    expect(emptySummary.map((r) => [r.region, r.fileCount, r.linkCount])).toEqual([
      ["core", 0, 0],
      ["reference", 0, 0],
      ["skills", 0, 0],
      ["assets", 0, 0],
    ]);
  });

  it("clamps pitch to ±80 deg, zoom to bounds, and node radius to a narrow range", () => {
    expect(clampPitch(Math.PI)).toBeCloseTo(MAX_PITCH_RAD, 6);
    expect(clampPitch(-Math.PI)).toBeCloseTo(-MAX_PITCH_RAD, 6);
    expect(clampZoom(0.01)).toBe(MIN_ZOOM);
    expect(clampZoom(10)).toBe(MAX_ZOOM);

    const tiny = nodeRadiusFromSize(10);
    const huge = nodeRadiusFromSize(10_000_000);
    expect(tiny).toBeGreaterThanOrEqual(3.5);
    expect(huge).toBeLessThanOrEqual(6.8);
    expect(huge - tiny).toBeLessThan(3.5);
  });

  it("keeps the core central across rotation angles", () => {
    const center = { x: 0, y: 0, z: 0 };
    const p1 = projectPoint(center, { ...DEFAULT_CAMERA, rotY: 0 }, 800, 600);
    const p2 = projectPoint(center, { ...DEFAULT_CAMERA, rotY: 1.8, rotX: -0.6 }, 800, 600);
    expect(p1.sx).toBeCloseTo(400, 4);
    expect(p1.sy).toBeCloseTo(300, 4);
    expect(p2.sx).toBeCloseTo(400, 4);
    expect(p2.sy).toBeCloseTo(300, 4);
  });
});
