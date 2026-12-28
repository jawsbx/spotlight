import { useEffect, useRef } from 'react';
import { audioEngine } from '../services/audioEngine';
import type { AlbumPalette, LightBorderStyle } from '../types/spotlight';

interface HalationLightBorderProps {
  palette: AlbumPalette;
  isPlaying: boolean;
  bpm: number;
  progressRatio: number; // 0..1
  styleMode: LightBorderStyle;
  intensity: number;
}

/**
 * Evaluates a point (x, y) along the rounded screen perimeter for distance d in [0, totalLength],
 * starting at top-center and moving clockwise (matching Halation's lap path).
 */
function pointOnPerimeter(
  d: number,
  w: number,
  h: number,
  inset: number,
): [number, number] {
  const x0 = inset;
  const y0 = inset;
  const rw = Math.max(20, w - inset * 2);
  const rh = Math.max(20, h - inset * 2);
  const perim = 2 * (rw + rh);
  const s = ((d % perim) + perim) % perim;

  const halfTop = rw / 2;
  if (s <= halfTop) return [x0 + halfTop + s, y0];
  if (s <= halfTop + rh) return [x0 + rw, y0 + (s - halfTop)];
  if (s <= halfTop + rh + rw) return [x0 + rw - (s - halfTop - rh), y0 + rh];
  if (s <= halfTop + rh + rw + rh) return [x0, y0 + rh - (s - halfTop - rh - rw)];
  return [x0 + (s - halfTop - rh - rw - rh), y0];
}

function tracePerimeterSegment(
  ctx: CanvasRenderingContext2D,
  startFrac: number,
  endFrac: number,
  w: number,
  h: number,
  inset: number,
  steps = 96,
): void {
  const rw = Math.max(20, w - inset * 2);
  const rh = Math.max(20, h - inset * 2);
  const perim = 2 * (rw + rh);
  const startD = startFrac * perim;
  const endD = endFrac * perim;
  const span = endD - startD;
  if (span <= 0.0001) return;

  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const d = startD + (span * i) / steps;
    const [px, py] = pointOnPerimeter(d, w, h, inset);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
}

export function HalationLightBorder({
  palette,
  isPlaying,
  bpm,
  progressRatio,
  styleMode,
  intensity,
}: HalationLightBorderProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pointerRef = useRef<{ x: number; y: number; active: boolean; lastMove: number }>({
    x: -999,
    y: -999,
    active: false,
    lastMove: 0,
  });

  const propsRef = useRef({ palette, isPlaying, bpm, progressRatio, styleMode, intensity });
  useEffect(() => {
    propsRef.current = { palette, isPlaying, bpm, progressRatio, styleMode, intensity };
  }, [palette, isPlaying, bpm, progressRatio, styleMode, intensity]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener('resize', resize);

    const onPointerMove = (e: PointerEvent) => {
      pointerRef.current = {
        x: e.clientX,
        y: e.clientY,
        active: true,
        lastMove: performance.now(),
      };
    };
    const onPointerLeave = () => {
      pointerRef.current.active = false;
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerleave', onPointerLeave);

    let smoothedProgress = propsRef.current.progressRatio;
    let rafId = 0;

    const getPointerBoost = (px: number, py: number, now: number): number => {
      const p = pointerRef.current;
      if (!p.active || now - p.lastMove > 2600) return 0;
      const dist = Math.hypot(px - p.x, py - p.y);
      if (dist > 220) return 0;
      const falloff = 1 - dist / 220;
      return falloff * falloff * 0.72;
    };

    const drawFrame = (now: number) => {
      rafId = requestAnimationFrame(drawFrame);

      const {
        palette: pal,
        isPlaying: playing,
        bpm: trackBpm,
        progressRatio: targetRatio,
        styleMode: mode,
        intensity: glowScale,
      } = propsRef.current;

      // Smoothly slide light head when seeking/skipping
      smoothedProgress += (targetRatio - smoothedProgress) * 0.14;
      const clampedProg = Math.max(0.015, Math.min(1, smoothedProgress));

      ctx.clearRect(0, 0, width, height);

      const { bands, energy } = audioEngine.sampleSpectrum(playing, trackBpm, now);
      const beatPulse = playing ? Math.min(1, energy * 1.15) : 0.12;
      const inset = 3;

      if (mode === 'lap' || mode === 'still') {
        const pulseAmt = mode === 'still' ? 0.18 : beatPulse;

        // 1. Played trail at half strength in the album's colour
        if (clampedProg > 0.01) {
          ctx.save();
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';

          // Soft trail bleed
          ctx.shadowColor = `rgba(${pal.primaryRgb}, ${0.55 * glowScale})`;
          ctx.shadowBlur = (14 + pulseAmt * 14) * glowScale;
          ctx.strokeStyle = `rgba(${pal.primaryRgb}, ${Math.min(0.65, (0.34 + pulseAmt * 0.16) * glowScale)})`;
          ctx.lineWidth = 3.2;
          tracePerimeterSegment(ctx, 0, clampedProg, width, height, inset, 120);
          ctx.stroke();
          ctx.restore();
        }

        // 2. Active luminous Halation Head (up to 30% of the lap, never wrapping behind 0)
        const headLen = Math.min(0.3, clampedProg);
        const headStart = Math.max(0, clampedProg - headLen);

        // Layer A: wide atmospheric film-halation spill (60–110px)
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.shadowColor = `rgba(${pal.primaryRgb}, ${Math.min(1, 0.85 * glowScale)})`;
        ctx.shadowBlur = (54 + pulseAmt * 48) * glowScale;
        ctx.strokeStyle = `rgba(${pal.primaryRgb}, ${Math.min(0.9, (0.32 + pulseAmt * 0.36) * glowScale)})`;
        ctx.lineWidth = (12 + pulseAmt * 12) * glowScale;
        tracePerimeterSegment(ctx, headStart, clampedProg, width, height, inset, 64);
        ctx.stroke();

        // Layer B: crisp mid bleed (14–24px)
        ctx.shadowBlur = (16 + pulseAmt * 10) * glowScale;
        ctx.strokeStyle = `rgba(${pal.primaryRgb}, ${Math.min(0.98, (0.72 + pulseAmt * 0.25) * glowScale)})`;
        ctx.lineWidth = 4.2 + pulseAmt * 1.8;
        tracePerimeterSegment(ctx, headStart + headLen * 0.2, clampedProg, width, height, inset, 52);
        ctx.stroke();

        // Layer C: hot core filament leading tip
        ctx.shadowBlur = 8;
        ctx.strokeStyle = `rgba(${pal.highlightRgb}, ${Math.min(1, 0.78 + pulseAmt * 0.22)})`;
        ctx.lineWidth = 2.2 + pulseAmt * 1.1;
        tracePerimeterSegment(ctx, headStart + headLen * 0.62, clampedProg, width, height, inset, 32);
        ctx.stroke();
        ctx.restore();

        // Subtle interactive pointer light bloom near edges
        const p = pointerRef.current;
        if (p.active && now - p.lastMove < 2200) {
          const edgeDist = Math.min(p.x, width - p.x, p.y, height - p.y);
          if (edgeDist < 120) {
            const strength = (1 - edgeDist / 120) * 0.42 * glowScale;
            const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 140);
            g.addColorStop(0, `rgba(${pal.highlightRgb}, ${strength})`);
            g.addColorStop(0.5, `rgba(${pal.primaryRgb}, ${strength * 0.55})`);
            g.addColorStop(1, `rgba(${pal.primaryRgb}, 0)`);
            ctx.fillStyle = g;
            ctx.fillRect(p.x - 140, p.y - 140, 280, 280);
          }
        }
        return;
      }

      if (mode === 'spikes') {
        // Halation perimeter frame + beat-reactive inward EQ spikes
        ctx.save();
        ctx.shadowColor = `rgba(${pal.primaryRgb}, 0.75)`;
        ctx.shadowBlur = (18 + beatPulse * 18) * glowScale;
        ctx.strokeStyle = `rgba(${pal.primaryRgb}, ${0.42 + beatPulse * 0.4})`;
        ctx.lineWidth = 2.6;
        ctx.strokeRect(2, 2, width - 4, height - 4);
        ctx.restore();

        const maxSpike = Math.min(44, Math.max(18, Math.min(width, height) * 0.044)) * glowScale;
        const horizCount = Math.max(30, Math.min(72, Math.floor(width / 22)));
        const vertCount = Math.max(18, Math.min(44, Math.floor(height / 24)));
        ctx.lineCap = 'round';
        ctx.lineWidth = 2.8;

        for (let i = 0; i < horizCount; i++) {
          const ratio = (i + 0.5) / horizCount;
          const x = ratio * width;
          const symIdx = Math.floor(Math.abs(ratio - 0.5) * 2 * 42);
          const v = bands[Math.min(47, symIdx)];
          const hTop = Math.max(3, (v + getPointerBoost(x, 0, now)) * maxSpike);
          const hBot = Math.max(3, (v * 1.05 + getPointerBoost(x, height, now)) * maxSpike);
          const rgb = i % 3 === 0 ? pal.highlightRgb : pal.primaryRgb;
          const a = Math.min(0.92, 0.24 + v * 0.68);

          const gTop = ctx.createLinearGradient(x, 0, x, hTop);
          gTop.addColorStop(0, `rgba(${rgb}, ${a})`);
          gTop.addColorStop(1, `rgba(${rgb}, 0)`);
          ctx.strokeStyle = gTop;
          ctx.beginPath();
          ctx.moveTo(x, 2);
          ctx.lineTo(x, 2 + hTop);
          ctx.stroke();

          const gBot = ctx.createLinearGradient(x, height, x, height - hBot);
          gBot.addColorStop(0, `rgba(${rgb}, ${a})`);
          gBot.addColorStop(1, `rgba(${rgb}, 0)`);
          ctx.strokeStyle = gBot;
          ctx.beginPath();
          ctx.moveTo(x, height - 2);
          ctx.lineTo(x, height - 2 - hBot);
          ctx.stroke();
        }

        for (let j = 0; j < vertCount; j++) {
          const ratio = (j + 0.5) / vertCount;
          const y = ratio * height;
          const symIdx = Math.floor(Math.abs(ratio - 0.5) * 2 * 42);
          const v = bands[Math.min(47, (symIdx + 6) % 48)];
          const wL = Math.max(3, (v * 0.9 + getPointerBoost(0, y, now)) * maxSpike);
          const wR = Math.max(3, (v * 0.9 + getPointerBoost(width, y, now)) * maxSpike);
          const rgb = j % 2 === 0 ? pal.primaryRgb : pal.secondaryRgb;
          const a = Math.min(0.88, 0.22 + v * 0.62);

          const gL = ctx.createLinearGradient(0, y, wL, y);
          gL.addColorStop(0, `rgba(${rgb}, ${a})`);
          gL.addColorStop(1, `rgba(${rgb}, 0)`);
          ctx.strokeStyle = gL;
          ctx.beginPath();
          ctx.moveTo(2, y);
          ctx.lineTo(2 + wL, y);
          ctx.stroke();

          const gR = ctx.createLinearGradient(width, y, width - wR, y);
          gR.addColorStop(0, `rgba(${rgb}, ${a})`);
          gR.addColorStop(1, `rgba(${rgb}, 0)`);
          ctx.strokeStyle = gR;
          ctx.beginPath();
          ctx.moveTo(width - 2, y);
          ctx.lineTo(width - 2 - wR, y);
          ctx.stroke();
        }
        return;
      }

      // WAVE MODE: fluid harmonic halation ribbon along all 4 borders
      const maxAmp = Math.min(38, Math.max(16, Math.min(width, height) * 0.04)) * glowScale;
      const drawEdge = (edge: 'top' | 'bottom' | 'left' | 'right') => {
        const steps = 44;
        ctx.beginPath();
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          const symIdx = Math.floor(Math.abs(t - 0.5) * 2 * 40);
          const val = bands[Math.min(47, symIdx)];
          let x = 0;
          let y = 0;
          if (edge === 'top') {
            x = t * width;
            y = 3 + (val + getPointerBoost(x, 0, now)) * maxAmp;
          } else if (edge === 'bottom') {
            x = t * width;
            y = height - 3 - (val + getPointerBoost(x, height, now)) * maxAmp;
          } else if (edge === 'left') {
            y = t * height;
            x = 3 + (val + getPointerBoost(0, y, now)) * maxAmp;
          } else {
            y = t * height;
            x = width - 3 - (val + getPointerBoost(width, y, now)) * maxAmp;
          }
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }

        if (edge === 'top') {
          ctx.lineTo(width, 0);
          ctx.lineTo(0, 0);
        } else if (edge === 'bottom') {
          ctx.lineTo(width, height);
          ctx.lineTo(0, height);
        } else if (edge === 'left') {
          ctx.lineTo(0, height);
          ctx.lineTo(0, 0);
        } else {
          ctx.lineTo(width, height);
          ctx.lineTo(width, 0);
        }
        ctx.closePath();

        const grad =
          edge === 'top'
            ? ctx.createLinearGradient(0, 0, 0, maxAmp * 1.4)
            : edge === 'bottom'
              ? ctx.createLinearGradient(0, height, 0, height - maxAmp * 1.4)
              : edge === 'left'
                ? ctx.createLinearGradient(0, 0, maxAmp * 1.4, 0)
                : ctx.createLinearGradient(width, 0, width - maxAmp * 1.4, 0);

        grad.addColorStop(0, `rgba(${pal.primaryRgb}, ${0.42 + beatPulse * 0.36})`);
        grad.addColorStop(1, `rgba(${pal.primaryRgb}, 0)`);
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.strokeStyle = `rgba(${pal.highlightRgb}, ${0.32 + beatPulse * 0.45})`;
        ctx.lineWidth = 1.6;
        ctx.stroke();
      };

      drawEdge('top');
      drawEdge('bottom');
      drawEdge('left');
      drawEdge('right');
    };

    rafId = requestAnimationFrame(drawFrame);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerleave', onPointerLeave);
    };
  }, []);

  return <canvas ref={canvasRef} className="halation-light-canvas" aria-hidden="true" />;
}
