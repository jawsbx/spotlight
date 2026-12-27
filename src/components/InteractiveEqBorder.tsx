import { useEffect, useRef } from 'react';
import { audioEngine } from '../services/audioEngine';
import type { AlbumPalette, EqBorderStyle } from '../types/spotlight';

interface InteractiveEqBorderProps {
  palette: AlbumPalette;
  isPlaying: boolean;
  bpm: number;
  styleMode: EqBorderStyle;
  intensity: number;
}

export function InteractiveEqBorder({
  palette,
  isPlaying,
  bpm,
  styleMode,
  intensity,
}: InteractiveEqBorderProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pointerRef = useRef<{ x: number; y: number; active: boolean; lastMove: number }>({
    x: -999,
    y: -999,
    active: false,
    lastMove: 0,
  });

  // Keep latest reactive props in refs so the rAF loop never restarts
  const propsRef = useRef({ palette, isPlaying, bpm, styleMode, intensity });
  useEffect(() => {
    propsRef.current = { palette, isPlaying, bpm, styleMode, intensity };
  }, [palette, isPlaying, bpm, styleMode, intensity]);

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

    let rafId = 0;

    const getPointerBoost = (px: number, py: number, now: number): number => {
      const p = pointerRef.current;
      if (!p.active || now - p.lastMove > 2600) return 0;
      const dx = px - p.x;
      const dy = py - p.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 220) return 0;
      const falloff = 1 - dist / 220;
      return falloff * falloff * 0.65;
    };

    const drawFrame = (now: number) => {
      rafId = requestAnimationFrame(drawFrame);

      const { palette: pal, isPlaying: playing, bpm: trackBpm, styleMode: mode, intensity: scale } =
        propsRef.current;

      ctx.clearRect(0, 0, width, height);

      const { bands, energy } = audioEngine.sampleSpectrum(playing, trackBpm, now);
      const maxSpike = Math.min(46, Math.max(18, Math.min(width, height) * 0.045)) * scale;

      // Subtle glowing inner frame line reactive to bass energy
      const frameAlpha = playing ? 0.16 + energy * 0.3 : 0.09;
      const borderGrad = ctx.createLinearGradient(0, 0, width, height);
      borderGrad.addColorStop(0, `rgba(${pal.primaryRgb}, ${frameAlpha})`);
      borderGrad.addColorStop(0.5, `rgba(${pal.highlightRgb}, ${frameAlpha * 1.15})`);
      borderGrad.addColorStop(1, `rgba(${pal.secondaryRgb}, ${frameAlpha})`);

      ctx.save();
      ctx.strokeStyle = borderGrad;
      ctx.lineWidth = mode === 'minimal' ? 2 + energy * 2.5 : 1.5;
      ctx.strokeRect(1, 1, width - 2, height - 2);
      ctx.restore();

      if (mode === 'minimal') {
        // Gentle corner aura glow only
        const glowRadius = 110 + energy * 90 * scale;
        const corners: Array<[number, number, string]> = [
          [0, 0, pal.primaryRgb],
          [width, 0, pal.highlightRgb],
          [0, height, pal.secondaryRgb],
          [width, height, pal.primaryRgb],
        ];
        for (const [cx, cy, rgb] of corners) {
          const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, glowRadius);
          g.addColorStop(0, `rgba(${rgb}, ${0.28 * energy + 0.06})`);
          g.addColorStop(1, `rgba(${rgb}, 0)`);
          ctx.fillStyle = g;
          ctx.fillRect(cx - glowRadius, cy - glowRadius, glowRadius * 2, glowRadius * 2);
        }
        return;
      }

      if (mode === 'spikes') {
        const horizCount = Math.max(28, Math.min(72, Math.floor(width / 22)));
        const vertCount = Math.max(18, Math.min(48, Math.floor(height / 24)));
        const barWidth = 3.2;

        ctx.lineCap = 'round';

        // Top & Bottom Edge EQ Spikes
        for (let i = 0; i < horizCount; i++) {
          const ratio = (i + 0.5) / horizCount;
          const x = ratio * width;
          // Mirror spectrum from center outward for balanced symmetry
          const symIdx = Math.floor(Math.abs(ratio - 0.5) * 2 * 42);
          const bandVal = bands[Math.min(47, symIdx)];

          const topBoost = getPointerBoost(x, 0, now);
          const botBoost = getPointerBoost(x, height, now);

          const hTop = Math.max(3, (bandVal + topBoost) * maxSpike);
          const hBot = Math.max(3, (bandVal * 1.06 + botBoost) * maxSpike);

          const rgb = i % 3 === 0 ? pal.highlightRgb : i % 2 === 0 ? pal.primaryRgb : pal.secondaryRgb;
          const alpha = Math.min(0.92, 0.25 + bandVal * 0.68 + Math.max(topBoost, botBoost) * 0.4);

          // Top spike downward
          const gTop = ctx.createLinearGradient(x, 0, x, hTop);
          gTop.addColorStop(0, `rgba(${rgb}, ${alpha})`);
          gTop.addColorStop(1, `rgba(${pal.highlightRgb}, 0.04)`);
          ctx.strokeStyle = gTop;
          ctx.lineWidth = barWidth;
          ctx.beginPath();
          ctx.moveTo(x, 2);
          ctx.lineTo(x, 2 + hTop);
          ctx.stroke();

          // Bottom spike upward
          const gBot = ctx.createLinearGradient(x, height, x, height - hBot);
          gBot.addColorStop(0, `rgba(${rgb}, ${alpha})`);
          gBot.addColorStop(1, `rgba(${pal.highlightRgb}, 0.04)`);
          ctx.strokeStyle = gBot;
          ctx.beginPath();
          ctx.moveTo(x, height - 2);
          ctx.lineTo(x, height - 2 - hBot);
          ctx.stroke();
        }

        // Left & Right Edge EQ Spikes
        for (let j = 0; j < vertCount; j++) {
          const ratio = (j + 0.5) / vertCount;
          const y = ratio * height;
          const symIdx = Math.floor(Math.abs(ratio - 0.5) * 2 * 42);
          const bandVal = bands[Math.min(47, (symIdx + 6) % 48)];

          const leftBoost = getPointerBoost(0, y, now);
          const rightBoost = getPointerBoost(width, y, now);

          const wLeft = Math.max(3, (bandVal * 0.92 + leftBoost) * maxSpike);
          const wRight = Math.max(3, (bandVal * 0.92 + rightBoost) * maxSpike);

          const rgb = j % 2 === 0 ? pal.secondaryRgb : pal.primaryRgb;
          const alpha = Math.min(0.88, 0.22 + bandVal * 0.62);

          // Left spike rightward
          const gLeft = ctx.createLinearGradient(0, y, wLeft, y);
          gLeft.addColorStop(0, `rgba(${rgb}, ${alpha})`);
          gLeft.addColorStop(1, `rgba(${pal.highlightRgb}, 0.03)`);
          ctx.strokeStyle = gLeft;
          ctx.lineWidth = barWidth;
          ctx.beginPath();
          ctx.moveTo(2, y);
          ctx.lineTo(2 + wLeft, y);
          ctx.stroke();

          // Right spike leftward
          const gRight = ctx.createLinearGradient(width, y, width - wRight, y);
          gRight.addColorStop(0, `rgba(${rgb}, ${alpha})`);
          gRight.addColorStop(1, `rgba(${pal.highlightRgb}, 0.03)`);
          ctx.strokeStyle = gRight;
          ctx.beginPath();
          ctx.moveTo(width - 2, y);
          ctx.lineTo(width - 2 - wRight, y);
          ctx.stroke();
        }
        return;
      }

      if (mode === 'wave') {
        const drawEdgeWave = (edge: 'top' | 'bottom' | 'left' | 'right') => {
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
              const amp = (val + getPointerBoost(x, 0, now)) * maxSpike * 0.95;
              y = 3 + amp;
            } else if (edge === 'bottom') {
              x = t * width;
              const amp = (val + getPointerBoost(x, height, now)) * maxSpike * 1.05;
              y = height - 3 - amp;
            } else if (edge === 'left') {
              y = t * height;
              const amp = (val + getPointerBoost(0, y, now)) * maxSpike * 0.85;
              x = 3 + amp;
            } else {
              y = t * height;
              const amp = (val + getPointerBoost(width, y, now)) * maxSpike * 0.85;
              x = width - 3 - amp;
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
              ? ctx.createLinearGradient(0, 0, 0, maxSpike * 1.4)
              : edge === 'bottom'
                ? ctx.createLinearGradient(0, height, 0, height - maxSpike * 1.4)
                : edge === 'left'
                  ? ctx.createLinearGradient(0, 0, maxSpike * 1.4, 0)
                  : ctx.createLinearGradient(width, 0, width - maxSpike * 1.4, 0);

          grad.addColorStop(0, `rgba(${pal.primaryRgb}, ${0.38 + energy * 0.34})`);
          grad.addColorStop(0.6, `rgba(${pal.secondaryRgb}, ${0.14 + energy * 0.16})`);
          grad.addColorStop(1, `rgba(${pal.highlightRgb}, 0)`);

          ctx.fillStyle = grad;
          ctx.fill();
          ctx.strokeStyle = `rgba(${pal.highlightRgb}, ${0.26 + energy * 0.42})`;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        };

        drawEdgeWave('top');
        drawEdgeWave('bottom');
        drawEdgeWave('left');
        drawEdgeWave('right');
        return;
      }

      // PRISM MODE: glowing perimeter audio arcs + fine precision studio ticks
      const glowThickness = 6 + energy * 18 * scale;
      const edges: Array<[number, number, number, number, string]> = [
        [0, 0, width, glowThickness, pal.primaryRgb],
        [0, height - glowThickness, width, glowThickness, pal.secondaryRgb],
        [0, 0, glowThickness, height, pal.highlightRgb],
        [width - glowThickness, 0, glowThickness, height, pal.primaryRgb],
      ];

      edges.forEach(([x, y, w, h, rgb], idx) => {
        const g =
          idx === 0
            ? ctx.createLinearGradient(0, 0, 0, glowThickness)
            : idx === 1
              ? ctx.createLinearGradient(0, height, 0, height - glowThickness)
              : idx === 2
                ? ctx.createLinearGradient(0, 0, glowThickness, 0)
                : ctx.createLinearGradient(width, 0, width - glowThickness, 0);
        g.addColorStop(0, `rgba(${rgb}, ${0.42 + energy * 0.4})`);
        g.addColorStop(1, `rgba(${rgb}, 0)`);
        ctx.fillStyle = g;
        ctx.fillRect(x, y, w, h);
      });

      // Corner prism spikes
      const rays = 14;
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      for (let i = 0; i < rays; i++) {
        const angle = (i / (rays - 1)) * (Math.PI / 2);
        const amp = (bands[i * 3] ?? 0.2) * maxSpike * 1.45;
        ctx.strokeStyle = `rgba(${i % 2 === 0 ? pal.highlightRgb : pal.primaryRgb}, ${0.3 + (bands[i * 3] ?? 0.2) * 0.6})`;

        // Top-left & Bottom-right corner bursts
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(angle) * amp, Math.sin(angle) * amp);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(width, height);
        ctx.lineTo(width - Math.cos(angle) * amp, height - Math.sin(angle) * amp);
        ctx.stroke();
      }
    };

    rafId = requestAnimationFrame(drawFrame);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerleave', onPointerLeave);
    };
  }, []);

  return <canvas ref={canvasRef} className="eq-border-canvas" aria-hidden="true" />;
}
