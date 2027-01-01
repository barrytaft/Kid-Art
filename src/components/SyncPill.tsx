import { AlertCircle, Check, CloudUpload, RefreshCw } from 'lucide-react';
import type { SyncState } from '../types';

interface SyncPillProps {
  syncState: SyncState;
  onRetry: () => void;
  variant?: 'light' | 'dark';
}

export function SyncPill({ syncState, onRetry, variant = 'light' }: SyncPillProps) {
  const { pendingCount, uploading, failedCount, lastError } = syncState;

  const isDark = variant === 'dark';

  if (uploading && pendingCount > 0) {
    return (
      <div
        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium tracking-tight transition-colors ${
          isDark
            ? 'bg-white/15 text-white backdrop-blur-md'
            : 'border border-hairline bg-paper text-ink shadow-sm'
        }`}
        title="Uploading artwork to Google Drive"
      >
        <CloudUpload className="h-3.5 w-3.5 animate-pulse text-accent" />
        <span>Uploading <span className="tabular-nums">{pendingCount}</span>…</span>
      </div>
    );
  }

  if (failedCount > 0) {
    return (
      <button
        type="button"
        onClick={onRetry}
        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium tracking-tight transition-colors ${
          isDark
            ? 'bg-amber-500/90 text-white hover:bg-amber-500'
            : 'border border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100'
        }`}
        title={lastError || 'Tap to retry upload'}
      >
        <AlertCircle className="h-3.5 w-3.5" />
        <span>Retry <span className="tabular-nums">{failedCount}</span></span>
        <RefreshCw className="h-3 w-3 opacity-80" />
      </button>
    );
  }

  if (pendingCount > 0) {
    return (
      <button
        type="button"
        onClick={onRetry}
        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium tracking-tight transition-colors ${
          isDark
            ? 'bg-white/15 text-white backdrop-blur-md hover:bg-white/25'
            : 'border border-hairline bg-paper text-muted hover:text-ink'
        }`}
        title="Queued for upload — tap to sync now"
      >
        <CloudUpload className="h-3.5 w-3.5" />
        <span>Queued <span className="tabular-nums">{pendingCount}</span></span>
      </button>
    );
  }

  return (
    <div
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium tracking-tight ${
        isDark
          ? 'bg-white/10 text-white/80 backdrop-blur-md'
          : 'border border-hairline/80 bg-paper/80 text-muted'
      }`}
    >
      <Check className="h-3.5 w-3.5 text-emerald-600" />
      <span>Synced</span>
    </div>
  );
}
