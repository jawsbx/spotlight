import type { LyricLine, LyricsPayload, TrackInfo } from '../types/spotlight';

const memoryCache = new Map<string, LyricsPayload>();
const STORAGE_PREFIX = 'spotlight_lrc_v1:';

/**
 * Parses standard LRC format ([mm:ss.xx] Line text) into millisecond-indexed lines.
 */
export function parseLrc(lrcText: string, trackDurationMs: number): LyricLine[] {
  const regex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
  const parsed: Array<{ timeMs: number; text: string }> = [];

  for (const rawLine of lrcText.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const timestamps: number[] = [];
    let match: RegExpExecArray | null;
    regex.lastIndex = 0;
    while ((match = regex.exec(trimmed)) !== null) {
      const mins = Number(match[1]);
      const secs = Number(match[2]);
      const fracRaw = match[3] ?? '0';
      const ms = Number(fracRaw.padEnd(3, '0').slice(0, 3));
      timestamps.push(mins * 60_000 + secs * 1000 + ms);
    }

    const text = trimmed.replace(regex, '').trim();
    if (!text || timestamps.length === 0) continue;

    for (const timeMs of timestamps) {
      parsed.push({ timeMs, text });
    }
  }

  parsed.sort((a, b) => a.timeMs - b.timeMs);

  return parsed.map((line, i) => {
    const nextTime = parsed[i + 1]?.timeMs;
    const endTimeMs =
      nextTime !== undefined
        ? Math.max(line.timeMs + 600, nextTime)
        : Math.max(line.timeMs + 4200, trackDurationMs);
    return {
      timeMs: line.timeMs,
      endTimeMs,
      text: line.text,
    };
  });
}

function parsePlainLyrics(plainText: string, trackDurationMs: number): LyricLine[] {
  const rows = plainText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (rows.length === 0) return [];
  const sliceMs = Math.max(2200, Math.floor(trackDurationMs / rows.length));
  return rows.map((text, idx) => ({
    timeMs: idx * sliceMs,
    endTimeMs: (idx + 1) * sliceMs,
    text,
  }));
}

function cacheKeyFor(track: TrackInfo): string {
  return `${track.artist.toLowerCase().trim()}::${track.title.toLowerCase().trim()}`;
}

export async function fetchLyricsForTrack(track: TrackInfo): Promise<LyricsPayload> {
  // Demo tracks bundle instant zero-latency LRC lyrics
  if (track.demoLrc) {
    return {
      synced: true,
      lines: parseLrc(track.demoLrc, track.durationMs),
      source: 'demo',
    };
  }

  const key = cacheKeyFor(track);
  const inMem = memoryCache.get(key);
  if (inMem) return inMem;

  try {
    const stored = localStorage.getItem(STORAGE_PREFIX + key);
    if (stored) {
      const parsed = JSON.parse(stored) as LyricsPayload;
      memoryCache.set(key, parsed);
      return parsed;
    }
  } catch {
    // Ignore storage read errors
  }

  const durationSec = Math.round(track.durationMs / 1000);
  const cleanTitle = track.title.replace(/\s*\([^)]*remaster[^)]*\)/gi, '').trim();
  const primaryArtist = track.artist.split(',')[0].trim();

  const saveAndReturn = (payload: LyricsPayload) => {
    memoryCache.set(key, payload);
    try {
      localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(payload));
    } catch {
      // Storage quota full — memory cache still works
    }
    return payload;
  };

  try {
    const exactParams = new URLSearchParams({
      artist_name: primaryArtist,
      track_name: cleanTitle,
      album_name: track.album,
      duration: String(durationSec),
    });

    const exactRes = await fetch(`https://lrclib.net/api/get?${exactParams.toString()}`);
    if (exactRes.ok) {
      const data = await exactRes.json();
      if (data.instrumental) {
        return saveAndReturn({ synced: false, lines: [], source: 'lrclib', instrumental: true });
      }
      if (data.syncedLyrics) {
        return saveAndReturn({
          synced: true,
          lines: parseLrc(data.syncedLyrics, track.durationMs),
          source: 'lrclib',
        });
      }
      if (data.plainLyrics) {
        return saveAndReturn({
          synced: false,
          lines: parsePlainLyrics(data.plainLyrics, track.durationMs),
          source: 'plain',
        });
      }
    }

    // Fallback to fuzzy search endpoint
    const searchParams = new URLSearchParams({
      q: `${primaryArtist} ${cleanTitle}`,
    });
    const searchRes = await fetch(`https://lrclib.net/api/search?${searchParams.toString()}`);
    if (searchRes.ok) {
      const results = (await searchRes.json()) as Array<{
        syncedLyrics?: string;
        plainLyrics?: string;
        instrumental?: boolean;
        duration?: number;
      }>;
      const syncedHit = results.find((r) => Boolean(r.syncedLyrics));
      if (syncedHit?.syncedLyrics) {
        return saveAndReturn({
          synced: true,
          lines: parseLrc(syncedHit.syncedLyrics, track.durationMs),
          source: 'lrclib',
        });
      }
      const plainHit = results.find((r) => Boolean(r.plainLyrics));
      if (plainHit?.plainLyrics) {
        return saveAndReturn({
          synced: false,
          lines: parsePlainLyrics(plainHit.plainLyrics, track.durationMs),
          source: 'plain',
        });
      }
    }
  } catch {
    // Offline or network blocked — degrade gracefully
  }

  return { synced: false, lines: [], source: 'none' };
}

/**
 * Computes active lyric index and progressive karaoke fill percentage (0..100).
 * Negative syncOffsetMs shifts lyrics AHEAD (sped up / earlier lead);
 * positive syncOffsetMs DELAYS lyrics.
 */
export function computeLyricState(
  lines: LyricLine[],
  progressMs: number,
  syncOffsetMs: number,
): { activeIndex: number; lineProgress: number } {
  if (lines.length === 0) return { activeIndex: -1, lineProgress: 0 };

  // Adjusted playback clock: subtracting offset means negative offset reads ahead!
  const effectiveMs = Math.max(0, progressMs - syncOffsetMs);

  let lo = 0;
  let hi = lines.length - 1;
  let activeIndex = -1;

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].timeMs <= effectiveMs) {
      activeIndex = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  if (activeIndex < 0) {
    return { activeIndex: 0, lineProgress: 0 };
  }

  const active = lines[activeIndex];
  const span = Math.max(400, active.endTimeMs - active.timeMs);
  const rawPct = ((effectiveMs - active.timeMs) / span) * 100;
  const lineProgress = Math.max(0, Math.min(100, rawPct));

  return { activeIndex, lineProgress };
}
