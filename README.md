# StreamDeck

A Stremio-addon-protocol client that runs as a PWA. Install it to your iPhone
home screen from Safari. No App Store, no Apple Developer account, no Mac.

## What it does

- Talks to any Stremio-compatible addon over plain HTTP: `manifest.json`,
  `/catalog/...`, `/meta/...`, `/stream/...`.
- Home rows built from every installed addon's catalogs.
- Search across catalogs that expose a `search` extra.
- Detail pages with metadata, description, and episode lists.
- Stream picker that queries every installed stream addon in parallel.
- Library (localStorage) and a fullscreen video player.
- Service worker caches the shell so it opens offline.

## Files

| File | Purpose |
|---|---|
| `index.html` | App shell, tab bar, player |
| `styles.css` | Dark mobile-first styling |
| `app.js` | Addon protocol client + all views |
| `sw.js` | Service worker (network-first shell, offline fallback) |
| `manifest.webmanifest` | PWA manifest (standalone display) |
| `icons/` | 180 / 192 / 512 px icons |

## Run locally

```powershell
cd C:\Users\Public\streamdeck
python -m http.server 8899 --bind 127.0.0.1
```

Open http://127.0.0.1:8899 in a browser.

## Deploy to GitHub Pages

1. Create a repo on GitHub (e.g. `streamdeck`).
2. Push this folder:

```powershell
cd C:\Users\Public\streamdeck
git init
git add .
git commit -m "StreamDeck PWA"
git branch -M main
git remote add origin https://github.com/<you>/streamdeck.git
git push -u origin main
```

3. Repo → Settings → Pages → Source: **GitHub Actions** (the workflow in
   `.github/workflows/pages.yml` deploys on every push to `main`).
4. Wait for the Actions run to finish. Your URL is:

```
https://<you>.github.io/streamdeck/
```

## Install on iPhone

1. Open the URL in **Safari** (must be Safari, not Chrome).
2. Tap **Share** → **Add to Home Screen**.
3. Leave **Open as Web App** on, tap **Add**.
4. Launch from the home screen icon. It opens fullscreen, no browser chrome.

## Adding addons

Open the **Addons** tab and paste an addon base URL or its `manifest.json`
URL. The app strips `/manifest.json`, fetches the manifest, and registers it.

- Metadata/catalog addon: `https://v3-cinemeta.strem.io/manifest.json`
- Stream addons: install whichever ones you use. The app queries every
  installed addon that declares the `stream` resource.

## Notes and limits

- **HTTPS only.** GitHub Pages serves HTTPS, which iOS requires for
  service workers and home-screen install.
- **CORS.** Addons must send `Access-Control-Allow-Origin`. Most public
  Stremio addons do. If one doesn't, its requests fail in the browser console.
- **No torrents on iOS.** A browser cannot run a torrent client. Streams must
  be direct HTTP(S) URLs. For debrid/torrent sources, you need a server (PC or
  hosted) that resolves them and hands back a plain URL — that is a separate
  piece of work.
- **Player codecs.** iOS Safari plays H.264/AAC in MP4 and some HLS. MKV with
  HEVC or DTS audio will not play natively; it needs a remux/transcode server.
- **This is a client.** What you install and stream is on you. Don't ship it
  to the App Store as a piracy client — Apple rejects that (Guideline 5.2.3).
