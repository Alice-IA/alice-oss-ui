import { describe, expect, it } from "vitest";
import {
  DEFAULT_CAMERA,
  MAX_PITCH_RAD,
  MAX_ZOOM,
  MIN_ZOOM,
  analyzeCorticalSurfaceDensity,
  analyzeSideSilhouette,
  brainSdf,
  clampPitch,
  clampZoom,
  foldedBrainSdf,
  generateBrainMesh,
  generateFoldedBrainMesh,
  getBrainMesh,
  getFoldedBrainMesh,
  layoutMemoryNodes,
  nodeRadiusFromSize,
  positionForNode,
  projectPoint,
  regionToDisplay,
  summarizeRegions,
} from "../../src/ui/lib/memory-graph";
import type { MemoryGraphNode } from "../../src/ui/types";

describe("Stage 1 folded brain mesh (silhouette, folds, sampling, determinism)", () => {
  it("keeps surface points within epsilon of f'=0, interior depth in [-0.25, -0.05], and counts within budget", () => {
    const mesh = getFoldedBrainMesh();
    expect(mesh.surfaceCount).toBeGreaterThanOrEqual(5000);
    expect(mesh.surfaceCount).toBeLessThanOrEqual(7000);
    expect(mesh.interiorCount).toBeGreaterThanOrEqual(800);
    expect(mesh.interiorCount).toBeLessThanOrEqual(1500);
    expect(mesh.edges.length).toBeGreaterThan(8000);
    expect(mesh.edges.length).toBeLessThanOrEqual(20000);

    let maxSurfaceAbs = 0;
    for (let i = 0; i < mesh.surfaceCount; i += 1) {
      const p = mesh.points[i]!;
      const d = Math.abs(foldedBrainSdf(p.x, p.y, p.z));
      if (d > maxSurfaceAbs) maxSurfaceAbs = d;
    }
    expect(maxSurfaceAbs).toBeLessThan(0.015);

    for (let i = mesh.surfaceCount; i < mesh.points.length; i += 1) {
      const p = mesh.points[i]!;
      const d = foldedBrainSdf(p.x, p.y, p.z);
      expect(d).toBeLessThanOrEqual(-0.05);
      expect(d).toBeGreaterThanOrEqual(-0.25);
    }
  });

  it("reproduces the exact same point set and edges across two runs", () => {
    const a = generateFoldedBrainMesh(56, 0.055);
    const b = generateFoldedBrainMesh(56, 0.055);
    expect(b.points).toEqual(a.points);
    expect(b.edges).toEqual(a.edges);
    expect(getFoldedBrainMesh()).toBe(getFoldedBrainMesh());
  });

  it("passes side-view silhouette proportions and anatomical fold metrics", () => {
    const silhouette = analyzeSideSilhouette(220);
    expect(silhouette.aspectRatio).toBeGreaterThanOrEqual(1.4);
    expect(silhouette.aspectRatio).toBeLessThanOrEqual(1.8);
    expect(silhouette.cerebellumCentroidY).toBeLessThan(silhouette.cerebrumCentroidY);
    expect(silhouette.cerebellumCentroidZ).toBeLessThan(silhouette.cerebrumCentroidZ);
    expect(silhouette.stemBottomY).toBeLessThan(silhouette.cerebellumBottomY);
    expect(silhouette.curvatureInflections).toBeGreaterThanOrEqual(12);

    const density = analyzeCorticalSurfaceDensity(getFoldedBrainMesh());
    expect(density.stdDevCellCount).toBeGreaterThan(density.flatStdDevCellCount * 1.5);
  });
});

describe("SDF brain mesh", () => {
  it("produces 1800-3500 points strictly near the zero level set surface", () => {
    const mesh = getBrainMesh();
    expect(mesh.points.length).toBeGreaterThanOrEqual(1800);
    expect(mesh.points.length).toBeLessThanOrEqual(3500);
    expect(mesh.edges.length).toBeGreaterThan(1800);
    expect(mesh.pointsX.length).toBe(mesh.points.length);
    expect(mesh.edgeA.length).toBe(mesh.edges.length);

    let maxAbsSdf = 0;
    let hasStemPoints = false;
    let hasCerebellumPoints = false;
    for (const p of mesh.points) {
      const dist = Math.abs(brainSdf(p.x, p.y, p.z));
      if (dist > maxAbsSdf) maxAbsSdf = dist;
      if (p.y < -0.75) hasStemPoints = true;
      if (p.y < -0.4 && p.z < -0.6) hasCerebellumPoints = true;
    }
    expect(maxAbsSdf).toBeLessThan(0.015);
    expect(hasStemPoints).toBe(true);
    expect(hasCerebellumPoints).toBe(true);

    // Top midline fissure should indent inward relative to hemisphere crown peaks.
    expect(brainSdf(0, 0.5, 0)).toBeGreaterThan(brainSdf(0.32, 0.5, 0));
  });

  it("deterministically reproduces the exact same point set and edges across two calls", () => {
    const first = generateBrainMesh(44, 0.085);
    const second = generateBrainMesh(44, 0.085);
    expect(second.points).toEqual(first.points);
    expect(second.edges).toEqual(first.edges);
    expect(getBrainMesh()).toBe(getBrainMesh());
  });
});

describe("memory-graph four-region deterministic layout", () => {
  it("returns identical 3D positions for the same path across two calls", () => {
    const paths: Array<[string, string]> = [
      ["MEMORY.md", "core"],
      ["persona.md", "core"],
      ["reference/architecture.md", "reference"],
      ["reference/decisions.md", "reference"],
      ["skills/pdf/SKILL.md", "skills"],
      ["profile.png", "assets"],
    ];

    for (const [path, region] of paths) {
      const a = positionForNode(path, region);
      const b = positionForNode(path, region);
      expect(a).toEqual(b);
    }

    const nodes: MemoryGraphNode[] = paths.map(([path, region]) => ({
      path,
      label: path,
      region,
      size: 512,
      isSystem: region === "core",
      linkCount: 1,
    }));

    const first = layoutMemoryNodes(nodes);
    const reversed = layoutMemoryNodes([...nodes].reverse());
    for (const node of first) {
      const match = reversed.find((n) => n.path === node.path);
      expect(match).toBeDefined();
      expect({ x: match!.x, y: match!.y, z: match!.z }).toEqual({
        x: node.x,
        y: node.y,
        z: node.z,
      });
    }
  });

  it("places every region node strictly inside the brain envelope in its anatomical zone", () => {
    const corePos = positionForNode("persona.md", "core");
    expect(brainSdf(corePos.x, corePos.y, corePos.z)).toBeLessThan(0);
    expect(Math.hypot(corePos.x, corePos.y + 0.02, corePos.z - 0.04)).toBeLessThanOrEqual(0.2);

    const skillPos = positionForNode("skills/writer/SKILL.md", "skills");
    expect(brainSdf(skillPos.x, skillPos.y, skillPos.z)).toBeLessThan(0);
    // Cerebellum sits low (negative Y) and rear (negative Z).
    expect(skillPos.y).toBeLessThan(-0.25);
    expect(skillPos.z).toBeLessThan(-0.35);

    const assetPos = positionForNode("profile.png", "assets");
    expect(brainSdf(assetPos.x, assetPos.y, assetPos.z)).toBeLessThan(0);
    // Occipital rear behind hemispheres.
    expect(assetPos.z).toBeLessThan(-0.35);

    const refPos = positionForNode("reference/overview.md", "reference");
    expect(brainSdf(refPos.x, refPos.y, refPos.z)).toBeLessThan(0);
    // Outside the central core volume.
    expect(Math.hypot(refPos.x, refPos.y + 0.02, refPos.z - 0.04)).toBeGreaterThan(0.22);
  });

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
