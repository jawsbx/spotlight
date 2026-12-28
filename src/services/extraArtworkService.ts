import { idbGet, idbSet } from './idbCache';
import { getValidSpotifyAccessToken } from './spotifyAuth';
import type { TrackInfo } from '../types/spotlight';

export interface ExtraArtItem {
  url: string;
  label: string;
  source: 'spotify' | 'coverartarchive';
}

/**
 * Fetches additional official artwork for a playing track from:
 * 1. Spotify Web API (`GET /v1/artists/{id}/albums`) — artist's discography covers
 * 2. MusicBrainz + Cover Art Archive — alternate editions, back covers, booklet/disc art
 * Results are cached persistently in IndexedDB (under `artists` store with prefix).
 */
export async function fetchExtraArtworkForTrack(track: TrackInfo): Promise<ExtraArtItem[]> {
  if (track.demoKey) return [];

  const cacheKey = `extra_art:${track.artistId ?? track.artist}::${track.album}`;
  const cached = await idbGet<ExtraArtItem[]>('artists', cacheKey);
  if (cached) return cached;

  const items: ExtraArtItem[] = [];
  const seen = new Set<string>([track.albumArt, track.artistArt ?? '']);

  const pushUnique = (item: ExtraArtItem) => {
    if (!item.url || seen.has(item.url)) return;
    seen.add(item.url);
    items.push(item);
  };

  // 1. Official Spotify Artist Albums / Singles covers (allowed in Personal/Dev Mode)
  if (track.artistId) {
    try {
      const token = await getValidSpotifyAccessToken();
      if (token) {
        const res = await fetch(
          `https://api.spotify.com/v1/artists/${track.artistId}/albums?include_groups=album,single&limit=8`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        if (res.ok) {
          const data = (await res.json()) as {
            items?: Array<{ name: string; images?: Array<{ url: string }> }>;
          };
          for (const alb of data.items ?? []) {
            const url = alb.images?.[0]?.url;
            if (url) pushUnique({ url, label: alb.name, source: 'spotify' });
            if (items.length >= 4) break;
          }
        }
      }
    } catch {
      // Non-fatal
    }
  }

  // 2. Open Cover Art Archive via MusicBrainz release-group lookup (back covers, vinyl/CD editions)
  try {
    const primaryArtist = track.artist.split(',')[0].trim();
    const query = encodeURIComponent(`release:"${track.album}" AND artist:"${primaryArtist}"`);
    const mbRes = await fetch(
      `https://musicbrainz.org/ws/2/release/?query=${query}&limit=3&fmt=json`,
    );
    if (mbRes.ok) {
      const mbData = (await mbRes.json()) as { releases?: Array<{ id: string; title: string }> };
      const firstMbid = mbData.releases?.[0]?.id;
      if (firstMbid) {
        const caaRes = await fetch(`https://coverartarchive.org/release/${firstMbid}`);
        if (caaRes.ok) {
          const caaData = (await caaRes.json()) as {
            images?: Array<{
              image?: string;
              thumbnails?: { large?: string; '500'?: string };
              types?: string[];
            }>;
          };
          for (const img of caaData.images ?? []) {
            const url = img.thumbnails?.['500'] || img.thumbnails?.large || img.image;
            if (url) {
              pushUnique({
                url: url.replace(/^http:\/\//i, 'https://'),
                label: img.types?.join(' / ') || 'Alternate Edition',
                source: 'coverartarchive',
              });
            }
            if (items.length >= 6) break;
          }
        }
      }
    }
  } catch {
    // Non-fatal if MusicBrainz / CAA unavailable or CORS-blocked on a browser
  }

  void idbSet('artists', cacheKey, items);
  return items;
}
