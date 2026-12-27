import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Cast, Disc3, SlidersHorizontal, Sparkles, Tv } from 'lucide-react';
import { ArtworkStage } from './components/ArtworkStage';
import { InteractiveEqBorder } from './components/InteractiveEqBorder';
import { LyricsTheater } from './components/LyricsTheater';
import { PlaybackDock } from './components/PlaybackDock';
import { SettingsDrawer } from './components/SettingsDrawer';
import { DEMO_TRACKS } from './data/demoTracks';
import { audioEngine } from './services/audioEngine';
import { castService } from './services/castService';
import {
  applyPaletteToDocument,
  extractAlbumPalette,
  FALLBACK_PALETTE,
} from './services/colorExtractor';
import { fetchLyricsForTrack } from './services/lyricsService';
import {
  fetchSpotifyPlaybackState,
  spotifyNext,
  spotifyPause,
  spotifyPlay,
  spotifyPrevious,
  spotifySeek,
  spotifySetVolume,
} from './services/spotifyApi';
import {
  beginSpotifyLogin,
  clearStoredTokens,
  completeSpotifyCallbackIfPresent,
  loadStoredTokens,
} from './services/spotifyAuth';
import type {
  AlbumPalette,
  ArtPattern,
  AudioInputSource,
  LyricsPayload,
  PlaybackSourceMode,
  SpotlightSettings,
  TrackInfo,
} from './types/spotlight';

const SETTINGS_KEY = 'spotlight_settings_v1';

const DEFAULT_SETTINGS: SpotlightSettings = {
  artPattern: 'vinyl',
  eqStyle: 'spikes',
  eqIntensity: 1.0,
  audioSource: 'auto',
  syncOffsetMs: 0,
  upcomingLinesCount: 3,
  lyricBlurScale: 1.0,
  karaokeSweep: true,
  keepAwake: true,
  spotifyClientId: import.meta.env.VITE_SPOTIFY_CLIENT_ID ?? '',
  castAppId: import.meta.env.VITE_CAST_APP_ID ?? '',
};

const QUICK_PATTERNS: Array<{ id: ArtPattern; label: string }> = [
  { id: 'vinyl', label: 'Vinyl' },
  { id: 'stage', label: 'Stage' },
  { id: 'collage', label: 'Collage' },
  { id: 'aura', label: 'Aura' },
  { id: 'kaleido', label: 'Kaleido' },
];

function loadSettings(): SpotlightSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<SpotlightSettings>) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function App() {
  const [settings, setSettings] = useState<SpotlightSettings>(loadSettings);
  const [sourceMode, setSourceMode] = useState<PlaybackSourceMode>(() =>
    loadStoredTokens() ? 'spotify' : 'demo',
  );
  const [spotifyConnected, setSpotifyConnected] = useState<boolean>(() => Boolean(loadStoredTokens()));

  // Demo playback state
  const [demoIndex, setDemoIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const [progressMs, setProgressMs] = useState(14_000);
  const [volume, setVolume] = useState(74);
  const [isMuted, setIsMuted] = useState(false);

  // Spotify live state
  const [spotifyTrack, setSpotifyTrack] = useState<TrackInfo | null>(null);
  const [spotifyQueue, setSpotifyQueue] = useState<TrackInfo[]>([]);
  const [deviceName, setDeviceName] = useState('Spotlight Studio Synth');
  const [canControlVolume, setCanControlVolume] = useState(true);

  // Derived active track & queue
  const currentTrack: TrackInfo =
    sourceMode === 'spotify' && spotifyTrack ? spotifyTrack : DEMO_TRACKS[demoIndex];

  const queue: TrackInfo[] = useMemo(() => {
    if (sourceMode === 'spotify' && spotifyTrack) {
      return spotifyQueue;
    }
    const upcoming: TrackInfo[] = [];
    for (let i = 1; i < DEMO_TRACKS.length; i++) {
      upcoming.push(DEMO_TRACKS[(demoIndex + i) % DEMO_TRACKS.length]);
    }
    return upcoming;
  }, [sourceMode, spotifyTrack, spotifyQueue, demoIndex]);

  // Dynamic visuals & lyrics state
  const [palette, setPalette] = useState<AlbumPalette>(FALLBACK_PALETTE);
  const [lyricsState, setLyricsState] = useState<{ trackId: string; payload: LyricsPayload }>({
    trackId: '',
    payload: { synced: false, lines: [], source: 'none' },
  });
  const lyrics = lyricsState.payload;
  const lyricsLoading = lyricsState.trackId !== currentTrack.id;

  // UI overlays & Cast/PWA state
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [castStatus, setCastStatus] = useState(() => castService.getStatus());
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);

  // High-precision rAF clock anchor refs
  const anchorProgressRef = useRef(progressMs);
  const anchorTimeRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2400);
  }, []);

  const updateSettings = useCallback((patch: Partial<SpotlightSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage error
      }
      return next;
    });
  }, []);

  const setSyncedClock = useCallback((ms: number) => {
    anchorProgressRef.current = ms;
    anchorTimeRef.current = performance.now();
    setProgressMs(ms);
  }, []);

  // Complete Spotify OAuth PKCE callback if returning from Spotify sign-in
  useEffect(() => {
    void (async () => {
      try {
        const tokens = await completeSpotifyCallbackIfPresent();
        if (tokens) {
          setSpotifyConnected(true);
          setSourceMode('spotify');
          updateSettings({ spotifyClientId: tokens.clientId });
          showToast('Connected to Spotify');
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Spotify login failed');
      }
    })();
  }, [showToast, updateSettings]);

  // Subscribe to Cast SDK availability & session status
  useEffect(() => castService.subscribe(setCastStatus), []);

  // Capture PWA beforeinstallprompt event
  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  // Screen Wake Lock management
  useEffect(() => {
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    if (!settings.keepAwake || !nav.wakeLock) {
      void wakeLockRef.current?.release();
      wakeLockRef.current = null;
      return;
    }

    let cancelled = false;
    const acquire = async () => {
      try {
        const sentinel = await nav.wakeLock!.request('screen');
        if (cancelled) {
          void sentinel.release();
        } else {
          wakeLockRef.current = sentinel;
        }
      } catch {
        // Wake lock unavailable in background/iframe
      }
    };

    void acquire();
    const onVis = () => {
      if (document.visibilityState === 'visible') void acquire();
    };
    document.addEventListener('visibilitychange', onVis);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVis);
      void wakeLockRef.current?.release();
      wakeLockRef.current = null;
    };
  }, [settings.keepAwake]);

  // Extract vibrant album palette whenever artwork changes
  useEffect(() => {
    let active = true;
    void extractAlbumPalette(currentTrack.albumArt).then((pal) => {
      if (!active) return;
      setPalette(pal);
      applyPaletteToDocument(pal);
    });
    return () => {
      active = false;
    };
  }, [currentTrack.albumArt]);

  // Preload upcoming queue artwork & warm palette cache for instant <1ms track transitions
  useEffect(() => {
    queue.slice(0, 3).forEach((upcoming) => {
      if (upcoming.albumArt) {
        const img = new Image();
        img.decoding = 'async';
        img.src = upcoming.albumArt;
        void extractAlbumPalette(upcoming.albumArt);
      }
      if (upcoming.artistArt) {
        const artistImg = new Image();
        artistImg.decoding = 'async';
        artistImg.src = upcoming.artistArt;
      }
    });
  }, [queue]);

  // Fetch synced lyrics whenever track changes
  useEffect(() => {
    let active = true;
    void fetchLyricsForTrack(currentTrack).then((payload) => {
      if (!active) return;
      setLyricsState({ trackId: currentTrack.id, payload });
    });
    return () => {
      active = false;
    };
  }, [currentTrack]);

  // Sync Demo Web Audio Synthesizer with playback state
  useEffect(() => {
    audioEngine.setVolume(volume, isMuted);
  }, [volume, isMuted]);

  useEffect(() => {
    if (sourceMode === 'demo' && isPlaying) {
      audioEngine.updateDemoTrack(currentTrack.bpm, currentTrack.demoKey ?? 'amber');
    } else {
      audioEngine.stopDemoSynth();
    }
  }, [sourceMode, isPlaying, currentTrack.bpm, currentTrack.demoKey]);

  // 60fps interpolated playback clock (sub-16ms latency for lyrics & scrubber)
  useEffect(() => {
    if (!isPlaying) return;
    anchorTimeRef.current = performance.now();

    let rafId = 0;
    const tick = (now: number) => {
      const elapsed = now - anchorTimeRef.current;
      const nextMs = anchorProgressRef.current + elapsed;

      if (nextMs >= currentTrack.durationMs) {
        if (sourceMode === 'demo') {
          setDemoIndex((idx) => (idx + 1) % DEMO_TRACKS.length);
          anchorProgressRef.current = 0;
          anchorTimeRef.current = now;
          setProgressMs(0);
        } else {
          setProgressMs(currentTrack.durationMs);
        }
      } else {
        setProgressMs(nextMs);
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      anchorProgressRef.current = progressMs;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, currentTrack.id, currentTrack.durationMs, sourceMode]);

  // Adaptive low-latency Spotify Web API poller when in Spotify Live mode
  const pollSpotify = useCallback(async () => {
    if (sourceMode !== 'spotify' || !spotifyConnected) return;
    try {
      const snap = await fetchSpotifyPlaybackState();
      if (!snap) {
        setDeviceName('No active Spotify device');
        setIsPlaying(false);
        return;
      }
      setSpotifyTrack(snap.track);
      setSpotifyQueue(snap.queue);
      setIsPlaying(snap.isPlaying);
      setSyncedClock(snap.progressMs);
      setVolume(snap.volume);
      setIsMuted(snap.isMuted);
      setDeviceName(snap.deviceName);
      setCanControlVolume(snap.canControlVolume);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'SPOTIFY_UNAUTH') {
        setSpotifyConnected(false);
        setSourceMode('demo');
        showToast('Spotify session expired — switched to Demo Mode');
      }
    }
  }, [sourceMode, spotifyConnected, setSyncedClock, showToast]);

  const activeDeviceName =
    sourceMode === 'spotify' && spotifyConnected ? deviceName : 'Spotlight Studio Synth';
  const effectiveCanControlVolume =
    sourceMode === 'spotify' && spotifyConnected ? canControlVolume : true;

  useEffect(() => {
    if (sourceMode !== 'spotify' || !spotifyConnected) {
      return;
    }

    const kickoff = window.setTimeout(() => {
      void pollSpotify();
    }, 0);
    const intervalMs = document.visibilityState === 'visible' ? (isPlaying ? 3000 : 6000) : 12000;
    const timer = window.setInterval(() => {
      void pollSpotify();
    }, intervalMs);

    return () => {
      window.clearTimeout(kickoff);
      window.clearInterval(timer);
    };
  }, [sourceMode, spotifyConnected, isPlaying, pollSpotify]);

  // Broadcast live state to any open Chromecast or Second-Screen TV receiver
  useEffect(() => {
    const pushSync = () => {
      castService.broadcastState({
        type: 'SPOTLIGHT_STATE',
        track: currentTrack,
        isPlaying,
        progressMs: anchorProgressRef.current + (isPlaying ? performance.now() - anchorTimeRef.current : 0),
        sentAt: Date.now(),
        palette,
        lyrics,
        nextTrack: queue[0] ?? null,
        settings: {
          artPattern: settings.artPattern,
          eqStyle: settings.eqStyle,
          eqIntensity: settings.eqIntensity,
          syncOffsetMs: settings.syncOffsetMs,
          upcomingLinesCount: settings.upcomingLinesCount,
          lyricBlurScale: settings.lyricBlurScale,
          karaokeSweep: settings.karaokeSweep,
        },
      });
    };

    pushSync();
    const heartbeat = window.setInterval(pushSync, 1500);
    return () => window.clearInterval(heartbeat);
  }, [currentTrack, isPlaying, palette, lyrics, queue, settings]);

  // =========================================================================
  // PLAYBACK COMMAND HANDLERS (DEMO + SPOTIFY LIVE)
  // =========================================================================

  const handleTogglePlay = useCallback(async () => {
    if (sourceMode === 'demo') {
      const next = !isPlaying;
      setIsPlaying(next);
      if (next) {
        audioEngine.startDemoSynth(currentTrack.bpm, currentTrack.demoKey ?? 'amber');
      } else {
        audioEngine.stopDemoSynth();
      }
      return;
    }

    try {
      if (isPlaying) {
        setIsPlaying(false);
        await spotifyPause();
      } else {
        setIsPlaying(true);
        await spotifyPlay();
      }
      setTimeout(() => void pollSpotify(), 450);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Playback control error');
    }
  }, [sourceMode, isPlaying, currentTrack.bpm, currentTrack.demoKey, pollSpotify, showToast]);

  const handleStop = useCallback(async () => {
    setIsPlaying(false);
    setSyncedClock(0);
    audioEngine.stopDemoSynth();
    showToast('Stopped');

    if (sourceMode === 'spotify') {
      try {
        await spotifyPause();
        await spotifySeek(0);
        setTimeout(() => void pollSpotify(), 450);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not stop playback');
      }
    }
  }, [sourceMode, setSyncedClock, pollSpotify, showToast]);

  const handleRestart = useCallback(async () => {
    setSyncedClock(0);
    showToast('Restarted track');
    if (sourceMode === 'demo') {
      setIsPlaying(true);
      audioEngine.startDemoSynth(currentTrack.bpm, currentTrack.demoKey ?? 'amber');
      return;
    }
    try {
      await spotifySeek(0);
      if (!isPlaying) {
        await spotifyPlay();
        setIsPlaying(true);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not restart track');
    }
  }, [sourceMode, isPlaying, currentTrack.bpm, currentTrack.demoKey, setSyncedClock, showToast]);

  const handleNext = useCallback(async () => {
    if (sourceMode === 'demo') {
      const nextIdx = (demoIndex + 1) % DEMO_TRACKS.length;
      setDemoIndex(nextIdx);
      setSyncedClock(0);
      setIsPlaying(true);
      const t = DEMO_TRACKS[nextIdx];
      audioEngine.startDemoSynth(t.bpm, t.demoKey ?? 'amber');
      return;
    }
    try {
      await spotifyNext();
      setTimeout(() => void pollSpotify(), 500);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not skip track');
    }
  }, [sourceMode, demoIndex, setSyncedClock, pollSpotify, showToast]);

  const handlePrevious = useCallback(async () => {
    if (progressMs > 4000) {
      await handleRestart();
      return;
    }
    if (sourceMode === 'demo') {
      const prevIdx = (demoIndex - 1 + DEMO_TRACKS.length) % DEMO_TRACKS.length;
      setDemoIndex(prevIdx);
      setSyncedClock(0);
      setIsPlaying(true);
      const t = DEMO_TRACKS[prevIdx];
      audioEngine.startDemoSynth(t.bpm, t.demoKey ?? 'amber');
      return;
    }
    try {
      await spotifyPrevious();
      setTimeout(() => void pollSpotify(), 500);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not go to previous track');
    }
  }, [progressMs, handleRestart, sourceMode, demoIndex, setSyncedClock, pollSpotify, showToast]);

  const handleSeek = useCallback(
    async (ms: number) => {
      setSyncedClock(ms);
      if (sourceMode === 'spotify') {
        try {
          await spotifySeek(ms);
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Could not seek');
        }
      }
    },
    [sourceMode, setSyncedClock, showToast],
  );

  const handleVolumeChange = useCallback(
    async (nextVol: number) => {
      const clamped = Math.max(0, Math.min(100, Math.round(nextVol)));
      setVolume(clamped);
      setIsMuted(clamped === 0);
      if (sourceMode === 'spotify' && canControlVolume) {
        try {
          await spotifySetVolume(clamped);
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Volume unavailable on this device');
        }
      }
    },
    [sourceMode, canControlVolume, showToast],
  );

  const handleVolumeStep = useCallback(
    (delta: number) => {
      const base = isMuted ? 0 : volume;
      const next = Math.max(0, Math.min(100, base + delta));
      void handleVolumeChange(next);
      showToast(`Volume ${next}%`);
    },
    [isMuted, volume, handleVolumeChange, showToast],
  );

  const handleToggleMute = useCallback(() => {
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    showToast(nextMuted ? 'Muted' : `Volume ${volume}%`);
    if (sourceMode === 'spotify' && canControlVolume) {
      void spotifySetVolume(nextMuted ? 0 : volume);
    }
  }, [isMuted, volume, sourceMode, canControlVolume, showToast]);

  const handleSelectQueueTrack = useCallback(
    (track: TrackInfo) => {
      if (sourceMode === 'demo') {
        const idx = DEMO_TRACKS.findIndex((t) => t.id === track.id);
        if (idx >= 0) {
          setDemoIndex(idx);
          setSyncedClock(0);
          setIsPlaying(true);
          audioEngine.startDemoSynth(track.bpm, track.demoKey ?? 'amber');
        }
      } else {
        void handleNext();
      }
    },
    [sourceMode, setSyncedClock, handleNext],
  );

  // Keyboard shortcuts for low-latency control
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      if (e.code === 'Space') {
        e.preventDefault();
        void handleTogglePlay();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        void handleNext();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        void handlePrevious();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        handleVolumeStep(8);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        handleVolumeStep(-8);
      } else if (e.key.toLowerCase() === 'r') {
        e.preventDefault();
        void handleRestart();
      } else if (e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleStop();
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        handleToggleMute();
      } else if (e.key === 'Escape') {
        setSettingsOpen(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleTogglePlay,
    handleNext,
    handlePrevious,
    handleVolumeStep,
    handleRestart,
    handleStop,
    handleToggleMute,
  ]);

  // Settings actions
  const handleConnectSpotify = async () => {
    try {
      await beginSpotifyLogin(settings.spotifyClientId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Enter your Spotify Client ID first');
    }
  };

  const handleDisconnectSpotify = () => {
    clearStoredTokens();
    setSpotifyConnected(false);
    setSourceMode('demo');
    showToast('Disconnected from Spotify');
  };

  const handleSwitchSourceMode = (mode: PlaybackSourceMode) => {
    if (mode === 'spotify' && !spotifyConnected) {
      setSettingsOpen(true);
      showToast('Connect your Spotify account to enable Live Mode');
      return;
    }
    setSourceMode(mode);
    showToast(mode === 'spotify' ? 'Switched to Spotify Live' : 'Switched to Interactive Demo');
  };

  const handleChangeAudioSource = async (nextSource: AudioInputSource) => {
    try {
      await audioEngine.setAudioInputSource(nextSource);
      updateSettings({ audioSource: nextSource });
      showToast(
        nextSource === 'auto'
          ? 'EQ switched to Auto Sync'
          : nextSource === 'mic'
            ? 'Live Microphone FFT active'
            : 'Live Tab Audio FFT active',
      );
    } catch (err) {
      updateSettings({ audioSource: 'auto' });
      showToast(err instanceof Error ? err.message : 'Could not enable live audio capture');
    }
  };

  const handleCastNow = async () => {
    try {
      const result = await castService.requestCastSession(settings.castAppId);
      showToast(result.message);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Cast unavailable');
    }
  };

  const handleOpenSecondScreen = () => {
    const win = castService.openSecondScreenWindow();
    if (!win) {
      showToast('Allow popups or open /receiver.html in another window');
    } else {
      showToast('Launched synced TV / Second-Screen Stage');
    }
  };

  const handleInstallPwa = async () => {
    if (!installEvent) return;
    await installEvent.prompt();
    const choice = await installEvent.userChoice;
    if (choice.outcome === 'accepted') {
      setInstallEvent(null);
      showToast('Spotlight installed as app');
    }
  };

  return (
    <div className="spotlight-shell">
      {/* Living Atmospheric Album Aura + Film Grain */}
      <div className="ambient-backdrop" aria-hidden="true">
        <div
          className={`ambient-artwork-layer ${isPlaying ? 'is-playing' : ''}`}
          style={{ backgroundImage: `url(${currentTrack.albumArt})` }}
        />
        <div className="ambient-orb ambient-orb--primary" />
        <div className="ambient-orb ambient-orb--secondary" />
      </div>
      <div className="ambient-grain" aria-hidden="true" />
      <div className="ambient-vignette" aria-hidden="true" />

      {/* 60fps Interactive Audio-Spike & EQ Perimeter Border */}
      <InteractiveEqBorder
        palette={palette}
        isPlaying={isPlaying}
        bpm={currentTrack.bpm}
        styleMode={settings.eqStyle}
        intensity={settings.eqIntensity}
      />

      {/* Transient Feedback HUD Toast */}
      {toast && (
        <div className="hud-toast" role="status" aria-live="polite">
          <Sparkles size={15} style={{ color: 'var(--sp-highlight)' }} />
          <span>{toast}</span>
        </div>
      )}

      {/* TOP BAR */}
      <header className="topbar">
        <div className="topbar-left">
          <div className="brand-mark">
            <div className={`brand-orb ${isPlaying ? 'is-playing' : ''}`} aria-hidden="true">
              <div className="brand-orb-bars">
                <span />
                <span />
                <span />
              </div>
            </div>
            <span className="brand-title">Spotlight</span>
          </div>

          <button
            id="btn-source-indicator"
            type="button"
            className={`source-toggle ${sourceMode === 'spotify' ? 'is-spotify' : ''}`}
            onClick={() => setSettingsOpen(true)}
            title="Switch between Interactive Demo and Spotify Live"
          >
            <Disc3 size={13} />
            <span>{sourceMode === 'spotify' ? `Spotify · ${activeDeviceName}` : 'Demo Stage'}</span>
          </button>
        </div>

        {/* Quick Art Pattern Switcher */}
        <nav className="topbar-center" aria-label="Artwork display pattern">
          {QUICK_PATTERNS.map((p) => (
            <button
              key={p.id}
              id={`pattern-chip-${p.id}`}
              type="button"
              className={`pattern-chip ${settings.artPattern === p.id ? 'is-active' : ''}`}
              onClick={() => updateSettings({ artPattern: p.id })}
            >
              {p.label}
            </button>
          ))}
        </nav>

        <div className="topbar-right">
          <button
            id="btn-cast-topbar"
            type="button"
            className={`icon-pill-btn ${castStatus.connected ? 'is-active' : ''}`}
            onClick={handleCastNow}
            title="Cast to Chromecast or launch Second-Screen TV stage"
          >
            <Cast size={16} />
            <span className="btn-label">
              {castStatus.connected ? castStatus.deviceName : 'Cast'}
            </span>
          </button>

          <button
            id="btn-tv-mode"
            type="button"
            className="icon-pill-btn icon-pill-btn--square"
            onClick={handleOpenSecondScreen}
            title="Open full-screen TV / Second-Screen view"
            aria-label="Open Second-Screen TV view"
          >
            <Tv size={16} />
          </button>

          <button
            id="btn-open-settings"
            type="button"
            className={`icon-pill-btn ${settingsOpen ? 'is-active' : ''}`}
            onClick={() => setSettingsOpen(true)}
            title="Open Spotlight settings"
          >
            <SlidersHorizontal size={16} />
            <span className="btn-label">Settings</span>
          </button>
        </div>
      </header>

      {/* CENTER STAGE: VIBRANT ARTWORK + HIGH-BLUR KARAOKE LYRICS */}
      <main className={`stage-main ${settings.artPattern === 'aura' ? 'is-aura-mode' : ''}`}>
        <ArtworkStage
          track={currentTrack}
          palette={palette}
          pattern={settings.artPattern}
          isPlaying={isPlaying}
        />

        <LyricsTheater
          lyrics={lyrics}
          loading={lyricsLoading}
          progressMs={progressMs}
          syncOffsetMs={settings.syncOffsetMs}
          upcomingLinesCount={settings.upcomingLinesCount}
          blurScale={settings.lyricBlurScale}
          karaokeSweep={settings.karaokeSweep}
          onSyncOffsetChange={(ms) => updateSettings({ syncOffsetMs: ms })}
          onSeekToMs={handleSeek}
        />
      </main>

      {/* BOTTOM DOCK: UP NEXT + QUICK TRANSPORT + VOLUME UP/DOWN */}
      <PlaybackDock
        isPlaying={isPlaying}
        progressMs={progressMs}
        durationMs={currentTrack.durationMs}
        volume={volume}
        isMuted={isMuted}
        canControlVolume={effectiveCanControlVolume}
        queue={queue}
        onTogglePlay={() => void handleTogglePlay()}
        onStop={() => void handleStop()}
        onRestart={() => void handleRestart()}
        onPrevious={() => void handlePrevious()}
        onNext={() => void handleNext()}
        onSeek={(ms) => void handleSeek(ms)}
        onVolumeChange={(v) => void handleVolumeChange(v)}
        onVolumeStep={handleVolumeStep}
        onToggleMute={handleToggleMute}
        onSelectQueueTrack={handleSelectQueueTrack}
      />

      {/* SETTINGS SLIDEOUT DRAWER */}
      <SettingsDrawer
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onUpdateSettings={updateSettings}
        sourceMode={sourceMode}
        spotifyConnected={spotifyConnected}
        deviceName={activeDeviceName}
        castStatus={castStatus}
        canInstallPwa={Boolean(installEvent)}
        onConnectSpotify={() => void handleConnectSpotify()}
        onDisconnectSpotify={handleDisconnectSpotify}
        onSwitchSourceMode={handleSwitchSourceMode}
        onChangeAudioSource={(src) => void handleChangeAudioSource(src)}
        onCastNow={() => void handleCastNow()}
        onOpenSecondScreen={handleOpenSecondScreen}
        onInstallPwa={() => void handleInstallPwa()}
      />
    </div>
  );
}

export default App;
