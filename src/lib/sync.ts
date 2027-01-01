import type { AppConfig, ArtItem, PendingUpload, SyncState } from '../types';
import { apiUpload } from './api';
import {
  getAllQueuedUploads,
  markUploadComplete,
  updateQueuedUpload,
} from './db';
import { isConfigured } from './storage';

type StateListener = (state: SyncState) => void;
type ItemSyncedListener = (item: ArtItem) => void;

const MAX_BACKOFF_MS = 60_000;
const BASE_BACKOFF_MS = 2_000;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to encode image blob'));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('FileReader error'));
    reader.readAsDataURL(blob);
  });
}

class UploadSyncEngine {
  private config: AppConfig | null = null;
  private isProcessing = false;
  private retryTimer: number | null = null;
  private listeners = new Set<StateListener>();
  private itemListeners = new Set<ItemSyncedListener>();
  private state: SyncState = {
    pendingCount: 0,
    uploading: false,
    failedCount: 0,
    lastError: null,
    lastSyncedAt: null,
  };

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        void this.retryNow();
      });
    }
  }

  public setConfig(config: AppConfig): void {
    this.config = config;
    void this.refreshCounts().then(() => {
      if (isConfigured(config)) {
        void this.kick();
      }
    });
  }

  public getState(): SyncState {
    return this.state;
  }

  public subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public onItemSynced(listener: ItemSyncedListener): () => void {
    this.itemListeners.add(listener);
    return () => {
      this.itemListeners.delete(listener);
    };
  }

  private emit(patch: Partial<SyncState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  public async refreshCounts(): Promise<void> {
    const queue = await getAllQueuedUploads();
    const failedCount = queue.filter((q) => q.attempts > 0).length;
    this.emit({
      pendingCount: queue.length,
      failedCount,
      lastError: failedCount > 0 ? queue.find((q) => q.lastError)?.lastError ?? null : null,
    });
  }

  public async retryNow(): Promise<void> {
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    const queue = await getAllQueuedUploads();
    const now = Date.now();
    for (const item of queue) {
      if (item.nextRetryAt > now) {
        await updateQueuedUpload({ ...item, nextRetryAt: 0 });
      }
    }
    await this.kick();
  }

  public async kick(): Promise<void> {
    await this.refreshCounts();
    if (this.isProcessing) return;
    if (!this.config || !isConfigured(this.config)) return;

    this.isProcessing = true;
    try {
      while (true) {
        const queue = await getAllQueuedUploads();
        if (queue.length === 0) {
          this.emit({
            pendingCount: 0,
            uploading: false,
            failedCount: 0,
            lastError: null,
          });
          break;
        }

        const now = Date.now();
        const ready = queue.find((item) => item.nextRetryAt <= now);
        if (!ready) {
          const earliest = Math.min(...queue.map((q) => q.nextRetryAt));
          const delay = Math.max(500, earliest - now);
          this.scheduleNext(delay);
          this.emit({
            pendingCount: queue.length,
            uploading: false,
            failedCount: queue.filter((q) => q.attempts > 0).length,
          });
          break;
        }

        this.emit({
          pendingCount: queue.length,
          uploading: true,
          failedCount: queue.filter((q) => q.attempts > 0).length,
        });

        await this.processOne(ready);
      }
    } finally {
      this.isProcessing = false;
      await this.refreshCounts();
      this.emit({ uploading: false });
    }
  }

  private async processOne(job: PendingUpload): Promise<void> {
    if (!this.config) return;
    try {
      const fullBase64 = await blobToDataUrl(job.fullBlob);
      const res = await apiUpload(this.config, {
        id: job.id,
        kid: job.kid,
        box: job.box,
        date: job.date,
        title: job.title,
        dominantHex: job.dominantHex,
        hue: job.hue,
        saturation: job.saturation,
        lightness: job.lightness,
        fullBase64,
        thumbBase64: job.thumbDataUrl,
      });

      const updated = await markUploadComplete(job.id, {
        fileId: res.fileId,
        thumbId: res.thumbId,
        fileName: res.fileName,
        createdAt: res.createdAt,
      });

      this.emit({ lastSyncedAt: Date.now(), lastError: null });
      if (updated) {
        for (const listener of this.itemListeners) {
          listener(updated);
        }
      }
    } catch (err) {
      const attempts = job.attempts + 1;
      const backoff = Math.min(
        MAX_BACKOFF_MS,
        BASE_BACKOFF_MS * Math.pow(2, attempts - 1)
      );
      const message = err instanceof Error ? err.message : 'Upload failed';
      await updateQueuedUpload({
        ...job,
        attempts,
        nextRetryAt: Date.now() + backoff,
        lastError: message,
      });
      this.emit({ lastError: message });
    }
  }

  private scheduleNext(delayMs: number): void {
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
    }
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = null;
      void this.kick();
    }, delayMs);
  }
}

export const syncEngine = new UploadSyncEngine();
