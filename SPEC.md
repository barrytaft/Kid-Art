# SPEC.md — Kid Art Archiver (PWA + Google Apps Script)

## Goal

A minimal, ultra-fast Progressive Web App (PWA) for photographing kids' artwork, auto-cropping perspective, archiving full-res JPEGs into personal Google Drive with physical box-location metadata, and browsing the archive in a clean, gallery-grade viewer.

Primary priorities: **zero waiting during capture**, **minimal UI**, **reliable Drive archival**, and **100% private storage**.

---

## Tech Stack

- **Frontend:** Vite + React + TypeScript + Tailwind CSS (static SPA/PWA, deployable to Cloudflare Pages or GitHub Pages).
- **Scanner / Perspective Crop:** `scanic` (WASM edge detection, perspective warp, and touch-friendly corner editor; support optional `detector: 'ml'` toggle if classical edge detection misses).
- **Local Cache & Offline Queue:** IndexedDB (via `idb` or clean native wrapper) for instant optimistic saves, background upload queue, and permanent thumbnail caching.
- **Backend:** Single-file Google Apps Script (`backend/Code.gs`) deployed as a Web App (`Execute as: Me`, `Who has access: Anyone`) gated by a shared passcode stored in `PropertiesService`.

---

## Google Drive Storage Layout

Root folder: `Kids Art/` (auto-created on first run if missing)

- `ArtIndex` (Google Sheet with header row):
  `id | kid | box | date | title | dominantHex | hue | saturation | lightness | fileId | thumbId | fileName | createdAt`
- `{Kid}/{YYYY}/{YYYY-MM-DD}_{BoxSlug}_{shortId}.jpg` (full-res cropped JPEG, max 2400px long edge, quality 0.85)
- `_thumbs/{id}.jpg` (400px wide thumbnail, quality 0.75)

---

## Backend API Contract (`backend/Code.gs`)

**CRITICAL CORS & Concurrency Rules:**

- Apps Script does NOT support CORS `OPTIONS` preflight. Never write `doOptions`.
- All frontend requests MUST use `POST` with `headers: { "Content-Type": "text/plain;charset=utf-8" }`, `redirect: "follow"`, and `body: JSON.stringify({ passcode, action, ... })`.
- Always respond via `ContentService.createTextOutput(JSON.stringify(res)).setMimeType(ContentService.MimeType.JSON)`.
- Wrap all Sheet/Drive write operations in `LockService.getScriptLock()` (`waitLock(15000)`).

**Actions:**

1. `ping`: validates passcode, returns `{ ok: true }`.
2. `list`: returns all rows from `ArtIndex` as JSON array (`items`) sorted newest-first.
3. `upload`: accepts `{ id, kid, box, date, title, dominantHex, hue, saturation, lightness, fullBase64, thumbBase64 }`.
   - Saves full image into `Kids Art/{kid}/{YYYY}/` and thumb into `Kids Art/_thumbs/`.
   - Appends row to `ArtIndex`.
   - Returns `{ ok: true, id, fileId, thumbId }`.
4. `getThumbs`: accepts `{ ids: string[] }` (max 15 per batch). Returns `{ ok: true, thumbs: { [id]: base64DataUrl } }`.
5. `getFull`: accepts `{ fileId: string }`. Returns `{ ok: true, dataUrl: string, driveUrl: string }`.
6. `updateMeta`: accepts `{ id, kid?, box?, date?, title? }` to update a row in `ArtIndex` (e.g., if art moves boxes).
7. `delete`: removes row from `ArtIndex` and trashes the Drive files.

Include a short `README.md` with exact 5-step instructions to paste `Code.gs`, set `APP_PASSCODE` in Script Properties, and deploy as Web App.

---

## Client-Side Image Pipeline (Must Be Fast)

1. **Capture:** Full-bleed mobile viewfinder (`getUserMedia` rear camera, `facingMode: "environment"`, with `<input type="file" accept="image/*" capture="environment">` fallback).
2. **Auto-Crop & Warp:** Run `scanic` on the captured frame.
   - Show instant preview with draggable 4-corner overlay (if auto-detect fails, default to 5% inset rectangle).
   - Provide one-tap **"No Crop"** toggle (uses original frame) and **"Retake"**.
   - Single prominent **"Save & Next"** button.
3. **Client Processing (in Web Worker or async before queue push):**
   - Resize full image to max 2400px long edge (JPEG 0.85).
   - Resize thumbnail to 400px width (JPEG 0.75).
   - **Dominant Color Extraction:** Sample a 32x32 canvas of the cropped image, filter out near-white/near-gray paper background pixels (`saturation < 15%` or `lightness > 90%` or `lightness < 10%`), compute the dominant vibrant color's `dominantHex`, `hue` (0–360), `saturation`, and `lightness`. (Fallback to median pixel color if monochrome drawing.)
4. **Zero-Lag Optimistic Queue:**
   - Tapping **Save & Next** immediately stores the metadata + thumbnail + pending full-res blob in IndexedDB and returns straight to the live viewfinder (target: <150ms UI transition).
   - Background worker uploads queued items sequentially (`concurrency: 1`) with exponential retry on network failure.
   - Non-intrusive sync status pill in the top corner (e.g. `Uploading 2...` / `Synced` / `Retry 1`).

---

## UX & Views (Minimal, Gallery-First)

Default kids list: `["Roisin", "Oslo"]` (configurable in Settings).

### 1. First-Run Setup Modal (Only if unconfigured)

- Two fields saved to `localStorage`: **Apps Script Web App URL** and **Passcode**.
- "Test Connection" button via `ping`.

### 2. Gallery View (Default Home)

- **Visual Style:** Clean warm-off-white museum wall (`#FAFAF8`), subtle hairline borders, generous whitespace, crisp typography, artwork framed with subtle drop shadow.
- **Picture of the Day Card:** Featured banner at top, deterministically picked by hashing today's local date (`YYYY-MM-DD`) against the total archive count so it stays fixed all day. Tapping opens the lightbox.
- **Minimal Control Strip:**
  - Kid filter pills: `All` | `Roisin` | `Oslo`
  - Box filter dropdown (populated from existing box labels)
  - Sort/Group toggle: **Date (Newest)** | **Color Spectrum** (sorted smoothly by `hue`, monochrome pieces grouped at the end) | **By Box**
- **Grid:** Responsive masonry/grid layout. Cards show `dominantHex` placeholder until thumbnail hydrates from IndexedDB (fetching missing thumbs from `getThumbs` in background batches of 10 and caching forever).
- **Floating Action Button (FAB):** Single clean camera button anchored bottom-right to jump straight into Capture Mode.

### 3. Lightbox / Full-Size View (Click Any Piece)

- Clean fullscreen display of the piece.
- Displays thumbnail immediately while loading full-res via `getFull` (or show an explicit **"Load Full-Res"** / **"Open in Drive"** button using `https://drive.google.com/file/d/{fileId}/view` plus a direct download button).
- Subtle metadata footer: **Kid**, **Date**, **Title** (if any), and prominent **Physical Location badge** (e.g., `Box 01`).
- Inline **Edit** button to update box label, title, kid, or date without leaving the viewer.

### 4. Rapid Capture Mode

- **Sticky Top Bar** (persists in `localStorage` across shots and app restarts):
  - 1-tap Kid toggle (`Roisin` / `Oslo`)
  - Box input pill (e.g., `Box 01`, quick-tap to change, remembers recent box names)
  - Optional collapsible Title/Note field (defaults blank so it never slows down batch shooting)
  - Date defaults to today (editable if scanning older art)
- **PWA Manifest Shortcuts:** Include a `"Quick Snap"` home-screen shortcut launching directly to `/#/capture`.

---

## Out of Scope (Keep It Dead Simple)

- No user accounts, OAuth flows, or multi-tenant permissions.
- No social sharing, comments, print-store upsells, or AI captions.
- No external database or paid backend hosting.
