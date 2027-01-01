import type { ArtItem, DominantColorResult } from '../types';

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;

  if (max === min) {
    return [0, 0, Math.round(l * 100)];
  }

  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);

  let h = 0;
  switch (max) {
    case rn:
      h = (gn - bn) / d + (gn < bn ? 6 : 0);
      break;
    case gn:
      h = (bn - rn) / d + 2;
      break;
    case bn:
      h = (rn - gn) / d + 4;
      break;
  }
  h *= 60;

  return [Math.round(h) % 360, Math.round(s * 100), Math.round(l * 100)];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

/**
 * Samples a 32x32 canvas of the cropped image, filters out near-white / near-gray
 * paper pixels (saturation < 15% or lightness > 90% or lightness < 10%), and
 * computes the dominant vibrant color. Falls back to median pixel color if monochrome.
 */
export function extractDominantColor(
  source: HTMLCanvasElement | HTMLImageElement | ImageBitmap
): DominantColorResult {
  const size = 32;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return { dominantHex: '#E6E2DA', hue: 0, saturation: 0, lightness: 88 };
  }

  ctx.drawImage(source, 0, 0, size, size);
  const { data } = ctx.getImageData(0, 0, size, size);

  const BIN_COUNT = 24; // 15 deg per hue bin
  const bins = Array.from({ length: BIN_COUNT }, () => ({
    weight: 0,
    rSum: 0,
    gSum: 0,
    bSum: 0,
    count: 0,
  }));

  const allPixels: Array<{ r: number; g: number; b: number; luma: number }> = [];

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a < 128) continue;

    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];

    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    allPixels.push({ r, g, b, luma });

    const [h, s, l] = rgbToHsl(r, g, b);
    if (s < 15 || l > 90 || l < 10) {
      continue;
    }

    const binIdx = Math.floor((h % 360) / (360 / BIN_COUNT));
    // Weight slightly by saturation so vivid crayons/paints lead over faint paper tints
    const weight = 0.5 + s / 100;
    const bin = bins[binIdx];
    bin.weight += weight;
    bin.rSum += r * weight;
    bin.gSum += g * weight;
    bin.bSum += b * weight;
    bin.count += 1;
  }

  let bestBin = bins[0];
  for (let i = 1; i < bins.length; i++) {
    if (bins[i].weight > bestBin.weight) {
      bestBin = bins[i];
    }
  }

  // Require at least a handful of vibrant pixels (~1.5% of image) to treat as chromatic
  if (bestBin.count >= 12 && bestBin.weight > 0) {
    const r = bestBin.rSum / bestBin.weight;
    const g = bestBin.gSum / bestBin.weight;
    const b = bestBin.bSum / bestBin.weight;
    const [hue, saturation, lightness] = rgbToHsl(r, g, b);
    return {
      dominantHex: rgbToHex(r, g, b),
      hue,
      saturation,
      lightness,
    };
  }

  // Monochrome fallback: median pixel by luminance
  if (allPixels.length === 0) {
    return { dominantHex: '#E6E2DA', hue: 0, saturation: 0, lightness: 88 };
  }

  allPixels.sort((a, b) => a.luma - b.luma);
  const median = allPixels[Math.floor(allPixels.length / 2)];
  const [hue, saturation, lightness] = rgbToHsl(median.r, median.g, median.b);
  return {
    dominantHex: rgbToHex(median.r, median.g, median.b),
    hue,
    saturation,
    lightness,
  };
}

export function isMonochromeItem(item: Pick<ArtItem, 'saturation' | 'lightness'>): boolean {
  return item.saturation < 15 || item.lightness > 90 || item.lightness < 10;
}

/**
 * Deterministic Picture of the Day picker based on hashing today's local date
 * (YYYY-MM-DD) against the total archive count so it stays fixed all day.
 */
export function pickPictureOfTheDay(items: ArtItem[], localDate: string): ArtItem | null {
  if (items.length === 0) return null;

  const stable = [...items].sort((a, b) => {
    if (a.createdAt !== b.createdAt) {
      return a.createdAt < b.createdAt ? -1 : 1;
    }
    return a.id < b.id ? -1 : 1;
  });

  // FNV-1a 32-bit hash of YYYY-MM-DD
  let hash = 0x811c9dc5;
  for (let i = 0; i < localDate.length; i++) {
    hash ^= localDate.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const index = (hash >>> 0) % stable.length;
  return stable[index];
}
