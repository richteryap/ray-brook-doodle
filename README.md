# Ray Brook 🎬📱

A personal media streaming tracker and logging ecosystem. Ray Brook lets you capture anime and show watch events directly from your browser and sync them in real time across your mobile dashboard and web app.

---

## 📦 Releases & Downloads

Grab the latest compiled builds directly from the **[Releases](../../releases)** tab:

- **Android App:** Download `raybrook.apk` under the latest `app-v*` release. The Android APK is strictly compiled for **64-bit ARM architecture (`arm64-v8a`)**
- **Web Dashboard:** Access the live application at [raybrook.vercel.app](https://raybrook.vercel.app) or view release logs under the latest `web-v*` release.
- **Browser Extension:** Download `ray-brook-extension.zip` (for Chromium via "Load unpacked") or `ray-brook-extension.xpi` (for Zen Browser / Firefox via "Install Add-on From File...") under the latest `ext-v*` release.

---

## 🏗 Repository Structure

```text
ray-brook/
├── .github/workflows/       # CI/CD releases, Supabase keep-alive & hourly episode enrichment
├── browser-extension/       # Manifest V3 Chrome extension for browser-based logging
├── main-app/                # React Native (Expo) cross-platform mobile application
├── scripts/                 # Background AniList metadata enricher & unit tests
├── web-dashboard/           # Next.js 15 (App Router) web application with SSR & Open Graph previews
├── bookmarklet.txt          # Quick single-click browser bookmarklet logger
└── README.md                # Project documentation and setup guide
```

---

## 🚀 Components

### 1. Mobile App (`/main-app`)

- Built with **React Native**, **Expo Router**, and **NativeWind (Tailwind CSS)**.
- Real-time synchronization and offline-first storage powered by **Supabase** and **AsyncStorage**, including instant offline cold start (skips network auth lock when offline with a cached session) and a durable FIFO offline queue for archiving, unarchiving, and dropping shows.
- **Dashboard Weekly Release Schedule**: Day-cycled broadcast times from AniList with batched caching and `Season Ended` status for recently concluded airing series.
- **Android Home-Screen Widgets**: Flat, cardless `2×2` (Today / Up Next) and resizable `4×4` (4-day calendar & `Other Active`) native widgets built with `expo-widgets` and `@expo/ui`, featuring automatic background refresh (`expo-background-task`), tap-to-open (`raybrook://`), and privacy wipe on logout. *(Requires a built APK — not supported in Expo Go.)*
- **Manual Logging & Title Tracking**: Instant 1-tap episode increment (+1) and "+ Add Title" manual series tracking (with debounced AniList search & airing status gating), complete with editable timestamps and 5-second undo rollback.
- **Anime Details & 5-Week Cache**: On-demand AniList GraphQL metadata (English, Romaji, and Native titles, format type, premiered season, synopsis, status, studio, genres, broadcast schedule) with a rolling 5-week offline cache.
- **Watchlist & Library Management**: Real-time title search filtering, **media-type filter pills (`All`, `Series` [TV/ONA], `Movies`, `OVAs`)**, persisted media format tags (TV, Movie, Ona, Ova) from Supabase with local cache fallback (no client-side AniList format floods), surfaced AniList search errors (`429`/offline) in Add Title modals, bulk-drop, archive-to-Library for completed shows, direct Library archiving (`FINISHED` titles), safe **Unarchive** back to Currently Watching, and separate **Export Library** & **Export Logs** CSV downloads.
- **Chronological Logs**: Audit trail displaying the 100 latest watched episodes with exact device/server timestamps.

### 2. Web Dashboard (`/web-dashboard`)

- Built with **Next.js 15 (App Router)**, **React 19**, **TypeScript**, and **Tailwind CSS v4**.
- Public watchlist viewing at `/u/:uid` with server-side rendering (SSR), dynamic Open Graph social preview embeds, streaming loading skeletons, **Weekly Release** schedule view & **All Shows** toggle, and manual refresh via privacy-hardened `get_public_watchlist` RPC (no `user_id` exposure or anonymous Realtime table subscriptions).
- Real-time title search filtering and automatic profile discovery with favorite-first ribbon sorting (`useFavorites`).
- Account management center featuring **`User Settings`**, **`Library`**, **`Logs`**, and **`How to Use`** tabs alongside **media-type filter pills (`All`, `Series` [TV/ONA], `Movies`, `OVAs`)**, secure API key reveal/rotation, **Bulk Library Import** (CSV/paste with UTF-8/Windows-1252/UTF-16 decoding & duplicate dry-run), **Manual AniList Match (2-step confirm)** (canonicalizes Library titles to AniList's `title.english || title.romaji` and offers 1-click removal on duplicate collisions), **TV-default tie confirmation** (`Confirm` / `Change`), flagged duplicate removal, and separate sanitized **Export Library** & **Export Logs** CSV downloads (plus split-screen auth with a built-in setup guide).

### 3. Browser Extension (`/browser-extension`)

- **Manifest V3** Chrome extension.
- Automatically extracts show titles and episode numbers from supported streaming pages.
- Integrates with AniList GraphQL to resolve metadata and total episode counts.
- Stores user API keys securely in `chrome.storage.local`.

---

## 🛠 Local Development Setup

### Mobile App

```bash
cd main-app
npm install
npx expo start
```

### Web Dashboard

```bash
cd web-dashboard
npm install
npm run dev
```

### Browser Extension

#### Chrome & Chromium-based (Brave, Edge, Opera)
1. Open your browser and navigate to `chrome://extensions/`.
2. Enable **Developer mode** (top right toggle).
3. Click **Load unpacked** and select the `browser-extension` folder (or extracted `.zip` release).
4. Click the extension icon, enter your secret Supabase profile API key, and hit **Save Key**.

#### Zen Browser & Firefox-based (Gecko)
1. Open Zen Browser and press `Ctrl + Shift + A` (or navigate to `about:addons`).
2. Click the ⚙️ gear icon in the top-right corner.
3. Select **Install Add-on From File...** and choose `ray-brook-extension.xpi` (or load temporarily from `about:debugging` → This Firefox → Load Temporary Add-on).
4. Click the extension icon, enter your secret Supabase profile API key, and hit **Save Key**.

---

## 🔄 Automated CI/CD Workflows

Builds and distribution packages are managed automatically via GitHub Actions:

- **Pushing tag `app-v*`** triggers an Expo EAS cloud build, downloads the compiled APK, and creates a GitHub Release.
- **Pushing tag `ext-v*`** bundles the extension into `.zip` and `.xpi` packages and attaches them to a GitHub Release.
- **Pushing tag `web-v*`** publishes a GitHub Release tagged with change notes and direct access to the live Vercel web deployment.
- **Scheduled every 5 days (`keep-alive.yml`)** pings the Supabase `get_public_watchlist` RPC (HTTPS-only with strict URL validation) to prevent free-tier project auto-pausing.
- **Scheduled hourly at `:37` (`enrich-episodes.yml`)** runs `scripts/enrich-episodes.mjs` (`120` titles/run default, up to `180` via manual dispatch) to enrich bulk-imported Library titles with canonical AniList titles (`title.english || title.romaji`), episode counts, and `media_format`, backfill `media_format` on existing archived shows (without altering `show_name`), flag exact-title TV+Movie ties (`metadata_needs_review`) and per-user duplicates (`duplicate_of`), and report **counts-only** stats to `GITHUB_STEP_SUMMARY` (least-privilege `contents: read`, no public GitHub Issues or title/row-ID logging).

### Database Notes (`active_shows`)

- Optional enrichment columns (clients fall back gracefully on `42703` if absent): `metadata_checked_at timestamptz`, `media_format text`, `metadata_needs_review boolean NOT NULL DEFAULT false`, and `duplicate_of text`.
- Keep `active_shows.status` synchronized across all writers (`Watching` / `Completed`) via the `BEFORE INSERT OR UPDATE` trigger `sync_active_show_status()`.

## ©️ License

Copyright © 2026 Richter Anthony Yap. All Rights Reserved.
