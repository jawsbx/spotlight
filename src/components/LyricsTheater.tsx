import { useEffect, useMemo, useRef, type CSSProperties } from 'react';
import { computeLyricState } from '../services/lyricsService';
import type { LyricsPayload, SyncPreset } from '../types/spotlight';

interface LyricsTheaterProps {
  lyrics: LyricsPayload;
  loading: boolean;
  progressMs: number;
  syncOffsetMs: number;
  upcomingLinesCount: number;
  blurScale: number;
  karaokeSweep: boolean;
  onSyncOffsetChange: (nextMs: number) => void;
  onSeekToMs?: (ms: number) => void;
  showToolbar?: boolean;
}

const PRESETS: Array<{ id: SyncPreset; label: string; offsetMs: number; title: string }> = [
  { id: 'ahead', label: 'Sped Up', offsetMs: -650, title: 'Show lyrics 650ms ahead for karaoke lead' },
  { id: 'realtime', label: 'Real-Time', offsetMs: 0, title: 'Exact real-time lyric sync' },
  { id: 'delayed', label: 'Delayed', offsetMs: 650, title: 'Show lyrics 650ms behind' },
];

export function LyricsTheater({
  lyrics,
  loading,
  progressMs,
  syncOffsetMs,
  upcomingLinesCount,
  blurScale,
  karaokeSweep,
  onSyncOffsetChange,
  onSeekToMs,
  showToolbar = true,
}: LyricsTheaterProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const userScrollPauseUntil = useRef<number>(0);

  const { activeIndex, lineProgress } = useMemo(
    () => computeLyricState(lyrics.lines, progressMs, syncOffsetMs),
    [lyrics.lines, progressMs, syncOffsetMs],
  );

  const activePreset: SyncPreset | null =
    syncOffsetMs <= -250 ? 'ahead' : syncOffsetMs >= 250 ? 'delayed' : syncOffsetMs === 0 ? 'realtime' : null;

  // Smoothly center the active lyric line in the theater viewport
  useEffect(() => {
    if (activeIndex < 0) return;
    if (performance.now() < userScrollPauseUntil.current) return;

    const viewport = viewportRef.current;
    const activeEl = lineRefs.current[activeIndex];
    if (!viewport || !activeEl) return;

    const targetTop = activeEl.offsetTop - viewport.clientHeight * 0.36 + activeEl.clientHeight / 2;
    viewport.scrollTo({
      top: Math.max(0, targetTop),
      behavior: 'smooth',
    });
  }, [activeIndex, lyrics.lines.length]);

  const handleUserScroll = () => {
    userScrollPauseUntil.current = performance.now() + 2600;
  };

  const formatOffsetLabel = (ms: number) => {
    if (ms === 0) return '0ms';
    if (ms < 0) return `${ms}ms lead`;
    return `+${ms}ms delay`;
  };

  return (
    <section
      className="lyrics-column"
      aria-label="Synchronized lyrics"
      style={{ '--lyric-blur-scale': blurScale } as CSSProperties}
    >
      {showToolbar && (
        <div className="lyrics-toolbar">
          <div className="sync-preset-group" role="group" aria-label="Lyric timing mode">
            {PRESETS.map((preset) => (
              <button
                key={preset.id}
                id={`lyric-preset-${preset.id}`}
                type="button"
                title={preset.title}
                className={`sync-preset-btn ${activePreset === preset.id ? 'is-active' : ''}`}
                onClick={() => onSyncOffsetChange(preset.offsetMs)}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="lyrics-meta-pills">
            <div className="offset-badge" title="Fine-tune lyric sync offset">
              <button
                id="lyric-offset-earlier"
                type="button"
                className="offset-nudge-btn"
                aria-label="Shift lyrics 100ms earlier"
                onClick={() => onSyncOffsetChange(Math.max(-3000, syncOffsetMs - 100))}
              >
                −
              </button>
              <span>{formatOffsetLabel(syncOffsetMs)}</span>
              <button
                id="lyric-offset-later"
                type="button"
                className="offset-nudge-btn"
                aria-label="Shift lyrics 100ms later"
                onClick={() => onSyncOffsetChange(Math.min(3000, syncOffsetMs + 100))}
              >
                +
              </button>
            </div>
          </div>
        </div>
      )}

      {loading ? (
        <div className="lyrics-status-card">
          <h3>Tuning into lyrics…</h3>
          <p>Fetching synchronized timestamps for this track.</p>
        </div>
      ) : lyrics.instrumental ? (
        <div className="lyrics-status-card">
          <h3>Instrumental Track</h3>
          <p>Enjoy the live album palette and interactive EQ border while this instrumental plays.</p>
        </div>
      ) : lyrics.lines.length === 0 ? (
        <div className="lyrics-status-card">
          <h3>No Synced Lyrics Found</h3>
          <p>
            LRCLIB didn’t have synced lyrics for this track yet. Spotlight keeps the artwork patterns
            and audio-reactive border glowing in sync.
          </p>
        </div>
      ) : (
        <div
          ref={viewportRef}
          className="lyrics-viewport"
          onWheel={handleUserScroll}
          onTouchStart={handleUserScroll}
        >
          <div className="lyrics-list">
            {lyrics.lines.map((line, index) => {
              const delta = index - activeIndex;
              let stateClass = 'state-active';

              if (delta < -1) stateClass = 'state-past-far';
              else if (delta === -1) stateClass = 'state-past-near';
              else if (delta === 0) stateClass = 'state-active';
              else if (delta > upcomingLinesCount + 2) stateClass = 'state-hidden';
              else if (delta === 1) stateClass = 'state-upcoming-1';
              else if (delta === 2) stateClass = 'state-upcoming-2';
              else if (delta === 3) stateClass = 'state-upcoming-3';
              else stateClass = 'state-upcoming-far';

              // Respect user's karaoke upcoming lines cap cleanly
              if (delta > upcomingLinesCount && delta <= upcomingLinesCount + 2) {
                stateClass = 'state-upcoming-far';
              }

              const isActive = delta === 0;
              const isNextCue = delta === 1 && upcomingLinesCount >= 1;

              return (
                <button
                  key={`${line.timeMs}-${index}`}
                  ref={(el) => {
                    lineRefs.current[index] = el;
                  }}
                  type="button"
                  className={`lyric-line ${stateClass} ${isActive && karaokeSweep ? 'is-karaoke' : ''}`}
                  style={
                    isActive
                      ? ({ '--line-progress': `${lineProgress.toFixed(1)}%` } as CSSProperties)
                      : undefined
                  }
                  onClick={() => onSeekToMs?.(line.timeMs)}
                  title="Jump to this lyric"
                >
                  <span className="lyric-text-inner">{line.text}</span>
                  {isNextCue && upcomingLinesCount >= 2 && (
                    <span className="lyric-upcoming-cue">Next</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
