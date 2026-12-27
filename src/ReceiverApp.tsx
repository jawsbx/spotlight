import { useEffect, useRef, useState } from 'react';
import { ArtworkStage } from './components/ArtworkStage';
import { InteractiveEqBorder } from './components/InteractiveEqBorder';
import { LyricsTheater } from './components/LyricsTheater';
import { DEMO_TRACKS } from './data/demoTracks';
import { BROADCAST_CHANNEL_NAME, CAST_NAMESPACE } from './services/castService';
import {
  applyPaletteToDocument,
  extractAlbumPalette,
  FALLBACK_PALETTE,
} from './services/colorExtractor';
import { fetchLyricsForTrack } from './services/lyricsService';
import type { AlbumPalette, CastSyncMessage, LyricsPayload } from './types/spotlight';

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
      artPattern: 'vinyl',
      eqStyle: 'spikes',
      eqIntensity: 1.15,
      syncOffsetMs: 0,
      upcomingLinesCount: 3,
      lyricBlurScale: 1.0,
      karaokeSweep: true,
    },
  }));

  const [progressMs, setProgressMs] = useState(state.progressMs);
  const [linked, setLinked] = useState(false);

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

  // Fallback preview hydration if receiver opened standalone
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

  // Listen to BroadcastChannel (instant Second-Screen mirror) AND Google Cast Receiver SDK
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

    // Activate Google Cast Web Receiver Framework ONLY on actual Chromecast hardware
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
          // Non-fatal fallback to standalone/BroadcastChannel mode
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

  // Smooth 60fps local interpolation on TV screen between Cast/Broadcast heartbeats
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

  const pct =
    state.track.durationMs > 0
      ? Math.min(100, Math.max(0, (progressMs / state.track.durationMs) * 100))
      : 0;

  return (
    <div className="spotlight-shell receiver-shell">
      <div className="ambient-backdrop" aria-hidden="true">
        <div
          className={`ambient-artwork-layer ${state.isPlaying ? 'is-playing' : ''}`}
          style={{ backgroundImage: `url(${state.track.albumArt})` }}
        />
        <div className="ambient-orb ambient-orb--primary" />
        <div className="ambient-orb ambient-orb--secondary" />
      </div>
      <div className="ambient-grain" aria-hidden="true" />
      <div className="ambient-vignette" aria-hidden="true" />

      <InteractiveEqBorder
        palette={state.palette}
        isPlaying={state.isPlaying}
        bpm={state.track.bpm}
        styleMode={state.settings.eqStyle}
        intensity={state.settings.eqIntensity}
      />

      <main className="receiver-stage">
        <ArtworkStage
          track={state.track}
          palette={state.palette}
          pattern={state.settings.artPattern}
          isPlaying={state.isPlaying}
        />

        <LyricsTheater
          lyrics={state.lyrics}
          loading={false}
          progressMs={progressMs}
          syncOffsetMs={state.settings.syncOffsetMs}
          upcomingLinesCount={state.settings.upcomingLinesCount}
          blurScale={state.settings.lyricBlurScale}
          karaokeSweep={state.settings.karaokeSweep}
          onSyncOffsetChange={() => {}}
          showToolbar={false}
        />
      </main>

      <footer className="receiver-footer">
        <div className="brand-mark">
          <div className={`brand-orb ${state.isPlaying ? 'is-playing' : ''}`} aria-hidden="true">
            <div className="brand-orb-bars">
              <span />
              <span />
              <span />
            </div>
          </div>
          <span className="brand-title">
            Spotlight TV {linked ? '· Synced Live' : '· Ready for Cast'}
          </span>
        </div>

        <div style={{ flex: 1, maxWidth: 520 }}>
          <div className="scrubber-rail" style={{ height: 6 }}>
            <div className="scrubber-fill" style={{ width: `${pct}%` }} />
          </div>
        </div>

        {state.nextTrack && (
          <div className="upnext-card" style={{ width: 'auto', maxWidth: 320 }}>
            <div className="upnext-thumb">
              <img src={state.nextTrack.albumArt} alt={`${state.nextTrack.album} cover`} />
            </div>
            <div className="upnext-info">
              <span className="upnext-eyebrow">Up Next</span>
              <span className="upnext-title">{state.nextTrack.title}</span>
              <span className="upnext-sub">{state.nextTrack.artist}</span>
            </div>
          </div>
        )}
      </footer>
    </div>
  );
}
