import { Scanner, type CornerPoints } from 'scanic';
import type { PendingUpload, QuadCorners } from '../types';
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

function clampCorners(corners: CornerPoints, width: number, height: number): QuadCorners {
  const clamp = (x: number, y: number) => ({
    x: Math.max(0, Math.min(width, Number.isFinite(x) ? x : 0)),
    y: Math.max(0, Math.min(height, Number.isFinite(y) ? y : 0)),
  });
  return {
    topLeft: clamp(corners.topLeft.x, corners.topLeft.y),
    topRight: clamp(corners.topRight.x, corners.topRight.y),
    bottomRight: clamp(corners.bottomRight.x, corners.bottomRight.y),
    bottomLeft: clamp(corners.bottomLeft.x, corners.bottomLeft.y),
  };
}

function isReasonableQuad(corners: QuadCorners, width: number, height: number): boolean {
  const pts = [
    corners.topLeft,
    corners.topRight,
    corners.bottomRight,
    corners.bottomLeft,
  ];
  // Shoelace polygon area
  let area2 = 0;
  for (let i = 0; i < 4; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % 4];
    area2 += a.x * b.y - b.x * a.y;
  }
  const area = Math.abs(area2) / 2;
  const totalArea = width * height;
  // Require at least 4% of frame area to reject tiny noise detections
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
      const clamped = clampCorners(result.corners, canvas.width, canvas.height);
      if (isReasonableQuad(clamped, canvas.width, canvas.height)) {
        return {
          corners: clamped,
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

export async function warpDocumentCanvas(
  sourceCanvas: HTMLCanvasElement,
  corners: QuadCorners
): Promise<HTMLCanvasElement> {
  try {
    const scanner = await getScanner();
    const extracted = await scanner.extract(sourceCanvas, corners, {
      output: 'canvas',
    });
    if (extracted.success && extracted.output instanceof HTMLCanvasElement) {
      return extracted.output;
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
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, w, h);
  }
  return out;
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
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, w, h);
  }
  return out;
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
 * Runs perspective warp (unless bypassed), resizes full-res (max 2400px JPEG 0.85)
 * and thumbnail (400px wide JPEG 0.75), extracts dominant color, and returns a
 * PendingUpload payload ready for IndexedDB.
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
