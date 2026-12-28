import { memo, useEffect, useState, type CSSProperties } from 'react';
import { playbackClock } from '../engine/playbackClock';
import { resolveLyricCursor } from '../services/lyricsService';
import type {
  AlbumPalette,
  ChalkMarksLevel,
  LyricMotionStyle,
  LyricsPayload,
  ResolvedScene,
  SyncPreset,
  TrackInfo,
} from '../types/spotlight';

interface SceneRendererProps {
  scene: ResolvedScene;
  track: TrackInfo;
  palette: AlbumPalette;
  isPlaying: boolean;
  lyrics: LyricsPayload;
  lyricStyle: LyricMotionStyle;
  syncOffsetMs: number;
  upcomingLinesCount: number;
  blurScale: number;
  marksLevel: ChalkMarksLevel;
  onSyncOffsetChange?: (ms: number) => void;
  onSeekToMs?: (ms: number) => void;
  showTimingWhisper?: boolean;
}

const TIMING_PRESETS: Array<{ id: SyncPreset; label: string; offsetMs: number }> = [
  { id: 'ahead', label: 'Sped Up', offsetMs: -650 },
  { id: 'realtime', label: 'On Time', offsetMs: 0 },
  { id: 'delayed', label: 'Delayed', offsetMs: 650 },
];

const CHALK_OUTLINE_FRAMES = [
  {
    cream: 'M 14 20 Q 190 9, 368 18 Q 379 225, 369 448 Q 186 458, 16 446 Q 6 226, 14 20 Z',
    accent:
      'M 8 28 Q 196 4, 376 24 M 378 86 Q 384 260, 373 440 M 332 456 Q 160 462, 12 450 M 5 390 Q 1 200, 10 48',
  },
  {
    cream: 'M 16 17 Q 195 13, 370 16 Q 376 230, 371 446 Q 192 454, 14 449 Q 9 230, 16 17 Z',
    accent:
      'M 11 22 Q 192 9, 374 20 M 381 94 Q 378 250, 376 444 M 324 452 Q 170 460, 16 446 M 8 380 Q 4 210, 13 42',
  },
  {
    cream: 'M 13 22 Q 186 11, 367 21 Q 380 220, 367 450 Q 188 456, 18 444 Q 4 220, 13 22 Z',
    accent:
      'M 7 25 Q 200 6, 377 27 M 375 82 Q 386 270, 370 438 M 338 458 Q 152 464, 10 452 M 4 396 Q 0 194, 9 54',
  },
];

const FRAME_SEQ = [0, 1, 0, 2];

const ChalkCutoutArt = memo(function ChalkCutoutArt({
  imageSrc,
  alt,
  palette,
  isPlaying,
  marksLevel,
}: {
  imageSrc: string;
  alt: string;
  palette: AlbumPalette;
  isPlaying: boolean;
  marksLevel: ChalkMarksLevel;
}) {
  const [seqIdx, setSeqIdx] = useState(0);

  useEffect(() => {
    if (!isPlaying || marksLevel === 'off') return;
    const id = window.setInterval(() => {
      if (!document.hidden) {
        setSeqIdx((s) => (s + 1) % FRAME_SEQ.length);
      }
    }, 200);
    return () => window.clearInterval(id);
  }, [isPlaying, marksLevel]);

  const frame = CHALK_OUTLINE_FRAMES[FRAME_SEQ[seqIdx]];

  return (
    <div className="cutout-frame">
      <div className="cutout-paper-rim">
        <img src={imageSrc} alt={alt} decoding="async" />
      </div>

      {marksLevel !== 'off' && (
        <svg
          className="cutout-chalk-overlay"
          viewBox="0 0 388 468"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path
            d={frame.cream}
            fill="none"
            stroke="rgba(243, 234, 215, 0.78)"
            strokeWidth="3.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray="180 14 260 18"
          />
          {marksLevel === 'full' && (
            <path
              d={frame.accent}
              fill="none"
              stroke={palette.primary}
              strokeWidth="2.6"
              strokeLinecap="round"
              opacity="0.92"
            />
          )}
        </svg>
      )}
    </div>
  );
});

const TORN_ALBUM_STRIP_PATH =
  'M 42 0 C 32 70, 50 135, 36 215 C 24 295, 48 370, 38 455 C 28 540, 52 620, 42 705 C 32 790, 54 880, 44 1000 L 76 1000 L 76 0 Z';
const TORN_CREAM_EDGE_PATH =
  'M 55 0 C 46 75, 62 142, 49 220 C 38 298, 60 375, 51 460 C 42 544, 65 625, 55 710 C 45 795, 66 882, 57 1000 L 1000 1000 L 1000 0 Z';
const TORN_IMAGE_CLIP_PATH =
  'M 70 0 C 61 78, 76 146, 63 224 C 52 302, 74 378, 65 464 C 56 548, 78 630, 68 714 C 58 798, 79 885, 70 1000 L 1000 1000 L 1000 0 Z';

/**
 * Isolated Words Theater that ONLY triggers a React render when
 * `(activeLineIndex, activeWordIndex)` actually changes (~2–4 renders/sec instead of 60!).
 */
const WordsTheaterInner = memo(function WordsTheaterInner({
  track,
  lyrics,
  lyricStyle,
  syncOffsetMs,
  upcomingLinesCount,
  blurScale,
  onSyncOffsetChange,
  onSeekToMs,
  showTimingWhisper,
}: {
  track: TrackInfo;
  lyrics: LyricsPayload;
  lyricStyle: LyricMotionStyle;
  syncOffsetMs: number;
  upcomingLinesCount: number;
  blurScale: number;
  onSyncOffsetChange?: (ms: number) => void;
  onSeekToMs?: (ms: number) => void;
  showTimingWhisper: boolean;
}) {
  const [cursor, setCursor] = useState<{ activeLineIndex: number; activeWordIndex: number }>(() =>
    resolveLyricCursor(lyrics.lines, playbackClock.getProgressMs(), syncOffsetMs),
  );

  useEffect(() => {
    const syncNow = () => {
      const next = resolveLyricCursor(lyrics.lines, playbackClock.getProgressMs(), syncOffsetMs);
      setCursor((prev) =>
        prev.activeLineIndex === next.activeLineIndex && prev.activeWordIndex === next.activeWordIndex
          ? prev
          : next,
      );
    };

    const kickoff = window.setTimeout(syncNow, 0);
    const unsubState = playbackClock.subscribeState(syncNow);

    // Lightweight 35ms edge watcher (only calls setCursor on discrete word/line transitions!)
    const watcher = window.setInterval(() => {
      if (document.hidden || !playbackClock.getState().isPlaying) return;
      syncNow();
    }, 35);

    return () => {
      window.clearTimeout(kickoff);
      window.clearInterval(watcher);
      unsubState();
    };
  }, [lyrics.lines, syncOffsetMs]);

  const activeIndex = cursor.activeLineIndex;
  const activeWordIndex = cursor.activeWordIndex;
  const activeLine = activeIndex >= 0 ? lyrics.lines[activeIndex] : null;
  const prevLine = activeIndex > 0 ? lyrics.lines[activeIndex - 1] : null;
  const upcomingLines =
    activeIndex >= 0 && upcomingLinesCount > 0
      ? lyrics.lines.slice(activeIndex + 1, activeIndex + 1 + upcomingLinesCount)
      : [];

  const activePreset: SyncPreset | null =
    syncOffsetMs <= -250 ? 'ahead' : syncOffsetMs >= 250 ? 'delayed' : syncOffsetMs === 0 ? 'realtime' : null;

  const words = activeLine?.words ?? [];
  const isHeroWord = words.length === 1 && activeLine !== null && activeLine.text.length <= 10;
  const isShortLine = words.length <= 3 && !isHeroWord;

  return (
    <section
      className="words-theater"
      aria-label="Synchronized lyrics"
      style={{ '--lyric-blur-scale': blurScale } as CSSProperties}
    >
      {!activeLine ? (
        <div>
          <h1 className="cover-title">{track.title}</h1>
          <p className="cover-artist" style={{ marginTop: 10 }}>
            {lyrics.instrumental
              ? `${track.artist} · Instrumental`
              : lyrics.lines.length > 0
                ? `${track.artist} · Intro`
                : `${track.artist} · Listening for lyrics…`}
          </p>
        </div>
      ) : (
        <>
          {prevLine && (
            <button
              type="button"
              className="words-prev-line"
              onClick={() => onSeekToMs?.(prevLine.timeMs)}
              title="Jump to previous lyric"
            >
              {prevLine.text}
            </button>
          )}

          <button
            key={`${activeLine.timeMs}-${activeIndex}`}
            type="button"
            className={`words-active-line style-${lyricStyle} ${
              isHeroWord ? 'is-hero-word' : isShortLine ? 'is-short' : ''
            } is-halation-glow`}
            onClick={() => onSeekToMs?.(activeLine.timeMs)}
            aria-live="polite"
          >
            {words.map((word, idx) => {
              const statusClass =
                idx < activeWordIndex
                  ? 'is-sung'
                  : idx === activeWordIndex
                    ? 'is-lit'
                    : 'is-pending';
              return (
                <span key={`${activeIndex}-${idx}`} className={`word-token ${statusClass}`}>
                  {word.text}
                </span>
              );
            })}
          </button>

          {upcomingLines.length > 0 && (
            <div className="words-upcoming-stack">
              {upcomingLines.map((line, i) => (
                <button
                  key={`${line.timeMs}-${i}`}
                  type="button"
                  className={`words-upcoming-line depth-${Math.min(4, i + 1)}`}
                  onClick={() => onSeekToMs?.(line.timeMs)}
                  title="Jump to upcoming lyric"
                >
                  {line.text}
                </button>
              ))}
            </div>
          )}

          {showTimingWhisper && onSyncOffsetChange && (
            <div className="words-timing-whisper" role="group" aria-label="Lyric timing mode">
              {TIMING_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  id={`lyric-preset-${preset.id}`}
                  type="button"
                  className={`timing-chip ${activePreset === preset.id ? 'is-active' : ''}`}
                  onClick={() => onSyncOffsetChange(preset.offsetMs)}
                >
                  {preset.label}
                </button>
              ))}
              <span
                style={{
                  fontSize: '0.72rem',
                  color: 'var(--quiet-dim)',
                  fontFamily: 'var(--font-mono)',
                }}
              >
                {syncOffsetMs === 0
                  ? '0ms'
                  : syncOffsetMs < 0
                    ? `${syncOffsetMs}ms lead`
                    : `+${syncOffsetMs}ms delay`}
              </span>
            </div>
          )}
        </>
      )}
    </section>
  );
});

export const SceneRenderer = memo(function SceneRenderer({
  scene,
  track,
  palette,
  isPlaying,
  lyrics,
  lyricStyle,
  syncOffsetMs,
  upcomingLinesCount,
  blurScale,
  marksLevel,
  onSyncOffsetChange,
  onSeekToMs,
  showTimingWhisper = true,
}: SceneRendererProps) {
  const artistImg = track.artistArt || track.albumArt;
  const isLongTitle = track.title.length > 20;

  if (scene === 'cover') {
    return (
      <div key="scene-cover" className="scene-layer cover-scene">
        <div className="cover-left-meta">
          <h1 className={`cover-title ${isLongTitle ? 'is-long' : ''}`}>{track.title}</h1>
          <p className="cover-artist">{track.artist}</p>
          <p className="cover-album-sub">
            <span>{track.album}</span>
            {track.releaseYear && (
              <>
                <span>·</span>
                <span>{track.releaseYear}</span>
              </>
            )}
          </p>
        </div>

        <div className="cover-torn-stage" aria-label={`${track.album} album art`}>
          <svg className="cover-torn-svg" viewBox="0 0 1000 1000" preserveAspectRatio="none">
            <defs>
              <clipPath id="spotlight-torn-cover-clip">
                <path d={TORN_IMAGE_CLIP_PATH} />
              </clipPath>
            </defs>
            <path d={TORN_ALBUM_STRIP_PATH} fill={palette.primary} />
            <path d={TORN_CREAM_EDGE_PATH} fill="#F3EAD7" />
            <image
              href={track.albumArt}
              x="56"
              y="0"
              width="950"
              height="1000"
              preserveAspectRatio="xMidYMid slice"
              clipPath="url(#spotlight-torn-cover-clip)"
            />
          </svg>
        </div>

        {track.artistArt && track.artistArt !== track.albumArt && marksLevel !== 'off' && (
          <div className="cover-artist-peek" aria-label={`${track.artist} portrait`}>
            <div className="cover-artist-peek-rim">
              <img src={artistImg} alt={`${track.artist} portrait`} decoding="async" />
            </div>
          </div>
        )}
      </div>
    );
  }

  if (scene === 'words') {
    return (
      <div key="scene-words" className="scene-layer words-scene">
        <WordsTheaterInner
          track={track}
          lyrics={lyrics}
          lyricStyle={lyricStyle}
          syncOffsetMs={syncOffsetMs}
          upcomingLinesCount={upcomingLinesCount}
          blurScale={blurScale}
          onSyncOffsetChange={onSyncOffsetChange}
          onSeekToMs={onSeekToMs}
          showTimingWhisper={showTimingWhisper}
        />

        <div className="words-art-right">
          <ChalkCutoutArt
            imageSrc={artistImg}
            alt={`${track.artist} artwork`}
            palette={palette}
            isPlaying={isPlaying}
            marksLevel={marksLevel}
          />
        </div>
      </div>
    );
  }

  if (scene === 'collage') {
    return (
      <div key="scene-collage" className="scene-layer collage-scene">
        <img
          src={track.albumArt}
          alt={`${track.album} full artwork`}
          className="collage-bg-photo"
          decoding="async"
        />

        <div className="collage-center-cutout">
          <ChalkCutoutArt
            imageSrc={artistImg}
            alt={`${track.artist} portrait`}
            palette={palette}
            isPlaying={isPlaying}
            marksLevel={marksLevel}
          />
        </div>

        <div className="collage-title-scrap">
          <h1 className="collage-scrap-title">{track.title}</h1>
          <p className="collage-scrap-artist">
            {track.artist} · {track.album}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div key="scene-vinyl" className="scene-layer vinyl-scene">
      <div className="cover-left-meta" style={{ width: '100%', paddingLeft: 0, marginTop: 0 }}>
        <h1 className={`cover-title ${isLongTitle ? 'is-long' : ''}`}>{track.title}</h1>
        <p className="cover-artist">{track.artist}</p>
        <p className="cover-album-sub">
          <span>{track.album}</span>
          {track.releaseYear && (
            <>
              <span>·</span>
              <span>{track.releaseYear}</span>
            </>
          )}
        </p>
      </div>

      <div className="vinyl-rig">
        <div className={`vinyl-disc-editorial ${isPlaying ? 'is-playing' : ''}`}>
          <div className="vinyl-disc-label">
            <img src={artistImg} alt={`${track.artist} label`} decoding="async" />
          </div>
        </div>
        <div className="vinyl-sleeve-editorial">
          <img src={track.albumArt} alt={`${track.album} sleeve`} decoding="async" />
        </div>
      </div>
    </div>
  );
});
