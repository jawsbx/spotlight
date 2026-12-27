import { useState } from 'react';
import {
  ChevronUp,
  ListMusic,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Square,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { TrackInfo } from '../types/spotlight';

interface PlaybackDockProps {
  isPlaying: boolean;
  progressMs: number;
  durationMs: number;
  volume: number;
  isMuted: boolean;
  canControlVolume: boolean;
  queue: TrackInfo[];
  onTogglePlay: () => void;
  onStop: () => void;
  onRestart: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onSeek: (ms: number) => void;
  onVolumeChange: (nextVol: number) => void;
  onVolumeStep: (delta: number) => void;
  onToggleMute: () => void;
  onSelectQueueTrack?: (track: TrackInfo) => void;
}

function formatTime(ms: number): string {
  const safe = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function PlaybackDock({
  isPlaying,
  progressMs,
  durationMs,
  volume,
  isMuted,
  canControlVolume,
  queue,
  onTogglePlay,
  onStop,
  onRestart,
  onPrevious,
  onNext,
  onSeek,
  onVolumeChange,
  onVolumeStep,
  onToggleMute,
  onSelectQueueTrack,
}: PlaybackDockProps) {
  const [queueOpen, setQueueOpen] = useState(false);

  const nextTrack = queue[0] ?? null;
  const pct = durationMs > 0 ? Math.min(100, Math.max(0, (progressMs / durationMs) * 100)) : 0;
  const effectiveVol = isMuted ? 0 : volume;
  const segments = 10;

  return (
    <footer className="bottom-dock-wrap" aria-label="Playback controls and Up Next">
      {/* LEFT: UP NEXT CARD + QUEUE POPOVER */}
      <div className="upnext-wrap" style={{ position: 'relative' }}>
        {queueOpen && queue.length > 0 && (
          <div className="queue-popover" role="dialog" aria-label="Up Next Queue">
            <div className="queue-popover-header">
              <h3>Playing Next</h3>
              <span className="palette-label">{queue.length} queued</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {queue.map((item, idx) => (
                <button
                  key={`${item.id}-${idx}`}
                  type="button"
                  className="queue-item-btn"
                  onClick={() => {
                    onSelectQueueTrack?.(item);
                    setQueueOpen(false);
                  }}
                >
                  <img
                    src={item.albumArt}
                    alt={`${item.album} cover`}
                    className="queue-item-cover"
                  />
                  <div className="queue-item-meta">
                    <div className="queue-item-title">{item.title}</div>
                    <div className="queue-item-sub">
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
          className="upnext-card"
          onClick={() => setQueueOpen((prev) => !prev)}
          aria-expanded={queueOpen}
          title={nextTrack ? `Up Next: ${nextTrack.title} by ${nextTrack.artist}` : 'Queue empty'}
        >
          {nextTrack ? (
            <>
              <div className="upnext-thumb">
                <img src={nextTrack.albumArt} alt={`${nextTrack.album} cover`} />
              </div>
              <div className="upnext-info">
                <span className="upnext-eyebrow">Up Next</span>
                <span className="upnext-title">{nextTrack.title}</span>
                <span className="upnext-sub">
                  {nextTrack.artist} · {nextTrack.album}
                </span>
              </div>
              <ChevronUp
                size={16}
                style={{
                  color: 'var(--ink-muted)',
                  transform: queueOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                  transition: 'transform 0.22s ease',
                  flexShrink: 0,
                }}
              />
            </>
          ) : (
            <>
              <div
                className="upnext-thumb"
                style={{ display: 'grid', placeItems: 'center', background: 'rgba(255,255,255,0.06)' }}
              >
                <ListMusic size={18} />
              </div>
              <div className="upnext-info">
                <span className="upnext-eyebrow">Up Next</span>
                <span className="upnext-title">Queue is clear</span>
                <span className="upnext-sub">Add songs in Spotify</span>
              </div>
            </>
          )}
        </button>
      </div>

      {/* CENTER: QUICK ACCESS TRANSPORT + SCRUBBER */}
      <div className="playback-console">
        <div className="transport-row">
          <button
            id="btn-restart"
            type="button"
            className="transport-btn"
            onClick={onRestart}
            title="Restart song (R)"
            aria-label="Restart song"
          >
            <RotateCcw size={16} />
          </button>

          <button
            id="btn-previous"
            type="button"
            className="transport-btn"
            onClick={onPrevious}
            title="Previous track (←)"
            aria-label="Previous track"
          >
            <SkipBack size={17} />
          </button>

          <button
            id="btn-play-pause"
            type="button"
            className="transport-btn transport-btn--play"
            onClick={onTogglePlay}
            title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" style={{ marginLeft: 2 }} />}
          </button>

          <button
            id="btn-stop"
            type="button"
            className="transport-btn"
            onClick={onStop}
            title="Stop and reset to 0:00 (S)"
            aria-label="Stop playback"
          >
            <Square size={15} fill="currentColor" />
          </button>

          <button
            id="btn-next"
            type="button"
            className="transport-btn"
            onClick={onNext}
            title="Skip to next track (→)"
            aria-label="Skip track"
          >
            <SkipForward size={17} />
          </button>
        </div>

        <div className="scrubber-row">
          <span className="timecode">{formatTime(progressMs)}</span>
          <div className="scrubber-track">
            <div className="scrubber-rail">
              <div className="scrubber-fill" style={{ width: `${pct}%` }} />
            </div>
            <input
              id="playback-scrubber"
              type="range"
              min={0}
              max={Math.max(1000, durationMs)}
              step={250}
              value={Math.min(progressMs, durationMs)}
              onChange={(e) => onSeek(Number(e.target.value))}
              className="scrubber-input"
              aria-label="Seek track position"
            />
          </div>
          <span className="timecode timecode--right">{formatTime(durationMs)}</span>
        </div>
      </div>

      {/* RIGHT: VOLUME DOWN / VISUAL LEVEL / VOLUME UP INDICATORS */}
      <div
        className="volume-panel"
        style={{ opacity: canControlVolume ? 1 : 0.55 }}
        title={canControlVolume ? 'Volume controls (↑ / ↓)' : 'Current Spotify device handles volume locally'}
      >
        <button
          id="btn-volume-down"
          type="button"
          className="vol-step-btn"
          onClick={() => onVolumeStep(-10)}
          aria-label="Volume down"
          title="Volume down (↓)"
          disabled={!canControlVolume}
        >
          <Volume1 size={17} />
        </button>

        <div className="vol-meter-wrap">
          <div className="vol-meter-header">
            <button
              id="btn-volume-mute"
              type="button"
              onClick={onToggleMute}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: 'inherit' }}
              title={isMuted ? 'Unmute (M)' : 'Mute (M)'}
              aria-label={isMuted ? 'Unmute' : 'Mute'}
              disabled={!canControlVolume}
            >
              {isMuted || effectiveVol === 0 ? <VolumeX size={12} /> : <span>VOL</span>}
            </button>
            <span className="vol-percent">{effectiveVol}%</span>
          </div>

          <div className="vol-bars-interactive">
            {Array.from({ length: segments }).map((_, idx) => {
              const threshold = ((idx + 1) / segments) * 100;
              const isLit = effectiveVol >= threshold - 5;
              const heightPct = 36 + ((idx + 1) / segments) * 64;
              return (
                <span
                  key={idx}
                  className={`vol-seg ${isLit ? 'is-lit' : ''}`}
                  style={{ height: `${heightPct}%` }}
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
              className="vol-range-overlay"
              aria-label="Volume level"
              disabled={!canControlVolume}
            />
          </div>
        </div>

        <button
          id="btn-volume-up"
          type="button"
          className="vol-step-btn"
          onClick={() => onVolumeStep(10)}
          aria-label="Volume up"
          title="Volume up (↑)"
          disabled={!canControlVolume}
        >
          <Volume2 size={17} />
        </button>
      </div>
    </footer>
  );
}
