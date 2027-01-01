import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Camera,
  Check,
  CheckSquare,
  CloudUpload,
  FolderInput,
  PackageOpen,
  Palette,
  Recycle,
  RefreshCw,
  Settings,
  Sparkles,
  X,
} from 'lucide-react';
import {
  compareBoxNames,
  computeBoxStats,
  getBoxState,
  normalizeBoxValue,
  RECYCLED_BOX,
} from '../lib/boxes';
import { isMonochromeItem, pickPictureOfTheDay } from '../lib/color';
import { getTodayLocalDate } from '../lib/storage';
import type { AppConfig, ArtItem, SortMode, SyncState } from '../types';
import { MoveToBoxModal } from './MoveToBoxModal';
import { SyncPill } from './SyncPill';

const FILTER_ALL = '__ALL__';
const FILTER_UNBOXED = '__UNBOXED__';
const FILTER_RECYCLED = '__RECYCLED__';
const LONG_PRESS_MS = 450;

interface GalleryViewProps {
  items: ArtItem[];
  thumbs: Record<string, string>;
  config: AppConfig;
  syncState: SyncState;
  loadingList: boolean;
  listError: string | null;
  actionToast: { type: 'ok' | 'error'; text: string } | null;
  onDismissToast: () => void;
  onRefresh: () => void;
  onRetrySync: () => void;
  onOpenSettings: () => void;
  onOpenCapture: () => void;
  onSelectItem: (item: ArtItem) => void;
  onBulkAssignBox: (ids: string[], targetBox: string) => Promise<void>;
}

function formatReadableDate(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function CardBoxBadge({ box }: { box: string }) {
  const state = getBoxState(box);
  if (state === 'recycled') {
    return (
      <span
        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-emerald-200/80 bg-emerald-50/80 px-1.5 py-0.5 text-[10px] font-medium tracking-tight text-emerald-800"
        title="Recycled · Digital Only"
      >
        <Recycle className="h-2.5 w-2.5" />
        Recycled
      </span>
    );
  }
  if (state === 'boxed') {
    return (
      <span className="shrink-0 rounded-md border border-hairline bg-wall px-1.5 py-0.5 text-[10px] font-medium tracking-tight text-muted">
        {normalizeBoxValue(box)}
      </span>
    );
  }
  return (
    <span className="shrink-0 rounded-md border border-dashed border-hairline px-1.5 py-0.5 text-[10px] font-medium tracking-tight text-muted/70">
      Unboxed
    </span>
  );
}

function ArtCard({
  item,
  thumbUrl,
  selectMode,
  selected,
  onClick,
  onLongPress,
}: {
  item: ArtItem;
  thumbUrl?: string;
  selectMode: boolean;
  selected: boolean;
  onClick: () => void;
  onLongPress: () => void;
}) {
  const timerRef = useRef<number | null>(null);
  const startPosRef = useRef<{ x: number; y: number } | null>(null);
  const longPressedRef = useRef(false);

  function cancelPress() {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    startPosRef.current = null;
  }

  function handlePointerDown(e: React.PointerEvent<HTMLButtonElement>) {
    if (selectMode) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    longPressedRef.current = false;
    startPosRef.current = { x: e.clientX, y: e.clientY };
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      longPressedRef.current = true;
      onLongPress();
    }, LONG_PRESS_MS);
  }

  function handlePointerMove(e: React.PointerEvent<HTMLButtonElement>) {
    if (!startPosRef.current) return;
    const dx = Math.abs(e.clientX - startPosRef.current.x);
    const dy = Math.abs(e.clientY - startPosRef.current.y);
    if (dx > 10 || dy > 10) {
      cancelPress();
    }
  }

  function handleClick() {
    if (longPressedRef.current) {
      longPressedRef.current = false;
      return;
    }
    onClick();
  }

  useEffect(() => cancelPress, []);

  return (
    <button
      type="button"
      onClick={handleClick}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={cancelPress}
      onPointerCancel={cancelPress}
      onPointerLeave={cancelPress}
      onContextMenu={(e) => {
        if (selectMode || longPressedRef.current) {
          e.preventDefault();
        }
      }}
      className="group mb-4 block w-full break-inside-avoid select-none text-left focus:outline-none sm:mb-5"
    >
      <div
        className={`overflow-hidden rounded-lg border bg-paper p-2 shadow-frame transition duration-200 ${
          selected
            ? 'border-ink ring-2 ring-ink/90 shadow-frame-hover'
            : 'border-hairline/90 group-hover:-translate-y-0.5 group-hover:shadow-frame-hover'
        }`}
      >
        <div
          className="relative overflow-hidden rounded-[4px]"
          style={{
            backgroundColor: item.dominantHex || '#E6E2DA',
            minHeight: thumbUrl ? undefined : '160px',
          }}
        >
          {thumbUrl ? (
            <img
              src={thumbUrl}
              alt={item.title || `${item.kid}'s artwork`}
              loading="lazy"
              draggable={false}
              className={`block w-full object-cover transition duration-300 ${
                selected ? 'scale-[0.98] opacity-90' : 'group-hover:scale-[1.015]'
              }`}
            />
          ) : (
            <div className="flex aspect-[4/3] w-full items-center justify-center">
              <div className="h-5 w-5 animate-spin rounded-full border-2 border-white/40 border-t-white/90" />
            </div>
          )}

          {/* Selection checkmark overlay */}
          {selectMode && (
            <span
              className={`absolute left-2 top-2 flex h-6 w-6 items-center justify-center rounded-full border-2 shadow-sm transition ${
                selected
                  ? 'border-ink bg-ink text-paper'
                  : 'border-white/90 bg-ink/35 text-transparent backdrop-blur-sm'
              }`}
            >
              <Check className="h-3.5 w-3.5 stroke-[3]" />
            </span>
          )}

          {item.pending && (
            <span
              className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-full bg-ink/75 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm"
              title="Waiting to sync to Google Drive"
            >
              <CloudUpload className="h-2.5 w-2.5" />
              Queued
            </span>
          )}
        </div>

        <div className="mt-2.5 flex items-center justify-between gap-2 px-0.5">
          <div className="min-w-0">
            <div className="truncate text-xs font-medium text-ink">
              {item.title || item.kid}
            </div>
            <div className="mt-0.5 text-[11px] tabular-nums text-muted">
              {item.title ? `${item.kid} · ` : ''}
              {formatReadableDate(item.date)}
            </div>
          </div>

          <CardBoxBadge box={item.box} />
        </div>
      </div>
    </button>
  );
}

export function GalleryView({
  items,
  thumbs,
  config,
  syncState,
  loadingList,
  listError,
  actionToast,
  onDismissToast,
  onRefresh,
  onRetrySync,
  onOpenSettings,
  onOpenCapture,
  onSelectItem,
  onBulkAssignBox,
}: GalleryViewProps) {
  const [selectedKid, setSelectedKid] = useState<string>('All');
  const [selectedBox, setSelectedBox] = useState<string>(FILTER_ALL);
  const [sortMode, setSortMode] = useState<SortMode>('date');

  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [moveModalOpen, setMoveModalOpen] = useState(false);
  const [applyingBulk, setApplyingBulk] = useState(false);

  const today = getTodayLocalDate();

  const kidPills = useMemo(() => {
    const names = new Set<string>(config.kids);
    for (const item of items) {
      if (item.kid) names.add(item.kid);
    }
    return ['All', ...Array.from(names)];
  }, [config.kids, items]);

  // All-archive box inventory stats (used for Move-to-Box modal)
  const allBoxStats = useMemo(() => computeBoxStats(items), [items]);

  // Kid-scoped box stats (used for Box filter dropdown counts)
  const kidScopedItems = useMemo(
    () =>
      selectedKid === 'All' ? items : items.filter((item) => item.kid === selectedKid),
    [items, selectedKid]
  );
  const filterBoxStats = useMemo(
    () => computeBoxStats(kidScopedItems),
    [kidScopedItems]
  );

  // If the chosen named box no longer exists in the current kid filter, keep option gracefully or reset
  useEffect(() => {
    if (
      selectedBox !== FILTER_ALL &&
      selectedBox !== FILTER_UNBOXED &&
      selectedBox !== FILTER_RECYCLED
    ) {
      const stillExists = allBoxStats.namedBoxes.some((b) => b.name === selectedBox);
      if (!stillExists) {
        setSelectedBox(FILTER_ALL);
      }
    }
  }, [allBoxStats.namedBoxes, selectedBox]);

  const pictureOfTheDay = useMemo(
    () => pickPictureOfTheDay(items, today),
    [items, today]
  );

  const filteredAndSorted = useMemo(() => {
    const filtered = kidScopedItems.filter((item) => {
      const state = getBoxState(item.box);
      if (selectedBox === FILTER_ALL) return true;
      if (selectedBox === FILTER_UNBOXED) return state === 'unboxed';
      if (selectedBox === FILTER_RECYCLED) return state === 'recycled';
      return normalizeBoxValue(item.box) === selectedBox;
    });

    if (sortMode === 'color') {
      return [...filtered].sort((a, b) => {
        const aMono = isMonochromeItem(a);
        const bMono = isMonochromeItem(b);
        if (aMono !== bMono) return aMono ? 1 : -1;
        if (aMono && bMono) {
          return b.lightness - a.lightness;
        }
        if (a.hue !== b.hue) return a.hue - b.hue;
        return b.saturation - a.saturation;
      });
    }

    // Default: newest first
    return [...filtered].sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
      return 0;
    });
  }, [kidScopedItems, selectedBox, sortMode]);

  // Group order: 1. Unboxed first, 2. Named boxes naturally sorted, 3. Recycled (Digital Only) last
  const groupedByBox = useMemo(() => {
    if (sortMode !== 'box') return [];
    const unboxed: ArtItem[] = [];
    const recycled: ArtItem[] = [];
    const namedMap = new Map<string, ArtItem[]>();

    for (const item of filteredAndSorted) {
      const state = getBoxState(item.box);
      if (state === 'unboxed') {
        unboxed.push(item);
      } else if (state === 'recycled') {
        recycled.push(item);
      } else {
        const key = normalizeBoxValue(item.box);
        const arr = namedMap.get(key) || [];
        arr.push(item);
        namedMap.set(key, arr);
      }
    }

    const groups: Array<{
      key: string;
      label: string;
      kind: 'unboxed' | 'boxed' | 'recycled';
      items: ArtItem[];
    }> = [];

    if (unboxed.length > 0) {
      groups.push({ key: '__unboxed__', label: 'Unboxed', kind: 'unboxed', items: unboxed });
    }

    const sortedNamed = Array.from(namedMap.entries()).sort(([a], [b]) =>
      compareBoxNames(a, b)
    );
    for (const [name, list] of sortedNamed) {
      groups.push({ key: name, label: name, kind: 'boxed', items: list });
    }

    if (recycled.length > 0) {
      groups.push({
        key: '__recycled__',
        label: 'Recycled (Digital Only)',
        kind: 'recycled',
        items: recycled,
      });
    }

    return groups;
  }, [filteredAndSorted, sortMode]);

  function exitSelectMode() {
    setSelectMode(false);
    setSelectedIds(new Set());
    setMoveModalOpen(false);
  }

  function toggleCardSelection(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  function enterSelectWithId(id: string) {
    setSelectMode(true);
    setSelectedIds(new Set([id]));
  }

  function selectAllVisible() {
    setSelectMode(true);
    setSelectedIds(new Set(filteredAndSorted.map((i) => i.id)));
  }

  function selectAllInGroup(groupItems: ArtItem[]) {
    setSelectMode(true);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const item of groupItems) {
        next.add(item.id);
      }
      return next;
    });
  }

  async function runBulkMove(targetBox: string) {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setMoveModalOpen(false);
    setApplyingBulk(true);
    exitSelectMode();
    try {
      await onBulkAssignBox(ids, targetBox);
    } finally {
      setApplyingBulk(false);
    }
  }

  const selectedCount = selectedIds.size;

  return (
    <div className="min-h-screen bg-wall pb-28">
      {/* Minimal Header */}
      <header className="safe-top sticky top-0 z-30 border-b border-hairline/80 bg-wall/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          {selectMode ? (
            <>
              <div className="flex items-center gap-2.5">
                <span className="text-sm font-semibold tabular-nums text-ink">
                  {selectedCount} selected
                </span>
                <button
                  type="button"
                  onClick={selectAllVisible}
                  className="rounded-full border border-hairline bg-paper px-3 py-1 text-xs font-medium text-ink transition hover:bg-hairline/40"
                >
                  Select All Visible
                </button>
              </div>

              <div className="flex items-center gap-2">
                {selectedCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedIds(new Set())}
                    className="rounded-full px-3 py-1 text-xs font-medium text-muted hover:text-ink"
                  >
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  onClick={exitSelectMode}
                  className="rounded-full bg-ink px-3.5 py-1.5 text-xs font-semibold text-paper transition hover:bg-ink/90"
                >
                  Done
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="flex items-baseline gap-2.5">
                <h1 className="font-sans font-semibold text-2xl tracking-tight text-ink sm:text-[26px]">
                  Kid Art Archive
                </h1>
                {items.length > 0 && (
                  <span className="text-xs font-medium tabular-nums text-muted">
                    {items.length} {items.length === 1 ? 'piece' : 'pieces'}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <SyncPill syncState={syncState} onRetry={onRetrySync} />

                <button
                  type="button"
                  onClick={onRefresh}
                  disabled={loadingList}
                  className="rounded-full p-2 text-muted transition hover:bg-hairline/50 hover:text-ink disabled:opacity-50"
                  aria-label="Refresh archive"
                  title="Refresh from Google Drive"
                >
                  <RefreshCw className={`h-4 w-4 ${loadingList ? 'animate-spin' : ''}`} />
                </button>

                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="rounded-full p-2 text-muted transition hover:bg-hairline/50 hover:text-ink"
                  aria-label="Settings"
                  title="Settings"
                >
                  <Settings className="h-4 w-4" />
                </button>
              </div>
            </>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 pt-6 sm:px-6">
        {listError && (
          <div className="mb-5 flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
            <span>{listError}</span>
            <button
              type="button"
              onClick={onRefresh}
              className="shrink-0 font-semibold underline"
            >
              Retry
            </button>
          </div>
        )}

        {actionToast && (
          <div
            className={`mb-5 flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs font-medium ${
              actionToast.type === 'error'
                ? 'border-red-200 bg-red-50 text-red-900'
                : 'border-emerald-200 bg-emerald-50 text-emerald-900'
            }`}
          >
            <span>{actionToast.text}</span>
            <button
              type="button"
              onClick={onDismissToast}
              className="rounded p-0.5 opacity-70 hover:opacity-100"
              aria-label="Dismiss notification"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Picture of the Day */}
        {!selectMode &&
          pictureOfTheDay &&
          selectedKid === 'All' &&
          selectedBox === FILTER_ALL && (
            <section className="mb-7">
              <button
                type="button"
                onClick={() => onSelectItem(pictureOfTheDay)}
                className="group relative flex w-full flex-col overflow-hidden rounded-2xl border border-hairline bg-paper text-left shadow-frame transition duration-200 hover:shadow-frame-hover sm:flex-row sm:items-stretch"
              >
                <div
                  className="relative h-56 w-full shrink-0 overflow-hidden sm:h-auto sm:w-72 md:w-80"
                  style={{ backgroundColor: pictureOfTheDay.dominantHex }}
                >
                  {thumbs[pictureOfTheDay.id] && (
                    <img
                      src={thumbs[pictureOfTheDay.id]}
                      alt={pictureOfTheDay.title || `${pictureOfTheDay.kid}'s artwork`}
                      className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]"
                    />
                  )}
                </div>

                <div className="flex flex-1 flex-col justify-between p-5 sm:p-7">
                  <div>
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">
                      <Sparkles className="h-3.5 w-3.5 text-accent" />
                      <span>Picture of the Day</span>
                    </div>
                    <h2 className="mt-2 font-sans font-semibold text-2xl text-ink sm:text-3xl">
                      {pictureOfTheDay.title || `Untitled by ${pictureOfTheDay.kid}`}
                    </h2>
                    <p className="mt-1.5 text-sm tabular-nums text-muted">
                      {pictureOfTheDay.kid} · {formatReadableDate(pictureOfTheDay.date)}
                    </p>
                  </div>

                  <div className="mt-5 flex items-center justify-between gap-2">
                    {getBoxState(pictureOfTheDay.box) === 'recycled' ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-800">
                        <Recycle className="h-3.5 w-3.5" />
                        Recycled · Digital Only
                      </span>
                    ) : getBoxState(pictureOfTheDay.box) === 'boxed' ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-wall px-3 py-1 text-xs font-medium text-ink">
                        <Archive className="h-3.5 w-3.5 text-muted" />
                        {normalizeBoxValue(pictureOfTheDay.box)}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-hairline bg-wall/50 px-3 py-1 text-xs font-medium text-muted">
                        <PackageOpen className="h-3.5 w-3.5" />
                        Unboxed
                      </span>
                    )}
                    <span className="text-xs font-medium text-muted transition group-hover:text-ink">
                      View piece →
                    </span>
                  </div>
                </div>
              </button>
            </section>
          )}

        {/* Minimal Control Strip */}
        <section className="mb-6 flex flex-col gap-3 border-b border-hairline/80 pb-4 sm:flex-row sm:items-center sm:justify-between">
          {/* Kid filter pills */}
          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
            {kidPills.map((kid) => {
              const active = selectedKid === kid;
              return (
                <button
                  key={kid}
                  type="button"
                  onClick={() => setSelectedKid(kid)}
                  className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                    active
                      ? 'bg-ink text-paper shadow-sm'
                      : 'border border-hairline bg-paper text-muted hover:text-ink'
                  }`}
                >
                  {kid}
                </button>
              );
            })}
          </div>

          {/* Box filter + Sort mode + Select toggle */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by physical box"
              value={selectedBox}
              onChange={(e) => setSelectedBox(e.target.value)}
              className="rounded-full border border-hairline bg-paper px-3 py-1.5 text-xs font-medium tabular-nums text-ink focus:border-ink focus:outline-none"
            >
              <option value={FILTER_ALL}>
                All ({kidScopedItems.length})
              </option>
              <option value={FILTER_UNBOXED}>
                Unboxed ({filterBoxStats.unboxedCount})
              </option>
              {filterBoxStats.namedBoxes.map((b) => (
                <option key={b.name} value={b.name}>
                  {b.name} ({b.count})
                </option>
              ))}
              <option value={FILTER_RECYCLED}>
                Recycled · Digital Only ({filterBoxStats.recycledCount})
              </option>
            </select>

            <div className="inline-flex rounded-full border border-hairline bg-paper p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setSortMode('date')}
                className={`rounded-full px-3 py-1 font-medium transition ${
                  sortMode === 'date'
                    ? 'bg-ink text-paper'
                    : 'text-muted hover:text-ink'
                }`}
              >
                Date
              </button>
              <button
                type="button"
                onClick={() => setSortMode('color')}
                className={`inline-flex items-center gap-1 rounded-full px-3 py-1 font-medium transition ${
                  sortMode === 'color'
                    ? 'bg-ink text-paper'
                    : 'text-muted hover:text-ink'
                }`}
              >
                <Palette className="h-3 w-3" />
                Color
              </button>
              <button
                type="button"
                onClick={() => setSortMode('box')}
                className={`rounded-full px-3 py-1 font-medium transition ${
                  sortMode === 'box'
                    ? 'bg-ink text-paper'
                    : 'text-muted hover:text-ink'
                }`}
              >
                By Box
              </button>
            </div>

            {filteredAndSorted.length > 0 && (
              <button
                type="button"
                onClick={() => (selectMode ? exitSelectMode() : setSelectMode(true))}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                  selectMode
                    ? 'border-ink bg-ink text-paper'
                    : 'border-hairline bg-paper text-ink hover:bg-hairline/40'
                }`}
              >
                <CheckSquare className="h-3.5 w-3.5" />
                <span>{selectMode ? 'Done' : 'Select'}</span>
              </button>
            )}
          </div>
        </section>

        {/* Archive Grid or Empty State */}
        {items.length === 0 && !loadingList ? (
          <div className="mx-auto my-16 max-w-sm text-center">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-hairline bg-paper text-muted shadow-frame">
              <Camera className="h-6 w-6" />
            </div>
            <h2 className="font-sans font-semibold text-2xl text-ink">Your gallery wall is empty</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Tap the camera button to photograph a piece, auto-crop its perspective, and
              archive it directly to your Google Drive.
            </p>
            <button
              type="button"
              onClick={onOpenCapture}
              className="mt-6 inline-flex items-center gap-2 rounded-full bg-ink px-5 py-2.5 text-sm font-medium text-paper shadow-sm transition hover:bg-ink/90"
            >
              <Camera className="h-4 w-4" />
              Start Archiving
            </button>
          </div>
        ) : filteredAndSorted.length === 0 ? (
          <div className="py-16 text-center text-sm text-muted">
            No artwork matches this filter.{' '}
            <button
              type="button"
              onClick={() => {
                setSelectedKid('All');
                setSelectedBox(FILTER_ALL);
              }}
              className="font-medium text-ink underline"
            >
              Reset filters
            </button>
          </div>
        ) : sortMode === 'box' ? (
          <div className="space-y-10">
            {groupedByBox.map((group) => (
              <section key={group.key}>
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-hairline/70 pb-2">
                  <div className="flex items-center gap-2">
                    {group.kind === 'unboxed' ? (
                      <PackageOpen className="h-4 w-4 text-muted" />
                    ) : group.kind === 'recycled' ? (
                      <Recycle className="h-4 w-4 text-emerald-700" />
                    ) : (
                      <Archive className="h-4 w-4 text-muted" />
                    )}
                    <h3 className="text-sm font-semibold tracking-tight text-ink">
                      {group.label}
                    </h3>
                    <span className="text-xs tabular-nums text-muted">
                      · {group.items.length}{' '}
                      {group.items.length === 1 ? 'piece' : 'pieces'}
                    </span>
                  </div>

                  {group.kind === 'unboxed' && (
                    <button
                      type="button"
                      onClick={() => selectAllInGroup(group.items)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-paper px-3 py-1 text-xs font-medium text-ink transition hover:border-ink/40 hover:bg-wall"
                    >
                      <CheckSquare className="h-3.5 w-3.5" />
                      <span>Select All Unboxed</span>
                    </button>
                  )}
                </div>
                <div className="columns-2 gap-4 sm:columns-3 sm:gap-5 lg:columns-4">
                  {group.items.map((item) => (
                    <ArtCard
                      key={item.id}
                      item={item}
                      thumbUrl={thumbs[item.id]}
                      selectMode={selectMode}
                      selected={selectedIds.has(item.id)}
                      onClick={() =>
                        selectMode ? toggleCardSelection(item.id) : onSelectItem(item)
                      }
                      onLongPress={() => enterSelectWithId(item.id)}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <div className="columns-2 gap-4 sm:columns-3 sm:gap-5 lg:columns-4">
            {filteredAndSorted.map((item) => (
              <ArtCard
                key={item.id}
                item={item}
                thumbUrl={thumbs[item.id]}
                selectMode={selectMode}
                selected={selectedIds.has(item.id)}
                onClick={() =>
                  selectMode ? toggleCardSelection(item.id) : onSelectItem(item)
                }
                onLongPress={() => enterSelectWithId(item.id)}
              />
            ))}
          </div>
        )}
      </main>

      {/* Sticky Bottom Bulk Action Bar (Select Mode) */}
      {selectMode && (
        <div className="safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-hairline bg-paper/95 px-4 pt-3 shadow-float backdrop-blur-md">
          <div className="mx-auto flex max-w-2xl flex-wrap items-center justify-between gap-2.5">
            <span className="text-xs font-semibold tabular-nums text-ink">
              {selectedCount} selected
            </span>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={selectedCount === 0 || applyingBulk}
                onClick={() => setMoveModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-full bg-ink px-4 py-2 text-xs font-semibold text-paper shadow-sm transition hover:bg-ink/90 disabled:opacity-40"
              >
                <FolderInput className="h-3.5 w-3.5" />
                <span>Move to Box</span>
              </button>

              <button
                type="button"
                disabled={selectedCount === 0 || applyingBulk}
                onClick={() => void runBulkMove(RECYCLED_BOX)}
                className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-900 transition hover:bg-emerald-100 disabled:opacity-40"
              >
                <Recycle className="h-3.5 w-3.5" />
                <span>Recycled</span>
              </button>

              <button
                type="button"
                disabled={selectedCount === 0 || applyingBulk}
                onClick={() => void runBulkMove('')}
                className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-wall px-3.5 py-2 text-xs font-semibold text-ink transition hover:bg-hairline/40 disabled:opacity-40"
              >
                <PackageOpen className="h-3.5 w-3.5" />
                <span>Unboxed</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Move-to-Box Sheet / Modal */}
      {moveModalOpen && (
        <MoveToBoxModal
          selectedCount={selectedCount}
          namedBoxes={allBoxStats.namedBoxes}
          onAssign={(box) => void runBulkMove(box)}
          onClose={() => setMoveModalOpen(false)}
        />
      )}

      {/* Floating Action Button (FAB) — hidden during Select Mode */}
      {!selectMode && (
        <button
          type="button"
          onClick={onOpenCapture}
          aria-label="Capture new artwork"
          className="fixed bottom-6 right-6 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-ink text-paper shadow-float transition hover:scale-105 hover:bg-ink/90 active:scale-95"
        >
          <Camera className="h-6 w-6" />
        </button>
      )}
    </div>
  );
}
