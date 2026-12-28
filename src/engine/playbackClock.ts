/**
 * Lock-free, zero-React-overhead high-precision playback clock.
 *
 * Instead of pushing `progressMs` through React `setState` 60 times/second
 * (which forces full component-tree reconciliation every 16ms), this clock keeps
 * the monotonic `performance.now()` anchor in plain memory:
 *  - 60fps canvases read `clock.getProgressMs()` directly with zero allocations.
 *  - UI components subscribe ONLY to discrete coarse changes (1Hz second ticks,
 *    play/pause flips, seek/track boundaries, or exact lyric line/word index edges).
 */

type Listener = () => void;

export interface ClockState {
  trackId: string;
  durationMs: number;
  isPlaying: boolean;
  anchorProgressMs: number;
  anchorPerfMs: number;
  lastSyncRttMs: number;
  lastDriftMs: number;
}

class PlaybackClock {
  private state: ClockState = {
    trackId: '',
    durationMs: 180_000,
    isPlaying: false,
    anchorProgressMs: 0,
    anchorPerfMs: 0,
    lastSyncRttMs: 0,
    lastDriftMs: 0,
  };

  private secondListeners = new Set<Listener>();
  private stateListeners = new Set<Listener>();
  private endListeners = new Set<Listener>();
  private tickTimer: number | null = null;
  private lastEmittedSecond = -1;
  private endFiredForTrack = '';

  public getState(): ClockState {
    return this.state;
  }

  /**
   * Computes exact interpolated track position in milliseconds using monotonic clock.
   * Zero allocations, safe to call inside 60/120fps rAF loops.
   */
  public getProgressMs(nowPerf = performance.now()): number {
    const s = this.state;
    if (!s.isPlaying) {
      return Math.max(0, Math.min(s.durationMs, s.anchorProgressMs));
    }
    const elapsed = Math.max(0, nowPerf - s.anchorPerfMs);
    return Math.max(0, Math.min(s.durationMs, s.anchorProgressMs + elapsed));
  }

  public getProgressRatio(nowPerf = performance.now()): number {
    const dur = this.state.durationMs;
    if (dur <= 0) return 0;
    return this.getProgressMs(nowPerf) / dur;
  }

  /**
   * Hard-sets the clock (track change, manual seek, restart, stop).
   */
  public reset(params: {
    trackId: string;
    durationMs: number;
    progressMs: number;
    isPlaying: boolean;
    perfNow?: number;
  }): void {
    const now = params.perfNow ?? performance.now();
    this.state = {
      ...this.state,
      trackId: params.trackId,
      durationMs: Math.max(1000, params.durationMs),
      isPlaying: params.isPlaying,
      anchorProgressMs: Math.max(0, Math.min(params.durationMs, params.progressMs)),
      anchorPerfMs: now,
    };
    this.endFiredForTrack = '';
    this.lastEmittedSecond = Math.floor(this.state.anchorProgressMs / 1000);
    this.ensureTimer();
    this.emitState();
    this.emitSecond();
  }

  /**
   * Disciplined external sync (Spotify API poll or Cast heartbeat).
   * Compensates for RTT and avoids jarring micro-snaps (<110ms) on the same track.
   */
  public syncExternal(params: {
    trackId: string;
    durationMs: number;
    reportedProgressMs: number;
    isPlaying: boolean;
    measuredAtPerfMs: number;
    rttMs?: number;
  }): void {
    const now = performance.now();
    const ageSinceMeasure = Math.max(0, now - params.measuredAtPerfMs);
    const compensatedMs = params.isPlaying
      ? params.reportedProgressMs + ageSinceMeasure
      : params.reportedProgressMs;

    const sameTrack = params.trackId === this.state.trackId;
    const samePlayState = params.isPlaying === this.state.isPlaying;
    const currentLocal = this.getProgressMs(now);
    const drift = compensatedMs - currentLocal;

    this.state.lastSyncRttMs = Math.round(params.rttMs ?? 0);
    this.state.lastDriftMs = Math.round(drift);

    // On same track + same play state, only hard-correct if drift >= 110ms (otherwise gently blend)
    if (sameTrack && samePlayState && Math.abs(drift) < 110) {
      // Soft phase nudge (35% of tiny drift) for ultra-smooth zero-jitter lock
      this.state.anchorProgressMs = currentLocal + drift * 0.35;
      this.state.anchorPerfMs = now;
      this.state.durationMs = Math.max(1000, params.durationMs);
      return;
    }

    this.reset({
      trackId: params.trackId,
      durationMs: params.durationMs,
      progressMs: compensatedMs,
      isPlaying: params.isPlaying,
      perfNow: now,
    });
  }

  public setPlaying(isPlaying: boolean): void {
    const now = performance.now();
    const current = this.getProgressMs(now);
    if (this.state.isPlaying === isPlaying) return;
    this.state = {
      ...this.state,
      isPlaying,
      anchorProgressMs: current,
      anchorPerfMs: now,
    };
    this.ensureTimer();
    this.emitState();
  }

  public seek(ms: number): void {
    const now = performance.now();
    const clamped = Math.max(0, Math.min(this.state.durationMs, ms));
    this.state = {
      ...this.state,
      anchorProgressMs: clamped,
      anchorPerfMs: now,
    };
    this.endFiredForTrack = '';
    this.lastEmittedSecond = Math.floor(clamped / 1000);
    this.emitState();
    this.emitSecond();
  }

  public subscribeState(cb: Listener): () => void {
    this.stateListeners.add(cb);
    return () => {
      this.stateListeners.delete(cb);
    };
  }

  public subscribeSecond(cb: Listener): () => void {
    this.secondListeners.add(cb);
    this.ensureTimer();
    return () => {
      this.secondListeners.delete(cb);
      this.ensureTimer();
    };
  }

  public subscribeTrackEnd(cb: Listener): () => void {
    this.endListeners.add(cb);
    this.ensureTimer();
    return () => {
      this.endListeners.delete(cb);
      this.ensureTimer();
    };
  }

  private emitState(): void {
    this.stateListeners.forEach((cb) => cb());
  }

  private emitSecond(): void {
    this.secondListeners.forEach((cb) => cb());
  }

  private ensureTimer(): void {
    const needsTimer =
      this.state.isPlaying && (this.secondListeners.size > 0 || this.endListeners.size > 0);
    if (!needsTimer) {
      if (this.tickTimer !== null) {
        window.clearInterval(this.tickTimer);
        this.tickTimer = null;
      }
      return;
    }

    if (this.tickTimer !== null) return;

    // Lightweight 200ms coarse heartbeat (5Hz, NOT 60Hz) only triggers React when integer second changes
    this.tickTimer = window.setInterval(() => {
      if (!this.state.isPlaying) return;
      const ms = this.getProgressMs();
      const sec = Math.floor(ms / 1000);
      if (sec !== this.lastEmittedSecond) {
        this.lastEmittedSecond = sec;
        this.emitSecond();
      }
      if (ms >= this.state.durationMs - 40 && this.endFiredForTrack !== this.state.trackId) {
        this.endFiredForTrack = this.state.trackId;
        this.endListeners.forEach((cb) => cb());
      }
    }, 200);
  }
}

export const playbackClock = new PlaybackClock();
