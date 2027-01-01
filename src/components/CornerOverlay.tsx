import { useEffect, useRef, useState } from 'react';
import { canonicalizeCorners } from '../lib/imagePipeline';
import type { QuadCorners } from '../types';

type CornerKey = keyof QuadCorners;

const CORNER_KEYS: CornerKey[] = [
  'topLeft',
  'topRight',
  'bottomRight',
  'bottomLeft',
];

interface CornerOverlayProps {
  sourceCanvas: HTMLCanvasElement;
  corners: QuadCorners;
  noCrop: boolean;
  onChange: (corners: QuadCorners) => void;
}

interface ImageBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function CornerOverlay({
  sourceCanvas,
  corners,
  noCrop,
  onChange,
}: CornerOverlayProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const loupeCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [box, setBox] = useState<ImageBox | null>(null);
  const [activeKey, setActiveKey] = useState<CornerKey | null>(null);

  // Draw the captured/rotated frame onto the visible preview canvas
  useEffect(() => {
    const preview = previewCanvasRef.current;
    if (!preview) return;
    preview.width = sourceCanvas.width;
    preview.height = sourceCanvas.height;
    const ctx = preview.getContext('2d');
    if (ctx) {
      ctx.drawImage(sourceCanvas, 0, 0);
    }
  }, [sourceCanvas]);

  // Measure rendered preview canvas rectangle inside host container (also after 90° rotation)
  useEffect(() => {
    const host = hostRef.current;
    const preview = previewCanvasRef.current;
    if (!host || !preview) return;

    const measure = () => {
      const hostRect = host.getBoundingClientRect();
      const previewRect = preview.getBoundingClientRect();
      if (previewRect.width > 0 && previewRect.height > 0) {
        setBox({
          left: previewRect.left - hostRect.left,
          top: previewRect.top - hostRect.top,
          width: previewRect.width,
          height: previewRect.height,
        });
      }
    };

    measure();
    const rafId = window.requestAnimationFrame(measure);
    const ro = new ResizeObserver(measure);
    ro.observe(host);
    ro.observe(preview);
    window.addEventListener('resize', measure);
    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [sourceCanvas]);

  // Render magnified loupe while dragging a corner handle
  useEffect(() => {
    if (!activeKey || noCrop) return;
    const loupe = loupeCanvasRef.current;
    if (!loupe) return;
    const ctx = loupe.getContext('2d');
    if (!ctx) return;

    const pt = corners[activeKey];
    const size = loupe.width;
    const sampleRadius = Math.max(
      40,
      Math.min(sourceCanvas.width, sourceCanvas.height) * 0.08
    );

    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = '#141311';
    ctx.fillRect(0, 0, size, size);

    ctx.drawImage(
      sourceCanvas,
      pt.x - sampleRadius,
      pt.y - sampleRadius,
      sampleRadius * 2,
      sampleRadius * 2,
      0,
      0,
      size,
      size
    );

    // Crosshair
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(size / 2 - 12, size / 2);
    ctx.lineTo(size / 2 + 12, size / 2);
    ctx.moveTo(size / 2, size / 2 - 12);
    ctx.lineTo(size / 2, size / 2 + 12);
    ctx.stroke();
  }, [activeKey, corners, noCrop, sourceCanvas]);

  function clientToImagePoint(clientX: number, clientY: number) {
    const preview = previewCanvasRef.current;
    if (!preview) return null;
    const rect = preview.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    const normX = (clientX - rect.left) / rect.width;
    const normY = (clientY - rect.top) / rect.height;
    return {
      x: Math.max(0, Math.min(sourceCanvas.width, normX * sourceCanvas.width)),
      y: Math.max(0, Math.min(sourceCanvas.height, normY * sourceCanvas.height)),
    };
  }

  function handlePointerDown(key: CornerKey, e: React.PointerEvent<HTMLButtonElement>) {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setActiveKey(key);
  }

  function handlePointerMove(key: CornerKey, e: React.PointerEvent<HTMLButtonElement>) {
    if (activeKey !== key) return;
    e.preventDefault();
    const pt = clientToImagePoint(e.clientX, e.clientY);
    if (!pt) return;
    onChange({
      ...corners,
      [key]: pt,
    });
  }

  function handlePointerUp(key: CornerKey, e: React.PointerEvent<HTMLButtonElement>) {
    if (activeKey !== key) return;
    e.preventDefault();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setActiveKey(null);
    // Normalize into canonical [TL, TR, BR, BL] once the drag finishes
    onChange(canonicalizeCorners(corners));
  }

  const toView = (pt: { x: number; y: number }) => {
    if (!box) return { x: 0, y: 0 };
    return {
      x: (pt.x / sourceCanvas.width) * box.width,
      y: (pt.y / sourceCanvas.height) * box.height,
    };
  };

  // Use canonical order for the SVG cutout polygon so lines never cross mid-drag
  const canonicalForPolygon = canonicalizeCorners(corners);
  const polyPts = box
    ? {
        topLeft: toView(canonicalForPolygon.topLeft),
        topRight: toView(canonicalForPolygon.topRight),
        bottomRight: toView(canonicalForPolygon.bottomRight),
        bottomLeft: toView(canonicalForPolygon.bottomLeft),
      }
    : null;

  const handlePts = box
    ? {
        topLeft: toView(corners.topLeft),
        topRight: toView(corners.topRight),
        bottomRight: toView(corners.bottomRight),
        bottomLeft: toView(corners.bottomLeft),
      }
    : null;

  const polygonPoints = polyPts
    ? `${polyPts.topLeft.x},${polyPts.topLeft.y} ${polyPts.topRight.x},${polyPts.topRight.y} ${polyPts.bottomRight.x},${polyPts.bottomRight.y} ${polyPts.bottomLeft.x},${polyPts.bottomLeft.y}`
    : '';

  const loupeOnRight =
    activeKey && handlePts && box ? handlePts[activeKey].x < box.width * 0.5 : true;

  return (
    <div
      ref={hostRef}
      className="relative flex h-full w-full select-none items-center justify-center overflow-hidden p-3 sm:p-5"
    >
      <canvas
        ref={previewCanvasRef}
        className="max-h-full max-w-full rounded-sm object-contain shadow-2xl"
      />

      {/* Interactive 4-corner quad overlay */}
      {!noCrop && box && handlePts && (
        <div
          className="pointer-events-none absolute"
          style={{
            left: box.left,
            top: box.top,
            width: box.width,
            height: box.height,
          }}
        >
          <svg
            width={box.width}
            height={box.height}
            viewBox={`0 0 ${box.width} ${box.height}`}
            className="h-full w-full overflow-visible"
          >
            <defs>
              <mask id="crop-cutout-mask">
                <rect x="0" y="0" width={box.width} height={box.height} fill="white" />
                <polygon points={polygonPoints} fill="black" />
              </mask>
            </defs>

            {/* Darkened outside area */}
            <rect
              x="0"
              y="0"
              width={box.width}
              height={box.height}
              fill="rgba(16, 15, 13, 0.52)"
              mask="url(#crop-cutout-mask)"
            />

            {/* Crisp quad outline */}
            <polygon
              points={polygonPoints}
              fill="none"
              stroke="#FFFFFF"
              strokeWidth="2.5"
              strokeLinejoin="round"
            />
          </svg>

          {/* Draggable 44px touch targets */}
          {CORNER_KEYS.map((key) => {
            const pt = handlePts[key];
            const isActive = activeKey === key;
            return (
              <button
                key={key}
                type="button"
                aria-label={`Adjust ${key} corner`}
                onPointerDown={(e) => handlePointerDown(key, e)}
                onPointerMove={(e) => handlePointerMove(key, e)}
                onPointerUp={(e) => handlePointerUp(key, e)}
                onPointerCancel={(e) => handlePointerUp(key, e)}
                className="pointer-events-auto absolute -ml-6 -mt-6 flex h-12 w-12 touch-none items-center justify-center rounded-full focus:outline-none"
                style={{
                  left: pt.x,
                  top: pt.y,
                }}
              >
                <span
                  className={`block rounded-full border-[2.5px] border-white shadow-lg transition-transform ${
                    isActive
                      ? 'h-6 w-6 scale-110 bg-accent'
                      : 'h-5 w-5 bg-ink/85 hover:scale-110'
                  }`}
                />
              </button>
            );
          })}
        </div>
      )}

      {/* Precision magnifier loupe while dragging */}
      {activeKey && !noCrop && (
        <div
          className={`pointer-events-none absolute top-4 z-20 overflow-hidden rounded-full border-2 border-white shadow-2xl ${
            loupeOnRight ? 'right-4' : 'left-4'
          }`}
        >
          <canvas
            ref={loupeCanvasRef}
            width={104}
            height={104}
            className="block h-24 w-24"
          />
        </div>
      )}
    </div>
  );
}
