import type { PlaybackSnapshot, TrackInfo } from '../types/spotlight';
import { idbGet, idbGetSync, idbSet } from './idbCache';
import { getValidSpotifyAccessToken } from './spotifyAuth';

interface SpotifyTrackRaw {
  id: string;
  name: string;
  duration_ms: number;
  artists: Array<{ id: string; name: string }>;
  album: {
    name: string;
    release_date?: string;
    images: Array<{ url: string; width: number }>;
  };
}

function mapSpotifyTrack(raw: SpotifyTrackRaw, cachedArtistArt?: string): TrackInfo {
  const albumArt = raw.album.images[0]?.url ?? '';
  return {
    id: raw.id,
    title: raw.name,
    artist: raw.artists.map((a) => a.name).join(', '),
    artistId: raw.artists[0]?.id,
    album: raw.album.name,
    albumArt,
    artistArt: cachedArtistArt || albumArt,
    durationMs: raw.duration_ms,
    bpm: 112,
    vibeTag: 'Spotify Live',
    releaseYear: raw.album.release_date?.slice(0, 4),
  };
}

async function spotifyFetch(path: string, init?: RequestInit): Promise<Response> {
  const token = await getValidSpotifyAccessToken();
  if (!token) {
    throw new Error('SPOTIFY_UNAUTH');
  }
  return fetch(`https://api.spotify.com/v1${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
}

/**
 * Ultra-fast non-blocking Spotify playback poll.
 * Measures exact HTTP RTT via `performance.now()` and anchors `progress_ms`
 * at the half-RTT midpoint WITHOUT blocking on `/artists` or `/queue`!
 */
export async function fetchSpotifyPlaybackFast(): Promise<PlaybackSnapshot | null> {
  const reqStart = performance.now();
  const res = await spotifyFetch('/me/player');
  const reqEnd = performance.now();
  const rttMs = reqEnd - reqStart;
  // Half-RTT midpoint gives accurate wall-clock timestamp when Spotify sampled progress_ms
  const measuredAtPerfMs = reqStart + rttMs * 0.5;

  if (res.status === 204) return null;
  if (res.status === 401) throw new Error('SPOTIFY_UNAUTH');
  if (res.status === 429) {
    const retry = res.headers.get('Retry-After') ?? '3';
    throw new Error(`SPOTIFY_RATE_LIMIT:${retry}`);
  }
  if (!res.ok) {
    throw new Error(`Spotify player error (${res.status})`);
  }

  const data = (await res.json()) as {
    is_playing: boolean;
    progress_ms: number;
    item?: SpotifyTrackRaw | null;
    device?: {
      name: string;
      volume_percent: number | null;
      supports_volume?: boolean;
    };
  };

  if (!data.item) return null;

  const artistId = data.item.artists[0]?.id;
  const cachedArtist = artistId ? idbGetSync<string>('artists', artistId) ?? undefined : undefined;
  const track = mapSpotifyTrack(data.item, cachedArtist);
  const volume = data.device?.volume_percent ?? 70;

  return {
    track,
    isPlaying: data.is_playing,
    progressMs: data.progress_ms ?? 0,
    volume,
    isMuted: volume === 0,
    deviceName: data.device?.name ?? 'Spotify Connect',
    canControlVolume: data.device?.supports_volume !== false,
    measuredAtPerfMs,
    rttMs,
  };
}

/**
 * Non-blocking artist portrait lookup backed by IndexedDB + L1 memory cache.
 */
export async function fetchArtistPortraitCached(artistId?: string): Promise<string | undefined> {
  if (!artistId) return undefined;
  const cached = await idbGet<string>('artists', artistId);
  if (cached) return cached;

  try {
    const res = await spotifyFetch(`/artists/${artistId}`);
    if (!res.ok) return undefined;
    const data = (await res.json()) as { images?: Array<{ url: string }> };
    const url = data.images?.[0]?.url;
    if (url) {
      void idbSet('artists', artistId, url);
      return url;
    }
  } catch {
    // Non-fatal
  }
  return undefined;
}

/**
 * Decoupled Up Next queue fetch (never delays playback clock sync!).
 */
export async function fetchSpotifyQueue(): Promise<TrackInfo[]> {
  try {
    const res = await spotifyFetch('/me/player/queue');
    if (!res.ok) return [];
    const qData = (await res.json()) as { queue?: SpotifyTrackRaw[] };
    return (qData.queue ?? []).slice(0, 8).map((item) => mapSpotifyTrack(item));
  } catch {
    return [];
  }
}

export async function spotifyPlay(): Promise<void> {
  const res = await spotifyFetch('/me/player/play', { method: 'PUT' });
  if (!res.ok && res.status !== 204) {
    throw new Error(
      res.status === 403
        ? 'Spotify Premium is required for playback controls.'
        : 'Could not resume Spotify playback.',
    );
  }
}

export async function spotifyPause(): Promise<void> {
  const res = await spotifyFetch('/me/player/pause', { method: 'PUT' });
  if (!res.ok && res.status !== 204) {
    throw new Error(
      res.status === 403
        ? 'Spotify Premium is required for playback controls.'
        : 'Could not pause Spotify playback.',
    );
  }
}

export async function spotifyNext(): Promise<void> {
  const res = await spotifyFetch('/me/player/next', { method: 'POST' });
  if (!res.ok && res.status !== 204) {
    throw new Error('Could not skip to next track.');
  }
}

export async function spotifyPrevious(): Promise<void> {
  const res = await spotifyFetch('/me/player/previous', { method: 'POST' });
  if (!res.ok && res.status !== 204) {
    throw new Error('Could not return to previous track.');
  }
}

export async function spotifySeek(positionMs: number): Promise<void> {
  const clamped = Math.max(0, Math.floor(positionMs));
  const res = await spotifyFetch(`/me/player/seek?position_ms=${clamped}`, { method: 'PUT' });
  if (!res.ok && res.status !== 204) {
    throw new Error('Could not seek track position.');
  }
}

export async function spotifySetVolume(volumePercent: number): Promise<void> {
  const clamped = Math.max(0, Math.min(100, Math.round(volumePercent)));
  const res = await spotifyFetch(`/me/player/volume?volume_percent=${clamped}`, { method: 'PUT' });
  if (!res.ok && res.status !== 204) {
    throw new Error('This Spotify device does not support remote volume changes.');
  }
}
