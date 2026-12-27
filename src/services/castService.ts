import type { CastSyncMessage } from '../types/spotlight';

export const CAST_NAMESPACE = 'urn:x-cast:com.spotlight.nowplaying';
export const BROADCAST_CHANNEL_NAME = 'spotlight-stage-sync-v1';

interface CastSessionLike {
  sendMessage: (namespace: string, message: unknown) => Promise<void>;
  getCastDevice?: () => { friendlyName?: string };
}

interface CastContextLike {
  setOptions: (opts: { receiverApplicationId: string; autoJoinPolicy: string }) => void;
  requestSession: () => Promise<void>;
  getCurrentSession: () => CastSessionLike | null;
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
  private castSdkReady = false;
  private listeners = new Set<(status: { connected: boolean; deviceName: string | null; sdkReady: boolean }) => void>();

  constructor() {
    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
    }

    if (typeof window !== 'undefined') {
      const prev = window.__onGCastApiAvailable;
      window.__onGCastApiAvailable = (isAvailable: boolean) => {
        prev?.(isAvailable);
        this.castSdkReady = isAvailable;
        this.notifyListeners();
      };
      if (window.cast?.framework) {
        this.castSdkReady = true;
      }
    }
  }

  public subscribe(
    cb: (status: { connected: boolean; deviceName: string | null; sdkReady: boolean }) => void,
  ): () => void {
    this.listeners.add(cb);
    cb(this.getStatus());
    return () => {
      this.listeners.delete(cb);
    };
  }

  public getStatus(): { connected: boolean; deviceName: string | null; sdkReady: boolean } {
    try {
      const session = window.cast?.framework?.CastContext.getInstance().getCurrentSession();
      if (session) {
        return {
          connected: true,
          deviceName: session.getCastDevice?.()?.friendlyName ?? 'Chromecast',
          sdkReady: this.castSdkReady,
        };
      }
    } catch {
      // Cast SDK not initialized yet
    }
    return { connected: false, deviceName: null, sdkReady: this.castSdkReady };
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
      this.initializedAppId = appId;
      this.notifyListeners();
      return true;
    } catch {
      return false;
    }
  }

  public async requestCastSession(customAppId?: string): Promise<{ mode: 'cast' | 'second-screen'; message: string }> {
    const ok = this.initCastSender(customAppId);
    if (ok && window.cast?.framework) {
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

    // Fallback: open instant Second-Screen TV receiver view synced via BroadcastChannel
    this.openSecondScreenWindow();
    return {
      mode: 'second-screen',
      message: 'Opened synced Second-Screen TV Stage (Cast SDK available in Chrome with Cast devices).',
    };
  }

  public openSecondScreenWindow(): Window | null {
    const url = `${window.location.origin}/receiver.html?mirror=1`;
    return window.open(url, 'spotlight_tv_stage', 'width=1280,height=720');
  }

  public broadcastState(payload: CastSyncMessage): void {
    // 1. Instant local Second-Screen / TV window sync (<1ms)
    try {
      this.channel?.postMessage(payload);
    } catch {
      // Ignore closed channel
    }

    // 2. Active Google Cast Receiver session sync
    try {
      const session = window.cast?.framework?.CastContext.getInstance().getCurrentSession();
      if (session) {
        void session.sendMessage(CAST_NAMESPACE, payload);
      }
    } catch {
      // Ignore Cast send failure if session closed
    }
  }
}

export const castService = new SpotlightCastService();
