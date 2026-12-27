import { useState } from 'react';
import {
  AudioLines,
  Cast,
  Check,
  Copy,
  Download,
  ExternalLink,
  Link2,
  LogOut,
  Mic,
  Monitor,
  Sliders,
  Sparkles,
  Tv,
  X,
} from 'lucide-react';
import { getRedirectUri } from '../services/spotifyAuth';
import type {
  ArtPattern,
  AudioInputSource,
  EqBorderStyle,
  PlaybackSourceMode,
  SpotlightSettings,
} from '../types/spotlight';

interface SettingsDrawerProps {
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

const ART_PATTERNS: Array<{ id: ArtPattern; label: string }> = [
  { id: 'vinyl', label: 'Vinyl' },
  { id: 'stage', label: 'Stage' },
  { id: 'collage', label: 'Collage' },
  { id: 'aura', label: 'Aura' },
  { id: 'kaleido', label: 'Kaleido' },
];

const EQ_STYLES: Array<{ id: EqBorderStyle; label: string }> = [
  { id: 'spikes', label: 'Spikes' },
  { id: 'wave', label: 'Wave' },
  { id: 'prism', label: 'Prism' },
  { id: 'minimal', label: 'Minimal' },
];

export function SettingsDrawer({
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
}: SettingsDrawerProps) {
  const [copiedUri, setCopiedUri] = useState(false);

  if (!open) return null;

  const redirectUri = getRedirectUri();

  const handleCopyRedirect = async () => {
    try {
      await navigator.clipboard.writeText(redirectUri);
      setCopiedUri(true);
      setTimeout(() => setCopiedUri(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <>
      <div className="drawer-backdrop" onClick={onClose} aria-hidden="true" />
      <aside
        id="settings-drawer"
        className="settings-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="Spotlight Settings"
      >
        <div className="drawer-header">
          <h2>Spotlight Studio</h2>
          <button
            id="btn-close-settings"
            type="button"
            className="icon-pill-btn icon-pill-btn--square"
            onClick={onClose}
            aria-label="Close settings"
          >
            <X size={18} />
          </button>
        </div>

        <div className="drawer-body">
          {/* SPOTIFY ACCOUNT & SOURCE */}
          <section className="settings-section">
            <div className="settings-section-title">
              <Link2 size={14} />
              <span>Spotify Connection</span>
            </div>

            <div className="settings-card">
              <div className="segmented-control">
                <button
                  type="button"
                  className={`segmented-btn ${sourceMode === 'demo' ? 'is-active' : ''}`}
                  onClick={() => onSwitchSourceMode('demo')}
                >
                  Interactive Demo
                </button>
                <button
                  type="button"
                  className={`segmented-btn ${sourceMode === 'spotify' ? 'is-active' : ''}`}
                  onClick={() => onSwitchSourceMode('spotify')}
                >
                  Spotify Live
                </button>
              </div>

              <div className="setting-label">
                <strong>Spotify App Client ID (PKCE)</strong>
                <span>
                  Create a free app at developer.spotify.com and add this HTTPS Redirect URI:
                </span>
              </div>

              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  type="text"
                  readOnly
                  value={redirectUri}
                  className="text-input"
                  aria-label="Spotify Redirect URI"
                />
                <button
                  type="button"
                  className="icon-pill-btn icon-pill-btn--square"
                  onClick={handleCopyRedirect}
                  title="Copy Redirect URI"
                >
                  {copiedUri ? <Check size={15} /> : <Copy size={15} />}
                </button>
              </div>

              {(window.location.protocol !== 'https:' || window.location.hostname === 'localhost') && (
                <span style={{ fontSize: '0.72rem', color: 'var(--sp-highlight)', lineHeight: 1.4 }}>
                  Tip: Spotify requires an HTTPS URL (or <code>127.0.0.1</code> loopback instead of{' '}
                  <code>localhost</code>). Open Spotlight at{' '}
                  <code>https://127.0.0.1:{window.location.port || '5173'}/</code> for smooth login.
                </span>
              )}

              <input
                id="spotify-client-id-input"
                type="text"
                value={settings.spotifyClientId}
                onChange={(e) => onUpdateSettings({ spotifyClientId: e.target.value })}
                placeholder="Paste your Spotify Client ID..."
                className="text-input"
                aria-label="Spotify Client ID"
              />

              {spotifyConnected ? (
                <div className="setting-row">
                  <div className="setting-label">
                    <strong>Connected</strong>
                    <span>Active device: {deviceName}</span>
                  </div>
                  <button
                    type="button"
                    className="icon-pill-btn"
                    onClick={onDisconnectSpotify}
                  >
                    <LogOut size={14} />
                    <span>Disconnect</span>
                  </button>
                </div>
              ) : (
                <button
                  id="btn-connect-spotify"
                  type="button"
                  className="primary-action-btn"
                  onClick={onConnectSpotify}
                >
                  Connect Spotify Account
                </button>
              )}
            </div>
          </section>

          {/* LYRICS & KARAOKE FEEL */}
          <section className="settings-section">
            <div className="settings-section-title">
              <Sparkles size={14} />
              <span>Lyrics &amp; Karaoke Sync</span>
            </div>

            <div className="settings-card">
              <div className="setting-row">
                <div className="setting-label">
                  <strong>Sync Timing Offset</strong>
                  <span>Negative = sped up / lead, Positive = delayed</span>
                </div>
                <span className="vol-percent" style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem' }}>
                  {settings.syncOffsetMs > 0 ? `+${settings.syncOffsetMs}` : settings.syncOffsetMs}ms
                </span>
              </div>
              <input
                id="settings-sync-slider"
                type="range"
                min={-3000}
                max={3000}
                step={50}
                value={settings.syncOffsetMs}
                onChange={(e) => onUpdateSettings({ syncOffsetMs: Number(e.target.value) })}
                className="styled-slider"
              />

              <div className="setting-label">
                <strong>Upcoming Karaoke Lines</strong>
                <span>How many future lines remain visible ahead</span>
              </div>
              <div className="segmented-control">
                {[1, 2, 3, 5].map((count) => (
                  <button
                    key={count}
                    type="button"
                    className={`segmented-btn ${settings.upcomingLinesCount === count ? 'is-active' : ''}`}
                    onClick={() => onUpdateSettings({ upcomingLinesCount: count })}
                  >
                    {count === 1 ? '1 Line' : `${count} Lines`}
                  </button>
                ))}
              </div>

              <div className="setting-row">
                <div className="setting-label">
                  <strong>Depth-of-Field Blur</strong>
                  <span>Intensity of out-of-focus lyric transitions</span>
                </div>
                <span className="vol-percent" style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem' }}>
                  {Math.round(settings.lyricBlurScale * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.3}
                max={1.8}
                step={0.1}
                value={settings.lyricBlurScale}
                onChange={(e) => onUpdateSettings({ lyricBlurScale: Number(e.target.value) })}
                className="styled-slider"
              />

              <div className="setting-row">
                <div className="setting-label">
                  <strong>Karaoke Highlight Sweep</strong>
                  <span>Progressively illuminate active lyric text</span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.karaokeSweep}
                  className={`toggle-switch ${settings.karaokeSweep ? 'is-on' : ''}`}
                  onClick={() => onUpdateSettings({ karaokeSweep: !settings.karaokeSweep })}
                />
              </div>
            </div>
          </section>

          {/* ARTWORK & INTERACTIVE EQ BORDER */}
          <section className="settings-section">
            <div className="settings-section-title">
              <AudioLines size={14} />
              <span>Art Patterns &amp; EQ Border</span>
            </div>

            <div className="settings-card">
              <div className="setting-label">
                <strong>Artwork Display Pattern</strong>
                <span>Choose how album and artist art appear on stage</span>
              </div>
              <div className="segmented-control">
                {ART_PATTERNS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`segmented-btn ${settings.artPattern === p.id ? 'is-active' : ''}`}
                    onClick={() => onUpdateSettings({ artPattern: p.id })}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <div className="setting-label">
                <strong>Border EQ Visualizer Style</strong>
              </div>
              <div className="segmented-control">
                {EQ_STYLES.map((style) => (
                  <button
                    key={style.id}
                    type="button"
                    className={`segmented-btn ${settings.eqStyle === style.id ? 'is-active' : ''}`}
                    onClick={() => onUpdateSettings({ eqStyle: style.id })}
                  >
                    {style.label}
                  </button>
                ))}
              </div>

              <div className="setting-row">
                <div className="setting-label">
                  <strong>Audio Spike Reactivity</strong>
                </div>
                <span className="vol-percent" style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem' }}>
                  {Math.round(settings.eqIntensity * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.35}
                max={1.6}
                step={0.05}
                value={settings.eqIntensity}
                onChange={(e) => onUpdateSettings({ eqIntensity: Number(e.target.value) })}
                className="styled-slider"
              />

              <div className="setting-label">
                <strong>EQ Audio Input Source</strong>
                <span>Auto syncs with playback; Mic or Tab captures live room/browser FFT</span>
              </div>
              <div className="segmented-control">
                <button
                  type="button"
                  className={`segmented-btn ${settings.audioSource === 'auto' ? 'is-active' : ''}`}
                  onClick={() => onChangeAudioSource('auto')}
                >
                  Auto Sync
                </button>
                <button
                  type="button"
                  className={`segmented-btn ${settings.audioSource === 'mic' ? 'is-active' : ''}`}
                  onClick={() => onChangeAudioSource('mic')}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <Mic size={12} /> Mic FFT
                  </span>
                </button>
                <button
                  type="button"
                  className={`segmented-btn ${settings.audioSource === 'tab' ? 'is-active' : ''}`}
                  onClick={() => onChangeAudioSource('tab')}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <Monitor size={12} /> Tab FFT
                  </span>
                </button>
              </div>
            </div>
          </section>

          {/* GOOGLE CHROMECAST & SECOND SCREEN */}
          <section className="settings-section">
            <div className="settings-section-title">
              <Cast size={14} />
              <span>Chromecast &amp; Second Screen</span>
            </div>

            <div className="settings-card">
              <div className="setting-label">
                <strong>Custom Cast Receiver App ID (Optional)</strong>
                <span>
                  Point your Cast Console app to <code>{window.location.origin}/receiver.html</code>
                </span>
              </div>
              <input
                type="text"
                value={settings.castAppId}
                onChange={(e) => onUpdateSettings({ castAppId: e.target.value })}
                placeholder="Default Receiver or custom 8-char App ID"
                className="text-input"
              />

              <button
                id="btn-settings-cast"
                type="button"
                className="primary-action-btn"
                onClick={onCastNow}
              >
                <Cast size={16} />
                <span>
                  {castStatus.connected
                    ? `Casting to ${castStatus.deviceName}`
                    : 'Cast to Chromecast'}
                </span>
              </button>

              <button
                id="btn-open-tv-stage"
                type="button"
                className="secondary-action-btn"
                onClick={onOpenSecondScreen}
              >
                <Tv size={15} />
                <span>Launch Instant TV / Second-Screen Stage</span>
                <ExternalLink size={13} />
              </button>
            </div>
          </section>

          {/* PWA & DISPLAY */}
          <section className="settings-section">
            <div className="settings-section-title">
              <Sliders size={14} />
              <span>App &amp; Shortcuts</span>
            </div>

            <div className="settings-card">
              <div className="setting-row">
                <div className="setting-label">
                  <strong>Keep Screen Awake</strong>
                  <span>Prevents dimming during listening sessions</span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.keepAwake}
                  className={`toggle-switch ${settings.keepAwake ? 'is-on' : ''}`}
                  onClick={() => onUpdateSettings({ keepAwake: !settings.keepAwake })}
                />
              </div>

              {canInstallPwa && (
                <button
                  type="button"
                  className="secondary-action-btn"
                  onClick={onInstallPwa}
                >
                  <Download size={15} />
                  <span>Install Spotlight as App (PWA)</span>
                </button>
              )}

              <div className="kbd-grid">
                <div className="kbd-item">
                  <span>Play / Pause</span>
                  <span className="kbd-key">Space</span>
                </div>
                <div className="kbd-item">
                  <span>Skip / Prev</span>
                  <span className="kbd-key">→ / ←</span>
                </div>
                <div className="kbd-item">
                  <span>Restart / Stop</span>
                  <span className="kbd-key">R / S</span>
                </div>
                <div className="kbd-item">
                  <span>Volume</span>
                  <span className="kbd-key">↑ / ↓</span>
                </div>
              </div>
            </div>
          </section>
        </div>
      </aside>
    </>
  );
}
