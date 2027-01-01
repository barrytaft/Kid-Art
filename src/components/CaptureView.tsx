import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  Calendar,
  Camera,
  Check,
  Crop,
  FileText,
  ImagePlus,
  Loader2,
  Maximize2,
  PackageOpen,
  Recycle,
  RotateCcw,
  RotateCw,
  Sparkles,
  X,
} from 'lucide-react';
import {
  compareBoxNames,
  getBoxState,
  normalizeBoxValue,
  RECYCLED_BOX,
} from '../lib/boxes';
import { enqueueOptimisticArt } from '../lib/db';
import {
  captureVideoFrameToCanvas,
  defaultInsetCorners,
  detectDocumentCorners,
  fileToCanvas,
  processCapturedArtwork,
  rotateCanvas90CW,
  rotateCorners90CW,
  warmUpScanner,
} from '../lib/imagePipeline';
import {
  getTodayLocalDate,
  loadCapturePrefs,
  saveCapturePrefs,
} from '../lib/storage';
import { syncEngine } from '../lib/sync';
import type {
  AppConfig,
  ArtItem,
  CapturePrefs,
  QuadCorners,
  SyncState,
} from '../types';
import { CornerOverlay } from './CornerOverlay';
import { SyncPill } from './SyncPill';

interface CaptureViewProps {
  config: AppConfig;
  syncState: SyncState;
  existingBoxes: string[];
  onBack: () => void;
  onRetrySync: () => void;
  onToggleMlDetector: (useMl: boolean) => void;
  onOptimisticItemAdded: (item: ArtItem, thumbDataUrl: string) => void;
}

interface ReviewState {
  sourceCanvas: HTMLCanvasElement;
  corners: QuadCorners;
  noCrop: boolean;
  rotationTurns: number;
  detecting: boolean;
  detected: boolean;
  detectNote: string | null;
}

export function CaptureView({
  config,
  syncState,
  existingBoxes,
  onBack,
  onRetrySync,
  onToggleMlDetector,
  onOptimisticItemAdded,
}: CaptureViewProps) {
  const [prefs, setPrefs] = useState<CapturePrefs>(() =>
    loadCapturePrefs(config.kids)
  );
  const [title, setTitle] = useState('');
  const [showTitleInput, setShowTitleInput] = useState(false);
  const [showBoxPicker, setShowBoxPicker] = useState(false);
  const [showDatePicker, setShowDatePicker] = useState(false);

  const [review, setReview] = useState<ReviewState | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [flashToast, setFlashToast] = useState<string | null>(null);
  const [sessionCount, setSessionCount] = useState(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const detectRunIdRef = useRef(0);

  // Warm up Scanic WASM immediately when entering Capture Mode
  useEffect(() => {
    warmUpScanner();
  }, []);

  // Persist sticky capture prefs across shots & restarts
  useEffect(() => {
    saveCapturePrefs(prefs);
  }, [prefs]);

  // Keep selected kid valid if kids list changed in settings
  useEffect(() => {
    if (config.kids.length > 0 && !config.kids.includes(prefs.kid)) {
      setPrefs((prev) => ({ ...prev, kid: config.kids[0] }));
    }
  }, [config.kids, prefs.kid]);

  // Start rear camera stream via getUserMedia
  useEffect(() => {
    let active = true;

    async function startCamera() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError(
          'Live camera is unavailable in this browser. Use the photo picker button below.'
        );
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1920 },
            height: { ideal: 1440 },
          },
          audio: false,
        });

        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setCameraReady(true);
        setCameraError(null);
      } catch (err) {
        if (!active) return;
        const msg =
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'Camera permission denied. Allow camera access or use the photo button below.'
            : 'Rear camera could not start. Tap the photo button below to take or pick a picture.';
        setCameraError(msg);
      }
    }

    void startCamera();

    return () => {
      active = false;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, []);

  // Re-attach live stream to video element when returning from review mode
  useEffect(() => {
    if (!review && videoRef.current && streamRef.current) {
      if (videoRef.current.srcObject !== streamRef.current) {
        videoRef.current.srcObject = streamRef.current;
      }
      void videoRef.current.play().catch(() => {});
    }
  }, [review]);

  const runCornerDetection = useCallback(
    async (canvas: HTMLCanvasElement, useMl: boolean) => {
      const runId = ++detectRunIdRef.current;
      setReview((prev) =>
        prev
          ? {
              ...prev,
              detecting: true,
              detectNote: useMl ? 'Running ML detector…' : 'Detecting edges…',
            }
          : prev
      );

      const outcome = await detectDocumentCorners(canvas, useMl);
      if (detectRunIdRef.current !== runId) return;

      setReview((prev) => {
        if (!prev || prev.sourceCanvas !== canvas) return prev;
        return {
          ...prev,
          corners: outcome.corners,
          detecting: false,
          detected: outcome.detected,
          detectNote: outcome.detected
            ? null
            : outcome.error
              ? 'Detector fallback — drag corners or tap No Crop'
              : 'Auto-crop uncertain — adjust corners or tap No Crop',
        };
      });
    },
    []
  );

  function enterReview(canvas: HTMLCanvasElement) {
    const initialCorners = defaultInsetCorners(canvas.width, canvas.height);
    setReview({
      sourceCanvas: canvas,
      corners: initialCorners,
      noCrop: false,
      rotationTurns: 0,
      detecting: true,
      detected: false,
      detectNote: config.useMlDetector ? 'Running ML detector…' : 'Detecting edges…',
    });
    void runCornerDetection(canvas, config.useMlDetector);
  }

  function handleRotate90() {
    if (!review) return;
    // Cancel any in-flight detection tied to the pre-rotation canvas
    detectRunIdRef.current += 1;
    const oldHeight = review.sourceCanvas.height;
    const rotatedCanvas = rotateCanvas90CW(review.sourceCanvas);
    const rotatedCorners = rotateCorners90CW(review.corners, oldHeight);
    setReview({
      ...review,
      sourceCanvas: rotatedCanvas,
      corners: rotatedCorners,
      rotationTurns: (review.rotationTurns + 1) % 4,
      detecting: false,
      detectNote: null,
    });
  }

  function handleRetake() {
    detectRunIdRef.current += 1;
    setReview(null);
  }

  function handleShutter() {
    const video = videoRef.current;
    if (!video || video.readyState < 2) {
      fileInputRef.current?.click();
      return;
    }
    const canvas = captureVideoFrameToCanvas(video);
    enterReview(canvas);
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const canvas = await fileToCanvas(file);
      enterReview(canvas);
    } catch (err) {
      setFlashToast(err instanceof Error ? err.message : 'Could not open image');
    }
  }

  function handleToggleMl() {
    const nextMl = !config.useMlDetector;
    onToggleMlDetector(nextMl);
    if (review) {
      void runCornerDetection(review.sourceCanvas, nextMl);
    }
  }

  /**
   * Zero-lag Save & Next:
   * Immediately returns UI to live viewfinder (<50ms) while warping, resizing,
   * color-sampling, and pushing to IndexedDB + background sync queue asynchronously.
   */
  function handleSaveAndNext() {
    if (!review) return;

    const normalizedBox = normalizeBoxValue(prefs.box);
    const snapshot = {
      sourceCanvas: review.sourceCanvas,
      corners: review.corners,
      noCrop: review.noCrop,
      kid: prefs.kid,
      box: normalizedBox,
      date: prefs.date || getTodayLocalDate(),
      title: title.trim(),
    };

    // Remember physical named box in recentBoxes and clear optional title immediately
    if (normalizedBox && normalizedBox !== RECYCLED_BOX) {
      setPrefs((prev) => ({
        ...prev,
        box: normalizedBox,
        recentBoxes: [
          normalizedBox,
          ...prev.recentBoxes.filter((b) => b !== normalizedBox),
        ].slice(0, 12),
      }));
    }
    setTitle('');
    setShowTitleInput(false);
    setSessionCount((c) => c + 1);

    // Return immediately to live viewfinder for zero-lag batch capture
    setReview(null);
    setFlashToast('Saved — ready for next');
    window.setTimeout(() => {
      setFlashToast((cur) => (cur === 'Saved — ready for next' ? null : cur));
    }, 1800);

    // Detach heavy image warp/encode/IndexedDB work onto microtask/async pipeline
    void (async () => {
      try {
        const pendingUpload = await processCapturedArtwork(snapshot);
        const optimisticItem = await enqueueOptimisticArt(pendingUpload);
        onOptimisticItemAdded(optimisticItem, pendingUpload.thumbDataUrl);
        void syncEngine.kick();
      } catch (err) {
        setFlashToast(
          err instanceof Error ? `Save failed: ${err.message}` : 'Failed to save artwork'
        );
      }
    })();
  }

  const boxSuggestions = Array.from(
    new Set(
      [...prefs.recentBoxes, ...existingBoxes]
        .map((b) => normalizeBoxValue(b))
        .filter((b) => b && b !== RECYCLED_BOX)
    )
  ).sort(compareBoxNames);

  const currentBoxState = getBoxState(prefs.box);
  const currentBoxLabel =
    currentBoxState === 'unboxed'
      ? 'Unboxed'
      : currentBoxState === 'recycled'
        ? 'Recycled'
        : normalizeBoxValue(prefs.box);

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-[#11100F] text-white">
      {/* Sticky Top Bar (persists across shots) */}
      <header className="safe-top z-30 border-b border-white/10 bg-[#141311]/95 px-3 pb-2.5 backdrop-blur-md">
        <div className="mx-auto flex max-w-3xl flex-col gap-2">
          {/* Row 1: Back, Kid 1-tap toggle, Sync pill */}
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-white/20"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Gallery</span>
            </button>

            {/* 1-tap Kid Toggle */}
            <div className="no-scrollbar flex items-center gap-1 overflow-x-auto rounded-full bg-white/10 p-0.5">
              {config.kids.map((kid) => {
                const active = prefs.kid === kid;
                return (
                  <button
                    key={kid}
                    type="button"
                    onClick={() => setPrefs((p) => ({ ...p, kid }))}
                    className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition ${
                      active
                        ? 'bg-white text-ink shadow-sm'
                        : 'text-white/75 hover:text-white'
                    }`}
                  >
                    {kid}
                  </button>
                );
              })}
            </div>

            <SyncPill syncState={syncState} onRetry={onRetrySync} variant="dark" />
          </div>

          {/* Row 2: Box pill, Date pill, Optional Title toggle */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setShowBoxPicker((v) => !v);
                setShowDatePicker(false);
              }}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition ${
                showBoxPicker
                  ? 'border-white bg-white text-ink'
                  : currentBoxState === 'recycled'
                    ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30'
                    : currentBoxState === 'unboxed'
                      ? 'border-dashed border-white/25 bg-white/5 text-white/85 hover:bg-white/15'
                      : 'border-white/20 bg-white/10 text-white hover:bg-white/15'
              }`}
            >
              {currentBoxState === 'recycled' ? (
                <Recycle className="h-3.5 w-3.5" />
              ) : currentBoxState === 'unboxed' ? (
                <PackageOpen className="h-3.5 w-3.5" />
              ) : (
                <Archive className="h-3.5 w-3.5" />
              )}
              <span>{currentBoxLabel}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowDatePicker((v) => !v);
                setShowBoxPicker(false);
              }}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium tabular-nums transition ${
                showDatePicker
                  ? 'border-white bg-white text-ink'
                  : 'border-white/20 bg-white/10 text-white/90 hover:bg-white/15'
              }`}
            >
              <Calendar className="h-3.5 w-3.5" />
              <span>
                {prefs.date === getTodayLocalDate() ? 'Today' : prefs.date}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setShowTitleInput((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition ${
                showTitleInput || title
                  ? 'border-white/60 bg-white/20 text-white'
                  : 'border-white/15 bg-white/5 text-white/75 hover:bg-white/15'
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              <span>{title ? title : 'Note'}</span>
            </button>

            {sessionCount > 0 && (
              <span className="ml-auto text-[11px] font-medium tabular-nums text-white/55">
                {sessionCount} snapped
              </span>
            )}
          </div>

          {/* Collapsible Box Picker */}
          {showBoxPicker && (
            <div className="rounded-xl border border-white/15 bg-[#1D1C19] p-3">
              {/* Quick states: Unboxed & Recycled */}
              <div className="mb-2.5 flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setPrefs((p) => ({ ...p, box: '' }));
                    setShowBoxPicker(false);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition ${
                    currentBoxState === 'unboxed'
                      ? 'bg-white text-ink'
                      : 'bg-white/10 text-white/85 hover:bg-white/20'
                  }`}
                >
                  <PackageOpen className="h-3 w-3" />
                  <span>Unboxed</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPrefs((p) => ({ ...p, box: RECYCLED_BOX }));
                    setShowBoxPicker(false);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition ${
                    currentBoxState === 'recycled'
                      ? 'bg-emerald-400 text-ink'
                      : 'bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30'
                  }`}
                >
                  <Recycle className="h-3 w-3" />
                  <span>Recycled (Digital Only)</span>
                </button>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  autoFocus
                  placeholder="Type a box name (e.g. Attic 1, Office 7)…"
                  value={currentBoxState === 'boxed' ? prefs.box : ''}
                  onChange={(e) => setPrefs((p) => ({ ...p, box: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      setPrefs((p) => ({ ...p, box: normalizeBoxValue(p.box) }));
                      setShowBoxPicker(false);
                    }
                  }}
                  className="flex-1 rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 text-sm text-white placeholder:text-white/40 focus:border-white/40 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    setPrefs((p) => ({ ...p, box: normalizeBoxValue(p.box) }));
                    setShowBoxPicker(false);
                  }}
                  className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-ink"
                >
                  Done
                </button>
              </div>
              {boxSuggestions.length > 0 && (
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {boxSuggestions.slice(0, 10).map((boxName) => (
                    <button
                      key={boxName}
                      type="button"
                      onClick={() => {
                        setPrefs((p) => ({ ...p, box: boxName }));
                        setShowBoxPicker(false);
                      }}
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition ${
                        normalizeBoxValue(prefs.box) === boxName
                          ? 'bg-white text-ink'
                          : 'bg-white/10 text-white/80 hover:bg-white/20'
                      }`}
                    >
                      <Archive className="h-3 w-3 opacity-70" />
                      {boxName}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Collapsible Date Picker */}
          {showDatePicker && (
            <div className="flex items-center gap-2 rounded-xl border border-white/15 bg-[#1D1C19] p-2.5">
              <input
                type="date"
                value={prefs.date}
                onChange={(e) =>
                  setPrefs((p) => ({
                    ...p,
                    date: e.target.value || getTodayLocalDate(),
                  }))
                }
                className="flex-1 rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 text-sm text-white focus:border-white/40 focus:outline-none"
              />
              <button
                type="button"
                onClick={() =>
                  setPrefs((p) => ({ ...p, date: getTodayLocalDate() }))
                }
                className="rounded-lg bg-white/10 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-white/20"
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => setShowDatePicker(false)}
                className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-ink"
              >
                Done
              </button>
            </div>
          )}

          {/* Optional Collapsible Title / Note Field */}
          {showTitleInput && (
            <div className="flex items-center gap-2">
              <input
                type="text"
                autoFocus
                placeholder="Optional title or note (clears after save)…"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') setShowTitleInput(false);
                }}
                className="flex-1 rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 text-sm text-white placeholder:text-white/40 focus:border-white/40 focus:outline-none"
              />
              {title && (
                <button
                  type="button"
                  onClick={() => setTitle('')}
                  className="rounded-lg p-1.5 text-white/60 hover:text-white"
                  aria-label="Clear title"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          )}
        </div>
      </header>

      {/* Center Stage: Live Viewfinder (kept mounted for 0ms return) + Perspective Crop Review */}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {flashToast && !review && (
          <div className="pointer-events-none absolute left-1/2 top-4 z-30 -translate-x-1/2 rounded-full bg-emerald-600/95 px-4 py-1.5 text-xs font-semibold text-white shadow-lg backdrop-blur-sm">
            {flashToast}
          </div>
        )}

        {/* Live camera viewfinder stays mounted so returning via Save & Next has zero restart delay */}
        <div
          className={`relative flex h-full w-full items-center justify-center bg-black ${
            review ? 'invisible' : 'visible'
          }`}
        >
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            className={`h-full w-full object-cover ${
              cameraReady && !cameraError ? 'opacity-100' : 'opacity-0'
            }`}
          />

          {/* Subtle framing guide in viewfinder */}
          {cameraReady && !cameraError && !review && (
            <div className="pointer-events-none absolute inset-6 rounded-xl border border-white/20 sm:inset-10" />
          )}

          {cameraError && !review && (
            <div className="absolute inset-0 flex flex-col items-center justify-center px-6 text-center">
              <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-white/10 text-white/80">
                <Camera className="h-7 w-7" />
              </div>
              <p className="max-w-xs text-sm leading-relaxed text-white/80">
                {cameraError}
              </p>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="mt-5 inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-ink shadow-lg"
              >
                <ImagePlus className="h-4 w-4" />
                Take / Choose Photo
              </button>
            </div>
          )}
        </div>

        {review && (
          <div className="absolute inset-0 z-20 flex h-full w-full flex-col bg-[#11100F]">
            {/* Subtle status banner over review canvas */}
            {(review.detecting || review.detectNote) && !review.noCrop && (
              <div className="pointer-events-none absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full bg-[#141311]/85 px-3.5 py-1.5 text-xs font-medium text-white/90 shadow-lg backdrop-blur-md">
                {review.detecting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{review.detectNote}</span>
              </div>
            )}

            <CornerOverlay
              sourceCanvas={review.sourceCanvas}
              corners={review.corners}
              noCrop={review.noCrop}
              onChange={(corners) =>
                setReview((prev) => (prev ? { ...prev, corners } : prev))
              }
            />
          </div>
        )}
      </div>

      {/* Bottom Controls */}
      <footer className="safe-bottom z-30 border-t border-white/10 bg-[#141311]/95 px-4 pt-3 backdrop-blur-md">
        <div className="mx-auto max-w-xl">
          {review ? (
            <div className="flex flex-col gap-3">
              {/* Secondary toggles: Retake, Rotate 90°, ML Detector, No Crop */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleRetake}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/5 px-3 py-2 text-xs font-medium text-white transition hover:bg-white/15"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Retake
                  </button>

                  <button
                    type="button"
                    onClick={handleRotate90}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-3 py-2 text-xs font-semibold text-white transition hover:bg-white/20 active:scale-95"
                    title="Rotate image 90° clockwise"
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                    <span>Rotate 90°</span>
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleToggleMl}
                    disabled={review.detecting || review.noCrop}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-2 text-xs font-medium transition disabled:opacity-45 ${
                      config.useMlDetector
                        ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200'
                        : 'border-white/20 bg-white/5 text-white/85 hover:bg-white/15'
                    }`}
                    title="Toggle Scanic ML neural corner detector"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>{config.useMlDetector ? 'ML On' : 'ML Off'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setReview((prev) =>
                        prev ? { ...prev, noCrop: !prev.noCrop } : prev
                      )
                    }
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-2 text-xs font-semibold transition ${
                      review.noCrop
                        ? 'border-white bg-white text-ink'
                        : 'border-white/20 bg-white/10 text-white hover:bg-white/20'
                    }`}
                  >
                    {review.noCrop ? (
                      <Maximize2 className="h-3.5 w-3.5" />
                    ) : (
                      <Crop className="h-3.5 w-3.5" />
                    )}
                    <span>No Crop</span>
                  </button>
                </div>
              </div>

              {/* Single prominent Save & Next button */}
              <button
                type="button"
                onClick={handleSaveAndNext}
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-white py-3.5 text-base font-semibold tracking-tight text-ink shadow-lg transition hover:bg-white/95 active:scale-[0.99]"
              >
                <Check className="h-5 w-5" />
                <span>Save &amp; Next</span>
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-4 py-1">
              {/* File / Native Camera Fallback */}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex h-12 w-12 items-center justify-center rounded-full border border-white/20 bg-white/10 text-white transition hover:bg-white/20"
                aria-label="Pick photo or use system camera"
                title="Upload photo or use native camera"
              >
                <ImagePlus className="h-5 w-5" />
              </button>

              {/* Main Shutter Button */}
              <button
                type="button"
                onClick={handleShutter}
                aria-label="Capture photo"
                className="flex h-[72px] w-[72px] items-center justify-center rounded-full border-4 border-white/90 bg-white/15 p-1 transition active:scale-95"
              >
                <span className="block h-full w-full rounded-full bg-white" />
              </button>

              {/* Quick ML Toggle right in viewfinder */}
              <button
                type="button"
                onClick={handleToggleMl}
                className={`flex h-12 w-12 flex-col items-center justify-center rounded-full border text-[10px] font-semibold transition ${
                  config.useMlDetector
                    ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200'
                    : 'border-white/20 bg-white/10 text-white/75 hover:bg-white/20'
                }`}
                title={
                  config.useMlDetector
                    ? 'ML corner detector enabled'
                    : 'Classical edge detector enabled (tap for ML)'
                }
              >
                <Sparkles className="h-4 w-4" />
                <span className="mt-0.5 leading-none">ML</span>
              </button>
            </div>
          )}
        </div>
      </footer>

      {/* Hidden native camera / file fallback input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleFileChange}
        className="hidden"
      />
    </div>
  );
}
