import { useEffect, useRef, useState } from "react";
import { resolveEffectiveDark, systemPrefersDark } from "../lib/appearance";
import {
  CAMERA_DISTANCE,
  PERSPECTIVE_STRENGTH,
  clamp,
  clampPitch,
  clampZoom,
  getBrainLatticeAssetUrl,
  loadBrainLattice,
  resetBrainLatticeCache,
  type BrainLattice,
  type GraphCamera,
} from "../lib/memory-graph";
import { useAppStore } from "../store";

type ViewPreset = "front" | "side" | "rear" | "top";

type LatticeLoadState =
  | { status: "loading" }
  | { status: "ready"; lattice: BrainLattice }
  | { status: "error"; message: string };

const PRESETS: Record<ViewPreset, { label: string; rotX: number; rotY: number }> = {
  front: { label: "Front", rotX: 0.04, rotY: 0 },
  side: { label: "Side", rotX: 0.03, rotY: Math.PI / 2 },
  rear: { label: "Rear", rotX: 0.05, rotY: Math.PI },
  // Clamped within ±80° as required by projection rules
  top: { label: "Top", rotX: (78 * Math.PI) / 180, rotY: 0 },
};

const TWO_PI = Math.PI * 2;
const IDLE_DRIFT_RAD_PER_SEC = 0.045;
const DRAG_SENSITIVITY = 0.0072;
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

export function BrainDebugView() {
  const isDark = useIsDarkTheme();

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

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const cameraRef = useRef<GraphCamera>({
    rotX: PRESETS.side.rotX,
    rotY: PRESETS.side.rotY,
    zoom: 1,
  });
  const sizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });
  const draggingRef = useRef(false);
  const pointerDownRef = useRef<{
    pointerId: number;
    lastX: number;
    lastY: number;
  } | null>(null);

  const scratchRef = useRef<{
    projX: Float32Array;
    projY: Float32Array;
    projZ: Float32Array;
    bucket: Uint8Array;
  } | null>(null);

  const strideRef = useRef<1 | 2>(1);
  const frameEmaRef = useRef(0);
  const scheduleDrawRef = useRef<() => void>(() => undefined);

  const [dragging, setDragging] = useState(false);
  const [activePreset, setActivePreset] = useState<ViewPreset | null>("side");
  const [telemetry, setTelemetry] = useState({
    activePoints: 0,
    activeEdges: 0,
    stride: 1,
    frameMs: 0,
  });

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

    canvas.dataset.totalPoints = String(pointCount);
    canvas.dataset.totalEdges = String(edgeCount);
    canvas.dataset.assetUrl = getBrainLatticeAssetUrl();

    let rafId: number | null = null;
    let lastTimestamp = 0;
    let disposed = false;
    let telemetryTick = 0;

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
      ctx.fillStyle = isDark ? "#08090c" : "#f8fafc";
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
      const fitScale = Math.min(width, height) * 0.45 * zoom;

      const { projX, projY, projZ, bucket } = scratchRef.current!;
      const stride = draggingRef.current ? strideRef.current : 1;

      // 1. Project lattice points and bucket by rotated z into 0 (back), 1 (mid), 2 (front)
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

      if (isDark) {
        ctx.globalCompositeOperation = "lighter";
      }

      // 2. Edges Path2D batch (3 rotated-z depth buckets)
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

      const edgeAlphas = isDark ? [0.05, 0.1, 0.17] : [0.07, 0.13, 0.2];
      ctx.strokeStyle = isDark ? "#9fb3c8" : "#475569";
      ctx.lineWidth = 0.6;
      for (let b = 0; b < 3; b += 1) {
        ctx.globalAlpha = edgeAlphas[b]!;
        ctx.stroke(edgePaths[b]!);
      }

      // 3. Points Path2D batch (3 rotated-z depth buckets)
      const pointPaths = [new Path2D(), new Path2D(), new Path2D()];
      const dotR = clamp(0.88 * Math.sqrt(zoom), 0.72, 1.15);
      for (let i = 0; i < pointCount; i += 1) {
        const b = bucket[i]!;
        if (b === 255) continue;
        const sx = projX[i]!;
        const sy = projY[i]!;
        const path = pointPaths[b]!;
        path.moveTo(sx + dotR, sy);
        path.arc(sx, sy, dotR, 0, TWO_PI);
      }

      const pointAlphas = isDark ? [0.14, 0.28, 0.48] : [0.16, 0.3, 0.48];
      ctx.fillStyle = isDark ? "#e2e8f0" : "#334155";
      for (let b = 0; b < 3; b += 1) {
        ctx.globalAlpha = pointAlphas[b]!;
        ctx.fill(pointPaths[b]!);
      }

      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;

      const elapsed = performance.now() - tStart;
      frameEmaRef.current =
        frameEmaRef.current === 0 ? elapsed : frameEmaRef.current * 0.75 + elapsed * 0.25;

      // Drop to every 2nd point while dragging ONLY if frame exceeds 16 ms.
      if (draggingRef.current && elapsed > FRAME_BUDGET_MS && strideRef.current === 1) {
        strideRef.current = 2;
      }

      canvas.dataset.activePoints = String(activePointCount);
      canvas.dataset.activeEdges = String(activeEdgeCount);
      canvas.dataset.stride = String(stride);
      canvas.dataset.frameMs = frameEmaRef.current.toFixed(2);

      telemetryTick += 1;
      if (telemetryTick === 1 || telemetryTick % 8 === 0 || draggingRef.current) {
        setTelemetry({
          activePoints: activePointCount,
          activeEdges: activeEdgeCount,
          stride,
          frameMs: Number(frameEmaRef.current.toFixed(2)),
        });
      }
    };

    const shouldDrift = () =>
      !disposed &&
      !document.hidden &&
      !draggingRef.current &&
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
      if (rafId === null) rafId = window.requestAnimationFrame(frame);
    };

    scheduleDrawRef.current = scheduleDraw;

    const updateSize = () => {
      const rect = container.getBoundingClientRect();
      sizeRef.current = { width: rect.width, height: rect.height };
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
  }, [isDark, lattice]);

  const applyPreset = (preset: ViewPreset) => {
    const p = PRESETS[preset];
    cameraRef.current.rotX = clampPitch(p.rotX);
    cameraRef.current.rotY = p.rotY;
    setActivePreset(preset);
    scheduleDrawRef.current();
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    event.currentTarget.setPointerCapture(event.pointerId);
    draggingRef.current = true;
    setDragging(true);
    setActivePreset(null);
    pointerDownRef.current = {
      pointerId: event.pointerId,
      lastX: event.clientX,
      lastY: event.clientY,
    };
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const down = pointerDownRef.current;
    if (!down || down.pointerId !== event.pointerId) return;
    const dx = event.clientX - down.lastX;
    const dy = event.clientY - down.lastY;
    down.lastX = event.clientX;
    down.lastY = event.clientY;
    if (dx !== 0 || dy !== 0) {
      cameraRef.current.rotY += dx * DRAG_SENSITIVITY;
      cameraRef.current.rotX = clampPitch(cameraRef.current.rotX + dy * DRAG_SENSITIVITY);
      scheduleDrawRef.current();
    }
  };

  const finishPointer = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const down = pointerDownRef.current;
    if (!down || down.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    pointerDownRef.current = null;
    draggingRef.current = false;
    strideRef.current = 1;
    setDragging(false);
    scheduleDrawRef.current();
  };

  const handleRetry = () => {
    resetBrainLatticeCache();
    setLatticeState({ status: "loading" });
    setReloadNonce((n) => n + 1);
  };

  return (
    <main className="flex h-screen w-screen flex-col bg-surface text-ink-900 select-none">
      <header className="flex h-12 shrink-0 items-center justify-between gap-4 border-b border-border px-5">
        <div className="flex items-center gap-3 text-xs">
          <span className="font-semibold text-ink-900">Brain Atlas Lattice (?debug=brain)</span>
          <span data-testid="brain-debug-stats" className="font-mono text-[11px] text-muted">
            {lattice
              ? `${telemetry.activePoints} pts · ${telemetry.activeEdges} edges · stride ${telemetry.stride} · ${telemetry.frameMs.toFixed(2)} ms`
              : latticeState.status === "error"
                ? "load error"
                : "loading…"}
          </span>
        </div>

        <div className="flex items-center gap-1.5" role="group" aria-label="Debug camera presets">
          {(["front", "side", "rear", "top"] as const).map((preset) => (
            <button
              key={preset}
              type="button"
              data-debug-preset={preset}
              onClick={() => applyPreset(preset)}
              className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                activePreset === preset
                  ? "bg-ink-900 text-surface"
                  : "border border-border text-ink-700 hover:bg-surface-tertiary"
              }`}
            >
              {PRESETS[preset].label}
            </button>
          ))}
        </div>
      </header>

      <div ref={containerRef} className="relative min-h-0 flex-1 overflow-hidden">
        {latticeState.status === "error" ? (
          <div
            role="alert"
            data-testid="brain-debug-error"
            className="flex h-full w-full flex-col items-center justify-center gap-3 p-6 text-center"
          >
            <p className="text-sm font-semibold text-error">
              Failed to load anatomical brain lattice
            </p>
            <p className="max-w-md font-mono text-xs text-muted">{latticeState.message}</p>
            <button
              type="button"
              onClick={handleRetry}
              className="rounded-md border border-border px-3 py-1.5 text-xs font-medium text-ink-800 transition-colors hover:bg-surface-tertiary"
            >
              Retry
            </button>
          </div>
        ) : latticeState.status === "loading" ? (
          <div className="flex h-full w-full items-center justify-center text-xs text-muted">
            Loading HuBMAP brain lattice…
          </div>
        ) : (
          <canvas
            ref={canvasRef}
            data-testid="brain-debug-canvas"
            aria-label="Brain lattice debug view"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishPointer}
            onPointerCancel={finishPointer}
            className={`block h-full w-full touch-none select-none ${
              dragging ? "cursor-grabbing" : "cursor-grab"
            }`}
          />
        )}
      </div>
    </main>
  );
}
