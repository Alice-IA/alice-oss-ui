import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { resolveEffectiveDark, systemPrefersDark } from "../lib/appearance";
import {
  CAMERA_DISTANCE,
  DEFAULT_CAMERA,
  PERSPECTIVE_STRENGTH,
  REGION_META,
  REGION_STYLES,
  buildAdjacencyMap,
  clamp,
  clampPitch,
  clampZoom,
  getBrainLatticeAssetUrl,
  layoutMemoryNodes,
  loadBrainLattice,
  projectPoint,
  resetBrainLatticeCache,
  summarizeRegions,
  type BrainLattice,
  type DisplayRegion,
  type GraphCamera,
  type PositionedMemoryNode,
  type ProjectedPoint,
} from "../lib/memory-graph";
import { useAppStore } from "../store";
import type { MemoryGraph as MemoryGraphData } from "../types";

type ProjectedNode = {
  node: PositionedMemoryNode;
  projected: ProjectedPoint;
  radius: number;
};

type ViewPreset = "front" | "side" | "rear";

type LatticeLoadState =
  | { status: "loading" }
  | { status: "ready"; lattice: BrainLattice }
  | { status: "error"; message: string };

const VIEW_PRESETS: Record<ViewPreset, { label: string; rotX: number; rotY: number }> = {
  front: { label: "Front", rotX: 0.06, rotY: 0 },
  side: { label: "Side", rotX: 0.04, rotY: Math.PI / 2 },
  rear: { label: "Rear", rotX: 0.08, rotY: Math.PI },
};

const TWO_PI = Math.PI * 2;
const IDLE_DRIFT_RAD_PER_SEC = 0.05;
const DRAG_SENSITIVITY = 0.0072;
const CLICK_DRAG_THRESHOLD_PX = 5;
const FRAME_BUDGET_MS = 16;

function useIsDarkTheme(): boolean {
  const theme = useAppStore((state) => state.appearancePreferences.theme);
  const [sysDark, setSysDark] = useState(() => systemPrefersDark());

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => setSysDark(media.matches);
    onChange();
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  return resolveEffectiveDark(theme, sysDark);
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  });

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setReduced(media.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  return reduced;
}

function hitTestProjected(
  projectedNodes: ProjectedNode[],
  x: number,
  y: number,
): PositionedMemoryNode | null {
  let best: ProjectedNode | null = null;
  let bestScore = Infinity;

  for (const item of projectedNodes) {
    const dx = x - item.projected.sx;
    const dy = y - item.projected.sy;
    const dist = Math.hypot(dx, dy);
    const hitRadius = Math.max(12, item.radius + 6);
    if (dist <= hitRadius) {
      const score = dist - item.projected.z * 3;
      if (score < bestScore) {
        bestScore = score;
        best = item;
      }
    }
  }
  return best?.node ?? null;
}

function hexToRgba(hex: string, alpha: number): string {
  const match = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return `rgba(251, 191, 36, ${alpha})`;
  const n = Number.parseInt(match[1]!, 16);
  const r = (n >> 16) & 0xff;
  const g = (n >> 8) & 0xff;
  const b = n & 0xff;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function MemoryGraph({
  graph,
  onSelectNode,
}: {
  graph: MemoryGraphData;
  onSelectNode: (path: string) => void;
}) {
  const isDark = useIsDarkTheme();
  const reducedMotion = usePrefersReducedMotion();
  const fallbackPalette = REGION_STYLES[isDark ? "dark" : "light"];

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [latticeState, setLatticeState] = useState<LatticeLoadState>({ status: "loading" });
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    loadBrainLattice()
      .then((lattice) => {
        if (!cancelled) {
          setLatticeState({ status: "ready", lattice });
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          const message = error instanceof Error ? error.message : String(error);
          setLatticeState({ status: "error", message });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [reloadNonce]);

  const lattice = latticeState.status === "ready" ? latticeState.lattice : null;

  const positionedNodes = useMemo(
    () => (lattice ? layoutMemoryNodes(graph.nodes, lattice) : []),
    [graph.nodes, lattice],
  );
  const adjacency = useMemo(() => buildAdjacencyMap(graph), [graph]);
  const regionSummaries = useMemo(() => summarizeRegions(graph), [graph]);

  // Pre-allocated scratch buffers for zero-allocation lattice projection each frame.
  const scratchRef = useRef<{
    projX: Float32Array;
    projY: Float32Array;
    projZ: Float32Array;
    bucket: Uint8Array;
  } | null>(null);

  const cameraRef = useRef<GraphCamera>({ ...DEFAULT_CAMERA });
  const sizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });
  const projectedRef = useRef<ProjectedNode[]>([]);
  const hoveredPathRef = useRef<string | null>(null);
  const draggingRef = useRef(false);
  const frameEmaMsRef = useRef(0);
  const dragMaxMsRef = useRef(0);
  const latticeStrideRef = useRef<1 | 2>(1);
  const pointerDownRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    moved: boolean;
  } | null>(null);

  const [hoveredNode, setHoveredNode] = useState<PositionedMemoryNode | null>(null);
  const [dragging, setDragging] = useState(false);

  const scheduleDrawRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (!lattice) return;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const { pointCount, edgeCount, positions, edges } = lattice;
    if (!scratchRef.current || scratchRef.current.projX.length !== pointCount) {
      scratchRef.current = {
        projX: new Float32Array(pointCount),
        projY: new Float32Array(pointCount),
        projZ: new Float32Array(pointCount),
        bucket: new Uint8Array(pointCount),
      };
    }

    canvas.dataset.latticePoints = String(pointCount);
    canvas.dataset.latticeEdges = String(edgeCount);
    canvas.dataset.assetUrl = getBrainLatticeAssetUrl();

    let rafId: number | null = null;
    let lastTimestamp = 0;
    let disposed = false;

    const readThemeColors = () => {
      const style = window.getComputedStyle(container);
      const bg = style.backgroundColor;
      const surface =
        bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent"
          ? bg
          : isDark
            ? "#141414"
            : "#ffffff";

      const token = (region: DisplayRegion): string => {
        const value = style.getPropertyValue(REGION_META[region].cssVar).trim();
        return value || fallbackPalette[region].color;
      };

      const core = token("core");
      return {
        surface,
        colors: {
          core,
          reference: token("reference"),
          skills: token("skills"),
          assets: token("assets"),
        } as Record<DisplayRegion, string>,
        coreGlowInner: hexToRgba(core, isDark ? 0.48 : 0.32),
        coreGlowMid: hexToRgba(core, isDark ? 0.16 : 0.1),
      };
    };

    let resolvedTheme = readThemeColors();

    const draw = () => {
      const { width, height } = sizeRef.current;
      if (width <= 0 || height <= 0) return;

      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const tStart = performance.now();

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const pixelW = Math.max(1, Math.round(width * dpr));
      const pixelH = Math.max(1, Math.round(height * dpr));
      if (canvas.width !== pixelW || canvas.height !== pixelH) {
        canvas.width = pixelW;
        canvas.height = pixelH;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
      ctx.fillStyle = resolvedTheme.surface;
      ctx.fillRect(0, 0, width, height);

      const camera = cameraRef.current;
      const rotY = camera.rotY;
      const rotX = clampPitch(camera.rotX);
      const zoom = clampZoom(camera.zoom);

      const cosY = Math.cos(rotY);
      const sinY = Math.sin(rotY);
      const cosX = Math.cos(rotX);
      const sinX = Math.sin(rotX);

      const halfW = width * 0.5;
      const halfH = height * 0.5;
      const fitScale = Math.min(width, height) * 0.44 * zoom;

      const hoveredPath = hoveredPathRef.current;
      const hoveredNeighbors = hoveredPath ? (adjacency.get(hoveredPath) ?? null) : null;

      // 1. Project atlas lattice points into scratch buffers, splitting into 3 depth buckets on rotated z.
      const { projX, projY, projZ, bucket } = scratchRef.current!;
      const stride = draggingRef.current ? latticeStrideRef.current : 1;
      let activePointCount = 0;

      for (let i = 0; i < pointCount; i += 1) {
        if (stride === 2 && (i & 1) === 1) {
          bucket[i] = 255;
          continue;
        }
        activePointCount += 1;
        const p3 = i * 3;
        const px = positions[p3]!;
        const py = positions[p3 + 1]!;
        const pz = positions[p3 + 2]!;

        const x1 = px * cosY + pz * sinY;
        const z1 = -px * sinY + pz * cosY;
        const y2 = py * cosX - z1 * sinX;
        const z2 = py * sinX + z1 * cosX;

        const depth = CAMERA_DISTANCE - z2;
        const scale = (PERSPECTIVE_STRENGTH / (depth > 0.6 ? depth : 0.6)) * fitScale;
        projX[i] = halfW + x1 * scale;
        projY[i] = halfH - y2 * scale;
        projZ[i] = z2;
        bucket[i] = z2 < -0.25 ? 0 : z2 < 0.25 ? 1 : 2;
      }

      // 2. Render atlas lattice: neutral grey-blue / warm-white ONLY (never region colours).
      //    Split into 3 rotated-z depth buckets for smooth depth cueing, with additive glow in dark theme.
      const latticeDim = hoveredPath ? 0.45 : 1;
      if (isDark) {
        ctx.globalCompositeOperation = "lighter";
      }

      const edgePaths = [new Path2D(), new Path2D(), new Path2D()];
      let activeEdgeCount = 0;
      for (let i = 0; i < edgeCount; i += 1) {
        const a = edges[i * 2]!;
        const b = edges[i * 2 + 1]!;
        const ba = bucket[a]!;
        const bb = bucket[b]!;
        if (ba === 255 || bb === 255) continue;
        activeEdgeCount += 1;
        const bIdx = ba < bb ? ba : bb;
        const path = edgePaths[bIdx]!;
        path.moveTo(projX[a]!, projY[a]!);
        path.lineTo(projX[b]!, projY[b]!);
      }

      const edgeAlphas = isDark ? [0.04, 0.085, 0.145] : [0.06, 0.11, 0.17];
      ctx.strokeStyle = isDark ? "#9fb3c8" : "#64748b";
      ctx.lineWidth = 0.6;
      for (let b = 0; b < 3; b += 1) {
        ctx.globalAlpha = edgeAlphas[b]! * latticeDim;
        ctx.stroke(edgePaths[b]!);
      }

      const pointPaths = [new Path2D(), new Path2D(), new Path2D()];
      const dotR = clamp(0.86 * Math.sqrt(zoom), 0.72, 1.15);
      for (let i = 0; i < pointCount; i += 1) {
        const b = bucket[i]!;
        if (b === 255) continue;
        const sx = projX[i]!;
        const sy = projY[i]!;
        const path = pointPaths[b]!;
        path.moveTo(sx + dotR, sy);
        path.arc(sx, sy, dotR, 0, TWO_PI);
      }

      const pointAlphas = isDark ? [0.12, 0.25, 0.44] : [0.16, 0.28, 0.44];
      ctx.fillStyle = isDark ? "#e2e8f0" : "#475569";
      for (let b = 0; b < 3; b += 1) {
        ctx.globalAlpha = pointAlphas[b]! * latticeDim;
        ctx.fill(pointPaths[b]!);
      }

      // Restore normal compositing before drawing memory nodes so region colours stay crisp and true.
      ctx.globalCompositeOperation = "source-over";

      // 3. Project all real memory nodes (never dropped even under tight frame budgets).
      const projectedByPath = new Map<string, ProjectedNode>();
      const projectedList: ProjectedNode[] = [];
      const zoomRadiusFactor = clamp(Math.sqrt(zoom), 0.82, 1.35);

      for (const node of positionedNodes) {
        const projected = projectPoint(node, camera, width, height);
        // Depth is conveyed clearly via perspective radius scaling (front nodes larger, rear smaller).
        const radius = node.baseRadius * (0.58 + 0.58 * projected.depthFactor) * zoomRadiusFactor;
        const entry: ProjectedNode = { node, projected, radius };
        projectedList.push(entry);
        projectedByPath.set(node.path, entry);
      }

      projectedList.sort((a, b) => a.projected.z - b.projected.z);
      projectedRef.current = projectedList;

      // 4. Draw real wikilink edges (1px, subtle, brightening on hover).
      for (const edge of graph.edges) {
        const src = projectedByPath.get(edge.source);
        const tgt = projectedByPath.get(edge.target);
        if (!src || !tgt) continue;

        const touchesHovered =
          hoveredPath !== null && (edge.source === hoveredPath || edge.target === hoveredPath);
        const avgDepth = (src.projected.depthFactor + tgt.projected.depthFactor) * 0.5;

        ctx.strokeStyle = touchesHovered
          ? resolvedTheme.colors[src.node.displayRegion]
          : isDark
            ? "#cbd5e1"
            : "#475569";
        ctx.lineWidth = touchesHovered ? 1.35 : 1;
        if (hoveredPath === null) {
          ctx.globalAlpha = (isDark ? 0.28 : 0.3) * (0.45 + 0.55 * avgDepth);
        } else if (touchesHovered) {
          ctx.globalAlpha = 0.88;
        } else {
          ctx.globalAlpha = 0.06;
        }
        ctx.beginPath();
        ctx.moveTo(src.projected.sx, src.projected.sy);
        ctx.lineTo(tgt.projected.sx, tgt.projected.sy);
        ctx.stroke();
      }

      // 5. Draw real memory nodes — full-saturation region colours, depth conveyed by size & ring,
      //    never by dimming the colour. Only core nodes glow at rest.
      for (const item of projectedList) {
        const { node, projected, radius } = item;
        const color = resolvedTheme.colors[node.displayRegion];
        const isHovered = hoveredPath === node.path;
        const isNeighbor = hoveredNeighbors !== null && hoveredNeighbors.has(node.path);
        const dimmed = hoveredPath !== null && !isHovered && !isNeighbor;

        // Soft radial outer glow for lit core nodes (always in context) ONLY — never glow everything.
        if (node.displayRegion === "core" && !dimmed) {
          const glowR = radius * (isHovered ? 3.4 : 2.9);
          const grad = ctx.createRadialGradient(
            projected.sx,
            projected.sy,
            radius * 0.4,
            projected.sx,
            projected.sy,
            glowR,
          );
          grad.addColorStop(0, resolvedTheme.coreGlowInner);
          grad.addColorStop(0.55, resolvedTheme.coreGlowMid);
          grad.addColorStop(1, "rgba(0, 0, 0, 0)");
          ctx.globalAlpha = 1;
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(projected.sx, projected.sy, glowR, 0, TWO_PI);
          ctx.fill();
        } else if (isHovered) {
          // Interactive focus halo only on the hovered node.
          const hoverGrad = ctx.createRadialGradient(
            projected.sx,
            projected.sy,
            radius * 0.5,
            projected.sx,
            projected.sy,
            radius * 2.3,
          );
          hoverGrad.addColorStop(0, hexToRgba(color, 0.36));
          hoverGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
          ctx.globalAlpha = 1;
          ctx.fillStyle = hoverGrad;
          ctx.beginPath();
          ctx.arc(projected.sx, projected.sy, radius * 2.3, 0, TWO_PI);
          ctx.fill();
        }

        // Solid node fill at FULL SATURATION (alpha = 1 at rest; only dim unrelated nodes on hover).
        const drawR = isHovered ? radius * 1.24 : radius;
        ctx.globalAlpha = dimmed ? 0.22 : 1;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(projected.sx, projected.sy, drawR, 0, TWO_PI);
        ctx.fill();

        // Depth ring: conveys foreground vs background depth cleanly without dimming node colour.
        if (!dimmed) {
          const isNear = projected.depthFactor >= 0.52;
          ctx.globalAlpha = isNear ? (isDark ? 0.85 : 0.75) : isDark ? 0.42 : 0.35;
          ctx.strokeStyle = isNear
            ? isDark
              ? "#f8fafc"
              : "#0f172a"
            : resolvedTheme.surface;
          ctx.lineWidth = isNear ? 1.15 : 0.9;
          ctx.beginPath();
          ctx.arc(projected.sx, projected.sy, drawR + 0.6, 0, TWO_PI);
          ctx.stroke();
        }

        // Identifiable outer ring on index files (MEMORY.md) and hovered node.
        if (node.isIndex || isHovered) {
          ctx.globalAlpha = dimmed ? 0.18 : 0.92;
          ctx.strokeStyle = color;
          ctx.lineWidth = isHovered ? 1.5 : 1.1;
          ctx.beginPath();
          ctx.arc(projected.sx, projected.sy, drawR + (isHovered ? 4 : 2.9), 0, TWO_PI);
          ctx.stroke();
        }
      }

      // 6. Crisp hover & direct-neighbour labels (drawn on top, never overlapping at rest).
      if (hoveredPath !== null) {
        ctx.font = '500 11px "Onest", ui-sans-serif, system-ui, sans-serif';
        ctx.textBaseline = "middle";
        const labelTargets = projectedList.filter(
          (item) =>
            item.node.path === hoveredPath ||
            (hoveredNeighbors !== null && hoveredNeighbors.has(item.node.path)),
        );
        for (const item of labelTargets) {
          const isHovered = item.node.path === hoveredPath;
          const text = item.node.label;
          const textWidth = ctx.measureText(text).width;
          const padX = 6;
          const pillW = textWidth + padX * 2;
          const pillH = 20;
          let lx = item.projected.sx + item.radius + 8;
          if (lx + pillW > width - 8) {
            lx = item.projected.sx - item.radius - 8 - pillW;
          }
          const ly = clamp(item.projected.sy, 12, height - 12);

          ctx.globalAlpha = isHovered ? 0.94 : 0.82;
          ctx.fillStyle = isDark ? "rgba(20, 20, 20, 0.92)" : "rgba(255, 255, 255, 0.94)";
          ctx.beginPath();
          ctx.roundRect(lx, ly - pillH / 2, pillW, pillH, 6);
          ctx.fill();

          ctx.strokeStyle = isHovered
            ? resolvedTheme.colors[item.node.displayRegion]
            : isDark
              ? "rgba(255, 255, 255, 0.16)"
              : "rgba(20, 20, 20, 0.14)";
          ctx.lineWidth = 1;
          ctx.stroke();

          ctx.globalAlpha = isHovered ? 1 : 0.9;
          ctx.fillStyle = isDark ? "#f4f4f5" : "#141414";
          ctx.fillText(text, lx + padX, ly + 0.5);
        }
      }

      ctx.globalAlpha = 1;

      // Measure frame time; drop to every 2nd lattice point during drag ONLY if frame exceeds 16 ms.
      const elapsed = performance.now() - tStart;
      frameEmaMsRef.current =
        frameEmaMsRef.current === 0 ? elapsed : frameEmaMsRef.current * 0.8 + elapsed * 0.2;
      if (draggingRef.current) {
        if (elapsed > dragMaxMsRef.current) dragMaxMsRef.current = elapsed;
        if (elapsed > FRAME_BUDGET_MS && latticeStrideRef.current === 1) {
          latticeStrideRef.current = 2;
        }
      }

      canvas.dataset.activePoints = String(activePointCount);
      canvas.dataset.activeEdges = String(activeEdgeCount);
      canvas.dataset.stride = String(stride);
      canvas.dataset.frameMs = frameEmaMsRef.current.toFixed(2);
      canvas.dataset.dragMaxMs = dragMaxMsRef.current.toFixed(2);
    };

    const shouldDrift = () =>
      !disposed &&
      !reducedMotion &&
      !document.hidden &&
      !draggingRef.current &&
      hoveredPathRef.current === null &&
      sizeRef.current.width > 0 &&
      sizeRef.current.height > 0;

    const frame = (timestamp: number) => {
      rafId = null;
      if (disposed) return;

      if (shouldDrift()) {
        if (lastTimestamp > 0) {
          const dt = Math.min(0.1, (timestamp - lastTimestamp) / 1000);
          cameraRef.current.rotY += dt * IDLE_DRIFT_RAD_PER_SEC;
        }
        lastTimestamp = timestamp;
        draw();
        rafId = window.requestAnimationFrame(frame);
      } else {
        lastTimestamp = 0;
        draw();
      }
    };

    const scheduleDraw = () => {
      if (disposed) return;
      if (rafId === null) {
        rafId = window.requestAnimationFrame(frame);
      }
    };

    scheduleDrawRef.current = scheduleDraw;

    const updateSize = () => {
      const rect = container.getBoundingClientRect();
      sizeRef.current = { width: rect.width, height: rect.height };
      resolvedTheme = readThemeColors();
      scheduleDraw();
    };

    const observer = new ResizeObserver(updateSize);
    observer.observe(container);
    updateSize();

    const onVisibilityChange = () => {
      lastTimestamp = 0;
      if (!document.hidden) scheduleDraw();
      else if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const factor = Math.exp(-event.deltaY * 0.0012);
      cameraRef.current.zoom = clampZoom(cameraRef.current.zoom * factor);
      scheduleDraw();
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });

    return () => {
      disposed = true;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      canvas.removeEventListener("wheel", onWheel);
    };
  }, [adjacency, fallbackPalette, graph.edges, isDark, lattice, positionedNodes, reducedMotion]);

  const applyViewPreset = (preset: ViewPreset) => {
    const target = VIEW_PRESETS[preset];
    cameraRef.current.rotX = clampPitch(target.rotX);
    cameraRef.current.rotY = target.rotY;
    scheduleDrawRef.current();
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    event.currentTarget.setPointerCapture(event.pointerId);
    draggingRef.current = true;
    dragMaxMsRef.current = 0;
    setDragging(true);
    pointerDownRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      moved: false,
    };
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const down = pointerDownRef.current;
    if (down && down.pointerId === event.pointerId) {
      const dx = event.clientX - down.lastX;
      const dy = event.clientY - down.lastY;
      down.lastX = event.clientX;
      down.lastY = event.clientY;
      if (Math.hypot(event.clientX - down.startX, event.clientY - down.startY) >= CLICK_DRAG_THRESHOLD_PX) {
        down.moved = true;
      }
      if (dx !== 0 || dy !== 0) {
        cameraRef.current.rotY += dx * DRAG_SENSITIVITY;
        cameraRef.current.rotX = clampPitch(cameraRef.current.rotX + dy * DRAG_SENSITIVITY);
        scheduleDrawRef.current();
      }
      return;
    }

    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const hit = hitTestProjected(projectedRef.current, x, y);
    const nextPath = hit?.path ?? null;
    if (hoveredPathRef.current !== nextPath) {
      hoveredPathRef.current = nextPath;
      setHoveredNode(hit);
      scheduleDrawRef.current();
    }
  };

  const finishPointer = (event: React.PointerEvent<HTMLCanvasElement>, allowClick: boolean) => {
    const down = pointerDownRef.current;
    if (!down || down.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    const wasClick = allowClick && !down.moved;
    pointerDownRef.current = null;
    draggingRef.current = false;
    // Always restore full 7,057-point / 12,912-edge density on pointer release.
    latticeStrideRef.current = 1;
    setDragging(false);

    if (wasClick) {
      const rect = event.currentTarget.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      const hit = hitTestProjected(projectedRef.current, x, y);
      if (hit) {
        onSelectNode(hit.path);
        return;
      }
    }
    scheduleDrawRef.current();
  };

  const handlePointerLeave = () => {
    if (draggingRef.current) return;
    if (hoveredPathRef.current !== null) {
      hoveredPathRef.current = null;
      setHoveredNode(null);
      scheduleDrawRef.current();
    }
  };

  const handleRetryLoad = () => {
    resetBrainLatticeCache();
    setLatticeState({ status: "loading" });
    setReloadNonce((n) => n + 1);
  };

  const hoveredNeighborCount = hoveredNode ? (adjacency.get(hoveredNode.path)?.size ?? 0) : 0;
  const totalFiles = graph.nodes.length;
  const totalLinks = graph.edges.length;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface select-none">
      {/* Top status strip — neutral chrome, never overlaps the node field */}
      <div className="flex shrink-0 items-center justify-between gap-4 border-b border-border/60 px-5 py-2 text-xs text-muted">
        <div className="flex min-w-0 items-center gap-2 truncate">
          <span className="font-medium text-ink-800">
            {totalFiles} {totalFiles === 1 ? "file" : "files"} · {totalLinks}{" "}
            {totalLinks === 1 ? "link" : "links"}
          </span>
          {hoveredNode && (
            <span className="truncate font-mono text-[11px] text-ink-600">
              — {hoveredNode.path} ({hoveredNeighborCount}{" "}
              {hoveredNeighborCount === 1 ? "link" : "links"})
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-3 text-[11px] text-muted">
          <div className="flex items-center gap-1.5" role="group" aria-label="Camera angle">
            {(["front", "side", "rear"] as const).map((preset, index) => (
              <Fragment key={preset}>
                {index > 0 && <span aria-hidden="true">·</span>}
                <button
                  type="button"
                  data-camera-preset={preset}
                  onClick={() => applyViewPreset(preset)}
                  className="transition-colors hover:text-ink-900"
                >
                  {VIEW_PRESETS[preset].label}
                </button>
              </Fragment>
            ))}
          </div>
          <span className="text-border" aria-hidden="true">
            |
          </span>
          <span>Drag to rotate · Scroll to zoom</span>
        </div>
      </div>

      {/* 3D Canvas viewport (or explicit loud error state if asset failed to load/validate) */}
      <div ref={containerRef} className="relative min-h-0 flex-1 overflow-hidden bg-surface">
        {latticeState.status === "error" ? (
          <div
            role="alert"
            data-testid="memory-graph-error"
            className="flex h-full w-full flex-col items-center justify-center gap-3 p-6 text-center"
          >
            <p className="text-sm font-semibold text-error">
              Failed to load anatomical brain lattice
            </p>
            <p className="max-w-md font-mono text-xs text-muted">{latticeState.message}</p>
            <button
              type="button"
              onClick={handleRetryLoad}
              className="rounded-md border border-border px-3 py-1.5 text-xs font-medium text-ink-800 transition-colors hover:bg-surface-tertiary"
            >
              Retry
            </button>
          </div>
        ) : latticeState.status === "loading" ? (
          <div className="flex h-full w-full items-center justify-center text-xs text-muted">
            Loading anatomical brain lattice…
          </div>
        ) : (
          <canvas
            ref={canvasRef}
            data-testid="memory-graph-canvas"
            aria-label="3D memory graph"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={(event) => finishPointer(event, true)}
            onPointerCancel={(event) => finishPointer(event, false)}
            onPointerLeave={handlePointerLeave}
            className={`block h-full w-full touch-none select-none ${
              dragging ? "cursor-grabbing" : hoveredNode ? "cursor-pointer" : "cursor-grab"
            }`}
          />
        )}
      </div>

      {/* Single-row four-region legend footer — legible at rest, never overlaps the node field */}
      <div
        data-testid="memory-graph-legend"
        className="flex shrink-0 items-center justify-between gap-4 border-t border-border bg-surface px-5 py-3"
      >
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
          {regionSummaries.map((summary, index) => {
            const cssColor = `var(${REGION_META[summary.region].cssVar})`;
            return (
              <Fragment key={summary.region}>
                {index > 0 && (
                  <span className="text-muted/60" aria-hidden="true">
                    ·
                  </span>
                )}
                <div
                  data-region={summary.region}
                  className="flex items-center gap-1.5"
                  title={summary.role}
                >
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{
                      backgroundColor: cssColor,
                      boxShadow:
                        summary.region === "core"
                          ? `0 0 8px ${fallbackPalette.core.glow}`
                          : undefined,
                    }}
                  />
                  <span className="font-medium text-ink-800">{summary.label}</span>
                  <span className="tabular-nums text-muted">{summary.fileCount}</span>
                </div>
              </Fragment>
            );
          })}
        </div>
        {totalFiles === 0 && (
          <span className="shrink-0 text-xs text-muted">
            Empty scaffold — memory nodes appear as the agent writes files.
          </span>
        )}
      </div>
    </div>
  );
}
