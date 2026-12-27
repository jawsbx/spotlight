# Spotlight — Interactive Spotify Now Playing

Spotlight is a low-latency, cross-device web & PWA now-playing stage built with Vite, React, TypeScript, and Vanilla CSS.

## Key Features

- **Spotify Live Mode (OAuth 2.0 PKCE)** — Connects directly from the browser with zero backend latency. Displays currently playing track, artist portrait, active device, and upcoming Spotify queue.
- **Interactive Demo Stage** — Experience Spotlight immediately with 4 curated tracks, bespoke generated album & artist artwork, a live Web Audio musical synthesizer, and time-synced karaoke lyrics.
- **High-Blur Kinetic Karaoke Lyrics (LRCLIB)** — Automatic synced lyrics via [LRCLIB](https://lrclib.net) with depth-of-field Gaussian blur transitions, progressive karaoke fill sweep, click-to-seek, configurable upcoming lines (`1–5`), and **Sped Up (lead) / Real-Time / Delayed** sync offset controls (`-3000ms` to `+3000ms`).
- **5 Playful Album & Artist Art Patterns** — Switch effortlessly between **Vinyl Studio**, **Floating Stage**, **Dual Collage**, **Full-Bleed Aura**, and **Kaleido Mosaic**.
- **Dynamic Album Palettes & Interactive EQ Borders** — Offscreen canvas color extraction adapts the entire stage palette to each album cover, powering a 60fps pointer-reactive perimeter EQ canvas (**Spikes**, **Wave**, **Prism**, **Minimal**) with **Auto Sync**, **Live Mic FFT**, and **Browser Tab Audio FFT** inputs.
- **Quick On-Screen Controls & Up Next** — One-tap Restart, Previous, Play/Pause, Stop, Skip, interactive scrubber, explicit Volume Down / visual meter / Volume Up indicators, keyboard shortcuts, and an expandable Up Next queue card.
- **Google Chromecast & Instant Second-Screen TV Stage** — Includes Google Cast Web Sender integration plus a built-in `/receiver.html` Custom Receiver & `BroadcastChannel`-synced Second-Screen TV mode.
- **PWA Ready** — Installable standalone app with offline shell and Workbox caching.

## Quick Start

```bash
npm install
npm run dev
```

## Connecting Your Spotify Account

1. Go to the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) and create an app.
2. Add your Spotlight URL (for example `http://127.0.0.1:5173/` or your hosted HTTPS origin) as a **Redirect URI** (Spotlight also displays a copyable Redirect URI inside **Settings → Spotify Connection**).
3. Copy your **Client ID** and paste it in **Settings** (or set `VITE_SPOTIFY_CLIENT_ID` in `.env`).
4. Click **Connect Spotify Account**.

> Note: Spotify requires a Premium account for remote playback controls (play, pause, skip, seek, volume). Viewing now-playing info and synced lyrics works on any account.

## Chromecast Custom Receiver Setup

- For instant multi-screen display without Cast Console registration, click the **TV icon** (or **Settings → Launch Instant TV / Second-Screen Stage**) to open `/receiver.html?mirror=1` synced in real time.
- To cast to a physical Chromecast with Spotlight's custom UI, register a Custom Web Receiver in the Google Cast Developer Console pointing to `https://<your-hosted-domain>/receiver.html` and enter your Receiver App ID in **Settings → Chromecast**.
