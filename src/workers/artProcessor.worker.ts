/// <reference lib="webworker" />

import type { AlbumPalette } from '../types/spotlight';

interface WorkerRequest {
  id: number;
  imageUrl: string;
  needPalette: boolean;
  needBackdrop: boolean;
}

interface WorkerResponse {
  id: number;
  palette?: AlbumPalette;
  backdropBlob?: Blob;
  error?: string;
}

interface Rgb {
  r: number;
  g: number;
  b: number;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      default:
        h = (rn - gn) / d + 4;
        break;
    }
    h /= 6;
  }
  return [h * 360, s, l];
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  const hn = (((h % 360) + 360) % 360) / 360;
  if (s === 0) {
    const v = Math.round(l * 255);
    return { r: v, g: v, b: v };
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return {
    r: Math.round(hue2rgb(p, q, hn + 1 / 3) * 255),
    g: Math.round(hue2rgb(p, q, hn) * 255),
    b: Math.round(hue2rgb(p, q, hn - 1 / 3) * 255),
  };
}

function toHex({ r, g, b }: Rgb): string {
  return (
    '#' +
    [r, g, b]
      .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
      .join('')
  );
}

function toRgbStr({ r, g, b }: Rgb): string {
  return `${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}`;
}

function getLuminance({ r, g, b }: Rgb): number {
  const [rs, gs, bs] = [r, g, b].map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs;
}

function extractPaletteFromPixels(data: Uint8ClampedArray): AlbumPalette {
  const bucketCount = 36;
  const buckets: Array<{ pixels: Array<{ r: number; g: number; b: number; sat: number }>; score: number }> =
    Array.from({ length: bucketCount }, () => ({ pixels: [], score: 0 }));

  let vividCount = 0;
  let totalCount = 0;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 180) continue;
    totalCount++;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const [h, s, l] = rgbToHsl(r, g, b);
    if (s < 0.18 || l < 0.08 || l > 0.92) continue;
    vividCount++;

    const idx = Math.min(bucketCount - 1, Math.floor(h / 10));
    const lightnessBonus = 1 - Math.abs(l - 0.5) * 1.1;
    const weight = Math.pow(s, 1.8) * Math.max(0.25, lightnessBonus);
    buckets[idx].pixels.push({ r, g, b, sat: s });
    buckets[idx].score += weight;
  }

  const smoothedScores = buckets.map((_, idx) => {
    const prev = (idx - 1 + bucketCount) % bucketCount;
    const next = (idx + 1) % bucketCount;
    return buckets[idx].score + 0.7 * (buckets[prev].score + buckets[next].score);
  });

  const rankedIndices = smoothedScores
    .map((score, idx) => ({ idx, score }))
    .filter((entry) => buckets[entry.idx].pixels.length > 0 && entry.score > 0.3)
    .sort((a, b) => b.score - a.score);

  const averageTopThird = (idx: number): Rgb => {
    const sorted = [...buckets[idx].pixels].sort((a, b) => b.sat - a.sat);
    const take = Math.max(1, Math.ceil(sorted.length / 3));
    let r = 0;
    let g = 0;
    let b = 0;
    for (let i = 0; i < take; i++) {
      r += sorted[i].r;
      g += sorted[i].g;
      b += sorted[i].b;
    }
    return { r: r / take, g: g / take, b: b / take };
  };

  const liftForBlack = (rgb: Rgb, minL = 0.52, maxL = 0.68): Rgb => {
    const [h, s, l] = rgbToHsl(rgb.r, rgb.g, rgb.b);
    const boostedS = Math.max(0.62, Math.min(0.95, s * 1.18));
    const clampedL = Math.max(minL, Math.min(maxL, l < 0.45 ? l + 0.18 : l));
    return hslToRgb(h, boostedS, clampedL);
  };

  let primary: Rgb;
  let secondary: Rgb;

  if (rankedIndices.length === 0 || (totalCount > 0 && vividCount / totalCount < 0.004)) {
    primary = { r: 235, g: 224, b: 205 };
    secondary = { r: 196, g: 184, b: 168 };
  } else {
    const winIdx = rankedIndices[0].idx;
    primary = liftForBlack(averageTopThird(winIdx), 0.52, 0.64);
    const secondEntry = rankedIndices.find((entry) => {
      const diff = Math.abs(entry.idx - winIdx);
      return Math.min(diff, bucketCount - diff) >= 4;
    });
    const [pH, pS] = rgbToHsl(primary.r, primary.g, primary.b);
    secondary = secondEntry
      ? liftForBlack(averageTopThird(secondEntry.idx), 0.54, 0.7)
      : hslToRgb((pH + 38) % 360, Math.min(0.88, pS * 0.92), 0.64);
  }

  const [pH, pS] = rgbToHsl(primary.r, primary.g, primary.b);
  const highlight = hslToRgb((pH + 8) % 360, Math.min(0.9, pS * 0.92), 0.78);
  const deep = hslToRgb(pH, Math.min(0.58, pS * 0.68), 0.09);
  const midTint = hslToRgb(pH, Math.min(0.7, pS), 0.32);

  return {
    primary: toHex(primary),
    primaryRgb: toRgbStr(primary),
    secondary: toHex(secondary),
    secondaryRgb: toRgbStr(secondary),
    highlight: toHex(highlight),
    highlightRgb: toRgbStr(highlight),
    deep: toHex(deep),
    deepRgb: toRgbStr(deep),
    textOnAccent: getLuminance(highlight) > 0.36 ? '#120d0a' : '#ffffff',
    swatches: [toHex(primary), toHex(secondary), toHex(highlight), toHex(midTint)],
  };
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const { id, imageUrl, needPalette, needBackdrop } = event.data;
  try {
    const res = await fetch(imageUrl, { mode: 'cors' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    const bitmap = await createImageBitmap(blob);

    let palette: AlbumPalette | undefined;
    let backdropBlob: Blob | undefined;

    if (needPalette) {
      const pCanvas = new OffscreenCanvas(64, 64);
      const pCtx = pCanvas.getContext('2d');
      if (pCtx) {
        pCtx.drawImage(bitmap, 0, 0, 64, 64);
        const imgData = pCtx.getImageData(0, 0, 64, 64);
        palette = extractPaletteFromPixels(imgData.data);
      }
    }

    if (needBackdrop) {
      // Pre-bake a smooth 128x128 blurred cinema wash ONCE off main thread!
      // Stretching this tiny pre-blurred bitmap across the viewport costs ~0ms/frame on GPU.
      const bCanvas = new OffscreenCanvas(128, 128);
      const bCtx = bCanvas.getContext('2d');
      if (bCtx) {
        bCtx.filter = 'blur(14px) saturate(1.38) brightness(0.46)';
        bCtx.drawImage(bitmap, -16, -16, 160, 160);
        backdropBlob = await bCanvas.convertToBlob({ type: 'image/jpeg', quality: 0.82 });
      }
    }

    bitmap.close();
    const reply: WorkerResponse = { id, palette, backdropBlob };
    self.postMessage(reply);
  } catch (err) {
    const reply: WorkerResponse = {
      id,
      error: err instanceof Error ? err.message : 'Worker processing failed',
    };
    self.postMessage(reply);
  }
};
