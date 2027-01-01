import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Archive,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Image as ImageIcon,
  Loader2,
  PackageOpen,
  Pencil,
  Recycle,
  RotateCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  apiDelete,
  apiGetFull,
  apiReplaceImage,
  apiUpdateMeta,
  getDriveViewUrl,
} from '../lib/api';
import {
  getBoxState,
  normalizeBoxValue,
  RECYCLED_BOX,
} from '../lib/boxes';
import {
  deleteCachedItem,
  getQueuedUpload,
  putCachedItem,
  putCachedThumb,
  updatePendingUploadImages,
  updatePendingUploadMeta,
  updateSyncedItemImageIds,
} from '../lib/db';
import { rotateImageToJpegs } from '../lib/imagePipeline';
import type { AppConfig, ArtItem } from '../types';

interface LightboxProps {
  item: ArtItem;
  items: ArtItem[];
  thumbUrl?: string;
  config: AppConfig;
  existingBoxes: string[];
  onClose: () => void;
  onSelect: (item: ArtItem) => void;
  onUpdated: (item: ArtItem) => void;
  onThumbUpdated: (id: string, thumbDataUrl: string) => void;
  onDeleted: (id: string) => void;
}

type RotationDeg = 0 | 90 | 180 | 270;

const ROTATION_DEBOUNCE_MS = 1200;

// Keep loaded full-res data URLs cached in memory for the current session
const fullResSessionCache = new Map<string, string>();

export function Lightbox({
  item,
  items,
  thumbUrl,
  config,
  existingBoxes,
  onClose,
  onSelect,
  onUpdated,
  onThumbUpdated,
  onDeleted,
}: LightboxProps) {
  const [fullUrl, setFullUrl] = useState<string | null>(() =>
    item.fileId ? fullResSessionCache.get(item.fileId) ?? null : null
  );
  const [loadingFull, setLoadingFull] = useState(false);
  const [fullError, setFullError] = useState<string | null>(null);

  const [editing, setEditing] = useState(false);
  const [editKid, setEditKid] = useState(item.kid);
  const [editBox, setEditBox] = useState(item.box);
  const [editDate, setEditDate] = useState(item.date);
  const [editTitle, setEditTitle] = useState(item.title);
  const [savingMeta, setSavingMeta] = useState(false);
  const [metaError, setMetaError] = useState<string | null>(null);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [downloading, setDownloading] = useState(false);

  // Rotation state (supports rapid multi-taps with 1.2s auto-commit debounce or manual Save Rotation)
  const [pendingRotationDeg, setPendingRotationDeg] = useState<RotationDeg>(0);
  const [savingRotation, setSavingRotation] = useState(false);
  const [rotationError, setRotationError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const currentItemRef = useRef(item);
  const pendingRotationRef = useRef<RotationDeg>(0);
  const rotationTimerRef = useRef<number | null>(null);
  const committingIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    currentItemRef.current = item;
  }, [item]);

  const currentIdx = items.findIndex((i) => i.id === item.id);
  const prevItem = currentIdx > 0 ? items[currentIdx - 1] : null;
  const nextItem =
    currentIdx >= 0 && currentIdx < items.length - 1 ? items[currentIdx + 1] : null;

  const commitRotation = useCallback(
    async (targetItem: ArtItem, netDeg: 90 | 180 | 270) => {
      if (committingIdsRef.current.has(targetItem.id)) return;
      committingIdsRef.current.add(targetItem.id);

      const isStillViewing = () =>
        mountedRef.current && currentItemRef.current.id === targetItem.id;

      if (isStillViewing()) {
        setSavingRotation(true);
        setRotationError(null);
      }

      try {
        // Case A: Still waiting in local pending upload queue (not yet on Drive)
        const queued =
          targetItem.pending || !targetItem.fileId
            ? await getQueuedUpload(targetItem.id)
            : undefined;

        if (queued?.fullBlob) {
          const rotated = await rotateImageToJpegs(queued.fullBlob, netDeg);
          await updatePendingUploadImages(
            targetItem.id,
            rotated.fullBlob,
            rotated.thumbDataUrl
          );
          onThumbUpdated(targetItem.id, rotated.thumbDataUrl);
          if (isStillViewing()) {
            setFullUrl(rotated.fullDataUrl);
            setPendingRotationDeg(0);
            pendingRotationRef.current = 0;
          }
          return;
        }

        // Case B: Synced on Google Drive — ensure full-res is loaded, rotate, cache thumb immediately, replace on Drive
        if (!targetItem.fileId) {
          throw new Error('Original image is not available to rotate.');
        }

        let sourceFull = fullResSessionCache.get(targetItem.fileId);
        if (!sourceFull) {
          const fetched = await apiGetFull(config, targetItem.fileId);
          sourceFull = fetched.dataUrl;
          fullResSessionCache.set(targetItem.fileId, sourceFull);
        }

        const rotated = await rotateImageToJpegs(sourceFull, netDeg);

        // Update local IndexedDB thumbnail & gallery state immediately
        await putCachedThumb(targetItem.id, rotated.thumbDataUrl);
        onThumbUpdated(targetItem.id, rotated.thumbDataUrl);
        if (isStillViewing()) {
          setFullUrl(rotated.fullDataUrl);
          setPendingRotationDeg(0);
          pendingRotationRef.current = 0;
        }

        const res = await apiReplaceImage(config, {
          id: targetItem.id,
          fullBase64: rotated.fullDataUrl,
          thumbBase64: rotated.thumbDataUrl,
        });

        fullResSessionCache.delete(targetItem.fileId);
        fullResSessionCache.set(res.fileId, rotated.fullDataUrl);

        const updated = await updateSyncedItemImageIds(
          targetItem.id,
          res.fileId,
          res.thumbId,
          rotated.thumbDataUrl
        );
        onUpdated(
          updated ?? {
            ...targetItem,
            fileId: res.fileId,
            thumbId: res.thumbId,
          }
        );
      } catch (err) {
        if (isStillViewing()) {
          setRotationError(
            err instanceof Error ? err.message : 'Could not save rotated image.'
          );
        }
      } finally {
        committingIdsRef.current.delete(targetItem.id);
        if (isStillViewing()) {
          setSavingRotation(false);
        }
      }
    },
    [config, onThumbUpdated, onUpdated]
  );

  const flushPendingRotation = useCallback(() => {
    if (rotationTimerRef.current !== null) {
      window.clearTimeout(rotationTimerRef.current);
      rotationTimerRef.current = null;
    }
    const deg = pendingRotationRef.current;
    if (deg !== 0) {
      const target = currentItemRef.current;
      pendingRotationRef.current = 0;
      setPendingRotationDeg(0);
      void commitRotation(target, deg);
    }
  }, [commitRotation]);

  // Flush any pending rotation if Lightbox unmounts
  useEffect(() => {
    return () => {
      if (rotationTimerRef.current !== null) {
        window.clearTimeout(rotationTimerRef.current);
        rotationTimerRef.current = null;
      }
      const deg = pendingRotationRef.current;
      if (deg !== 0) {
        pendingRotationRef.current = 0;
        void commitRotation(currentItemRef.current, deg);
      }
    };
  }, [commitRotation]);

  // Reset inline editor & rotation UI state only when switching to a different artwork
  useEffect(() => {
    setEditing(false);
    setConfirmDelete(false);
    setMetaError(null);
    setRotationError(null);
    setPendingRotationDeg(0);
    pendingRotationRef.current = 0;
    setSavingRotation(committingIdsRef.current.has(item.id));
    setEditKid(item.kid);
    setEditBox(item.box);
    setEditDate(item.date);
    setEditTitle(item.title);
  }, [item.id]);

  // Load full-resolution image (local queue Blob if pending, else Drive via getFull)
  useEffect(() => {
    setFullError(null);

    let revokedBlobUrl: string | null = null;
    let cancelled = false;

    async function loadImage() {
      // If the item is still in the local queue, show its local full-res Blob immediately!
      if (item.pending || !item.fileId) {
        const queued = await getQueuedUpload(item.id);
        if (!cancelled && queued?.fullBlob) {
          revokedBlobUrl = URL.createObjectURL(queued.fullBlob);
          setFullUrl(revokedBlobUrl);
        } else if (!cancelled) {
          setFullUrl(null);
        }
        return;
      }

      const cached = fullResSessionCache.get(item.fileId);
      if (cached) {
        setFullUrl(cached);
        return;
      }

      setFullUrl(null);
      setLoadingFull(true);
      try {
        const res = await apiGetFull(config, item.fileId);
        if (!cancelled) {
          fullResSessionCache.set(item.fileId, res.dataUrl);
          setFullUrl(res.dataUrl);
        }
      } catch (err) {
        if (!cancelled) {
          setFullError(
            err instanceof Error ? err.message : 'Could not load full-resolution image.'
          );
        }
      } finally {
        if (!cancelled) {
          setLoadingFull(false);
        }
      }
    }

    void loadImage();

    return () => {
      cancelled = true;
      if (revokedBlobUrl) {
        URL.revokeObjectURL(revokedBlobUrl);
      }
    };
  }, [item.id, item.fileId, item.pending, config]);

  const handleClose = useCallback(() => {
    flushPendingRotation();
    onClose();
  }, [flushPendingRotation, onClose]);

  const handleNavigate = useCallback(
    (target: ArtItem) => {
      flushPendingRotation();
      onSelect(target);
    },
    [flushPendingRotation, onSelect]
  );

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (editing) return;
      if (e.key === 'Escape') handleClose();
      if (e.key === 'ArrowLeft' && prevItem) handleNavigate(prevItem);
      if (e.key === 'ArrowRight' && nextItem) handleNavigate(nextItem);
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [editing, handleClose, handleNavigate, prevItem, nextItem]);

  function handleTapRotate90() {
    if (savingRotation) return;
    setRotationError(null);
    const nextDeg = (((pendingRotationRef.current + 90) % 360) as RotationDeg);
    pendingRotationRef.current = nextDeg;
    setPendingRotationDeg(nextDeg);

    if (rotationTimerRef.current !== null) {
      window.clearTimeout(rotationTimerRef.current);
      rotationTimerRef.current = null;
    }

    if (nextDeg !== 0) {
      const targetItem = item;
      rotationTimerRef.current = window.setTimeout(() => {
        rotationTimerRef.current = null;
        const degToCommit = pendingRotationRef.current;
        if (degToCommit !== 0 && currentItemRef.current.id === targetItem.id) {
          pendingRotationRef.current = 0;
          setPendingRotationDeg(0);
          void commitRotation(targetItem, degToCommit);
        }
      }, ROTATION_DEBOUNCE_MS);
    }
  }

  async function handleRetryFull() {
    if (!item.fileId) return;
    setLoadingFull(true);
    setFullError(null);
    try {
      const res = await apiGetFull(config, item.fileId);
      fullResSessionCache.set(item.fileId, res.dataUrl);
      setFullUrl(res.dataUrl);
    } catch (err) {
      setFullError(
        err instanceof Error ? err.message : 'Could not load full-resolution image.'
      );
    } finally {
      setLoadingFull(false);
    }
  }

  async function handleDownload() {
    setDownloading(true);
    try {
      let src = fullUrl;
      if (!src && item.fileId && !item.pending) {
        try {
          const res = await apiGetFull(config, item.fileId);
          fullResSessionCache.set(item.fileId, res.dataUrl);
          setFullUrl(res.dataUrl);
          src = res.dataUrl;
        } catch {
          src = thumbUrl ?? null;
        }
      }
      if (!src) src = thumbUrl ?? null;
      if (!src) return;

      const fileName =
        item.fileName ||
        `${item.date}_${item.kid}_${item.box || 'art'}.jpg`.replace(/\s+/g, '-');

      // Convert data URLs to Blob URLs so multi-MB downloads never truncate in Chrome/Safari
      let href = src;
      let tempObjectUrl: string | null = null;
      if (src.startsWith('data:')) {
        const commaIdx = src.indexOf(',');
        const header = src.slice(5, commaIdx);
        const mime = header.split(';')[0] || 'image/jpeg';
        const binary = atob(src.slice(commaIdx + 1));
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i);
        }
        tempObjectUrl = URL.createObjectURL(new Blob([bytes], { type: mime }));
        href = tempObjectUrl;
      }

      const link = document.createElement('a');
      link.href = href;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();

      if (tempObjectUrl) {
        window.setTimeout(() => URL.revokeObjectURL(tempObjectUrl!), 5000);
      }
    } finally {
      setDownloading(false);
    }
  }

  function startEditing() {
    setEditKid(item.kid);
    setEditBox(item.box);
    setEditDate(item.date);
    setEditTitle(item.title);
    setMetaError(null);
    setConfirmDelete(false);
    setEditing(true);
  }

  async function handleSaveMeta(e: FormEvent) {
    e.preventDefault();
    setSavingMeta(true);
    setMetaError(null);
    const patch = {
      kid: editKid.trim() || item.kid,
      box: normalizeBoxValue(editBox),
      date: editDate || item.date,
      title: editTitle.trim(),
    };

    try {
      if (item.pending || !item.fileId) {
        await updatePendingUploadMeta(item.id, patch);
        onUpdated({ ...item, ...patch });
      } else {
        const updated = await apiUpdateMeta(config, { id: item.id, ...patch });
        await putCachedItem({ ...updated, pending: false });
        onUpdated({ ...updated, pending: false });
      }
      setEditing(false);
    } catch (err) {
      setMetaError(err instanceof Error ? err.message : 'Failed to save changes.');
    } finally {
      setSavingMeta(false);
    }
  }

  async function handleDelete() {
    if (rotationTimerRef.current !== null) {
      window.clearTimeout(rotationTimerRef.current);
      rotationTimerRef.current = null;
    }
    pendingRotationRef.current = 0;
    setPendingRotationDeg(0);
    setDeleting(true);
    try {
      if (!item.pending && item.fileId) {
        await apiDelete(config, item.id);
      }
      await deleteCachedItem(item.id);
      onDeleted(item.id);
      onClose();
    } catch (err) {
      setMetaError(err instanceof Error ? err.message : 'Failed to delete piece.');
      setConfirmDelete(false);
    } finally {
      setDeleting(false);
    }
  }

  const displaySrc = fullUrl || thumbUrl;
  const kidOptions = Array.from(new Set([...config.kids, item.kid].filter(Boolean)));
  const isSidewaysPreview = pendingRotationDeg === 90 || pendingRotationDeg === 270;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[#141311]/95 text-white backdrop-blur-md"
      role="dialog"
      aria-modal="true"
    >
      {/* Top toolbar */}
      <div className="safe-top flex flex-wrap items-center justify-between gap-2 px-4 pb-3">
        <div className="flex items-center gap-2">
          {savingRotation && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 px-2.5 py-1 text-xs font-medium text-emerald-200">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Saving rotation…
            </span>
          )}
          {!savingRotation && pendingRotationDeg !== 0 && (
            <button
              type="button"
              onClick={flushPendingRotation}
              className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-semibold text-ink shadow-sm transition hover:bg-white/90"
            >
              <Check className="h-3.5 w-3.5" />
              Save Rotation ({pendingRotationDeg}°)
            </button>
          )}
          {!savingRotation && loadingFull && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-xs text-white/80">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Loading full-res…
            </span>
          )}
          {!loadingFull && fullError && item.fileId && (
            <button
              type="button"
              onClick={handleRetryFull}
              className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-medium text-white hover:bg-white/25"
            >
              <ImageIcon className="h-3.5 w-3.5" />
              Load Full-Res
            </button>
          )}
          {item.pending && !savingRotation && (
            <span className="rounded-full bg-amber-500/20 px-2.5 py-1 text-xs font-medium text-amber-200">
              Uploading to Drive…
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {displaySrc && (
            <button
              type="button"
              onClick={handleTapRotate90}
              disabled={savingRotation}
              className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-xs font-medium text-white/90 transition hover:bg-white/20 active:scale-95 disabled:opacity-50"
              title="Rotate 90° clockwise"
            >
              <RotateCw className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Rotate 90°</span>
            </button>
          )}
          {item.fileId && (
            <a
              href={getDriveViewUrl(item.fileId)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-xs font-medium text-white/90 transition hover:bg-white/20"
              title="Open original file in Google Drive"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Open in Drive</span>
            </a>
          )}
          {(displaySrc || item.fileId) && (
            <button
              type="button"
              onClick={() => void handleDownload()}
              disabled={downloading}
              className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-xs font-medium text-white/90 transition hover:bg-white/20 disabled:opacity-60"
              title="Download full-resolution JPEG"
            >
              {downloading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">
                {downloading ? 'Preparing…' : 'Download'}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={handleClose}
            className="ml-1 rounded-full bg-white/10 p-2 text-white/90 transition hover:bg-white/20"
            aria-label="Close viewer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {rotationError && (
        <div className="mx-auto mb-2 max-w-md rounded-full bg-red-500/20 px-4 py-1 text-xs text-red-200">
          {rotationError}
        </div>
      )}

      {/* Main artwork stage */}
      <div
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden px-3 py-2 sm:px-14"
        onClick={(e) => {
          if (e.target === e.currentTarget && !editing) handleClose();
        }}
      >
        {prevItem && !editing && (
          <button
            type="button"
            onClick={() => handleNavigate(prevItem)}
            className="absolute left-3 top-1/2 z-10 hidden -translate-y-1/2 rounded-full bg-white/10 p-2.5 text-white/80 transition hover:bg-white/20 hover:text-white sm:flex"
            aria-label="Previous artwork"
          >
            <ChevronLeft className="h-6 w-6" />
          </button>
        )}

        <div className="relative flex max-h-full max-w-full items-center justify-center">
          {displaySrc ? (
            <img
              src={displaySrc}
              alt={item.title || `${item.kid}'s artwork`}
              className="rounded-sm object-contain shadow-2xl transition-transform duration-150"
              style={{
                backgroundColor: item.dominantHex,
                transform:
                  pendingRotationDeg !== 0
                    ? `rotate(${pendingRotationDeg}deg)`
                    : undefined,
                maxHeight: isSidewaysPreview
                  ? 'min(calc(100vw - 3rem), calc(100vh - 15rem))'
                  : 'calc(100vh - 14rem)',
                maxWidth: isSidewaysPreview
                  ? 'calc(100vh - 15rem)'
                  : '100%',
              }}
            />
          ) : (
            <div
              className="flex h-64 w-64 items-center justify-center rounded-lg"
              style={{ backgroundColor: item.dominantHex }}
            >
              <Loader2 className="h-7 w-7 animate-spin text-white/80" />
            </div>
          )}
        </div>

        {nextItem && !editing && (
          <button
            type="button"
            onClick={() => handleNavigate(nextItem)}
            className="absolute right-3 top-1/2 z-10 hidden -translate-y-1/2 rounded-full bg-white/10 p-2.5 text-white/80 transition hover:bg-white/20 hover:text-white sm:flex"
            aria-label="Next artwork"
          >
            <ChevronRight className="h-6 w-6" />
          </button>
        )}
      </div>

      {/* Subtle metadata footer or inline editor */}
      <div className="safe-bottom border-t border-white/10 bg-[#141311]/90 px-4 pt-3.5 sm:px-6">
        <div className="mx-auto max-w-3xl">
          {metaError && (
            <div className="mb-3 rounded-lg bg-red-500/20 px-3 py-2 text-xs text-red-200">
              {metaError}
            </div>
          )}

          {editing ? (
            <form onSubmit={handleSaveMeta} className="space-y-3 pb-1">
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div>
                  <label className="mb-1 block text-[11px] uppercase tracking-wider text-white/50">
                    Artist
                  </label>
                  <select
                    value={editKid}
                    onChange={(e) => setEditKid(e.target.value)}
                    className="w-full rounded-lg border border-white/15 bg-white/10 px-2.5 py-1.5 text-sm text-white focus:border-white/40 focus:outline-none"
                  >
                    {kidOptions.map((k) => (
                      <option key={k} value={k} className="bg-[#1C1B19] text-white">
                        {k}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] uppercase tracking-wider text-white/50">
                    Physical Box
                  </label>
                  <input
                    type="text"
                    list="lightbox-box-list"
                    value={editBox}
                    onChange={(e) => setEditBox(e.target.value)}
                    placeholder="Unboxed (or Attic 1…)"
                    className="w-full rounded-lg border border-white/15 bg-white/10 px-2.5 py-1.5 text-sm text-white placeholder:text-white/40 focus:border-white/40 focus:outline-none"
                  />
                  <datalist id="lightbox-box-list">
                    {existingBoxes.map((b) => (
                      <option key={b} value={b} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] uppercase tracking-wider text-white/50">
                    Date
                  </label>
                  <input
                    type="date"
                    value={editDate}
                    onChange={(e) => setEditDate(e.target.value)}
                    className="w-full rounded-lg border border-white/15 bg-white/10 px-2.5 py-1.5 text-sm tabular-nums text-white focus:border-white/40 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-[11px] uppercase tracking-wider text-white/50">
                    Title / Note
                  </label>
                  <input
                    type="text"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    placeholder="Optional title"
                    className="w-full rounded-lg border border-white/15 bg-white/10 px-2.5 py-1.5 text-sm text-white placeholder:text-white/40 focus:border-white/40 focus:outline-none"
                  />
                </div>
              </div>

              {/* Quick box state & existing box shortcuts */}
              <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
                <button
                  type="button"
                  onClick={() => setEditBox('')}
                  className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                    getBoxState(editBox) === 'unboxed'
                      ? 'bg-white text-ink'
                      : 'bg-white/10 text-white/80 hover:bg-white/20'
                  }`}
                >
                  <PackageOpen className="h-3 w-3" />
                  Unboxed
                </button>
                <button
                  type="button"
                  onClick={() => setEditBox(RECYCLED_BOX)}
                  className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                    getBoxState(editBox) === 'recycled'
                      ? 'bg-emerald-400 text-ink'
                      : 'bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30'
                  }`}
                >
                  <Recycle className="h-3 w-3" />
                  Recycled · Digital Only
                </button>
                {existingBoxes.slice(0, 8).map((boxName) => (
                  <button
                    key={boxName}
                    type="button"
                    onClick={() => setEditBox(boxName)}
                    className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                      normalizeBoxValue(editBox) === boxName
                        ? 'bg-white text-ink'
                        : 'bg-white/10 text-white/75 hover:bg-white/20'
                    }`}
                  >
                    <Archive className="h-3 w-3 opacity-70" />
                    {boxName}
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-between pt-1">
                {confirmDelete ? (
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-red-300">Trash Drive file?</span>
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={handleDelete}
                      className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-500 disabled:opacity-60"
                    >
                      {deleting ? 'Deleting…' : 'Confirm Delete'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="rounded-lg px-2 py-1.5 text-xs text-white/70 hover:text-white"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-red-300 hover:bg-red-500/15"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete
                  </button>
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditing(false)}
                    className="rounded-lg px-3 py-1.5 text-xs font-medium text-white/70 hover:text-white"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingMeta}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-white px-4 py-1.5 text-xs font-semibold text-ink hover:bg-white/90 disabled:opacity-60"
                  >
                    {savingMeta ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Check className="h-3.5 w-3.5" />
                    )}
                    Save
                  </button>
                </div>
              </div>
            </form>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span
                    className="h-3 w-3 shrink-0 rounded-full ring-1 ring-white/30"
                    style={{ backgroundColor: item.dominantHex }}
                    title={`Dominant color ${item.dominantHex}`}
                  />
                  <span className="text-sm font-semibold tracking-tight text-white">
                    {item.kid}
                  </span>
                  <span className="text-white/30">·</span>
                  <span className="text-sm tabular-nums text-white/75">{item.date}</span>
                  {getBoxState(item.box) === 'recycled' ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/35 bg-emerald-500/20 px-2.5 py-0.5 text-xs font-semibold tracking-wide text-emerald-200">
                      <Recycle className="h-3 w-3" />
                      Recycled · Digital Only
                    </span>
                  ) : getBoxState(item.box) === 'boxed' ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-0.5 text-xs font-semibold tracking-wide text-white">
                      <Archive className="h-3 w-3 text-white/75" />
                      {normalizeBoxValue(item.box)}
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={startEditing}
                      className="inline-flex items-center gap-1 rounded-full border border-dashed border-white/25 px-2.5 py-0.5 text-xs font-medium text-white/65 transition hover:border-white/50 hover:text-white"
                    >
                      <PackageOpen className="h-3 w-3" />
                      Unboxed
                    </button>
                  )}
                </div>
                {item.title && (
                  <p className="mt-1 truncate text-sm text-white/70">{item.title}</p>
                )}
              </div>

              <button
                type="button"
                onClick={startEditing}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/5 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-white/15"
              >
                <Pencil className="h-3.5 w-3.5" />
                Edit
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
