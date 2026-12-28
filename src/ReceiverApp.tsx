import { useEffect, useMemo, useRef, useState } from 'react';
import { ChalkMarksCanvas } from './components/ChalkMarksCanvas';
import { HalationLightBorder } from './components/HalationLightBorder';
import { SceneRenderer } from './components/SceneRenderer';
import { DEMO_TRACKS } from './data/demoTracks';
import { BROADCAST_CHANNEL_NAME, CAST_NAMESPACE } from './services/castService';
import {
  applyPaletteToDocument,
  extractAlbumPalette,
  FALLBACK_PALETTE,
} from './services/colorExtractor';
import { fetchLyricsForTrack } from './services/lyricsService';
import type {
  AlbumPalette,
  CastSyncMessage,
  LyricsPayload,
  ResolvedScene,
} from './types/spotlight';

function formatClock(): string {
  const now = new Date();
  let hours = now.getHours() % 12;
  if (hours === 0) hours = 12;
  return `${hours}:${now.getMinutes().toString().padStart(2, '0')}`;
}

export function ReceiverApp() {
  const [state, setState] = useState<CastSyncMessage>(() => ({
    type: 'SPOTLIGHT_STATE',
    track: DEMO_TRACKS[0],
    isPlaying: true,
    progressMs: 12000,
    sentAt: 0,
    palette: FALLBACK_PALETTE,
    lyrics: { synced: false, lines: [], source: 'none' },
    nextTrack: DEMO_TRACKS[1],
    settings: {
      sceneMode: 'auto',
      lightStyle: 'lap',
      glowIntensity: 1.15,
      marksLevel: 'full',
      lyricStyle: 'rise',
      syncOffsetMs: 0,
      upcomingLinesCount: 2,
      lyricBlurScale: 1.0,
    },
  }));

  const [progressMs, setProgressMs] = useState(state.progressMs);
  const [linked, setLinked] = useState(false);
  const [clockText, setClockText] = useState(formatClock);

  const anchorMsRef = useRef(state.progressMs);
  const anchorPerfRef = useRef(0);

  const applyIncoming = (incoming: CastSyncMessage) => {
    const latencyCompensation = Math.max(0, Math.min(2000, Date.now() - incoming.sentAt));
    const adjustedMs = incoming.isPlaying
      ? incoming.progressMs + latencyCompensation
      : incoming.progressMs;
    anchorMsRef.current = adjustedMs;
    anchorPerfRef.current = performance.now();
    setProgressMs(adjustedMs);
    setState(incoming);
    setLinked(true);
    applyPaletteToDocument(incoming.palette);
  };

  useEffect(() => {
    const id = window.setInterval(() => setClockText(formatClock()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  // Standalone hydration if opened before controller sends a heartbeat
  useEffect(() => {
    if (linked) return;
    void extractAlbumPalette(DEMO_TRACKS[0].albumArt).then((pal: AlbumPalette) => {
      applyPaletteToDocument(pal);
      setState((prev) => ({ ...prev, palette: pal }));
    });
    void fetchLyricsForTrack(DEMO_TRACKS[0]).then((lyrics: LyricsPayload) => {
      setState((prev) => ({ ...prev, lyrics }));
    });
  }, [linked]);

  useEffect(() => {
    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      channel.onmessage = (event) => {
        if (event.data?.type === 'SPOTLIGHT_STATE') {
          applyIncoming(event.data as CastSyncMessage);
        }
      };
    }

    // Load Cast Receiver SDK ONLY on physical Chromecast hardware
    const isChromecastDevice = /CrKey/i.test(navigator.userAgent);
    let scriptEl: HTMLScriptElement | null = null;

    if (isChromecastDevice) {
      const startCastReceiver = () => {
        try {
          const ctx = window.cast?.framework?.CastReceiverContext?.getInstance();
          if (!ctx) return;
          ctx.addCustomMessageListener(CAST_NAMESPACE, (event) => {
            const parsed =
              typeof event.data === 'string'
                ? (JSON.parse(event.data) as CastSyncMessage)
                : event.data;
            if (parsed?.type === 'SPOTLIGHT_STATE') {
              applyIncoming(parsed);
            }
          });
          ctx.start();
        } catch {
          // Non-fatal
        }
      };

      if (window.cast?.framework?.CastReceiverContext) {
        startCastReceiver();
      } else {
        scriptEl = document.createElement('script');
        scriptEl.src = 'https://www.gstatic.com/cast/sdk/libs/caf_receiver/v3/cast_receiver_framework.js';
        scriptEl.async = true;
        scriptEl.onload = startCastReceiver;
        document.head.appendChild(scriptEl);
      }
    }

    return () => {
      scriptEl?.remove();
      channel?.close();
    };
  }, []);

  useEffect(() => {
    if (!state.isPlaying) return;
    if (anchorPerfRef.current === 0) {
      anchorPerfRef.current = performance.now();
    }
    let rafId = 0;
    const tick = (now: number) => {
      const next = Math.min(
        state.track.durationMs,
        anchorMsRef.current + (now - anchorPerfRef.current),
      );
      setProgressMs(next);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [state.isPlaying, state.track.durationMs]);

  const resolvedScene: ResolvedScene = useMemo(() => {
    if (state.settings.sceneMode !== 'auto') return state.settings.sceneMode;
    const hasLyrics = state.lyrics.lines.length > 0 && !state.lyrics.instrumental;
    if (!hasLyrics) return 'cover';
    if (progressMs < 7_000) return 'cover';
    return 'words';
  }, [state.settings.sceneMode, state.lyrics.lines, state.lyrics.instrumental, progressMs]);

  const progressRatio = state.track.durationMs > 0 ? progressMs / state.track.durationMs : 0;

  return (
    <div className="music-room">
      <div className="room-backdrop" aria-hidden="true">
        <div
          className={`room-backdrop-art ${state.isPlaying ? 'is-playing' : ''}`}
          style={{ backgroundImage: `url(${state.track.albumArt})` }}
        />
      </div>
      <div
        className={`room-backdrop-scrim ${resolvedScene === 'collage' ? 'is-collage' : ''}`}
        aria-hidden="true"
      />
      <div className="room-grain" aria-hidden="true" />

      <header className={`room-clock-rail ${resolvedScene === 'collage' ? 'is-paper' : ''}`}>
        <time className="room-clock-text">{clockText}</time>
      </header>

      <main className="scene-stage">
        <SceneRenderer
          scene={resolvedScene}
          track={state.track}
          palette={state.palette}
          isPlaying={state.isPlaying}
          progressMs={progressMs}
          lyrics={state.lyrics}
          lyricStyle={state.settings.lyricStyle}
          syncOffsetMs={state.settings.syncOffsetMs}
          upcomingLinesCount={state.settings.upcomingLinesCount}
          blurScale={state.settings.lyricBlurScale}
          marksLevel={state.settings.marksLevel}
          showTimingWhisper={false}
        />
      </main>

      <ChalkMarksCanvas
        scene={resolvedScene}
        palette={state.palette}
        isPlaying={state.isPlaying}
        bpm={state.track.bpm}
        marksLevel={state.settings.marksLevel}
      />

      <HalationLightBorder
        palette={state.palette}
        isPlaying={state.isPlaying}
        bpm={state.track.bpm}
        progressRatio={progressRatio}
        styleMode={state.settings.lightStyle}
        intensity={state.settings.glowIntensity}
      />

      {state.nextTrack && (
        <div className="upnext-anchor">
          <div className={`upnext-pill ${resolvedScene === 'collage' ? 'is-paper' : ''}`}>
            <div className="upnext-pill-thumb">
              <img src={state.nextTrack.albumArt} alt={`${state.nextTrack.album} cover`} />
            </div>
            <div className="upnext-pill-copy">
              <span className="upnext-pill-label">Up Next</span>
              <span className="upnext-pill-title">{state.nextTrack.title}</span>
              <span className="upnext-pill-sub">
                {state.nextTrack.artist} · {state.nextTrack.album}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
