import { useState } from 'react';
import {
  Cast,
  Check,
  Copy,
  Download,
  ExternalLink,
  LogOut,
  Mic,
  Monitor,
  Tv,
  X,
} from 'lucide-react';
import { getRedirectUri } from '../services/spotifyAuth';
import type {
  AudioInputSource,
  ChalkMarksLevel,
  LightBorderStyle,
  LyricMotionStyle,
  PlaybackSourceMode,
  SceneMode,
  SpotlightSettings,
} from '../types/spotlight';

interface TunePanelProps {
  open: boolean;
  onClose: () => void;
  settings: SpotlightSettings;
  onUpdateSettings: (patch: Partial<SpotlightSettings>) => void;
  sourceMode: PlaybackSourceMode;
  spotifyConnected: boolean;
  deviceName: string;
  castStatus: { connected: boolean; deviceName: string | null; sdkReady: boolean };
  canInstallPwa: boolean;
  onConnectSpotify: () => void;
  onDisconnectSpotify: () => void;
  onSwitchSourceMode: (mode: PlaybackSourceMode) => void;
  onChangeAudioSource: (source: AudioInputSource) => void;
  onCastNow: () => void;
  onOpenSecondScreen: () => void;
  onInstallPwa: () => void;
}

type TuneTab = 'room' | 'lyrics' | 'connect';

const SCENES: Array<{ id: SceneMode; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'cover', label: 'Cover' },
  { id: 'words', label: 'Words' },
  { id: 'collage', label: 'Collage' },
  { id: 'vinyl', label: 'Vinyl' },
];

const LIGHTS: Array<{ id: LightBorderStyle; label: string }> = [
  { id: 'lap', label: 'Lap' },
  { id: 'spikes', label: 'Spikes' },
  { id: 'wave', label: 'Wave' },
  { id: 'still', label: 'Still' },
];

const MARKS: Array<{ id: ChalkMarksLevel; label: string }> = [
  { id: 'full', label: 'Full' },
  { id: 'light', label: 'Light' },
  { id: 'off', label: 'Off' },
];

const LYRIC_STYLES: Array<{ id: LyricMotionStyle; label: string }> = [
  { id: 'rise', label: 'Rise' },
  { id: 'pop', label: 'Pop' },
  { id: 'sweep', label: 'Sweep' },
];

export function TunePanel({
  open,
  onClose,
  settings,
  onUpdateSettings,
  sourceMode,
  spotifyConnected,
  deviceName,
  castStatus,
  canInstallPwa,
  onConnectSpotify,
  onDisconnectSpotify,
  onSwitchSourceMode,
  onChangeAudioSource,
  onCastNow,
  onOpenSecondScreen,
  onInstallPwa,
}: TunePanelProps) {
  const [tab, setTab] = useState<TuneTab>('room');
  const [copiedUri, setCopiedUri] = useState(false);

  if (!open) return null;

  const redirectUri = getRedirectUri();

  const handleCopyRedirect = async () => {
    try {
      await navigator.clipboard.writeText(redirectUri);
      setCopiedUri(true);
      setTimeout(() => setCopiedUri(false), 1800);
    } catch {
      // Ignore clipboard restriction
    }
  };

  const timingStatusText =
    settings.syncOffsetMs === 0
      ? 'On time'
      : settings.syncOffsetMs < 0
        ? `Sped up (${Math.abs(settings.syncOffsetMs)}ms)`
        : `Delayed (+${settings.syncOffsetMs}ms)`;

  return (
    <>
      <div className="tune-backdrop" onClick={onClose} aria-hidden="true" />
      <aside
        id="settings-drawer"
        className="tune-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Tune Spotlight"
      >
        <div className="tune-header">
          <h2>Tune</h2>
          <button
            id="btn-close-settings"
            type="button"
            className="tune-close-btn"
            onClick={onClose}
            aria-label="Close Tune panel"
          >
            <X size={17} />
          </button>
        </div>

        <div className="tune-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'room'}
            className={`tune-tab-btn ${tab === 'room' ? 'is-active' : ''}`}
            onClick={() => setTab('room')}
          >
            Room
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'lyrics'}
            className={`tune-tab-btn ${tab === 'lyrics' ? 'is-active' : ''}`}
            onClick={() => setTab('lyrics')}
          >
            Lyrics
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'connect'}
            className={`tune-tab-btn ${tab === 'connect' ? 'is-active' : ''}`}
            onClick={() => setTab('connect')}
          >
            Spotify &amp; Cast
          </button>
        </div>

        <div className="tune-body">
          {tab === 'room' && (
            <>
              <div className="tune-group">
                <span className="tune-label">Scene</span>
                <div className="tune-segment">
                  {SCENES.map((s) => (
                    <button
                      key={s.id}
                      id={`scene-btn-${s.id}`}
                      type="button"
                      className={`tune-segment-btn ${settings.sceneMode === s.id ? 'is-active' : ''}`}
                      onClick={() => onUpdateSettings({ sceneMode: s.id })}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="tune-group">
                <span className="tune-label">Light</span>
                <div className="tune-segment">
                  {LIGHTS.map((l) => (
                    <button
                      key={l.id}
                      id={`light-btn-${l.id}`}
                      type="button"
                      className={`tune-segment-btn ${settings.lightStyle === l.id ? 'is-active' : ''}`}
                      onClick={() => onUpdateSettings({ lightStyle: l.id })}
                    >
                      {l.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="tune-group">
                <span className="tune-label">Marks</span>
                <div className="tune-segment">
                  {MARKS.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      className={`tune-segment-btn ${settings.marksLevel === m.id ? 'is-active' : ''}`}
                      onClick={() => onUpdateSettings({ marksLevel: m.id })}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="tune-group">
                <div className="tune-label-row">
                  <span className="tune-label">Glow &amp; Spike Intensity</span>
                  <span className="tune-value">{Math.round(settings.glowIntensity * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.35}
                  max={1.6}
                  step={0.05}
                  value={settings.glowIntensity}
                  onChange={(e) => onUpdateSettings({ glowIntensity: Number(e.target.value) })}
                  className="tune-slider"
                />
              </div>

              <div className="tune-group">
                <span className="tune-label">Audio Beat Input</span>
                <div className="tune-segment">
                  <button
                    type="button"
                    className={`tune-segment-btn ${settings.audioSource === 'auto' ? 'is-active' : ''}`}
                    onClick={() => onChangeAudioSource('auto')}
                  >
                    Auto
                  </button>
                  <button
                    type="button"
                    className={`tune-segment-btn ${settings.audioSource === 'mic' ? 'is-active' : ''}`}
                    onClick={() => onChangeAudioSource('mic')}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <Mic size={12} /> Mic
                    </span>
                  </button>
                  <button
                    type="button"
                    className={`tune-segment-btn ${settings.audioSource === 'tab' ? 'is-active' : ''}`}
                    onClick={() => onChangeAudioSource('tab')}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <Monitor size={12} /> Tab
                    </span>
                  </button>
                </div>
              </div>

              <div className="tune-group">
                <span className="tune-label">Controls Bar</span>
                <div className="tune-segment">
                  <button
                    type="button"
                    className={`tune-segment-btn ${!settings.pinControls ? 'is-active' : ''}`}
                    onClick={() => onUpdateSettings({ pinControls: false })}
                  >
                    Auto-Hide
                  </button>
                  <button
                    type="button"
                    className={`tune-segment-btn ${settings.pinControls ? 'is-active' : ''}`}
                    onClick={() => onUpdateSettings({ pinControls: true })}
                  >
                    Always Visible
                  </button>
                </div>
              </div>
            </>
          )}

          {tab === 'lyrics' && (
            <>
              <div className="tune-group">
                <span className="tune-label">Word Motion</span>
                <div className="tune-segment">
                  {LYRIC_STYLES.map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      className={`tune-segment-btn ${settings.lyricStyle === st.id ? 'is-active' : ''}`}
                      onClick={() => onUpdateSettings({ lyricStyle: st.id })}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="tune-group">
                <span className="tune-label">Karaoke Upcoming Lines</span>
                <div className="tune-segment">
                  {[
                    { count: 0, label: 'Focus' },
                    { count: 1, label: '+1' },
                    { count: 2, label: '+2' },
                    { count: 4, label: '+4' },
                  ].map((opt) => (
                    <button
                      key={opt.count}
                      type="button"
                      className={`tune-segment-btn ${settings.upcomingLinesCount === opt.count ? 'is-active' : ''}`}
                      onClick={() => onUpdateSettings({ upcomingLinesCount: opt.count })}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="tune-group">
                <div className="tune-timing-row">
                  <div>
                    <div className="tune-label">Lyric timing</div>
                    <div className="tune-value" style={{ marginTop: 2 }}>
                      {timingStatusText}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      id="btn-timing-earlier"
                      type="button"
                      className="tune-mini-btn"
                      onClick={() =>
                        onUpdateSettings({
                          syncOffsetMs: Math.max(-3000, settings.syncOffsetMs - 150),
                        })
                      }
                    >
                      Earlier
                    </button>
                    <button
                      id="btn-timing-later"
                      type="button"
                      className="tune-mini-btn"
                      onClick={() =>
                        onUpdateSettings({
                          syncOffsetMs: Math.min(3000, settings.syncOffsetMs + 150),
                        })
                      }
                    >
                      Later
                    </button>
                  </div>
                </div>

                <div className="tune-segment">
                  <button
                    type="button"
                    className={`tune-segment-btn ${settings.syncOffsetMs <= -250 ? 'is-active' : ''}`}
                    onClick={() => onUpdateSettings({ syncOffsetMs: -650 })}
                  >
                    Sped Up
                  </button>
                  <button
                    type="button"
                    className={`tune-segment-btn ${settings.syncOffsetMs === 0 ? 'is-active' : ''}`}
                    onClick={() => onUpdateSettings({ syncOffsetMs: 0 })}
                  >
                    On Time
                  </button>
                  <button
                    type="button"
                    className={`tune-segment-btn ${settings.syncOffsetMs >= 250 ? 'is-active' : ''}`}
                    onClick={() => onUpdateSettings({ syncOffsetMs: 650 })}
                  >
                    Delayed
                  </button>
                </div>

                <p className="tune-hint">
                  Uses half-RTT clock anchoring + 80ms vocal lead. Tap <code>Earlier</code> if using Bluetooth speakers.
                </p>
              </div>

              <div className="tune-group">
                <div className="tune-label-row">
                  <span className="tune-label">Depth Blur</span>
                  <span className="tune-value">{Math.round(settings.lyricBlurScale * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.3}
                  max={1.8}
                  step={0.1}
                  value={settings.lyricBlurScale}
                  onChange={(e) => onUpdateSettings({ lyricBlurScale: Number(e.target.value) })}
                  className="tune-slider"
                />
              </div>
            </>
          )}

          {tab === 'connect' && (
            <>
              <div className="tune-group">
                <span className="tune-label">Music Source</span>
                <div className="tune-segment">
                  <button
                    type="button"
                    className={`tune-segment-btn ${sourceMode === 'demo' ? 'is-active' : ''}`}
                    onClick={() => onSwitchSourceMode('demo')}
                  >
                    Demo Room
                  </button>
                  <button
                    type="button"
                    className={`tune-segment-btn ${sourceMode === 'spotify' ? 'is-active' : ''}`}
                    onClick={() => onSwitchSourceMode('spotify')}
                  >
                    Spotify Live
                  </button>
                </div>
              </div>

              <div className="tune-group">
                <span className="tune-label">Spotify HTTPS Redirect URI</span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    type="text"
                    readOnly
                    value={redirectUri}
                    className="tune-input"
                    aria-label="Spotify Redirect URI"
                  />
                  <button
                    type="button"
                    className="tune-mini-btn"
                    onClick={handleCopyRedirect}
                    title="Copy Redirect URI"
                  >
                    {copiedUri ? <Check size={15} /> : <Copy size={15} />}
                  </button>
                </div>
                {(window.location.protocol !== 'https:' ||
                  window.location.hostname === 'localhost') && (
                  <p className="tune-hint">
                    Spotify requires HTTPS (or <code>127.0.0.1</code> loopback). Open at{' '}
                    <code>https://127.0.0.1:{window.location.port || '5173'}/</code>.
                  </p>
                )}
              </div>

              <div className="tune-group">
                <span className="tune-label">Spotify App Client ID (PKCE)</span>
                <input
                  id="spotify-client-id-input"
                  type="text"
                  value={settings.spotifyClientId}
                  onChange={(e) => onUpdateSettings({ spotifyClientId: e.target.value })}
                  placeholder="Paste your Spotify Client ID"
                  className="tune-input"
                />
                {spotifyConnected ? (
                  <div className="tune-timing-row">
                    <span className="tune-hint">Connected · {deviceName}</span>
                    <button
                      type="button"
                      className="tune-mini-btn"
                      onClick={onDisconnectSpotify}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <LogOut size={13} /> Disconnect
                      </span>
                    </button>
                  </div>
                ) : (
                  <button
                    id="btn-connect-spotify"
                    type="button"
                    className="tune-primary-btn"
                    onClick={onConnectSpotify}
                  >
                    Connect Spotify Account
                  </button>
                )}
              </div>

              <div className="tune-group">
                <span className="tune-label">Chromecast &amp; Second Screen</span>
                <input
                  type="text"
                  value={settings.castAppId}
                  onChange={(e) => onUpdateSettings({ castAppId: e.target.value })}
                  placeholder="Optional Custom Cast Receiver App ID"
                  className="tune-input"
                />
                <button
                  id="btn-settings-cast"
                  type="button"
                  className="tune-primary-btn"
                  onClick={onCastNow}
                >
                  <Cast size={15} />
                  <span>
                    {castStatus.connected
                      ? `Casting to ${castStatus.deviceName}`
                      : 'Cast to Chromecast'}
                  </span>
                </button>
                <button
                  id="btn-open-tv-stage"
                  type="button"
                  className="tune-secondary-btn"
                  onClick={onOpenSecondScreen}
                >
                  <Tv size={15} />
                  <span>Launch TV / Second-Screen Stage</span>
                  <ExternalLink size={13} />
                </button>
              </div>

              <div className="tune-group">
                <span className="tune-label">Keep Screen Awake</span>
                <div className="tune-segment">
                  <button
                    type="button"
                    className={`tune-segment-btn ${settings.keepAwake ? 'is-active' : ''}`}
                    onClick={() => onUpdateSettings({ keepAwake: true })}
                  >
                    On
                  </button>
                  <button
                    type="button"
                    className={`tune-segment-btn ${!settings.keepAwake ? 'is-active' : ''}`}
                    onClick={() => onUpdateSettings({ keepAwake: false })}
                  >
                    Off
                  </button>
                </div>
              </div>

              {canInstallPwa && (
                <button
                  type="button"
                  className="tune-secondary-btn"
                  onClick={onInstallPwa}
                >
                  <Download size={15} />
                  <span>Install Spotlight as App (PWA)</span>
                </button>
              )}
            </>
          )}
        </div>
      </aside>
    </>
  );
}
