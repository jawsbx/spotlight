import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChalkMarksCanvas } from './components/ChalkMarksCanvas';
import { ControlsPill } from './components/ControlsPill';
import { HalationLightBorder } from './components/HalationLightBorder';
import { SceneRenderer } from './components/SceneRenderer';
import { TunePanel } from './components/TunePanel';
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
  AudioInputSource,
  LyricsPayload,
  PlaybackSourceMode,
  ResolvedScene,
  SpotlightSettings,
  TrackInfo,
} from './types/spotlight';

const SETTINGS_KEY = 'spotlight_halation_settings_v2';

const DEFAULT_SETTINGS: SpotlightSettings = {
  sceneMode: 'auto',
  lightStyle: 'lap',
  glowIntensity: 1.0,
  marksLevel: 'full',
  lyricStyle: 'rise',
  audioSource: 'auto',
  syncOffsetMs: 0,
  upcomingLinesCount: 2,
  lyricBlurScale: 1.0,
  pinControls: true,
  keepAwake: true,
  spotifyClientId: import.meta.env.VITE_SPOTIFY_CLIENT_ID ?? '',
  castAppId: import.meta.env.VITE_CAST_APP_ID ?? '',
};

function loadSettings(): SpotlightSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<SpotlightSettings>) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function formatClock(): string {
  const now = new Date();
  let hours = now.getHours() % 12;
  if (hours === 0) hours = 12;
  const mins = now.getMinutes().toString().padStart(2, '0');
  return `${hours}:${mins}`;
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

  // Demo playback state (starts smoothly into Track 1 so Cover & Words feel alive immediately)
  const [demoIndex, setDemoIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const [progressMs, setProgressMs] = useState(2_500);
  const [volume, setVolume] = useState(74);
  const [isMuted, setIsMuted] = useState(false);

  // Spotify live state
  const [spotifyTrack, setSpotifyTrack] = useState<TrackInfo | null>(null);
  const [spotifyQueue, setSpotifyQueue] = useState<TrackInfo[]>([]);
  const [deviceName, setDeviceName] = useState('Spotlight Studio Synth');
  const [canControlVolume, setCanControlVolume] = useState(true);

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

  // Dynamic album colour & synced lyrics state
  const [palette, setPalette] = useState<AlbumPalette>(FALLBACK_PALETTE);
  const [lyricsState, setLyricsState] = useState<{ trackId: string; payload: LyricsPayload }>({
    trackId: '',
    payload: { synced: false, lines: [], source: 'none' },
  });
  const lyrics = lyricsState.payload;

  // Room UI state
  const [clockText, setClockText] = useState(formatClock);
  const [tuneOpen, setTuneOpen] = useState(false);
  const [pointerAwake, setPointerAwake] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const [castStatus, setCastStatus] = useState(() => castService.getStatus());
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);

  // High-precision rAF clock anchor refs
  const anchorProgressRef = useRef(progressMs);
  const anchorTimeRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);
  const idleTimerRef = useRef<number | null>(null);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);

  // Resolve Auto scene flow (Cover intro -> Words while singing -> Collage during instrumental breaks)
  const resolvedScene: ResolvedScene = useMemo(() => {
    if (settings.sceneMode !== 'auto') return settings.sceneMode;
    const hasLyrics = lyrics.lines.length > 0 && !lyrics.instrumental;
    if (!hasLyrics) {
      return progressMs > 26_000 && Math.floor(progressMs / 26_000) % 2 === 1 ? 'collage' : 'cover';
    }
    if (progressMs < 7_000) return 'cover';
    // Drift gently to Collage during instrumental tail or extended breaks
    const lastLineEnd = lyrics.lines[lyrics.lines.length - 1]?.endTimeMs ?? currentTrack.durationMs;
    if (progressMs > lastLineEnd + 2_000) return 'collage';
    return 'words';
  }, [settings.sceneMode, lyrics.lines, lyrics.instrumental, progressMs, currentTrack.durationMs]);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2200);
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

  // Live top-left room clock
  useEffect(() => {
    const id = window.setInterval(() => setClockText(formatClock()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  // Wake floating controls pill on mouse move / touch and fade after 3.2s idle
  const wakeControls = useCallback(() => {
    setPointerAwake(true);
    if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
    idleTimerRef.current = window.setTimeout(() => {
      setPointerAwake(false);
    }, 3200);
  }, []);

  useEffect(() => {
    const onActivity = () => wakeControls();
    window.addEventListener('pointermove', onActivity, { passive: true });
    window.addEventListener('pointerdown', onActivity, { passive: true });
    const initial = window.setTimeout(() => setPointerAwake(false), 4500);
    return () => {
      window.clearTimeout(initial);
      if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
      window.removeEventListener('pointermove', onActivity);
      window.removeEventListener('pointerdown', onActivity);
    };
  }, [wakeControls]);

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

  // Subscribe to Cast SDK status & PWA install prompt
  useEffect(() => castService.subscribe(setCastStatus), []);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  // Screen Wake Lock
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
        if (cancelled) void sentinel.release();
        else wakeLockRef.current = sentinel;
      } catch {
        // Ignore unavailable wakeLock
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

  // Extract vivid album palette & preload upcoming queue art/palettes for <1ms switches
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

  // Demo synthesizer audio sync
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

  // 60fps interpolated playback clock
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

  // Adaptive low-latency Spotify Web API poller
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
        showToast('Spotify session expired — switched to Demo Room');
      }
    }
  }, [sourceMode, spotifyConnected, setSyncedClock, showToast]);

  const activeDeviceName =
    sourceMode === 'spotify' && spotifyConnected ? deviceName : 'Demo Room';
  const effectiveCanControlVolume =
    sourceMode === 'spotify' && spotifyConnected ? canControlVolume : true;

  useEffect(() => {
    if (sourceMode !== 'spotify' || !spotifyConnected) return;
    const kickoff = window.setTimeout(() => void pollSpotify(), 0);
    const intervalMs = document.visibilityState === 'visible' ? (isPlaying ? 3000 : 6000) : 12000;
    const timer = window.setInterval(() => void pollSpotify(), intervalMs);
    return () => {
      window.clearTimeout(kickoff);
      window.clearInterval(timer);
    };
  }, [sourceMode, spotifyConnected, isPlaying, pollSpotify]);

  // Broadcast live room state to Chromecast & Second-Screen TV receiver
  useEffect(() => {
    const pushSync = () => {
      castService.broadcastState({
        type: 'SPOTLIGHT_STATE',
        track: currentTrack,
        isPlaying,
        progressMs:
          anchorProgressRef.current + (isPlaying ? performance.now() - anchorTimeRef.current : 0),
        sentAt: Date.now(),
        palette,
        lyrics,
        nextTrack: queue[0] ?? null,
        settings: {
          sceneMode: settings.sceneMode,
          lightStyle: settings.lightStyle,
          glowIntensity: settings.glowIntensity,
          marksLevel: settings.marksLevel,
          lyricStyle: settings.lyricStyle,
          syncOffsetMs: settings.syncOffsetMs,
          upcomingLinesCount: settings.upcomingLinesCount,
          lyricBlurScale: settings.lyricBlurScale,
        },
      });
    };

    pushSync();
    const heartbeat = window.setInterval(pushSync, 1500);
    return () => window.clearInterval(heartbeat);
  }, [currentTrack, isPlaying, palette, lyrics, queue, settings]);

  // =========================================================================
  // TRANSPORT & SETTINGS ACTIONS
  // =========================================================================

  const handleTogglePlay = useCallback(async () => {
    if (sourceMode === 'demo') {
      const next = !isPlaying;
      setIsPlaying(next);
      if (next) audioEngine.startDemoSynth(currentTrack.bpm, currentTrack.demoKey ?? 'amber');
      else audioEngine.stopDemoSynth();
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
    showToast('Restarted');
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
      showToast(err instanceof Error ? err.message : 'Could not go back');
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
      if (sourceMode === 'spotify' && effectiveCanControlVolume) {
        try {
          await spotifySetVolume(clamped);
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Volume unavailable on this device');
        }
      }
    },
    [sourceMode, effectiveCanControlVolume, showToast],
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
    if (sourceMode === 'spotify' && effectiveCanControlVolume) {
      void spotifySetVolume(nextMuted ? 0 : volume);
    }
  }, [isMuted, volume, sourceMode, effectiveCanControlVolume, showToast]);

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

  // Keyboard shortcuts (including 0-4 scene hotkeys & T for Tune)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      wakeControls();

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
      } else if (e.key.toLowerCase() === 't') {
        e.preventDefault();
        setTuneOpen((o) => !o);
      } else if (e.key === '0') {
        updateSettings({ sceneMode: 'auto' });
        showToast('Scene: Auto');
      } else if (e.key === '1') {
        updateSettings({ sceneMode: 'cover' });
        showToast('Scene: Cover');
      } else if (e.key === '2') {
        updateSettings({ sceneMode: 'words' });
        showToast('Scene: Words');
      } else if (e.key === '3') {
        updateSettings({ sceneMode: 'collage' });
        showToast('Scene: Collage');
      } else if (e.key === '4') {
        updateSettings({ sceneMode: 'vinyl' });
        showToast('Scene: Vinyl');
      } else if (e.key === 'Escape') {
        setTuneOpen(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    wakeControls,
    handleTogglePlay,
    handleNext,
    handlePrevious,
    handleVolumeStep,
    handleRestart,
    handleStop,
    handleToggleMute,
    updateSettings,
    showToast,
  ]);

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
      setTuneOpen(true);
      showToast('Connect your Spotify account first');
      return;
    }
    setSourceMode(mode);
    showToast(mode === 'spotify' ? 'Spotify Live' : 'Demo Room');
  };

  const handleChangeAudioSource = async (nextSource: AudioInputSource) => {
    try {
      await audioEngine.setAudioInputSource(nextSource);
      updateSettings({ audioSource: nextSource });
      showToast(
        nextSource === 'auto'
          ? 'Audio Beat: Auto'
          : nextSource === 'mic'
            ? 'Live Mic FFT active'
            : 'Live Tab FFT active',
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
    if (!win) showToast('Allow popups or open /receiver.html in another window');
    else showToast('Opened TV / Second-Screen Stage');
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

  const controlsVisible = settings.pinControls || pointerAwake || !isPlaying || tuneOpen;
  const progressRatio = currentTrack.durationMs > 0 ? progressMs / currentTrack.durationMs : 0;

  return (
    <div className={`music-room ${controlsVisible ? 'controls-visible' : ''}`}>
      {/* Blurred full-bleed cover underlay */}
      <div className="room-backdrop" aria-hidden="true">
        <div
          className={`room-backdrop-art ${isPlaying ? 'is-playing' : ''}`}
          style={{ backgroundImage: `url(${currentTrack.albumArt})` }}
        />
      </div>
      <div
        className={`room-backdrop-scrim ${resolvedScene === 'collage' ? 'is-collage' : ''}`}
        aria-hidden="true"
      />
      <div className="room-grain" aria-hidden="true" />

      {/* Top-left aligned Clock Rail (zero navbar clutter) */}
      <header className={`room-clock-rail ${resolvedScene === 'collage' ? 'is-paper' : ''}`}>
        <time className="room-clock-text">{clockText}</time>
        <button
          id="btn-source-indicator"
          type="button"
          className="room-source-whisper"
          onClick={() => setTuneOpen(true)}
          title="Open Tune panel"
        >
          Spotlight · {activeDeviceName}
        </button>
      </header>

      {/* Main Editorial Scene Stage (Cover / Words / Collage / Vinyl) */}
      <main className="scene-stage">
        <SceneRenderer
          scene={resolvedScene}
          track={currentTrack}
          palette={palette}
          isPlaying={isPlaying}
          progressMs={progressMs}
          lyrics={lyrics}
          lyricStyle={settings.lyricStyle}
          syncOffsetMs={settings.syncOffsetMs}
          upcomingLinesCount={settings.upcomingLinesCount}
          blurScale={settings.lyricBlurScale}
          marksLevel={settings.marksLevel}
          onSyncOffsetChange={(ms) => updateSettings({ syncOffsetMs: ms })}
          onSeekToMs={(ms) => void handleSeek(ms)}
        />
      </main>

      {/* 10fps Stop-Motion Chalk Audio Seam, Beat Rings & Doodles */}
      <ChalkMarksCanvas
        scene={resolvedScene}
        palette={palette}
        isPlaying={isPlaying}
        bpm={currentTrack.bpm}
        marksLevel={settings.marksLevel}
      />

      {/* 60fps Optical Halation Perimeter Light & Audio Spikes Border */}
      <HalationLightBorder
        palette={palette}
        isPlaying={isPlaying}
        bpm={currentTrack.bpm}
        progressRatio={progressRatio}
        styleMode={settings.lightStyle}
        intensity={settings.glowIntensity}
      />

      {/* Subtle Top-Center HUD Toast */}
      {toast && (
        <div className="room-toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}

      {/* Floating Obsidian Controls Pill & Up Next Whisper Badge */}
      <ControlsPill
        scene={resolvedScene}
        isPlaying={isPlaying}
        progressMs={progressMs}
        durationMs={currentTrack.durationMs}
        volume={volume}
        isMuted={isMuted}
        canControlVolume={effectiveCanControlVolume}
        queue={queue}
        tuneOpen={tuneOpen}
        castConnected={castStatus.connected}
        onTogglePlay={() => void handleTogglePlay()}
        onStop={() => void handleStop()}
        onRestart={() => void handleRestart()}
        onPrevious={() => void handlePrevious()}
        onNext={() => void handleNext()}
        onSeek={(ms) => void handleSeek(ms)}
        onVolumeChange={(v) => void handleVolumeChange(v)}
        onVolumeStep={handleVolumeStep}
        onToggleMute={handleToggleMute}
        onToggleTune={() => setTuneOpen((o) => !o)}
        onCastNow={() => void handleCastNow()}
        onSelectQueueTrack={handleSelectQueueTrack}
      />

      {/* Halation-Style Tune Popover Panel */}
      <TunePanel
        open={tuneOpen}
        onClose={() => setTuneOpen(false)}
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
