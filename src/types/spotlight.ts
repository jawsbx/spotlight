export type ArtPattern = 'vinyl' | 'stage' | 'collage' | 'aura' | 'kaleido';

export type EqBorderStyle = 'spikes' | 'wave' | 'prism' | 'minimal';

export type AudioInputSource = 'auto' | 'mic' | 'tab';

export type SyncPreset = 'ahead' | 'realtime' | 'delayed';

export type PlaybackSourceMode = 'demo' | 'spotify';

export interface AlbumPalette {
  primary: string;
  primaryRgb: string;
  secondary: string;
  secondaryRgb: string;
  highlight: string;
  highlightRgb: string;
  deep: string;
  deepRgb: string;
  textOnAccent: string;
  swatches: string[];
}

export interface LyricLine {
  timeMs: number;
  endTimeMs: number;
  text: string;
}

export interface LyricsPayload {
  synced: boolean;
  lines: LyricLine[];
  source: 'lrclib' | 'demo' | 'plain' | 'none';
  instrumental?: boolean;
}

export interface TrackInfo {
  id: string;
  title: string;
  artist: string;
  artistId?: string;
  album: string;
  albumArt: string;
  artistArt?: string;
  durationMs: number;
  bpm: number;
  vibeTag: string;
  releaseYear?: string;
  accentHint?: AlbumPalette;
  demoLrc?: string;
  demoKey?: 'amber' | 'emerald' | 'coastal' | 'crimson';
}

export interface PlaybackSnapshot {
  track: TrackInfo;
  isPlaying: boolean;
  progressMs: number;
  volume: number;
  isMuted: boolean;
  queue: TrackInfo[];
  deviceName: string;
  canControlVolume: boolean;
  timestamp: number;
}

export interface SpotlightSettings {
  artPattern: ArtPattern;
  eqStyle: EqBorderStyle;
  eqIntensity: number; // 0.3 to 1.6
  audioSource: AudioInputSource;
  syncOffsetMs: number; // negative = ahead/sped up, 0 = real-time, positive = delayed
  upcomingLinesCount: number; // 1, 2, 3, 5
  lyricBlurScale: number; // 0.3 to 1.8
  karaokeSweep: boolean;
  keepAwake: boolean;
  spotifyClientId: string;
  castAppId: string;
}

export interface CastSyncMessage {
  type: 'SPOTLIGHT_STATE';
  track: TrackInfo;
  isPlaying: boolean;
  progressMs: number;
  sentAt: number;
  palette: AlbumPalette;
  lyrics: LyricsPayload;
  nextTrack: TrackInfo | null;
  settings: Pick<
    SpotlightSettings,
    | 'artPattern'
    | 'eqStyle'
    | 'eqIntensity'
    | 'syncOffsetMs'
    | 'upcomingLinesCount'
    | 'lyricBlurScale'
    | 'karaokeSweep'
  >;
}
