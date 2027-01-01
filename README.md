# Kid Art Archiver

A minimal, zero-lag Progressive Web App for photographing kids' artwork, auto-cropping perspective with `scanic`, archiving full-res JPEGs into your personal Google Drive with physical box-location tags, and browsing the collection in a clean museum-style gallery.

## Backend Setup (Google Apps Script — 5 Steps)

1. **Create a new Apps Script project:** Open [script.google.com](https://script.google.com) and click **New project**. Name it `Kid Art Archiver`.
2. **Paste the backend code:** Replace the default `Code.gs` contents with the full contents of [`backend/Code.gs`](./backend/Code.gs) and save (`Ctrl+S` / `Cmd+S`).
3. **Set your shared passcode:** Open **Project Settings** (gear icon) → **Script Properties** → **Add script property**:
   - Property: `APP_PASSCODE`
   - Value: a strong secret passphrase of your choice
4. **Deploy as a Web App:** Click **Deploy** → **New deployment** → select type **Web app**:
   - **Execute as:** `Me`
   - **Who has access:** `Anyone`
   - Click **Deploy**, authorize Drive & Sheets permissions when prompted, and copy the resulting **Web app URL** (`https://script.google.com/macros/s/.../exec`).
5. **Connect the PWA:** Open the deployed web app, enter your **Web app URL** and **Passcode** in the first-run setup modal, and tap **Test Connection**. Default artists are **Roisin** and **Oslo** (customizable in Settings). On first upload, the script automatically creates `Kids Art/` in your Google Drive with the `ArtIndex` spreadsheet, `{Kid}/{YYYY}/` folders, and `_thumbs/`.

> **Updating `Code.gs` later:** In Apps Script, choose **Deploy → Manage deployments → Edit (pencil) → Version: New version → Deploy** so the URL stays the same.

## Local Development

Requires **Node.js 20+** (22 LTS recommended).

```bash
npm install
npm run dev
```

## Deploying to GitHub Pages

1. Push this repository to GitHub with `main` as the default branch.
2. In your repository **Settings → Pages**, set **Source** to **GitHub Actions**.
3. Every push to `main` triggers [`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml), building `dist/` with relative `./` asset paths so the PWA, icons, manifest shortcuts (`./#/capture`), and service worker work cleanly under any repo subpath.
