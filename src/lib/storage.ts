import type { AppConfig, CapturePrefs } from '../types';
import { normalizeBoxValue, RECYCLED_BOX } from './boxes';

const CONFIG_KEY = 'kid_art_config_v1';
const CAPTURE_PREFS_KEY = 'kid_art_capture_prefs_v1';
const MIGRATION_KIDS_V1_KEY = 'kid_art_migration_roisin_oslo_v1';

export const DEFAULT_KIDS = ['Roisin', 'Oslo'];

const LEGACY_DEFAULT_KIDS = new Set(['ozzy', 'vero']);

function isLegacyDefaultKidsPair(kids: unknown): boolean {
  if (!Array.isArray(kids) || kids.length !== 2) return false;
  const normalized = kids.map((k) => String(k ?? '').trim().toLowerCase());
  return (
    normalized[0] !== normalized[1] &&
    LEGACY_DEFAULT_KIDS.has(normalized[0]) &&
    LEGACY_DEFAULT_KIDS.has(normalized[1])
  );
}

/**
 * One-time idempotent migration on app boot:
 * - Replaces legacy default ["Ozzy", "Vero"] (case-insensitive) with ["Roisin", "Oslo"].
 * - Switches legacy sticky capture kid ("Ozzy" or "Vero") to the first active kid ("Roisin").
 */
export function runStorageMigrations(): void {
  try {
    if (localStorage.getItem(MIGRATION_KIDS_V1_KEY) === 'done') {
      return;
    }

    let activeKids = [...DEFAULT_KIDS];

    const rawConfig = localStorage.getItem(CONFIG_KEY);
    if (rawConfig) {
      const parsed = JSON.parse(rawConfig) as Partial<AppConfig>;
      if (isLegacyDefaultKidsPair(parsed.kids)) {
        parsed.kids = [...DEFAULT_KIDS];
        localStorage.setItem(CONFIG_KEY, JSON.stringify(parsed));
        activeKids = [...DEFAULT_KIDS];
      } else if (Array.isArray(parsed.kids) && parsed.kids.length > 0) {
        const cleaned = parsed.kids.map((k) => String(k).trim()).filter(Boolean);
        if (cleaned.length > 0) {
          activeKids = cleaned;
        }
      }
    }

    const rawPrefs = localStorage.getItem(CAPTURE_PREFS_KEY);
    if (rawPrefs) {
      const parsedPrefs = JSON.parse(rawPrefs) as Partial<CapturePrefs>;
      const storedKid =
        typeof parsedPrefs.kid === 'string' ? parsedPrefs.kid.trim().toLowerCase() : '';
      if (LEGACY_DEFAULT_KIDS.has(storedKid)) {
        parsedPrefs.kid = activeKids[0] || DEFAULT_KIDS[0];
        localStorage.setItem(CAPTURE_PREFS_KEY, JSON.stringify(parsedPrefs));
      }
    }

    localStorage.setItem(MIGRATION_KIDS_V1_KEY, 'done');
  } catch {
    // Non-fatal if storage is restricted or malformed
  }
}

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
        box: '',
        recentBoxes: [],
        date: today,
      };
    }
    const parsed = JSON.parse(raw) as Partial<CapturePrefs>;
    const kid =
      typeof parsed.kid === 'string' && kids.includes(parsed.kid)
        ? parsed.kid
        : fallbackKid;
    const box = typeof parsed.box === 'string' ? normalizeBoxValue(parsed.box) : '';
    const recentBoxes = Array.isArray(parsed.recentBoxes)
      ? parsed.recentBoxes
          .map((b) => normalizeBoxValue(String(b)))
          .filter((b) => b && b !== RECYCLED_BOX)
          .slice(0, 12)
      : box && box !== RECYCLED_BOX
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
      box: '',
      recentBoxes: [],
      date: today,
    };
  }
}

export function saveCapturePrefs(prefs: CapturePrefs): void {
  const dedupedBoxes: string[] = [];
  const normalizedBox = normalizeBoxValue(prefs.box);
  if (normalizedBox && normalizedBox !== RECYCLED_BOX) {
    dedupedBoxes.push(normalizedBox);
  }
  for (const b of prefs.recentBoxes) {
    const clean = normalizeBoxValue(b);
    if (clean && clean !== RECYCLED_BOX && !dedupedBoxes.includes(clean)) {
      dedupedBoxes.push(clean);
    }
  }
  const normalized: CapturePrefs = {
    kid: prefs.kid,
    box: normalizedBox,
    recentBoxes: dedupedBoxes.slice(0, 12),
    date: prefs.date || getTodayLocalDate(),
  };
  localStorage.setItem(CAPTURE_PREFS_KEY, JSON.stringify(normalized));
}
