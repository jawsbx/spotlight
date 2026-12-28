import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChalkMarksCanvas } from './components/ChalkMarksCanvas';
import { ControlsPill } from './components/ControlsPill';
import { HalationLightBorder } from './components/HalationLightBorder';
import { SceneRenderer } from './components/SceneRenderer';
import { TunePanel } from './components/TunePanel';
import { DEMO_TRACKS } from './data/demoTracks';
import { playbackClock } from './engine/playbackClock';
import { audioEngine } from './services/audioEngine';
import { castService } from './services/castService';
import {
  applyPaletteToDocument,
  FALLBACK_PALETTE,
  processAlbumArt,
} from './services/colorExtractor';
import { fetchExtraArtworkForTrack, type ExtraArtItem } from './services/extraArtworkService';
import {
  fetchLyricsForTrack,
  getCachedLyricsSync,
  prefetchLyricsForTracks,
} from './services/lyricsService';
import {
  fetchArtistPortraitCached,
  fetchSpotifyPlaybackFast,
  fetchSpotifyQueue,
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
  return `${hours}:${now.getMinutes().toString().padStart(2, '0')}`;
}

function computeAutoScene(
  sceneMode: SpotlightSettings['sceneMode'],
  lyrics: LyricsPayload,
  progressMs: number,
  durationMs: number,
): ResolvedScene {
  if (sceneMode !== 'auto') return sceneMode;
  const hasLyrics = lyrics.lines.length > 0 && !lyrics.instrumental;
  if (!hasLyrics) {
    return progressMs > 26_000 && Math.floor(progressMs / 26_000) % 2 === 1 ? 'collage' : 'cover';
  }
  if (progressMs < 7_000) return 'cover';
  const lastLineEnd = lyrics.lines[lyrics.lines.length - 1]?.endTimeMs ?? durationMs;
  if (progressMs > lastLineEnd + 2_000) return 'collage';
  return 'words';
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

  // Discrete track & play state (ZERO 60fps progressMs React state!)
  const [demoIndex, setDemoIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const [volume, setVolume] = useState(74);
  const [isMuted, setIsMuted] = useState(false);

  // Spotify live state
  const [spotifyTrack, setSpotifyTrack] = useState<TrackInfo | null>(null);
  const [spotifyQueue, setSpotifyQueue] = useState<TrackInfo[]>([]);
  const [deviceName, setDeviceName] = useState('Demo Room');
  const [canControlVolume, setCanControlVolume] = useState(true);

  const currentTrack: TrackInfo =
    sourceMode === 'spotify' && spotifyTrack ? spotifyTrack : DEMO_TRACKS[demoIndex];

  // Additional official artwork (Spotify artist albums/singles + Cover Art Archive alternate editions)
  const [extraArtState, setExtraArtState] = useState<{
    trackId: string;
    items: ExtraArtItem[];
    index: number;
  }>({ trackId: '', items: [], index: -1 });

  const activeExtraArt =
    extraArtState.trackId === currentTrack.id && extraArtState.index >= 0
      ? extraArtState.items[extraArtState.index]
      : null;

  const displayTrack: TrackInfo = useMemo(
    () => (activeExtraArt ? { ...currentTrack, artistArt: activeExtraArt.url } : currentTrack),
    [currentTrack, activeExtraArt],
  );

  const extraArtCount =
    extraArtState.trackId === currentTrack.id ? extraArtState.items.length : 0;

  const queue: TrackInfo[] = useMemo(() => {
    if (sourceMode === 'spotify' && spotifyTrack) return spotifyQueue;
    const upcoming: TrackInfo[] = [];
    for (let i = 1; i < DEMO_TRACKS.length; i++) {
      upcoming.push(DEMO_TRACKS[(demoIndex + i) % DEMO_TRACKS.length]);
    }
    return upcoming;
  }, [sourceMode, spotifyTrack, spotifyQueue, demoIndex]);

  // Worker-baked palette + pre-blurred cinema backdrop URL
  const [artVisuals, setArtVisuals] = useState<{ palette: AlbumPalette; backdropUrl: string }>({
    palette: FALLBACK_PALETTE,
    backdropUrl: '',
  });
  const palette = artVisuals.palette;

  // Synced lyrics hydrated synchronously from L1 cache when available
  const [lyrics, setLyrics] = useState<LyricsPayload>(
    () => getCachedLyricsSync(DEMO_TRACKS[0]) ?? { synced: false, lines: [], source: 'none' },
  );

  // Discrete auto-scene state (updates ONLY on actual scene boundary transitions!)
  const [resolvedScene, setResolvedScene] = useState<ResolvedScene>(() =>
    computeAutoScene(settings.sceneMode, lyrics, 2_500, currentTrack.durationMs),
  );

  // Room UI state
  const [clockText, setClockText] = useState(formatClock);
  const [tuneOpen, setTuneOpen] = useState(false);
  const [pointerAwake, setPointerAwake] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const [castStatus, setCastStatus] = useState(() => castService.getStatus());
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalonePwa] = useState<boolean>(
    () =>
      typeof window !== 'undefined' &&
      (window.matchMedia('(display-mode: standalone)').matches ||
        (navigator as Navigator & { standalone?: boolean }).standalone === true),
  );

  const toastTimerRef = useRef<number | null>(null);
  const idleTimerRef = useRef<number | null>(null);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const lastFetchedTrackIdRef = useRef<string>('');
  const backoffUntilRef = useRef<number>(0);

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
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  // Initialize lock-free PlaybackClock once for initial demo track
  useEffect(() => {
    if (sourceMode === 'demo') {
      const t = DEMO_TRACKS[demoIndex];
      playbackClock.reset({
        trackId: t.id,
        durationMs: t.durationMs,
        progressMs: playbackClock.getState().trackId === '' ? 2_500 : 0,
        isPlaying,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceMode, demoIndex]);

  // Auto-advance Demo Mode on track end via PlaybackClock (0 React ticks in between!)
  useEffect(() => {
    if (sourceMode !== 'demo') return;
    return playbackClock.subscribeTrackEnd(() => {
      setDemoIndex((idx) => (idx + 1) % DEMO_TRACKS.length);
    });
  }, [sourceMode]);

  // Evaluate Auto scene transitions only on coarse 1Hz clock ticks or sceneMode/lyrics change
  useEffect(() => {
    const evaluate = () => {
      const next = computeAutoScene(
        settings.sceneMode,
        lyrics,
        playbackClock.getProgressMs(),
        currentTrack.durationMs,
      );
      setResolvedScene((prev) => (prev === next ? prev : next));
    };

    const kickoff = window.setTimeout(evaluate, 0);
    const unsubSec = playbackClock.subscribeSecond(evaluate);
    const unsubState = playbackClock.subscribeState(evaluate);
    return () => {
      window.clearTimeout(kickoff);
      unsubSec();
      unsubState();
    };
  }, [settings.sceneMode, lyrics, currentTrack.durationMs]);

  // Live top-left room clock
  useEffect(() => {
    const id = window.setInterval(() => setClockText(formatClock()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  // Wake controls pill on pointer activity (throttled via ref timer, zero excess renders)
  const wakeControls = useCallback(() => {
    setPointerAwake((prev) => (prev ? prev : true));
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

  // Complete Spotify OAuth PKCE callback if present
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

  // Off-main-thread Web Worker palette + pre-blurred backdrop baking
  useEffect(() => {
    let active = true;
    void processAlbumArt(currentTrack.albumArt).then((result) => {
      if (!active) return;
      setArtVisuals(result);
      applyPaletteToDocument(result.palette);
    });
    return () => {
      active = false;
    };
  }, [currentTrack.albumArt]);

  // Background prefetch upcoming queue artwork, palettes, blurred backdrops & LRCLIB lyrics!
  useEffect(() => {
    prefetchLyricsForTracks(queue);
    queue.slice(0, 2).forEach((upcoming) => {
      if (upcoming.albumArt) {
        const img = new Image();
        img.decoding = 'async';
        img.src = upcoming.albumArt;
        void processAlbumArt(upcoming.albumArt);
      }
      if (upcoming.artistArt) {
        const artistImg = new Image();
        artistImg.decoding = 'async';
        artistImg.src = upcoming.artistArt;
      }
    });
  }, [queue]);

  // Instant cached + async LRCLIB synced lyrics lookup
  useEffect(() => {
    let active = true;
    const instant = getCachedLyricsSync(currentTrack);
    if (instant) {
      const t = window.setTimeout(() => {
        if (active) setLyrics(instant);
      }, 0);
      return () => {
        active = false;
        window.clearTimeout(t);
      };
    }

    void fetchLyricsForTrack(currentTrack).then((payload) => {
      if (active) setLyrics(payload);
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

  // Zero-blocking RTT-compensated Spotify live poller
  const pollSpotify = useCallback(async () => {
    if (sourceMode !== 'spotify' || !spotifyConnected) return;
    if (performance.now() < backoffUntilRef.current) return;

    try {
      const snap = await fetchSpotifyPlaybackFast();
      if (!snap) {
        setDeviceName('No active Spotify device');
        setIsPlaying(false);
        playbackClock.setPlaying(false);
        return;
      }

      // Immediately anchor clock with half-RTT midpoint BEFORE anything else!
      playbackClock.syncExternal({
        trackId: snap.track.id,
        durationMs: snap.track.durationMs,
        reportedProgressMs: snap.progressMs,
        isPlaying: snap.isPlaying,
        measuredAtPerfMs: snap.measuredAtPerfMs,
        rttMs: snap.rttMs,
      });

      setIsPlaying((prev) => (prev === snap.isPlaying ? prev : snap.isPlaying));
      setVolume((prev) => (prev === snap.volume ? prev : snap.volume));
      setIsMuted((prev) => (prev === snap.isMuted ? prev : snap.isMuted));
      setDeviceName((prev) => (prev === snap.deviceName ? prev : snap.deviceName));
      setCanControlVolume((prev) => (prev === snap.canControlVolume ? prev : snap.canControlVolume));

      // Only update track + fire background artist/queue fetches when track actually changes
      if (lastFetchedTrackIdRef.current !== snap.track.id) {
        lastFetchedTrackIdRef.current = snap.track.id;
        setSpotifyTrack(snap.track);

        // Decoupled background fetches (NEVER delay clock sync!)
        if (snap.track.artistId) {
          void fetchArtistPortraitCached(snap.track.artistId).then((portraitUrl) => {
            if (!portraitUrl) return;
            setSpotifyTrack((curr) =>
              curr && curr.id === snap.track.id ? { ...curr, artistArt: portraitUrl } : curr,
            );
          });
        }
        void fetchSpotifyQueue().then((q) => setSpotifyQueue(q));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'SPOTIFY_UNAUTH') {
        setSpotifyConnected(false);
        setSourceMode('demo');
        showToast('Spotify session expired — switched to Demo Room');
      } else if (msg.startsWith('SPOTIFY_RATE_LIMIT:')) {
        const retrySec = Number(msg.split(':')[1]) || 4;
        backoffUntilRef.current = performance.now() + retrySec * 1000;
      }
    }
  }, [sourceMode, spotifyConnected, showToast]);

  const activeDeviceName =
    sourceMode === 'spotify' && spotifyConnected ? deviceName : 'Demo Room';
  const effectiveCanControlVolume =
    sourceMode === 'spotify' && spotifyConnected ? canControlVolume : true;

  useEffect(() => {
    if (sourceMode !== 'spotify' || !spotifyConnected) return;
    const kickoff = window.setTimeout(() => void pollSpotify(), 0);
    // Tighter 1.8s polling when playing on visible tab for ultra-crisp Spotify sync
    const intervalMs = document.visibilityState === 'visible' ? (isPlaying ? 1800 : 5000) : 14000;
    const timer = window.setInterval(() => void pollSpotify(), intervalMs);

    const onVis = () => {
      if (document.visibilityState === 'visible') void pollSpotify();
    };
    document.addEventListener('visibilitychange', onVis);

    return () => {
      window.clearTimeout(kickoff);
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [sourceMode, spotifyConnected, isPlaying, pollSpotify]);

  // Broadcast live state to Chromecast & Second-Screen TV receiver (coarse 1.5s heartbeat)
  useEffect(() => {
    const pushSync = () => {
      castService.broadcastState({
        type: 'SPOTLIGHT_STATE',
        track: currentTrack,
        isPlaying,
        progressMs: playbackClock.getProgressMs(),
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
      playbackClock.setPlaying(next);
      if (next) audioEngine.startDemoSynth(currentTrack.bpm, currentTrack.demoKey ?? 'amber');
      else audioEngine.stopDemoSynth();
      return;
    }

    try {
      if (isPlaying) {
        setIsPlaying(false);
        playbackClock.setPlaying(false);
        await spotifyPause();
      } else {
        setIsPlaying(true);
        playbackClock.setPlaying(true);
        await spotifyPlay();
      }
      setTimeout(() => void pollSpotify(), 280);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Playback control error');
    }
  }, [sourceMode, isPlaying, currentTrack.bpm, currentTrack.demoKey, pollSpotify, showToast]);

  const handleStop = useCallback(async () => {
    setIsPlaying(false);
    playbackClock.setPlaying(false);
    playbackClock.seek(0);
    audioEngine.stopDemoSynth();
    showToast('Stopped');

    if (sourceMode === 'spotify') {
      try {
        await spotifyPause();
        await spotifySeek(0);
        setTimeout(() => void pollSpotify(), 300);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not stop playback');
      }
    }
  }, [sourceMode, pollSpotify, showToast]);

  const handleRestart = useCallback(async () => {
    playbackClock.seek(0);
    showToast('Restarted');
    if (sourceMode === 'demo') {
      setIsPlaying(true);
      playbackClock.setPlaying(true);
      audioEngine.startDemoSynth(currentTrack.bpm, currentTrack.demoKey ?? 'amber');
      return;
    }
    try {
      await spotifySeek(0);
      if (!isPlaying) {
        await spotifyPlay();
        setIsPlaying(true);
        playbackClock.setPlaying(true);
      }
      setTimeout(() => void pollSpotify(), 280);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not restart track');
    }
  }, [sourceMode, isPlaying, currentTrack.bpm, currentTrack.demoKey, pollSpotify, showToast]);

  const handleNext = useCallback(async () => {
    if (sourceMode === 'demo') {
      const nextIdx = (demoIndex + 1) % DEMO_TRACKS.length;
      const t = DEMO_TRACKS[nextIdx];
      setDemoIndex(nextIdx);
      setIsPlaying(true);
      playbackClock.reset({ trackId: t.id, durationMs: t.durationMs, progressMs: 0, isPlaying: true });
      audioEngine.startDemoSynth(t.bpm, t.demoKey ?? 'amber');
      return;
    }
    try {
      await spotifyNext();
      setTimeout(() => void pollSpotify(), 320);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not skip track');
    }
  }, [sourceMode, demoIndex, pollSpotify, showToast]);

  const handlePrevious = useCallback(async () => {
    if (playbackClock.getProgressMs() > 4000) {
      await handleRestart();
      return;
    }
    if (sourceMode === 'demo') {
      const prevIdx = (demoIndex - 1 + DEMO_TRACKS.length) % DEMO_TRACKS.length;
      const t = DEMO_TRACKS[prevIdx];
      setDemoIndex(prevIdx);
      setIsPlaying(true);
      playbackClock.reset({ trackId: t.id, durationMs: t.durationMs, progressMs: 0, isPlaying: true });
      audioEngine.startDemoSynth(t.bpm, t.demoKey ?? 'amber');
      return;
    }
    try {
      await spotifyPrevious();
      setTimeout(() => void pollSpotify(), 320);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not go back');
    }
  }, [handleRestart, sourceMode, demoIndex, pollSpotify, showToast]);

  const handleSeek = useCallback(
    async (ms: number) => {
      playbackClock.seek(ms);
      if (sourceMode === 'spotify') {
        try {
          await spotifySeek(ms);
          setTimeout(() => void pollSpotify(), 280);
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Could not seek');
        }
      }
    },
    [sourceMode, pollSpotify, showToast],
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
          setIsPlaying(true);
          playbackClock.reset({
            trackId: track.id,
            durationMs: track.durationMs,
            progressMs: 0,
            isPlaying: true,
          });
          audioEngine.startDemoSynth(track.bpm, track.demoKey ?? 'amber');
        }
      } else {
        void handleNext();
      }
    },
    [sourceMode, handleNext],
  );

  // Keyboard shortcuts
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

  const handleConnectSpotify = useCallback(async () => {
    try {
      await beginSpotifyLogin(settings.spotifyClientId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Enter your Spotify Client ID first');
    }
  }, [settings.spotifyClientId, showToast]);

  const handleDisconnectSpotify = useCallback(() => {
    clearStoredTokens();
    setSpotifyConnected(false);
    setSourceMode('demo');
    lastFetchedTrackIdRef.current = '';
    showToast('Disconnected from Spotify');
  }, [showToast]);

  const handleSwitchSourceMode = useCallback(
    (mode: PlaybackSourceMode) => {
      if (mode === 'spotify' && !spotifyConnected) {
        setTuneOpen(true);
        showToast('Connect your Spotify account first');
        return;
      }
      setSourceMode(mode);
      showToast(mode === 'spotify' ? 'Spotify Live' : 'Demo Room');
    },
    [spotifyConnected, showToast],
  );

  const handleChangeAudioSource = useCallback(
    async (nextSource: AudioInputSource) => {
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
    },
    [updateSettings, showToast],
  );

  const handleCastNow = useCallback(async () => {
    try {
      const result = await castService.requestCastSession(settings.castAppId);
      showToast(result.message);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Cast unavailable');
    }
  }, [settings.castAppId, showToast]);

  const handleOpenSecondScreen = useCallback(() => {
    const win = castService.openSecondScreenWindow();
    if (!win) showToast('Allow popups or open /receiver.html in another window');
    else showToast('Opened TV / Second-Screen Stage');
  }, [showToast]);

  const handleInstallPwa = useCallback(async () => {
    if (!installEvent) return;
    await installEvent.prompt();
    const choice = await installEvent.userChoice;
    if (choice.outcome === 'accepted') {
      setInstallEvent(null);
      showToast('Spotlight installed as app');
    }
  }, [installEvent, showToast]);

  const handleSyncOffsetChange = useCallback(
    (ms: number) => updateSettings({ syncOffsetMs: ms }),
    [updateSettings],
  );

  const handleCycleExtraArt = useCallback(() => {
    setExtraArtState((prev) => {
      if (prev.trackId !== currentTrack.id || prev.items.length === 0) return prev;
      const nextIdx = prev.index + 1 >= prev.items.length ? -1 : prev.index + 1;
      const label = nextIdx < 0 ? 'Primary artist portrait' : prev.items[nextIdx].label;
      showToast(`Artwork: ${label}`);
      return { ...prev, index: nextIdx };
    });
  }, [currentTrack.id, showToast]);

  useEffect(() => {
    castService.configureAppId(settings.castAppId);
  }, [settings.castAppId]);

  useEffect(() => {
    let active = true;
    void fetchExtraArtworkForTrack(currentTrack).then((items) => {
      if (!active) return;
      setExtraArtState({ trackId: currentTrack.id, items, index: -1 });
    });
    return () => {
      active = false;
    };
  }, [currentTrack]);

  const handleToggleTune = useCallback(() => setTuneOpen((o) => !o), []);
  const handleCloseTune = useCallback(() => setTuneOpen(false), []);

  const controlsVisible = settings.pinControls || pointerAwake || !isPlaying || tuneOpen;

  return (
    <div className={`music-room ${controlsVisible ? 'controls-visible' : ''}`}>
      {/* Pre-baked off-main-thread blurred backdrop (0ms GPU blur cost/frame!) */}
      <div className="room-backdrop" aria-hidden="true">
        {artVisuals.backdropUrl && (
          <img
            src={artVisuals.backdropUrl}
            alt=""
            className={`room-backdrop-art ${isPlaying ? 'is-playing' : ''}`}
            decoding="async"
          />
        )}
      </div>
      <div
        className={`room-backdrop-scrim ${resolvedScene === 'collage' ? 'is-collage' : ''}`}
        aria-hidden="true"
      />
      <div className="room-grain" aria-hidden="true" />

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

      <main className="scene-stage">
        <SceneRenderer
          scene={resolvedScene}
          track={displayTrack}
          palette={palette}
          isPlaying={isPlaying}
          lyrics={lyrics}
          lyricStyle={settings.lyricStyle}
          syncOffsetMs={settings.syncOffsetMs}
          upcomingLinesCount={settings.upcomingLinesCount}
          blurScale={settings.lyricBlurScale}
          marksLevel={settings.marksLevel}
          onSyncOffsetChange={handleSyncOffsetChange}
          onSeekToMs={handleSeek}
        />
      </main>

      <ChalkMarksCanvas
        scene={resolvedScene}
        palette={palette}
        isPlaying={isPlaying}
        bpm={currentTrack.bpm}
        marksLevel={settings.marksLevel}
      />

      <HalationLightBorder
        palette={palette}
        isPlaying={isPlaying}
        bpm={currentTrack.bpm}
        styleMode={settings.lightStyle}
        intensity={settings.glowIntensity}
      />

      {toast && (
        <div className="room-toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}

      <ControlsPill
        scene={resolvedScene}
        isPlaying={isPlaying}
        durationMs={currentTrack.durationMs}
        volume={volume}
        isMuted={isMuted}
        canControlVolume={effectiveCanControlVolume}
        queue={queue}
        tuneOpen={tuneOpen}
        castConnected={castStatus.connected || castStatus.connectedLanScreens > 0}
        onTogglePlay={handleTogglePlay}
        onStop={handleStop}
        onRestart={handleRestart}
        onPrevious={handlePrevious}
        onNext={handleNext}
        onSeek={handleSeek}
        onVolumeChange={handleVolumeChange}
        onVolumeStep={handleVolumeStep}
        onToggleMute={handleToggleMute}
        onToggleTune={handleToggleTune}
        onCastNow={handleCastNow}
        onSelectQueueTrack={handleSelectQueueTrack}
      />

      <TunePanel
        open={tuneOpen}
        onClose={handleCloseTune}
        settings={settings}
        onUpdateSettings={updateSettings}
        sourceMode={sourceMode}
        spotifyConnected={spotifyConnected}
        deviceName={activeDeviceName}
        castStatus={castStatus}
        canInstallPwa={Boolean(installEvent)}
        isStandalonePwa={isStandalonePwa}
        extraArtCount={extraArtCount}
        onCycleExtraArt={handleCycleExtraArt}
        onConnectSpotify={handleConnectSpotify}
        onDisconnectSpotify={handleDisconnectSpotify}
        onSwitchSourceMode={handleSwitchSourceMode}
        onChangeAudioSource={handleChangeAudioSource}
        onCastNow={handleCastNow}
        onOpenSecondScreen={handleOpenSecondScreen}
        onInstallPwa={handleInstallPwa}
      />
    </div>
  );
}

export default App;
