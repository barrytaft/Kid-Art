import { useState, type FormEvent } from 'react';
import { CheckCircle2, Eye, EyeOff, Loader2, ShieldCheck } from 'lucide-react';
import { apiPing } from '../lib/api';
import type { AppConfig } from '../types';

interface SetupModalProps {
  initialConfig: AppConfig;
  onComplete: (config: AppConfig) => void;
}

export function SetupModal({ initialConfig, onComplete }: SetupModalProps) {
  const [apiUrl, setApiUrl] = useState(initialConfig.apiUrl);
  const [passcode, setPasscode] = useState(initialConfig.passcode);
  const [showPasscode, setShowPasscode] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testOk, setTestOk] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleTest() {
    setError(null);
    setTestOk(false);
    const trimmedUrl = apiUrl.trim();
    if (!trimmedUrl) {
      setError('Enter your Google Apps Script Web App URL first.');
      return;
    }
    if (!passcode) {
      setError('Enter your shared passcode.');
      return;
    }
    setTesting(true);
    try {
      await apiPing({ apiUrl: trimmedUrl, passcode });
      setTestOk(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connection test failed.');
    } finally {
      setTesting(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmedUrl = apiUrl.trim();
    if (!trimmedUrl || !passcode) {
      setError('Both Web App URL and Passcode are required.');
      return;
    }
    onComplete({
      ...initialConfig,
      apiUrl: trimmedUrl,
      passcode,
    });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl border border-hairline bg-paper p-6 shadow-float sm:p-8">
        <div className="mb-6">
          <div className="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-wall border border-hairline text-ink">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-ink">
            Connect Your Google Drive
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-muted">
            Paste your private Google Apps Script Web App URL and passcode. Credentials stay
            strictly on this device.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="setup-url"
              className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-muted"
            >
              Apps Script Web App URL
            </label>
            <input
              id="setup-url"
              type="url"
              required
              placeholder="https://script.google.com/macros/s/.../exec"
              value={apiUrl}
              onChange={(e) => {
                setApiUrl(e.target.value);
                setTestOk(false);
              }}
              className="w-full rounded-xl border border-hairline bg-wall px-3.5 py-2.5 text-sm text-ink placeholder:text-muted/60 focus:border-ink focus:bg-paper focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="setup-passcode"
              className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-muted"
            >
              Passcode
            </label>
            <div className="relative">
              <input
                id="setup-passcode"
                type={showPasscode ? 'text' : 'password'}
                required
                placeholder="APP_PASSCODE value"
                value={passcode}
                onChange={(e) => {
                  setPasscode(e.target.value);
                  setTestOk(false);
                }}
                className="w-full rounded-xl border border-hairline bg-wall px-3.5 py-2.5 pr-10 text-sm text-ink placeholder:text-muted/60 focus:border-ink focus:bg-paper focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPasscode((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-muted hover:text-ink"
                aria-label={showPasscode ? 'Hide passcode' : 'Show passcode'}
              >
                {showPasscode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs leading-relaxed text-red-800">
              {error}
            </div>
          )}

          {testOk && (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-900">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              <span>Connection verified! Ready to archive artwork.</span>
            </div>
          )}

          <div className="flex flex-col gap-2.5 pt-2 sm:flex-row">
            <button
              type="button"
              onClick={handleTest}
              disabled={testing}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-hairline bg-wall px-4 py-2.5 text-sm font-medium text-ink transition hover:bg-hairline/40 disabled:opacity-60"
            >
              {testing && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{testing ? 'Testing…' : 'Test Connection'}</span>
            </button>
            <button
              type="submit"
              className="inline-flex flex-1 items-center justify-center rounded-xl bg-ink px-4 py-2.5 text-sm font-medium text-paper transition hover:bg-ink/90"
            >
              Save & Continue
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
