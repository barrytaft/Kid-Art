import type { AppConfig, CapturePrefs } from '../types';

const CONFIG_KEY = 'kid_art_config_v1';
const CAPTURE_PREFS_KEY = 'kid_art_capture_prefs_v1';

export const DEFAULT_KIDS = ['Ozzy', 'Vero'];

export function getTodayLocalDate(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function loadConfig(): AppConfig {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) {
      return {
        apiUrl: '',
        passcode: '',
        kids: [...DEFAULT_KIDS],
        useMlDetector: false,
      };
    }
    const parsed = JSON.parse(raw) as Partial<AppConfig>;
    const kids =
      Array.isArray(parsed.kids) && parsed.kids.length > 0
        ? parsed.kids.map((k) => String(k).trim()).filter(Boolean)
        : [...DEFAULT_KIDS];
    return {
      apiUrl: typeof parsed.apiUrl === 'string' ? parsed.apiUrl.trim() : '',
      passcode: typeof parsed.passcode === 'string' ? parsed.passcode : '',
      kids: kids.length > 0 ? kids : [...DEFAULT_KIDS],
      useMlDetector: Boolean(parsed.useMlDetector),
    };
  } catch {
    return {
      apiUrl: '',
      passcode: '',
      kids: [...DEFAULT_KIDS],
      useMlDetector: false,
    };
  }
}

export function saveConfig(config: AppConfig): void {
  const cleanKids = config.kids.map((k) => k.trim()).filter(Boolean);
  const normalized: AppConfig = {
    apiUrl: config.apiUrl.trim(),
    passcode: config.passcode,
    kids: cleanKids.length > 0 ? cleanKids : [...DEFAULT_KIDS],
    useMlDetector: Boolean(config.useMlDetector),
  };
  localStorage.setItem(CONFIG_KEY, JSON.stringify(normalized));
}

export function isConfigured(config: AppConfig): boolean {
  return Boolean(config.apiUrl && config.passcode);
}

export function loadCapturePrefs(kids: string[]): CapturePrefs {
  const fallbackKid = kids[0] || DEFAULT_KIDS[0];
  const today = getTodayLocalDate();
  try {
    const raw = localStorage.getItem(CAPTURE_PREFS_KEY);
    if (!raw) {
      return {
        kid: fallbackKid,
        box: 'Box 01',
        recentBoxes: ['Box 01'],
        date: today,
      };
    }
    const parsed = JSON.parse(raw) as Partial<CapturePrefs>;
    const kid =
      typeof parsed.kid === 'string' && kids.includes(parsed.kid)
        ? parsed.kid
        : fallbackKid;
    const box = typeof parsed.box === 'string' ? parsed.box : 'Box 01';
    const recentBoxes = Array.isArray(parsed.recentBoxes)
      ? parsed.recentBoxes.map((b) => String(b).trim()).filter(Boolean).slice(0, 12)
      : box
        ? [box]
        : [];
    const date =
      typeof parsed.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date)
        ? parsed.date
        : today;
    return { kid, box, recentBoxes, date };
  } catch {
    return {
      kid: fallbackKid,
      box: 'Box 01',
      recentBoxes: ['Box 01'],
      date: today,
    };
  }
}

export function saveCapturePrefs(prefs: CapturePrefs): void {
  const dedupedBoxes: string[] = [];
  const trimmedBox = prefs.box.trim();
  if (trimmedBox) {
    dedupedBoxes.push(trimmedBox);
  }
  for (const b of prefs.recentBoxes) {
    const clean = b.trim();
    if (clean && !dedupedBoxes.includes(clean)) {
      dedupedBoxes.push(clean);
    }
  }
  const normalized: CapturePrefs = {
    kid: prefs.kid,
    box: trimmedBox,
    recentBoxes: dedupedBoxes.slice(0, 12),
    date: prefs.date || getTodayLocalDate(),
  };
  localStorage.setItem(CAPTURE_PREFS_KEY, JSON.stringify(normalized));
}
