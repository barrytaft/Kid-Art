import { useMemo, useState } from 'react';
import {
  Archive,
  Camera,
  CloudUpload,
  Palette,
  RefreshCw,
  Settings,
  Sparkles,
} from 'lucide-react';
import { isMonochromeItem, pickPictureOfTheDay } from '../lib/color';
import { getTodayLocalDate } from '../lib/storage';
import type { AppConfig, ArtItem, SortMode, SyncState } from '../types';
import { SyncPill } from './SyncPill';

interface GalleryViewProps {
  items: ArtItem[];
  thumbs: Record<string, string>;
  config: AppConfig;
  syncState: SyncState;
  loadingList: boolean;
  listError: string | null;
  onRefresh: () => void;
  onRetrySync: () => void;
  onOpenSettings: () => void;
  onOpenCapture: () => void;
  onSelectItem: (item: ArtItem) => void;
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

function ArtCard({
  item,
  thumbUrl,
  onClick,
}: {
  item: ArtItem;
  thumbUrl?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group mb-4 block w-full break-inside-avoid text-left focus:outline-none sm:mb-5"
    >
      <div className="overflow-hidden rounded-lg border border-hairline/90 bg-paper p-2 shadow-frame transition duration-200 group-hover:-translate-y-0.5 group-hover:shadow-frame-hover">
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
              className="block w-full object-cover transition duration-300 group-hover:scale-[1.015]"
            />
          ) : (
            <div className="flex aspect-[4/3] w-full items-center justify-center">
              <div className="h-5 w-5 rounded-full border-2 border-white/40 border-t-white/90 animate-spin" />
            </div>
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
            <div className="mt-0.5 text-[11px] text-muted">
              {item.title ? `${item.kid} · ` : ''}
              {formatReadableDate(item.date)}
            </div>
          </div>

          {item.box && (
            <span className="shrink-0 rounded-md border border-hairline bg-wall px-1.5 py-0.5 text-[10px] font-medium tracking-tight text-muted">
              {item.box}
            </span>
          )}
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
  onRefresh,
  onRetrySync,
  onOpenSettings,
  onOpenCapture,
  onSelectItem,
}: GalleryViewProps) {
  const [selectedKid, setSelectedKid] = useState<string>('All');
  const [selectedBox, setSelectedBox] = useState<string>('All');
  const [sortMode, setSortMode] = useState<SortMode>('date');

  const today = getTodayLocalDate();

  const kidPills = useMemo(() => {
    const names = new Set<string>(config.kids);
    for (const item of items) {
      if (item.kid) names.add(item.kid);
    }
    return ['All', ...Array.from(names)];
  }, [config.kids, items]);

  const boxOptions = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) {
      if (item.box) set.add(item.box);
    }
    return Array.from(set).sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
    );
  }, [items]);

  const pictureOfTheDay = useMemo(
    () => pickPictureOfTheDay(items, today),
    [items, today]
  );

  const filteredAndSorted = useMemo(() => {
    const filtered = items.filter((item) => {
      if (selectedKid !== 'All' && item.kid !== selectedKid) return false;
      if (selectedBox !== 'All' && item.box !== selectedBox) return false;
      return true;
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
  }, [items, selectedKid, selectedBox, sortMode]);

  const groupedByBox = useMemo(() => {
    if (sortMode !== 'box') return [];
    const groups = new Map<string, ArtItem[]>();
    for (const item of filteredAndSorted) {
      const key = item.box || 'Unboxed';
      const arr = groups.get(key) || [];
      arr.push(item);
      groups.set(key, arr);
    }
    return Array.from(groups.entries()).sort(([a], [b]) => {
      if (a === 'Unboxed') return 1;
      if (b === 'Unboxed') return -1;
      return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
    });
  }, [filteredAndSorted, sortMode]);

  return (
    <div className="min-h-screen bg-wall pb-28">
      {/* Minimal Header */}
      <header className="safe-top sticky top-0 z-30 border-b border-hairline/80 bg-wall/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-baseline gap-2.5">
            <h1 className="font-serif text-2xl tracking-tight text-ink sm:text-[26px]">
              Kid Art Archive
            </h1>
            {items.length > 0 && (
              <span className="text-xs font-medium text-muted">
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

        {/* Picture of the Day */}
        {pictureOfTheDay && selectedKid === 'All' && selectedBox === 'All' && (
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
                  <h2 className="mt-2 font-serif text-2xl text-ink sm:text-3xl">
                    {pictureOfTheDay.title || `Untitled by ${pictureOfTheDay.kid}`}
                  </h2>
                  <p className="mt-1.5 text-sm text-muted">
                    {pictureOfTheDay.kid} · {formatReadableDate(pictureOfTheDay.date)}
                  </p>
                </div>

                <div className="mt-5 flex items-center justify-between gap-2">
                  {pictureOfTheDay.box ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-wall px-3 py-1 text-xs font-medium text-ink">
                      <Archive className="h-3.5 w-3.5 text-muted" />
                      {pictureOfTheDay.box}
                    </span>
                  ) : (
                    <span />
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

          {/* Box filter + Sort mode */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by physical box"
              value={selectedBox}
              onChange={(e) => setSelectedBox(e.target.value)}
              className="rounded-full border border-hairline bg-paper px-3 py-1.5 text-xs font-medium text-ink focus:border-ink focus:outline-none"
            >
              <option value="All">All Boxes</option>
              {boxOptions.map((box) => (
                <option key={box} value={box}>
                  {box}
                </option>
              ))}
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
          </div>
        </section>

        {/* Archive Grid or Empty State */}
        {items.length === 0 && !loadingList ? (
          <div className="mx-auto my-16 max-w-sm text-center">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-hairline bg-paper text-muted shadow-frame">
              <Camera className="h-6 w-6" />
            </div>
            <h2 className="font-serif text-2xl text-ink">Your gallery wall is empty</h2>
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
                setSelectedBox('All');
              }}
              className="font-medium text-ink underline"
            >
              Reset filters
            </button>
          </div>
        ) : sortMode === 'box' ? (
          <div className="space-y-10">
            {groupedByBox.map(([boxLabel, boxItems]) => (
              <section key={boxLabel}>
                <div className="mb-4 flex items-center justify-between border-b border-hairline/70 pb-2">
                  <div className="flex items-center gap-2">
                    <Archive className="h-4 w-4 text-muted" />
                    <h3 className="text-sm font-semibold tracking-tight text-ink">
                      {boxLabel}
                    </h3>
                  </div>
                  <span className="text-xs text-muted">
                    {boxItems.length} {boxItems.length === 1 ? 'piece' : 'pieces'}
                  </span>
                </div>
                <div className="columns-2 gap-4 sm:columns-3 sm:gap-5 lg:columns-4">
                  {boxItems.map((item) => (
                    <ArtCard
                      key={item.id}
                      item={item}
                      thumbUrl={thumbs[item.id]}
                      onClick={() => onSelectItem(item)}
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
                onClick={() => onSelectItem(item)}
              />
            ))}
          </div>
        )}
      </main>

      {/* Floating Action Button (FAB) to jump straight into Capture Mode */}
      <button
        type="button"
        onClick={onOpenCapture}
        aria-label="Capture new artwork"
        className="fixed bottom-6 right-6 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-ink text-paper shadow-float transition hover:scale-105 hover:bg-ink/90 active:scale-95"
      >
        <Camera className="h-6 w-6" />
      </button>
    </div>
  );
}
