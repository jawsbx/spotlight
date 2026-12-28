import { useEffect, useState } from 'react';
import { ChalkMarksCanvas } from './components/ChalkMarksCanvas';
import { HalationLightBorder } from './components/HalationLightBorder';
import { SceneRenderer } from './components/SceneRenderer';
import { DEMO_TRACKS } from './data/demoTracks';
import { playbackClock } from './engine/playbackClock';
import { BROADCAST_CHANNEL_NAME, CAST_NAMESPACE } from './services/castService';
import {
  applyPaletteToDocument,
  FALLBACK_PALETTE,
  processAlbumArt,
} from './services/colorExtractor';
import { fetchLyricsForTrack, getCachedLyricsSync } from './services/lyricsService';
import type { CastSyncMessage, LyricsPayload, ResolvedScene } from './types/spotlight';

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
    lyrics: getCachedLyricsSync(DEMO_TRACKS[0]) ?? { synced: false, lines: [], source: 'none' },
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

  const [backdropUrl, setBackdropUrl] = useState('');
  const [linked, setLinked] = useState(false);
  const [clockText, setClockText] = useState(formatClock);
  const [resolvedScene, setResolvedScene] = useState<ResolvedScene>('words');

  const applyIncoming = (incoming: CastSyncMessage) => {
    const latencyCompensation = Math.max(0, Math.min(2000, Date.now() - incoming.sentAt));
    playbackClock.syncExternal({
      trackId: incoming.track.id,
      durationMs: incoming.track.durationMs,
      reportedProgressMs: incoming.progressMs + (incoming.isPlaying ? latencyCompensation : 0),
      isPlaying: incoming.isPlaying,
      measuredAtPerfMs: performance.now(),
      rttMs: latencyCompensation,
    });
    setState(incoming);
    setLinked(true);
    applyPaletteToDocument(incoming.palette);
  };

  // Initialize standalone demo clock on mount
  useEffect(() => {
    playbackClock.reset({
      trackId: DEMO_TRACKS[0].id,
      durationMs: DEMO_TRACKS[0].durationMs,
      progressMs: 12000,
      isPlaying: true,
    });
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => setClockText(formatClock()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  // Pre-bake blurred backdrop via Web Worker
  useEffect(() => {
    let active = true;
    void processAlbumArt(state.track.albumArt).then(({ palette, backdropUrl: url }) => {
      if (!active) return;
      setBackdropUrl(url);
      if (!linked) {
        applyPaletteToDocument(palette);
        setState((prev) => ({ ...prev, palette }));
      }
    });
    return () => {
      active = false;
    };
  }, [state.track.albumArt, linked]);

  useEffect(() => {
    if (linked) return;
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

    // Subscribe to Same-Wi-Fi LAN SSE relay so any TV/tablet/phone on the Wi-Fi syncs live!
    let eventSource: EventSource | null = null;
    if (typeof EventSource !== 'undefined') {
      try {
        eventSource = new EventSource('/api/lan-sync/stream');
        eventSource.onmessage = (event) => {
          try {
            const parsed = JSON.parse(event.data) as CastSyncMessage;
            if (parsed?.type === 'SPOTLIGHT_STATE') {
              applyIncoming(parsed);
            }
          } catch {
            // Ignore malformed keepalive frames
          }
        };
        eventSource.onerror = () => {
          // EventSource auto-reconnects if LAN server is temporarily unreachable
        };
      } catch {
        // Ignore SSE unavailable
      }
    }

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
        scriptEl.src =
          'https://www.gstatic.com/cast/sdk/libs/caf_receiver/v3/cast_receiver_framework.js';
        scriptEl.async = true;
        scriptEl.onload = startCastReceiver;
        document.head.appendChild(scriptEl);
      }
    }

    return () => {
      scriptEl?.remove();
      eventSource?.close();
      channel?.close();
    };
  }, []);

  // Coarse 1Hz auto-scene resolver (ZERO 60fps React re-renders!)
  useEffect(() => {
    const evaluate = () => {
      if (state.settings.sceneMode !== 'auto') {
        setResolvedScene(state.settings.sceneMode);
        return;
      }
      const hasLyrics = state.lyrics.lines.length > 0 && !state.lyrics.instrumental;
      const ms = playbackClock.getProgressMs();
      const next: ResolvedScene = !hasLyrics || ms < 7_000 ? 'cover' : 'words';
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
  }, [state.settings.sceneMode, state.lyrics.lines, state.lyrics.instrumental]);

  return (
    <div className="music-room">
      <div className="room-backdrop" aria-hidden="true">
        {backdropUrl && (
          <img
            src={backdropUrl}
            alt=""
            className={`room-backdrop-art ${state.isPlaying ? 'is-playing' : ''}`}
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
      </header>

      <main className="scene-stage">
        <SceneRenderer
          scene={resolvedScene}
          track={state.track}
          palette={state.palette}
          isPlaying={state.isPlaying}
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
        styleMode={state.settings.lightStyle}
        intensity={state.settings.glowIntensity}
      />

      {state.nextTrack && (
        <div className="upnext-anchor">
          <div className={`upnext-pill ${resolvedScene === 'collage' ? 'is-paper' : ''}`}>
            <div className="upnext-pill-thumb">
              <img src={state.nextTrack.albumArt} alt={`${state.nextTrack.album} cover`} decoding="async" />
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
