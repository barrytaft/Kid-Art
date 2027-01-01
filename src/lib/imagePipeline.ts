import { Scanner, type CornerPoints } from 'scanic';
import type { PendingUpload, Point2D, QuadCorners } from '../types';
import { extractDominantColor } from './color';

const FULL_MAX_EDGE = 2400;
const FULL_JPEG_QUALITY = 0.85;
const THUMB_WIDTH = 400;
const THUMB_JPEG_QUALITY = 0.75;
const CAPTURE_WORKING_MAX_EDGE = 3000;

let scannerPromise: Promise<Scanner> | null = null;

async function getScanner(): Promise<Scanner> {
  if (!scannerPromise) {
    scannerPromise = (async () => {
      const scanner = new Scanner();
      await scanner.initialize();
      return scanner;
    })();
  }
  return scannerPromise;
}

export function warmUpScanner(): void {
  void getScanner().catch(() => {
    scannerPromise = null;
  });
}

export function defaultInsetCorners(width: number, height: number): QuadCorners {
  const padX = Math.round(width * 0.05);
  const padY = Math.round(height * 0.05);
  return {
    topLeft: { x: padX, y: padY },
    topRight: { x: width - padX, y: padY },
    bottomRight: { x: width - padX, y: height - padY },
    bottomLeft: { x: padX, y: height - padY },
  };
}

function clampPoint(p: Point2D, width: number, height: number): Point2D {
  return {
    x: Math.max(0, Math.min(width, Number.isFinite(p.x) ? p.x : 0)),
    y: Math.max(0, Math.min(height, Number.isFinite(p.y) ? p.y : 0)),
  };
}

function clampCorners(corners: CornerPoints, width: number, height: number): QuadCorners {
  return {
    topLeft: clampPoint(corners.topLeft, width, height),
    topRight: clampPoint(corners.topRight, width, height),
    bottomRight: clampPoint(corners.bottomRight, width, height),
    bottomLeft: clampPoint(corners.bottomLeft, width, height),
  };
}

/**
 * Canonicalizes any 4 quad points into consistent clockwise
 * [topLeft, topRight, bottomRight, bottomLeft] screen order so perspective
 * warping never twists, crosses, or mirrors.
 */
export function canonicalizeCorners(corners: QuadCorners): QuadCorners {
  const pts: Point2D[] = [
    corners.topLeft,
    corners.topRight,
    corners.bottomRight,
    corners.bottomLeft,
  ];

  // Centroid of the 4 vertices
  const cx = (pts[0].x + pts[1].x + pts[2].x + pts[3].x) / 4;
  const cy = (pts[0].y + pts[1].y + pts[2].y + pts[3].y) / 4;

  // In screen coordinates (+x right, +y down), ascending atan2 around centroid is clockwise
  const clockwise = [...pts].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx)
  );

  // Anchor topLeft at the vertex closest to origin (minimum x + y)
  let tlIdx = 0;
  let bestSum = clockwise[0].x + clockwise[0].y;
  for (let i = 1; i < 4; i++) {
    const sum = clockwise[i].x + clockwise[i].y;
    if (sum < bestSum) {
      bestSum = sum;
      tlIdx = i;
    }
  }

  return {
    topLeft: clockwise[tlIdx],
    topRight: clockwise[(tlIdx + 1) % 4],
    bottomRight: clockwise[(tlIdx + 2) % 4],
    bottomLeft: clockwise[(tlIdx + 3) % 4],
  };
}

export interface QuadOutputDimensions {
  width: number;
  height: number;
  avgWidth: number;
  avgHeight: number;
  orientation: 'landscape' | 'portrait' | 'square';
}

/**
 * Computes true output dimensions from the 4 quad corners using average opposite
 * edge lengths, scaled so the longest edge is at most `maxEdge` (2400px).
 * Wide paper always outputs landscape (width > height); tall paper always outputs portrait.
 */
export function computeQuadOutputDimensions(
  corners: QuadCorners,
  maxEdge: number = FULL_MAX_EDGE
): QuadOutputDimensions {
  const { topLeft, topRight, bottomRight, bottomLeft } = canonicalizeCorners(corners);

  const dist = (a: Point2D, b: Point2D) => Math.hypot(b.x - a.x, b.y - a.y);
  const topWidth = dist(topLeft, topRight);
  const bottomWidth = dist(bottomLeft, bottomRight);
  const leftHeight = dist(topLeft, bottomLeft);
  const rightHeight = dist(topRight, bottomRight);

  const avgWidth = Math.max(1, (topWidth + bottomWidth) / 2);
  const avgHeight = Math.max(1, (leftHeight + rightHeight) / 2);

  const longest = Math.max(avgWidth, avgHeight);
  const scale = longest > maxEdge ? maxEdge / longest : 1;

  const width = Math.max(1, Math.round(avgWidth * scale));
  const height = Math.max(1, Math.round(avgHeight * scale));
  const orientation =
    width > height ? 'landscape' : height > width ? 'portrait' : 'square';

  return { width, height, avgWidth, avgHeight, orientation };
}

/**
 * Rotates a canvas 90 degrees clockwise (swapping width and height).
 */
export function rotateCanvas90CW(source: HTMLCanvasElement): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = source.height;
  out.height = source.width;
  const ctx = out.getContext('2d');
  if (ctx) {
    ctx.translate(out.width, 0);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(source, 0, 0);
  }
  return out;
}

/**
 * Remaps 4 quad corner coordinates under a 90° clockwise rotation:
 * (x, y) => (oldHeight - y, x), then canonicalizes to [TL, TR, BR, BL].
 */
export function rotateCorners90CW(
  corners: QuadCorners,
  oldHeight: number
): QuadCorners {
  const mapPt = (p: Point2D): Point2D => ({
    x: oldHeight - p.y,
    y: p.x,
  });

  return canonicalizeCorners({
    topLeft: mapPt(corners.bottomLeft),
    topRight: mapPt(corners.topLeft),
    bottomRight: mapPt(corners.topRight),
    bottomLeft: mapPt(corners.bottomRight),
  });
}

function isReasonableQuad(corners: QuadCorners, width: number, height: number): boolean {
  const pts = [
    corners.topLeft,
    corners.topRight,
    corners.bottomRight,
    corners.bottomLeft,
  ];
  let area2 = 0;
  for (let i = 0; i < 4; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % 4];
    area2 += a.x * b.y - b.x * a.y;
  }
  const area = Math.abs(area2) / 2;
  const totalArea = width * height;
  return totalArea > 0 && area / totalArea >= 0.04;
}

export interface DetectionOutcome {
  corners: QuadCorners;
  detected: boolean;
  confidence: number | null;
  detectorUsed: 'classical' | 'ml';
  error?: string;
}

export async function detectDocumentCorners(
  canvas: HTMLCanvasElement,
  useMl: boolean
): Promise<DetectionOutcome> {
  const fallback = defaultInsetCorners(canvas.width, canvas.height);
  const detectorUsed: 'classical' | 'ml' = useMl ? 'ml' : 'classical';

  try {
    const scanner = await getScanner();
    const result = await scanner.scan(canvas, {
      mode: 'detect',
      detector: detectorUsed,
      minDetectionConfidence: useMl ? 0.45 : 0.4,
      maxProcessingDimension: 1000,
    });

    if (result.success && result.corners) {
      const canonical = canonicalizeCorners(
        clampCorners(result.corners, canvas.width, canvas.height)
      );
      if (isReasonableQuad(canonical, canvas.width, canvas.height)) {
        return {
          corners: canonical,
          detected: true,
          confidence: result.confidence ?? result.score ?? null,
          detectorUsed,
        };
      }
    }

    return {
      corners: fallback,
      detected: false,
      confidence: result.confidence ?? result.score ?? null,
      detectorUsed,
    };
  } catch (err) {
    return {
      corners: fallback,
      detected: false,
      confidence: null,
      detectorUsed,
      error: err instanceof Error ? err.message : 'Corner detection failed',
    };
  }
}

function resampleCanvasExact(
  source: HTMLCanvasElement,
  targetWidth: number,
  targetHeight: number
): HTMLCanvasElement {
  if (source.width === targetWidth && source.height === targetHeight) {
    return source;
  }
  const out = document.createElement('canvas');
  out.width = targetWidth;
  out.height = targetHeight;
  const ctx = out.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, targetWidth, targetHeight);
  }
  return out;
}

export async function warpDocumentCanvas(
  sourceCanvas: HTMLCanvasElement,
  corners: QuadCorners
): Promise<HTMLCanvasElement> {
  const canonical = canonicalizeCorners(
    clampCorners(corners, sourceCanvas.width, sourceCanvas.height)
  );
  const { width: targetWidth, height: targetHeight } = computeQuadOutputDimensions(
    canonical,
    FULL_MAX_EDGE
  );

  try {
    const scanner = await getScanner();
    const extracted = await scanner.extract(sourceCanvas, canonical, {
      output: 'canvas',
    });
    if (extracted.success && extracted.output instanceof HTMLCanvasElement) {
      return resampleCanvasExact(extracted.output, targetWidth, targetHeight);
    }
  } catch {
    // Fallback to original source canvas if perspective warp fails
  }
  return sourceCanvas;
}

export function captureVideoFrameToCanvas(video: HTMLVideoElement): HTMLCanvasElement {
  const srcW = video.videoWidth || 1280;
  const srcH = video.videoHeight || 720;
  const scale = Math.min(1, CAPTURE_WORKING_MAX_EDGE / Math.max(srcW, srcH));
  const w = Math.max(1, Math.round(srcW * scale));
  const h = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.drawImage(video, 0, 0, w, h);
  }
  return canvas;
}

export async function fileToCanvas(file: File): Promise<HTMLCanvasElement> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      try {
        const scale = Math.min(
          1,
          CAPTURE_WORKING_MAX_EDGE / Math.max(bitmap.width, bitmap.height)
        );
        const w = Math.max(1, Math.round(bitmap.width * scale));
        const h = Math.max(1, Math.round(bitmap.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx?.drawImage(bitmap, 0, 0, w, h);
        return canvas;
      } finally {
        bitmap.close();
      }
    } catch {
      // Fall through to HTMLImageElement decode
    }
  }

  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(
          1,
          CAPTURE_WORKING_MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight)
        );
        const w = Math.max(1, Math.round(img.naturalWidth * scale));
        const h = Math.max(1, Math.round(img.naturalHeight * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx?.drawImage(img, 0, 0, w, h);
        resolve(canvas);
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not decode selected image.'));
    };
    img.src = url;
  });
}

function resizeCanvasMaxEdge(
  source: HTMLCanvasElement,
  maxEdge: number
): HTMLCanvasElement {
  const longest = Math.max(source.width, source.height);
  if (longest <= maxEdge) {
    return source;
  }
  const scale = maxEdge / longest;
  const w = Math.max(1, Math.round(source.width * scale));
  const h = Math.max(1, Math.round(source.height * scale));
  return resampleCanvasExact(source, w, h);
}

function resizeCanvasToWidth(
  source: HTMLCanvasElement,
  targetWidth: number
): HTMLCanvasElement {
  if (source.width <= targetWidth) {
    return source;
  }
  const scale = targetWidth / source.width;
  const w = targetWidth;
  const h = Math.max(1, Math.round(source.height * scale));
  return resampleCanvasExact(source, w, h);
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error('Failed to encode JPEG blob'));
        }
      },
      'image/jpeg',
      quality
    );
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not load image for rotation'));
    img.src = src;
  });
}

export interface RotatedJpegs {
  fullBlob: Blob;
  fullDataUrl: string;
  thumbDataUrl: string;
}

/**
 * Rotates an existing image (data URL or Blob) clockwise by 90°, 180°, or 270° on
 * an offscreen canvas and re-encodes full-res (max 2400px JPEG 0.85) and
 * thumbnail (400px wide JPEG 0.75).
 */
export async function rotateImageToJpegs(
  source: string | Blob,
  degreesCW: 90 | 180 | 270
): Promise<RotatedJpegs> {
  let objectUrl: string | null = null;
  try {
    const srcUrl =
      typeof source === 'string' ? source : (objectUrl = URL.createObjectURL(source));
    const img = await loadImageElement(srcUrl);
    const srcW = img.naturalWidth;
    const srcH = img.naturalHeight;

    const swap = degreesCW === 90 || degreesCW === 270;
    const rotW = swap ? srcH : srcW;
    const rotH = swap ? srcW : srcH;

    const rotated = document.createElement('canvas');
    rotated.width = rotW;
    rotated.height = rotH;
    const ctx = rotated.getContext('2d');
    if (ctx) {
      ctx.translate(rotW / 2, rotH / 2);
      ctx.rotate((degreesCW * Math.PI) / 180);
      ctx.drawImage(img, -srcW / 2, -srcH / 2);
    }

    const fullCanvas = resizeCanvasMaxEdge(rotated, FULL_MAX_EDGE);
    const thumbCanvas = resizeCanvasToWidth(rotated, THUMB_WIDTH);

    const fullDataUrl = fullCanvas.toDataURL('image/jpeg', FULL_JPEG_QUALITY);
    const thumbDataUrl = thumbCanvas.toDataURL('image/jpeg', THUMB_JPEG_QUALITY);
    const fullBlob = await canvasToJpegBlob(fullCanvas, FULL_JPEG_QUALITY);

    return { fullBlob, fullDataUrl, thumbDataUrl };
  } finally {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}

export function generateArtId(): string {
  const rand =
    typeof crypto !== 'undefined' && crypto.getRandomValues
      ? Array.from(crypto.getRandomValues(new Uint8Array(4)))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('')
      : Math.random().toString(36).slice(2, 10);
  return `art_${Date.now().toString(36)}_${rand}`;
}

export interface ProcessArtworkInput {
  sourceCanvas: HTMLCanvasElement;
  corners: QuadCorners;
  noCrop: boolean;
  kid: string;
  box: string;
  date: string;
  title: string;
}

/**
 * Runs canonicalized aspect-preserving perspective warp (unless No Crop is enabled),
 * resizes full-res (max 2400px JPEG 0.85) and thumbnail (400px wide JPEG 0.75),
 * extracts dominant color, and returns a PendingUpload payload ready for IndexedDB.
 */
export async function processCapturedArtwork(
  input: ProcessArtworkInput
): Promise<PendingUpload> {
  const workingCanvas = input.noCrop
    ? input.sourceCanvas
    : await warpDocumentCanvas(input.sourceCanvas, input.corners);

  const color = extractDominantColor(workingCanvas);
  const fullCanvas = resizeCanvasMaxEdge(workingCanvas, FULL_MAX_EDGE);
  const thumbCanvas = resizeCanvasToWidth(workingCanvas, THUMB_WIDTH);

  const thumbDataUrl = thumbCanvas.toDataURL('image/jpeg', THUMB_JPEG_QUALITY);
  const fullBlob = await canvasToJpegBlob(fullCanvas, FULL_JPEG_QUALITY);

  return {
    id: generateArtId(),
    kid: input.kid,
    box: input.box.trim(),
    date: input.date,
    title: input.title.trim(),
    dominantHex: color.dominantHex,
    hue: color.hue,
    saturation: color.saturation,
    lightness: color.lightness,
    fullBlob,
    thumbDataUrl,
    createdAt: new Date().toISOString(),
    attempts: 0,
    nextRetryAt: 0,
  };
}
