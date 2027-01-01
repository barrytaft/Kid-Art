import { useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { apiPing } from '../lib/api';
import { clearThumbCache } from '../lib/db';
import { DEFAULT_KIDS } from '../lib/storage';
import type { AppConfig } from '../types';

interface SettingsModalProps {
  config: AppConfig;
  onSave: (config: AppConfig) => void;
  onClose: () => void;
  onThumbCacheCleared: () => void;
}

export function SettingsModal({
  config,
  onSave,
  onClose,
  onThumbCacheCleared,
}: SettingsModalProps) {
  const [apiUrl, setApiUrl] = useState(config.apiUrl);
  const [passcode, setPasscode] = useState(config.passcode);
  const [showPasscode, setShowPasscode] = useState(false);
  const [kids, setKids] = useState<string[]>(config.kids);
  const [newKid, setNewKid] = useState('');
  const [useMlDetector, setUseMlDetector] = useState(config.useMlDetector);

  const [testing, setTesting] = useState(false);
  const [testMessage, setTestMessage] = useState<{ ok: boolean; text: string } | null>(
    null
  );
  const [clearingCache, setClearingCache] = useState(false);

  function addKid() {
    const clean = newKid.trim();
    if (!clean) return;
    if (!kids.includes(clean)) {
      setKids([...kids, clean]);
    }
    setNewKid('');
  }

  function removeKid(name: string) {
    if (kids.length <= 1) return;
    setKids(kids.filter((k) => k !== name));
  }

  async function handleTest() {
    setTesting(true);
    setTestMessage(null);
    try {
      await apiPing({ apiUrl: apiUrl.trim(), passcode });
      setTestMessage({ ok: true, text: 'Connection verified.' });
    } catch (err) {
      setTestMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'Connection failed.',
      });
    } finally {
      setTesting(false);
    }
  }

  async function handleClearThumbs() {
    setClearingCache(true);
    try {
      await clearThumbCache();
      onThumbCacheCleared();
    } finally {
      setClearingCache(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    onSave({
      apiUrl: apiUrl.trim(),
      passcode,
      kids: kids.length > 0 ? kids : [...DEFAULT_KIDS],
      useMlDetector,
    });
    onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink/40 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-hairline bg-paper p-6 shadow-float sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-5 flex items-center justify-between">
          <h2 className="text-lg font-semibold tracking-tight text-ink">Settings</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-muted hover:bg-wall hover:text-ink"
            aria-label="Close settings"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-6">
          {/* Kids list */}
          <section>
            <label className="mb-2 block text-xs font-medium uppercase tracking-wider text-muted">
              Artists (Kids)
            </label>
            <div className="mb-2.5 flex flex-wrap gap-2">
              {kids.map((kid) => (
                <span
                  key={kid}
                  className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-wall px-3 py-1 text-sm font-medium text-ink"
                >
                  {kid}
                  {kids.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeKid(kid)}
                      className="text-muted hover:text-red-600"
                      aria-label={`Remove ${kid}`}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </span>
              ))}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                placeholder="Add another artist name…"
                value={newKid}
                onChange={(e) => setNewKid(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addKid();
                  }
                }}
                className="flex-1 rounded-xl border border-hairline bg-wall px-3 py-2 text-sm text-ink placeholder:text-muted/60 focus:border-ink focus:bg-paper focus:outline-none"
              />
              <button
                type="button"
                onClick={addKid}
                className="inline-flex items-center gap-1 rounded-xl border border-hairline bg-wall px-3 py-2 text-sm font-medium text-ink hover:bg-hairline/40"
              >
                <Plus className="h-4 w-4" />
                <span>Add</span>
              </button>
            </div>
          </section>

          {/* Scanner detector toggle */}
          <section className="rounded-xl border border-hairline bg-wall/70 p-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-1.5 text-sm font-medium text-ink">
                  <Sparkles className="h-4 w-4 text-accent" />
                  <span>ML Corner Detector (scanic)</span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-muted">
                  Uses the optional neural corner detector (~1.7 MB lazy-loaded) when
                  classical edge detection misses low-contrast paper or busy tables.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={useMlDetector}
                onClick={() => setUseMlDetector((v) => !v)}
                className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                  useMlDetector ? 'bg-ink' : 'bg-hairline'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-paper shadow transition-transform ${
                    useMlDetector ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          </section>

          {/* Backend connection */}
          <section className="space-y-3 border-t border-hairline pt-5">
            <div className="text-xs font-medium uppercase tracking-wider text-muted">
              Google Apps Script Backend
            </div>
            <div>
              <label className="mb-1 block text-xs text-muted">Web App URL</label>
              <input
                type="url"
                required
                value={apiUrl}
                onChange={(e) => setApiUrl(e.target.value)}
                className="w-full rounded-xl border border-hairline bg-wall px-3 py-2 text-sm text-ink focus:border-ink focus:bg-paper focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-muted">Passcode</label>
              <div className="relative">
                <input
                  type={showPasscode ? 'text' : 'password'}
                  required
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  className="w-full rounded-xl border border-hairline bg-wall px-3 py-2 pr-10 text-sm text-ink focus:border-ink focus:bg-paper focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPasscode((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-muted hover:text-ink"
                >
                  {showPasscode ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            {testMessage && (
              <div
                className={`flex items-center gap-2 rounded-xl px-3 py-2 text-xs ${
                  testMessage.ok
                    ? 'border border-emerald-200 bg-emerald-50 text-emerald-900'
                    : 'border border-red-200 bg-red-50 text-red-800'
                }`}
              >
                {testMessage.ok && <CheckCircle2 className="h-4 w-4 text-emerald-600" />}
                <span>{testMessage.text}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={handleTest}
                disabled={testing}
                className="inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-wall px-3 py-2 text-xs font-medium text-ink hover:bg-hairline/40 disabled:opacity-60"
              >
                {testing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Test Connection</span>
              </button>

              <button
                type="button"
                onClick={handleClearThumbs}
                disabled={clearingCache}
                className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-muted hover:bg-wall hover:text-ink"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{clearingCache ? 'Clearing…' : 'Clear Thumbnail Cache'}</span>
              </button>
            </div>
          </section>

          <div className="flex justify-end gap-2.5 border-t border-hairline pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-hairline px-4 py-2 text-sm font-medium text-muted hover:text-ink"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-ink px-5 py-2 text-sm font-medium text-paper hover:bg-ink/90"
            >
              Save Changes
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
