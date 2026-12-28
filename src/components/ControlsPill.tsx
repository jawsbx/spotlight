import { memo, useEffect, useRef, useState } from 'react';
import {
  Cast,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Square,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { playbackClock } from '../engine/playbackClock';
import type { ResolvedScene, TrackInfo } from '../types/spotlight';

interface ControlsPillProps {
  scene: ResolvedScene;
  isPlaying: boolean;
  durationMs: number;
  volume: number;
  isMuted: boolean;
  canControlVolume: boolean;
  queue: TrackInfo[];
  tuneOpen: boolean;
  castConnected: boolean;
  onTogglePlay: () => void;
  onStop: () => void;
  onRestart: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onSeek: (ms: number) => void;
  onVolumeChange: (nextVol: number) => void;
  onVolumeStep: (delta: number) => void;
  onToggleMute: () => void;
  onToggleTune: () => void;
  onCastNow: () => void;
  onSelectQueueTrack?: (track: TrackInfo) => void;
}

function formatTime(ms: number): string {
  const safe = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

/**
 * Isolated scrubber + timecode widget:
 * - Updates the scrubber fill bar via GPU `transform: scaleX(...)` directly on a ref (0 React renders).
 * - Updates the `1:04 of 3:34` time label ONLY once per integer second via `playbackClock.subscribeSecond`.
 */
const ScrubberReadout = memo(function ScrubberReadout({
  durationMs,
  onSeek,
}: {
  durationMs: number;
  onSeek: (ms: number) => void;
}) {
  const fillRef = useRef<HTMLDivElement | null>(null);
  const rangeRef = useRef<HTMLInputElement | null>(null);
  const [displaySec, setDisplaySec] = useState(() => Math.floor(playbackClock.getProgressMs() / 1000));

  useEffect(() => {
    const syncSecond = () => {
      const ms = playbackClock.getProgressMs();
      setDisplaySec(Math.floor(ms / 1000));
      if (rangeRef.current) {
        rangeRef.current.value = String(Math.floor(ms));
      }
    };
    const syncBar = () => {
      if (fillRef.current) {
        const ratio = Math.max(0, Math.min(1, playbackClock.getProgressRatio()));
        fillRef.current.style.transform = `scaleX(${ratio.toFixed(4)})`;
      }
    };

    syncSecond();
    syncBar();

    const unsubSec = playbackClock.subscribeSecond(syncSecond);
    const unsubState = playbackClock.subscribeState(() => {
      syncSecond();
      syncBar();
    });

    // Lightweight 100ms GPU scaleX bar sweep (zero React state, zero layout reflow)
    const barTimer = window.setInterval(() => {
      if (!document.hidden && playbackClock.getState().isPlaying) {
        syncBar();
      }
    }, 100);

    return () => {
      unsubSec();
      unsubState();
      window.clearInterval(barTimer);
    };
  }, [durationMs]);

  return (
    <div className="pill-time-wrap">
      <div className="pill-time-label">
        {formatTime(displaySec * 1000)} <span>of {formatTime(durationMs)}</span>
      </div>
      <div className="pill-scrubber">
        <div ref={fillRef} className="pill-scrubber-fill" />
        <input
          ref={rangeRef}
          id="playback-scrubber"
          type="range"
          min={0}
          max={Math.max(1000, durationMs)}
          step={250}
          defaultValue={Math.floor(playbackClock.getProgressMs())}
          onChange={(e) => {
            const nextMs = Number(e.target.value);
            if (fillRef.current && durationMs > 0) {
              fillRef.current.style.transform = `scaleX(${Math.min(1, nextMs / durationMs).toFixed(4)})`;
            }
            onSeek(nextMs);
          }}
          className="pill-scrubber-input"
          aria-label="Seek position"
        />
      </div>
    </div>
  );
});

export const ControlsPill = memo(function ControlsPill({
  scene,
  isPlaying,
  durationMs,
  volume,
  isMuted,
  canControlVolume,
  queue,
  tuneOpen,
  castConnected,
  onTogglePlay,
  onStop,
  onRestart,
  onPrevious,
  onNext,
  onSeek,
  onVolumeChange,
  onVolumeStep,
  onToggleMute,
  onToggleTune,
  onCastNow,
  onSelectQueueTrack,
}: ControlsPillProps) {
  const [queueOpen, setQueueOpen] = useState(false);

  const nextTrack = queue[0] ?? null;
  const effectiveVol = isMuted ? 0 : volume;
  const isPaperMode = scene === 'collage';

  return (
    <>
      <nav className="controls-pill" aria-label="Playback controls">
        <button
          id="btn-restart"
          type="button"
          className="pill-circle-btn pill-circle-btn--sm"
          onClick={onRestart}
          title="Restart song (R)"
          aria-label="Restart song"
        >
          <RotateCcw size={14} />
        </button>

        <button
          id="btn-previous"
          type="button"
          className="pill-circle-btn"
          onClick={onPrevious}
          title="Previous track (←)"
          aria-label="Previous track"
        >
          <SkipBack size={15} />
        </button>

        <button
          id="btn-play-pause"
          type="button"
          className="pill-circle-btn"
          onClick={onTogglePlay}
          title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
          aria-label={isPlaying ? 'Pause' : 'Play'}
        >
          {isPlaying ? (
            <Pause size={16} fill="currentColor" />
          ) : (
            <Play size={16} fill="currentColor" style={{ marginLeft: 2 }} />
          )}
        </button>

        <button
          id="btn-stop"
          type="button"
          className="pill-circle-btn pill-circle-btn--sm"
          onClick={onStop}
          title="Stop and reset (S)"
          aria-label="Stop playback"
        >
          <Square size={12} fill="currentColor" />
        </button>

        <button
          id="btn-next"
          type="button"
          className="pill-circle-btn"
          onClick={onNext}
          title="Skip track (→)"
          aria-label="Skip track"
        >
          <SkipForward size={15} />
        </button>

        <button
          id="btn-open-settings"
          type="button"
          className={`pill-circle-btn ${tuneOpen ? 'is-active' : ''}`}
          onClick={onToggleTune}
          title="Tune room & settings (T)"
          aria-label="Tune room and settings"
        >
          <SlidersHorizontal size={15} />
        </button>

        <button
          id="btn-cast-topbar"
          type="button"
          className={`pill-circle-btn pill-circle-btn--sm ${castConnected ? 'is-active' : ''}`}
          onClick={onCastNow}
          title="Cast to Chromecast or launch TV stage"
          aria-label="Cast to another screen"
        >
          <Cast size={14} />
        </button>

        <span className="pill-divider" aria-hidden="true" />

        <ScrubberReadout durationMs={durationMs} onSeek={onSeek} />

        <span className="pill-divider" aria-hidden="true" />

        <div className="pill-volume-group" style={{ opacity: canControlVolume ? 1 : 0.45 }}>
          <button
            id="btn-volume-down"
            type="button"
            className="pill-circle-btn pill-circle-btn--sm"
            onClick={() => onVolumeStep(-10)}
            title="Volume down (↓)"
            aria-label="Volume down"
            disabled={!canControlVolume}
          >
            {isMuted || effectiveVol === 0 ? <VolumeX size={14} /> : <Volume1 size={14} />}
          </button>

          <div
            className="pill-vol-bars"
            title={`Volume ${effectiveVol}% (drag or press M to mute)`}
            onDoubleClick={onToggleMute}
          >
            {Array.from({ length: 7 }).map((_, idx) => {
              const threshold = ((idx + 1) / 7) * 100;
              const isLit = effectiveVol >= threshold - 7;
              const h = 36 + ((idx + 1) / 7) * 64;
              return (
                <span
                  key={idx}
                  className={`pill-vol-seg ${isLit ? 'is-lit' : ''}`}
                  style={{ height: `${h}%` }}
                />
              );
            })}
            <input
              id="volume-slider"
              type="range"
              min={0}
              max={100}
              step={2}
              value={effectiveVol}
              onChange={(e) => onVolumeChange(Number(e.target.value))}
              className="pill-vol-range"
              aria-label="Volume level"
              disabled={!canControlVolume}
            />
          </div>

          <button
            id="btn-volume-up"
            type="button"
            className="pill-circle-btn pill-circle-btn--sm"
            onClick={() => onVolumeStep(10)}
            title="Volume up (↑)"
            aria-label="Volume up"
            disabled={!canControlVolume}
          >
            <Volume2 size={14} />
          </button>
        </div>
      </nav>

      {nextTrack && (
        <div className="upnext-anchor">
          {queueOpen && (
            <div className="queue-drawer" role="dialog" aria-label="Playing Next Queue">
              <div className="queue-drawer-head">
                <h3>Up Next</h3>
                <span>{queue.length} queued</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {queue.map((item, idx) => (
                  <button
                    key={`${item.id}-${idx}`}
                    type="button"
                    className="queue-row"
                    onClick={() => {
                      onSelectQueueTrack?.(item);
                      setQueueOpen(false);
                    }}
                  >
                    <img src={item.albumArt} alt={`${item.album} cover`} decoding="async" />
                    <div className="queue-row-text">
                      <div className="queue-row-title">{item.title}</div>
                      <div className="queue-row-meta">
                        {item.artist} · {item.album}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          <button
            id="up-next-card-btn"
            type="button"
            className={`upnext-pill ${isPaperMode ? 'is-paper' : ''}`}
            onClick={() => setQueueOpen((prev) => !prev)}
            aria-expanded={queueOpen}
            title={`Up Next: ${nextTrack.title} by ${nextTrack.artist} (${nextTrack.album})`}
          >
            <div className="upnext-pill-thumb">
              <img src={nextTrack.albumArt} alt={`${nextTrack.album} cover`} decoding="async" />
            </div>
            <div className="upnext-pill-copy">
              <span className="upnext-pill-label">Up Next</span>
              <span className="upnext-pill-title">{nextTrack.title}</span>
              <span className="upnext-pill-sub">
                {nextTrack.artist} · {nextTrack.album}
              </span>
            </div>
          </button>
        </div>
      )}
    </>
  );
});
