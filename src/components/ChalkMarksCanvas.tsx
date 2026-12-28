import { useEffect, useRef } from 'react';
import { audioEngine } from '../services/audioEngine';
import type { AlbumPalette, ChalkMarksLevel, ResolvedScene } from '../types/spotlight';

interface ChalkMarksCanvasProps {
  scene: ResolvedScene;
  palette: AlbumPalette;
  isPlaying: boolean;
  bpm: number;
  marksLevel: ChalkMarksLevel;
}

/**
 * Hand-drawn stop-motion chalk layer inspired by Halation:
 * - Cover scene: wavy cream chalk audio line beside the torn paper edge (treble top, vocals mid, bass bottom)
 * - Collage scene: expanding concentric chalk rings leaving the subject every second beat
 * - Shared: playful marker dots, hand-drawn music note & six-point star hopping subtly at 10fps
 */
export function ChalkMarksCanvas({
  scene,
  palette,
  isPlaying,
  bpm,
  marksLevel,
}: ChalkMarksCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const propsRef = useRef({ scene, palette, isPlaying, bpm, marksLevel });

  useEffect(() => {
    propsRef.current = { scene, palette, isPlaying, bpm, marksLevel };
  }, [scene, palette, isPlaying, bpm, marksLevel]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 1.5);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener('resize', resize);

    let rafId = 0;
    let lastDraw = 0;
    let stepTick = 0;

    // Deterministic chalk jitter for authentic stop-motion hand-drawn boil (10fps)
    const jitter = (seed: number, tick: number, amp: number) => {
      const n = Math.sin(seed * 12.9898 + tick * 78.233) * 43758.5453;
      return ((n - Math.floor(n)) * 2 - 1) * amp;
    };

    const drawStar = (x: number, y: number, r: number, tick: number) => {
      ctx.save();
      ctx.strokeStyle = 'rgba(243, 234, 215, 0.86)';
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      for (let i = 0; i < 3; i++) {
        const angle = (i * Math.PI) / 3 + jitter(i + 4, tick, 0.08);
        ctx.beginPath();
        ctx.moveTo(x - Math.cos(angle) * r, y - Math.sin(angle) * r);
        ctx.lineTo(x + Math.cos(angle) * r, y + Math.sin(angle) * r);
        ctx.stroke();
      }
      ctx.restore();
    };

    const drawMusicNote = (x: number, y: number, tick: number) => {
      const jx = jitter(21, tick, 1.4);
      const jy = jitter(22, tick, 1.4);
      ctx.save();
      ctx.translate(x + jx, y + jy);
      ctx.rotate(-0.14);
      ctx.fillStyle = 'rgba(243, 234, 215, 0.9)';
      ctx.strokeStyle = 'rgba(243, 234, 215, 0.9)';
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.ellipse(-4, 7, 5.5, 4.2, -0.35, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(1, 6);
      ctx.lineTo(1, -13);
      ctx.quadraticCurveTo(9, -11, 10, -4);
      ctx.stroke();
      ctx.restore();
    };

    const drawFrame = (now: number) => {
      rafId = 0;
      if (document.hidden) return;
      rafId = requestAnimationFrame(drawFrame);

      const { scene: activeScene, palette: pal, isPlaying: playing, bpm: trackBpm, marksLevel: level } =
        propsRef.current;

      // Stepped 10fps cadence for authentic analog chalk redraw feel
      if (now - lastDraw < 100) return;
      lastDraw = now;
      if (playing) stepTick++;

      ctx.clearRect(0, 0, width, height);
      if (level === 'off') return;

      const { bands, energy } = audioEngine.sampleSpectrum(playing, trackBpm, now);
      const isDesktop = width > 960;

      // 1. COVER SCENE: Living vertical chalk audio line hugging the torn-paper seam
      if (activeScene === 'cover' && isDesktop) {
        const seamBaseX = width * 0.448;
        ctx.save();
        ctx.strokeStyle = 'rgba(243, 234, 215, 0.86)';
        ctx.lineWidth = 2.6;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();

        const segs = 40;
        for (let i = 0; i <= segs; i++) {
          const t = i / segs;
          const y = t * height;
          const bandIdx = Math.min(47, Math.floor((1 - t) * 40));
          const energyVal = bands[bandIdx];
          const leanX = seamBaseX + (t - 0.5) * (height * 0.036);
          const wave =
            Math.sin(t * 14 + stepTick * 0.45) * (4 + energyVal * 16) +
            jitter(i + 1, stepTick, 1.3);
          const px = leanX - 24 + wave;
          if (i === 0) ctx.moveTo(px, y);
          else ctx.lineTo(px, y);
        }
        ctx.stroke();
        ctx.restore();
      }

      // 2. COLLAGE SCENE: Expanding concentric chalk rings pulsing on every second beat
      if (activeScene === 'collage') {
        const cx = width * 0.5;
        const cy = height * 0.5;
        const maxR = Math.hypot(width, height) * 0.56;
        const beatSec = 60 / Math.max(60, trackBpm);
        const cycleDur = beatSec * 8;
        const tSec = now / 1000;

        const ringCount = level === 'full' ? 3 : 2;
        for (let rIdx = 0; rIdx < ringCount; rIdx++) {
          const phase = ((tSec / cycleDur) + rIdx / ringCount) % 1;
          const radius = 95 + phase * maxR;
          const alpha = Math.sin(phase * Math.PI) * (rIdx % 2 === 0 ? 0.72 : 0.55);

          ctx.save();
          ctx.strokeStyle =
            rIdx % 2 === 0
              ? `rgba(243, 234, 215, ${alpha})`
              : `rgba(${pal.primaryRgb}, ${alpha * 1.1})`;
          ctx.lineWidth = rIdx % 2 === 0 ? 2.4 : 2.1;
          ctx.beginPath();
          const pts = 56;
          for (let k = 0; k <= pts; k++) {
            const ang = (k / pts) * Math.PI * 2;
            const wobble = jitter(k + rIdx * 31, stepTick, 1.6);
            const x = cx + Math.cos(ang) * (radius + wobble);
            const y = cy + Math.sin(ang) * (radius + wobble);
            if (k === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
          ctx.restore();
        }
      }

      // 3. PLAYFUL MARKER DOTS & DOODLES (Full or Light)
      const beatHop = playing && energy > 0.52 ? 5 : 0;
      const dots: Array<{ x: number; y: number; r: number; kind: 'cream' | 'album' | 'accent' }> =
        activeScene === 'words'
          ? [
              { x: 0.92, y: 0.14, r: 4.5, kind: 'cream' },
              { x: 0.96, y: 0.76, r: 6, kind: 'album' },
              { x: 0.63, y: 0.84, r: 4, kind: 'album' },
              { x: 0.89, y: 0.08, r: 3.5, kind: 'accent' },
            ]
          : [
              { x: 0.52, y: 0.14, r: 5.5, kind: 'cream' },
              { x: 0.94, y: 0.15, r: 6.5, kind: 'album' },
              { x: 0.55, y: 0.24, r: 4, kind: 'accent' },
              { x: 0.53, y: 0.84, r: 5.5, kind: 'album' },
              { x: 0.95, y: 0.83, r: 5.5, kind: 'cream' },
              { x: 0.91, y: 0.9, r: 3.8, kind: 'accent' },
            ];

      const visibleDots = level === 'light' ? dots.slice(0, 3) : dots;
      visibleDots.forEach((d, idx) => {
        const hopY = idx % 3 === stepTick % 3 ? -beatHop : 0;
        const px = d.x * width + jitter(idx * 7, stepTick, 0.9);
        const py = d.y * height + hopY + jitter(idx * 11, stepTick, 0.9);

        ctx.beginPath();
        ctx.fillStyle =
          d.kind === 'cream'
            ? 'rgba(243, 234, 215, 0.88)'
            : d.kind === 'album'
              ? `rgba(${pal.primaryRgb}, 0.92)`
              : `rgba(${pal.secondaryRgb}, 0.84)`;
        ctx.arc(px, py, d.r, 0, Math.PI * 2);
        ctx.fill();
      });

      if (level === 'full' && (activeScene === 'cover' || activeScene === 'collage')) {
        drawStar(width * 0.93, height * 0.29, 10, stepTick);
        drawMusicNote(
          activeScene === 'collage' ? width * 0.16 : width * 0.54,
          activeScene === 'collage' ? height * 0.34 : height * 0.74,
          stepTick,
        );
      }
    };

    const startLoop = () => {
      if (!document.hidden && !rafId) {
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    const onVisibility = () => {
      if (document.hidden && rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      } else {
        startLoop();
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    startLoop();

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('resize', resize);
    };
  }, []);

  return <canvas ref={canvasRef} className="cover-seam-canvas" aria-hidden="true" />;
}
