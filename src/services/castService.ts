import type { CastSyncMessage } from '../types/spotlight';

export const CAST_NAMESPACE = 'urn:x-cast:com.spotlight.nowplaying';
export const BROADCAST_CHANNEL_NAME = 'spotlight-stage-sync-v1';

export interface LanCastInfo {
  lanIp: string;
  port: number;
  protocol: string;
  receiverUrl: string;
  connectedScreens: number;
}

export interface CastStatusSnapshot {
  connected: boolean;
  deviceName: string | null;
  sdkReady: boolean;
  devicesAvailable: boolean;
  connectedLanScreens: number;
}

interface CastSessionLike {
  sendMessage: (namespace: string, message: unknown) => Promise<void>;
  getCastDevice?: () => { friendlyName?: string };
}

interface CastContextLike {
  setOptions: (opts: { receiverApplicationId: string; autoJoinPolicy: string }) => void;
  requestSession: () => Promise<void>;
  getCurrentSession: () => CastSessionLike | null;
  getCastState?: () => string;
  endCurrentSession: (stopCasting: boolean) => void;
  addEventListener: (event: string, listener: () => void) => void;
}

export interface CastReceiverContextLike {
  addCustomMessageListener: (
    namespace: string,
    cb: (event: { data: CastSyncMessage | string }) => void,
  ) => void;
  start: () => void;
}

declare global {
  interface Window {
    __onGCastApiAvailable?: (isAvailable: boolean) => void;
    cast?: {
      framework: {
        CastContext: {
          getInstance: () => CastContextLike;
        };
        CastContextEventType: {
          SESSION_STATE_CHANGED: string;
          CAST_STATE_CHANGED?: string;
        };
        CastState?: Record<string, string>;
        CastReceiverContext?: {
          getInstance: () => CastReceiverContextLike;
        };
      };
    };
    chrome?: {
      cast?: {
        AutoJoinPolicy: {
          ORIGIN_SCOPED: string;
        };
        media?: {
          DEFAULT_MEDIA_RECEIVER_APP_ID: string;
        };
      };
    };
  }
}

class SpotlightCastService {
  private channel: BroadcastChannel | null = null;
  private initializedAppId: string | null = null;
  private pendingAppId: string | undefined;
  private castSdkReady = false;
  private connectedLanScreens = 0;
  private lastLanPostAt = 0;
  private lanRelayAvailable = true;
  private listeners = new Set<(status: CastStatusSnapshot) => void>();

  constructor() {
    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
    }

    if (typeof window !== 'undefined') {
      const prev = window.__onGCastApiAvailable;
      window.__onGCastApiAvailable = (isAvailable: boolean) => {
        prev?.(isAvailable);
        this.castSdkReady = isAvailable;
        if (isAvailable) {
          // Eagerly initialize Cast Sender SDK so Chrome immediately discovers Wi-Fi Chromecasts
          this.initCastSender(this.pendingAppId);
        }
        this.notifyListeners();
      };
      if (window.cast?.framework) {
        this.castSdkReady = true;
        this.initCastSender(this.pendingAppId);
      }
    }
  }

  public configureAppId(customAppId?: string): void {
    this.pendingAppId = customAppId?.trim() || undefined;
    if (this.castSdkReady) {
      this.initCastSender(this.pendingAppId);
    }
  }

  public subscribe(cb: (status: CastStatusSnapshot) => void): () => void {
    this.listeners.add(cb);
    cb(this.getStatus());
    return () => {
      this.listeners.delete(cb);
    };
  }

  public getStatus(): CastStatusSnapshot {
    let connected = false;
    let deviceName: string | null = null;
    let devicesAvailable = false;

    try {
      const ctx = window.cast?.framework?.CastContext.getInstance();
      const session = ctx?.getCurrentSession();
      const castState = ctx?.getCastState?.() ?? '';
      devicesAvailable =
        castState === 'NOT_CONNECTED' ||
        castState === 'CONNECTING' ||
        castState === 'CONNECTED';
      if (session) {
        connected = true;
        deviceName = session.getCastDevice?.()?.friendlyName ?? 'Chromecast';
      }
    } catch {
      // Cast SDK not ready yet
    }

    return {
      connected,
      deviceName,
      sdkReady: this.castSdkReady,
      devicesAvailable,
      connectedLanScreens: this.connectedLanScreens,
    };
  }

  private notifyListeners(): void {
    const status = this.getStatus();
    this.listeners.forEach((cb) => cb(status));
  }

  public initCastSender(customAppId?: string): boolean {
    if (!window.cast?.framework || !window.chrome?.cast) return false;
    const appId =
      customAppId?.trim() ||
      window.chrome.cast.media?.DEFAULT_MEDIA_RECEIVER_APP_ID ||
      'CC1AD845';

    if (this.initializedAppId === appId) return true;

    try {
      const ctx = window.cast.framework.CastContext.getInstance();
      ctx.setOptions({
        receiverApplicationId: appId,
        autoJoinPolicy: window.chrome.cast.AutoJoinPolicy.ORIGIN_SCOPED,
      });
      ctx.addEventListener(window.cast.framework.CastContextEventType.SESSION_STATE_CHANGED, () => {
        this.notifyListeners();
      });
      if (window.cast.framework.CastContextEventType.CAST_STATE_CHANGED) {
        ctx.addEventListener(window.cast.framework.CastContextEventType.CAST_STATE_CHANGED, () => {
          this.notifyListeners();
        });
      }
      this.initializedAppId = appId;
      this.notifyListeners();
      return true;
    } catch {
      return false;
    }
  }

  public async fetchLanCastInfo(): Promise<LanCastInfo | null> {
    try {
      const res = await fetch('/api/lan-info', { cache: 'no-store' });
      if (!res.ok) {
        this.lanRelayAvailable = false;
        return null;
      }
      const info = (await res.json()) as LanCastInfo;
      this.lanRelayAvailable = true;
      if (info.connectedScreens !== this.connectedLanScreens) {
        this.connectedLanScreens = info.connectedScreens;
        this.notifyListeners();
      }
      return info;
    } catch {
      this.lanRelayAvailable = false;
      return null;
    }
  }

  public async requestCastSession(
    customAppId?: string,
  ): Promise<{ mode: 'cast' | 'second-screen'; message: string }> {
    const hasCustomApp = Boolean(customAppId?.trim());
    const ok = this.initCastSender(customAppId);

    if (ok && window.cast?.framework && hasCustomApp) {
      try {
        const ctx = window.cast.framework.CastContext.getInstance();
        await ctx.requestSession();
        this.notifyListeners();
        return { mode: 'cast', message: 'Connected to Chromecast' };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.toLowerCase().includes('cancel')) {
          throw new Error('Cast session cancelled.');
        }
      }
    }

    // If no Custom Cast App ID is registered yet, open synced Second-Screen TV stage
    // (or guide user to Chrome Tab Cast / Wi-Fi QR code in Tune)
    this.openSecondScreenWindow();
    return {
      mode: 'second-screen',
      message: hasCustomApp
        ? 'No Chromecast found on Wi-Fi — opened Second-Screen TV Stage'
        : 'Opened synced TV Stage (scan Wi-Fi QR in Tune for other TVs/devices)',
    };
  }

  public openSecondScreenWindow(): Window | null {
    const url = `${window.location.origin}/receiver.html?mirror=1`;
    return window.open(url, 'spotlight_tv_stage', 'width=1280,height=720');
  }

  public broadcastState(payload: CastSyncMessage): void {
    // 1. Same-browser second window (<1ms)
    try {
      this.channel?.postMessage(payload);
    } catch {
      // Ignore closed channel
    }

    // 2. Active Google Cast Receiver session
    try {
      const session = window.cast?.framework?.CastContext.getInstance().getCurrentSession();
      if (session) {
        void session.sendMessage(CAST_NAMESPACE, payload);
      }
    } catch {
      // Ignore Cast send failure
    }

    // 3. Same-Wi-Fi LAN SSE relay (feeds all TVs/tablets/phones on your home Wi-Fi!)
    const now = performance.now();
    if (this.lanRelayAvailable && now - this.lastLanPostAt > 400) {
      this.lastLanPostAt = now;
      void fetch('/api/lan-sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        keepalive: false,
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { connectedScreens?: number } | null) => {
          if (data && typeof data.connectedScreens === 'number') {
            if (data.connectedScreens !== this.connectedLanScreens) {
              this.connectedLanScreens = data.connectedScreens;
              this.notifyListeners();
            }
          }
        })
        .catch(() => {
          // Hosted static deployment without local Node relay — skip quietly
          this.lanRelayAvailable = false;
        });
    }
  }
}

export const castService = new SpotlightCastService();
