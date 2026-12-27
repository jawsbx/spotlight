import type { AudioInputSource } from '../types/spotlight';

type DemoKey = 'amber' | 'emerald' | 'coastal' | 'crimson';

const CHORD_PROGRESSIONS: Record<DemoKey, number[][]> = {
  // Warm neo-soul Maj9 / Min9 voicings (Hz)
  amber: [
    [174.61, 220.0, 261.63, 329.63, 392.0],
    [164.81, 196.0, 246.94, 293.66, 392.0],
    [146.83, 174.61, 220.0, 261.63, 329.63],
    [196.0, 246.94, 293.66, 349.23, 440.0],
  ],
  // Lush melodic house
  emerald: [
    [130.81, 196.0, 246.94, 293.66, 329.63],
    [146.83, 220.0, 261.63, 329.63, 392.0],
    [164.81, 246.94, 293.66, 392.0, 493.88],
    [174.61, 220.0, 261.63, 349.23, 440.0],
  ],
  // Dreamy coastal ambient
  coastal: [
    [146.83, 220.0, 277.18, 329.63, 440.0],
    [123.47, 185.0, 220.0, 293.66, 369.99],
    [164.81, 246.94, 293.66, 369.99, 493.88],
    [110.0, 164.81, 220.0, 277.18, 329.63],
  ],
  // Upbeat disco-funk
  crimson: [
    [138.59, 207.65, 246.94, 311.13, 415.3],
    [155.56, 233.08, 277.18, 349.23, 466.16],
    [164.81, 246.94, 311.13, 369.99, 493.88],
    [185.0, 277.18, 329.63, 415.3, 493.88],
  ],
};

/**
 * Hybrid Audio Engine:
 * 1) Synthesizes a warm, pleasant musical groove in Demo Mode routed into a real AnalyserNode.
 * 2) Supports optional live Microphone or Browser Tab Audio FFT capture.
 * 3) Falls back seamlessly to a smooth beat-synchronized multi-band visualizer when audio context
 *    is suspended or remote Spotify Connect playback is active.
 */
class SpotlightAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private synthAnalyser: AnalyserNode | null = null;
  private externalAnalyser: AnalyserNode | null = null;
  private externalStream: MediaStream | null = null;
  private externalSourceNode: MediaStreamAudioSourceNode | null = null;

  private stepTimer: number | null = null;
  private stepCount = 0;
  private isSynthActive = false;
  private currentBpm = 104;
  private currentKey: DemoKey = 'amber';
  private volume = 0.72;
  private muted = false;
  private mode: AudioInputSource = 'auto';

  private fftBuffer = new Uint8Array(64);
  private smoothedBands = new Float32Array(48);

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.volume * 0.24;

      this.synthAnalyser = this.ctx.createAnalyser();
      this.synthAnalyser.fftSize = 128;
      this.synthAnalyser.smoothingTimeConstant = 0.78;

      this.masterGain.connect(this.synthAnalyser);
      this.synthAnalyser.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  public setVolume(volumePercent: number, isMuted: boolean): void {
    this.volume = Math.max(0, Math.min(1, volumePercent / 100));
    this.muted = isMuted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        this.muted ? 0 : this.volume * 0.24,
        this.ctx.currentTime,
        0.04,
      );
    }
  }

  public startDemoSynth(bpm: number, key: DemoKey = 'amber'): void {
    this.currentBpm = bpm;
    this.currentKey = key;
    this.isSynthActive = true;

    try {
      const ctx = this.ensureContext();
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }
      this.scheduleLoop();
    } catch {
      // Browser autoplay restriction before user gesture; adaptive visualizer keeps running seamlessly
    }
  }

  public updateDemoTrack(bpm: number, key: DemoKey = 'amber'): void {
    this.currentBpm = bpm;
    this.currentKey = key;
    if (this.isSynthActive) {
      this.scheduleLoop();
    }
  }

  public stopDemoSynth(): void {
    this.isSynthActive = false;
    if (this.stepTimer !== null) {
      window.clearInterval(this.stepTimer);
      this.stepTimer = null;
    }
  }

  private scheduleLoop(): void {
    if (this.stepTimer !== null) {
      window.clearInterval(this.stepTimer);
      this.stepTimer = null;
    }
    const sixteenthMs = Math.max(95, Math.round((60_000 / this.currentBpm) / 2));
    this.stepTimer = window.setInterval(() => {
      if (!this.isSynthActive || !this.ctx || !this.masterGain || this.ctx.state !== 'running') {
        return;
      }
      this.triggerStep(this.stepCount++);
    }, sixteenthMs);
  }

  private triggerStep(step: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const chords = CHORD_PROGRESSIONS[this.currentKey];
    const chord = chords[Math.floor(step / 8) % chords.length];

    // Warm kick on beats 0 and 4
    if (step % 4 === 0) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(118, now);
      osc.frequency.exponentialRampToValueAtTime(38, now + 0.14);
      gain.gain.setValueAtTime(0.42, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.26);
    }

    // Lush Rhodes-like chord pad on downbeat of each bar
    if (step % 8 === 0) {
      chord.forEach((freq, idx) => {
        if (!this.ctx || !this.masterGain) return;
        const osc = this.ctx.createOscillator();
        const filter = this.ctx.createBiquadFilter();
        const gain = this.ctx.createGain();

        osc.type = idx % 2 === 0 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq, now);
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(920, now);
        filter.frequency.exponentialRampToValueAtTime(420, now + 1.8);

        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.09, now + 0.08);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 2.1);

        osc.connect(filter);
        filter.connect(gain);
        gain.connect(this.masterGain);
        osc.start(now);
        osc.stop(now + 2.15);
      });
    }

    // Gentle melodic pluck arpeggio on off-beats
    if (step % 2 === 1) {
      const note = chord[(step + Math.floor(step / 4)) % chord.length] * 2;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(note, now);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.055, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.36);
    }
  }

  public async setAudioInputSource(source: AudioInputSource): Promise<void> {
    this.stopExternalCapture();
    this.mode = source;

    if (source === 'auto') return;

    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    if (source === 'mic') {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      this.attachExternalStream(stream, ctx);
    } else if (source === 'tab') {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        audio: true,
        video: true,
      });
      // Stop unnecessary video tracks right away while keeping audio track live
      stream.getVideoTracks().forEach((t) => t.stop());
      if (stream.getAudioTracks().length === 0) {
        throw new Error('No audio track was shared. Select a tab and enable "Share tab audio".');
      }
      this.attachExternalStream(stream, ctx);
    }
  }

  private attachExternalStream(stream: MediaStream, ctx: AudioContext): void {
    this.externalStream = stream;
    this.externalSourceNode = ctx.createMediaStreamSource(stream);
    this.externalAnalyser = ctx.createAnalyser();
    this.externalAnalyser.fftSize = 128;
    this.externalAnalyser.smoothingTimeConstant = 0.74;
    this.externalSourceNode.connect(this.externalAnalyser);
  }

  public stopExternalCapture(): void {
    if (this.externalSourceNode) {
      this.externalSourceNode.disconnect();
      this.externalSourceNode = null;
    }
    if (this.externalAnalyser) {
      this.externalAnalyser.disconnect();
      this.externalAnalyser = null;
    }
    if (this.externalStream) {
      this.externalStream.getTracks().forEach((t) => t.stop());
      this.externalStream = null;
    }
  }

  /**
   * Returns 48 normalized frequency energy bands (0..1) + overall bass energy (0..1)
   * at 60fps for the interactive EQ perimeter border.
   */
  public sampleSpectrum(
    isPlaying: boolean,
    bpm: number,
    nowMs: number,
  ): { bands: Float32Array; energy: number; isLiveFft: boolean } {
    const activeAnalyser =
      this.mode !== 'auto' && this.externalAnalyser
        ? this.externalAnalyser
        : this.isSynthActive && this.ctx?.state === 'running' && !this.muted
          ? this.synthAnalyser
          : null;

    let isLiveFft = false;
    let energySum = 0;

    if (activeAnalyser) {
      activeAnalyser.getByteFrequencyData(this.fftBuffer);
      let maxVal = 0;
      for (let i = 0; i < 48; i++) {
        if (this.fftBuffer[i] > maxVal) maxVal = this.fftBuffer[i];
      }
      if (maxVal > 8) {
        isLiveFft = true;
        for (let i = 0; i < 48; i++) {
          const raw = this.fftBuffer[i] / 255;
          const boosted = Math.min(1, Math.pow(raw, 0.85) * 1.18);
          this.smoothedBands[i] += (boosted - this.smoothedBands[i]) * 0.34;
          if (i < 12) energySum += this.smoothedBands[i];
        }
        return {
          bands: this.smoothedBands,
          energy: Math.min(1, energySum / 10),
          isLiveFft,
        };
      }
    }

    // Smooth BPM-synchronized adaptive harmonic engine (zero-permission Spotify Connect & pre-gesture fallback)
    const beatHz = bpm / 60;
    const t = nowMs / 1000;
    const beatPhase = (t * beatHz) % 1;
    const kickPulse = isPlaying ? Math.pow(Math.max(0, 1 - beatPhase * 3.4), 2.2) : 0;
    const snarePhase = ((t * beatHz + 0.5) % 1);
    const snarePulse = isPlaying ? Math.pow(Math.max(0, 1 - snarePhase * 4.5), 2.5) * 0.72 : 0;

    for (let i = 0; i < 48; i++) {
      const norm = i / 47;
      let target = 0.04;
      if (isPlaying) {
        const bassWeight = Math.max(0, 1 - norm * 2.8) * kickPulse * 0.86;
        const midWeight = Math.exp(-Math.pow((norm - 0.38) * 3.6, 2)) * snarePulse * 0.74;
        const waveA = (Math.sin(t * (2.6 + i * 0.24) + i * 0.55) * 0.5 + 0.5) * 0.34;
        const waveB = (Math.cos(t * (4.1 + i * 0.17) - i * 0.35) * 0.5 + 0.5) * 0.22;
        const sparkle = norm > 0.6 ? Math.pow(Math.sin(t * 7.3 + i * 1.4) * 0.5 + 0.5, 3) * 0.42 : 0;
        target = Math.min(1, 0.1 + bassWeight + midWeight + waveA + waveB + sparkle);
      } else {
        target = 0.03 + (Math.sin(t * 1.2 + i * 0.25) * 0.5 + 0.5) * 0.04;
      }

      this.smoothedBands[i] += (target - this.smoothedBands[i]) * (isPlaying ? 0.28 : 0.12);
      if (i < 12) energySum += this.smoothedBands[i];
    }

    return {
      bands: this.smoothedBands,
      energy: Math.min(1, energySum / 11),
      isLiveFft: false,
    };
  }
}

export const audioEngine = new SpotlightAudioEngine();
