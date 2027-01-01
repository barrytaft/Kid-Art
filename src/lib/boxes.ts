import type { ArtItem } from '../types';

export const RECYCLED_BOX = 'Recycled';

export type BoxState = 'unboxed' | 'recycled' | 'boxed';

export function normalizeBoxValue(raw: string | undefined | null): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  if (trimmed.toLowerCase() === 'recycled') return RECYCLED_BOX;
  return trimmed;
}

export function getBoxState(raw: string | undefined | null): BoxState {
  const normalized = normalizeBoxValue(raw);
  if (!normalized) return 'unboxed';
  if (normalized === RECYCLED_BOX) return 'recycled';
  return 'boxed';
}

export function compareBoxNames(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

export interface NamedBoxCount {
  name: string;
  count: number;
}

export interface BoxInventoryStats {
  unboxedCount: number;
  recycledCount: number;
  namedBoxes: NamedBoxCount[];
}

export function computeBoxStats(items: ArtItem[]): BoxInventoryStats {
  let unboxedCount = 0;
  let recycledCount = 0;
  const counts = new Map<string, number>();

  for (const item of items) {
    const normalized = normalizeBoxValue(item.box);
    if (!normalized) {
      unboxedCount += 1;
    } else if (normalized === RECYCLED_BOX) {
      recycledCount += 1;
    } else {
      counts.set(normalized, (counts.get(normalized) ?? 0) + 1);
    }
  }

  const namedBoxes = Array.from(counts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => compareBoxNames(a.name, b.name));

  return { unboxedCount, recycledCount, namedBoxes };
}
