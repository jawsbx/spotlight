export type SceneMode = 'auto' | 'cover' | 'words' | 'collage' | 'vinyl';
export type ResolvedScene = 'cover' | 'words' | 'collage' | 'vinyl';

export type LightBorderStyle = 'lap' | 'spikes' | 'wave' | 'still';

export type ChalkMarksLevel = 'full' | 'light' | 'off';

export type LyricMotionStyle = 'rise' | 'pop' | 'sweep';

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

export interface LyricWord {
  text: string;
  startMs: number;
  endMs: number;
}

export interface LyricLine {
  timeMs: number;
  endTimeMs: number;
  text: string;
  words: LyricWord[];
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
  demoLrc?: string;
  demoKey?: 'amber' | 'emerald' | 'coastal' | 'crimson';
}

export interface PlaybackSnapshot {
  track: TrackInfo;
  isPlaying: boolean;
  progressMs: number;
  volume: number;
  isMuted: boolean;
  deviceName: string;
  canControlVolume: boolean;
  measuredAtPerfMs: number;
  rttMs: number;
}

export interface SpotlightSettings {
  sceneMode: SceneMode;
  lightStyle: LightBorderStyle;
  glowIntensity: number; // 0.35 to 1.6
  marksLevel: ChalkMarksLevel;
  lyricStyle: LyricMotionStyle;
  audioSource: AudioInputSource;
  syncOffsetMs: number; // negative = sped up / earlier, 0 = on time, positive = delayed
  upcomingLinesCount: number; // 0 (focus), 1, 2, 4
  lyricBlurScale: number; // 0.3 to 1.8
  pinControls: boolean;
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
    | 'sceneMode'
    | 'lightStyle'
    | 'glowIntensity'
    | 'marksLevel'
    | 'lyricStyle'
    | 'syncOffsetMs'
    | 'upcomingLinesCount'
    | 'lyricBlurScale'
  >;
}
