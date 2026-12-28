import type { LyricLine, LyricWord, LyricsPayload, TrackInfo } from '../types/spotlight';
import { idbGet, idbGetSync, idbSet } from './idbCache';

const inflightLyrics = new Map<string, Promise<LyricsPayload>>();

function parseTimestamp(mins: string, secs: string, frac?: string): number {
  const m = Number(mins);
  const s = Number(secs);
  const ms = Number((frac ?? '0').padEnd(3, '0').slice(0, 3));
  return m * 60_000 + s * 1000 + ms;
}

/**
 * Estimates natural syllable/character-weighted word timing when an LRC line only
 * has line-level timestamps — capped to realistic singing cadence so short lines
 * don't crawl across long instrumental gaps!
 */
function buildNaturalWordTimings(text: string, startMs: number, endMs: number): LyricWord[] {
  const tokens = text.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];

  const availableSpan = Math.max(450, endMs - startMs);
  // Natural sung phrase duration: ~340ms per word average, capped at 88% of line window
  const naturalDuration = Math.min(
    availableSpan * 0.88,
    Math.max(700, tokens.length * 360 + 260),
  );

  // Weight each word by visual/syllable length so short words ("to", "in") move crisply
  const weights = tokens.map((w) => Math.max(1.4, Math.min(8, w.replace(/[^a-zA-Z0-9]/g, '').length * 0.65 + 1.1)));
  const totalWeight = weights.reduce((acc, v) => acc + v, 0);

  let cursor = startMs;
  return tokens.map((word, idx) => {
    const dur = (weights[idx] / totalWeight) * naturalDuration;
    const wStart = cursor;
    const wEnd = cursor + dur;
    cursor = wEnd;
    return { text: word, startMs: wStart, endMs: wEnd };
  });
}

/**
 * Parses Enhanced LRC word tags (`<mm:ss.xx> word`) if present inside a line.
 */
function parseEnhancedWords(rawContent: string, lineStartMs: number, lineEndMs: number): LyricWord[] | null {
  const wordRegex = /<(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?>\s*([^<]+)/g;
  const matches: Array<{ startMs: number; text: string }> = [];
  let match: RegExpExecArray | null;
  while ((match = wordRegex.exec(rawContent)) !== null) {
    const text = match[4].trim();
    if (!text) continue;
    matches.push({
      startMs: parseTimestamp(match[1], match[2], match[3]),
      text,
    });
  }
  if (matches.length === 0) return null;

  return matches.map((m, idx) => {
    const nextStart = matches[idx + 1]?.startMs ?? Math.min(lineEndMs, m.startMs + 650);
    return {
      text: m.text,
      startMs: Math.max(lineStartMs, m.startMs),
      endMs: Math.max(m.startMs + 140, nextStart),
    };
  });
}

/**
 * Parses standard LRC (`[mm:ss.xx]`) and Enhanced LRC (`<mm:ss.xx>`) into precision lines + words.
 */
export function parseLrc(lrcText: string, trackDurationMs: number): LyricLine[] {
  const lineRegex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
  const parsed: Array<{ timeMs: number; rawText: string; cleanText: string }> = [];

  for (const rawLine of lrcText.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const timestamps: number[] = [];
    let match: RegExpExecArray | null;
    lineRegex.lastIndex = 0;
    while ((match = lineRegex.exec(trimmed)) !== null) {
      timestamps.push(parseTimestamp(match[1], match[2], match[3]));
    }

    const rawText = trimmed.replace(lineRegex, '').trim();
    const cleanText = rawText.replace(/<\d{1,2}:\d{2}(?:\.\d{1,3})?>\s*/g, '').trim();
    if (!cleanText || timestamps.length === 0) continue;

    for (const timeMs of timestamps) {
      parsed.push({ timeMs, rawText, cleanText });
    }
  }

  parsed.sort((a, b) => a.timeMs - b.timeMs);

  return parsed.map((line, i) => {
    const nextTime = parsed[i + 1]?.timeMs;
    const endTimeMs =
      nextTime !== undefined
        ? Math.max(line.timeMs + 600, nextTime)
        : Math.max(line.timeMs + 4200, trackDurationMs);
    const enhanced = parseEnhancedWords(line.rawText, line.timeMs, endTimeMs);
    const words = enhanced ?? buildNaturalWordTimings(line.cleanText, line.timeMs, endTimeMs);
    return {
      timeMs: line.timeMs,
      endTimeMs,
      text: line.cleanText,
      words,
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
  return rows.map((text, idx) => {
    const timeMs = idx * sliceMs;
    const endTimeMs = (idx + 1) * sliceMs;
    return {
      timeMs,
      endTimeMs,
      text,
      words: buildNaturalWordTimings(text, timeMs, endTimeMs),
    };
  });
}

function cacheKeyFor(track: TrackInfo): string {
  return `${track.artist.toLowerCase().trim()}::${track.title.toLowerCase().trim()}`;
}

export function getCachedLyricsSync(track: TrackInfo): LyricsPayload | null {
  if (track.demoLrc) {
    const key = cacheKeyFor(track);
    const cached = idbGetSync<LyricsPayload>('lyrics', key);
    if (cached) return cached;
    const parsed: LyricsPayload = {
      synced: true,
      lines: parseLrc(track.demoLrc, track.durationMs),
      source: 'demo',
    };
    void idbSet('lyrics', key, parsed);
    return parsed;
  }
  return idbGetSync<LyricsPayload>('lyrics', cacheKeyFor(track));
}

export async function fetchLyricsForTrack(track: TrackInfo): Promise<LyricsPayload> {
  const syncHit = getCachedLyricsSync(track);
  if (syncHit) return syncHit;

  const key = cacheKeyFor(track);
  const existingInflight = inflightLyrics.get(key);
  if (existingInflight) return existingInflight;

  const job = (async (): Promise<LyricsPayload> => {
    const stored = await idbGet<LyricsPayload>('lyrics', key);
    if (stored && stored.lines.every((l) => Array.isArray(l.words))) {
      return stored;
    }

    const durationSec = Math.round(track.durationMs / 1000);
    const cleanTitle = track.title.replace(/\s*\([^)]*remaster[^)]*\)/gi, '').trim();
    const primaryArtist = track.artist.split(',')[0].trim();

    const save = (payload: LyricsPayload) => {
      void idbSet('lyrics', key, payload);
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
          return save({ synced: false, lines: [], source: 'lrclib', instrumental: true });
        }
        if (data.syncedLyrics) {
          return save({
            synced: true,
            lines: parseLrc(data.syncedLyrics, track.durationMs),
            source: 'lrclib',
          });
        }
        if (data.plainLyrics) {
          return save({
            synced: false,
            lines: parsePlainLyrics(data.plainLyrics, track.durationMs),
            source: 'plain',
          });
        }
      }

      const searchParams = new URLSearchParams({ q: `${primaryArtist} ${cleanTitle}` });
      const searchRes = await fetch(`https://lrclib.net/api/search?${searchParams.toString()}`);
      if (searchRes.ok) {
        const results = (await searchRes.json()) as Array<{
          syncedLyrics?: string;
          plainLyrics?: string;
          duration?: number;
        }>;
        // Prefer closest duration match with synced lyrics to prevent wrong-version sync drift!
        const syncedHits = results.filter((r) => Boolean(r.syncedLyrics));
        syncedHits.sort(
          (a, b) =>
            Math.abs((a.duration ?? durationSec) - durationSec) -
            Math.abs((b.duration ?? durationSec) - durationSec),
        );
        const bestSynced = syncedHits[0];
        if (bestSynced?.syncedLyrics) {
          return save({
            synced: true,
            lines: parseLrc(bestSynced.syncedLyrics, track.durationMs),
            source: 'lrclib',
          });
        }
        const plainHit = results.find((r) => Boolean(r.plainLyrics));
        if (plainHit?.plainLyrics) {
          return save({
            synced: false,
            lines: parsePlainLyrics(plainHit.plainLyrics, track.durationMs),
            source: 'plain',
          });
        }
      }
    } catch {
      // Offline / blocked network — degrade gracefully
    }

    return { synced: false, lines: [], source: 'none' };
  })();

  inflightLyrics.set(key, job);
  try {
    return await job;
  } finally {
    inflightLyrics.delete(key);
  }
}

/**
 * Background prefetch for upcoming queue tracks so track switches hit L1/IDB in 0ms.
 */
export function prefetchLyricsForTracks(tracks: TrackInfo[]): void {
  tracks.slice(0, 2).forEach((t) => {
    void fetchLyricsForTrack(t);
  });
}

// 80ms visual anticipation (per Halation motion spec) so words bloom right on the vocal attack
const VISUAL_LEAD_MS = 80;

/**
 * O(log N) binary-search lyric cursor resolving exact (activeLineIndex, activeWordIndex).
 * Negative syncOffsetMs shifts lyrics AHEAD (Sped Up); positive syncOffsetMs DELAYS them.
 */
export function resolveLyricCursor(
  lines: LyricLine[],
  progressMs: number,
  syncOffsetMs: number,
): { activeLineIndex: number; activeWordIndex: number } {
  if (lines.length === 0) return { activeLineIndex: -1, activeWordIndex: -1 };

  const effectiveMs = Math.max(0, progressMs - syncOffsetMs + VISUAL_LEAD_MS);

  let lo = 0;
  let hi = lines.length - 1;
  let activeLineIndex = -1;

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].timeMs <= effectiveMs) {
      activeLineIndex = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  if (activeLineIndex < 0) {
    return { activeLineIndex: -1, activeWordIndex: -1 };
  }

  const line = lines[activeLineIndex];
  const words = line.words;
  if (!words || words.length === 0) {
    return { activeLineIndex, activeWordIndex: 0 };
  }

  // Binary search word index inside current line
  let wLo = 0;
  let wHi = words.length - 1;
  let activeWordIndex = 0;

  while (wLo <= wHi) {
    const wMid = (wLo + wHi) >> 1;
    if (words[wMid].startMs <= effectiveMs) {
      activeWordIndex = wMid;
      wLo = wMid + 1;
    } else {
      wHi = wMid - 1;
    }
  }

  return { activeLineIndex, activeWordIndex };
}
