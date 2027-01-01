export interface ArtItem {
  id: string;
  kid: string;
  box: string;
  date: string; // YYYY-MM-DD
  title: string;
  dominantHex: string;
  hue: number; // 0-360
  saturation: number; // 0-100
  lightness: number; // 0-100
  fileId: string;
  thumbId: string;
  fileName: string;
  createdAt: string;
  pending?: boolean;
}

export interface PendingUpload {
  id: string;
  kid: string;
  box: string;
  date: string;
  title: string;
  dominantHex: string;
  hue: number;
  saturation: number;
  lightness: number;
  fullBlob: Blob;
  thumbDataUrl: string;
  createdAt: string;
  attempts: number;
  nextRetryAt: number;
  lastError?: string;
}

export interface AppConfig {
  apiUrl: string;
  passcode: string;
  kids: string[];
  useMlDetector: boolean;
}

export interface CapturePrefs {
  kid: string;
  box: string;
  recentBoxes: string[];
  date: string;
}

export type SortMode = 'date' | 'color' | 'box';

export interface SyncState {
  pendingCount: number;
  uploading: boolean;
  failedCount: number;
  lastError: string | null;
  lastSyncedAt: number | null;
}

export interface Point2D {
  x: number;
  y: number;
}

export interface QuadCorners {
  topLeft: Point2D;
  topRight: Point2D;
  bottomRight: Point2D;
  bottomLeft: Point2D;
}

export interface DominantColorResult {
  dominantHex: string;
  hue: number;
  saturation: number;
  lightness: number;
}
