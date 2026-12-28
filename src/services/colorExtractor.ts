import type { AlbumPalette } from '../types/spotlight';

const paletteCache = new Map<string, AlbumPalette>();

const FALLBACK_PALETTE: AlbumPalette = {
  primary: '#e0632b',
  primaryRgb: '224, 99, 43',
  secondary: '#f0b14d',
  secondaryRgb: '240, 177, 77',
  highlight: '#ffd89c',
  highlightRgb: '255, 216, 156',
  deep: '#190e09',
  deepRgb: '25, 14, 9',
  textOnAccent: '#120d0a',
  swatches: ['#e0632b', '#f0b14d', '#ffd89c', '#5e2912'],
};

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

/**
 * Halation-inspired vivid album color picker:
 * - Shrinks cover to 64x64 offscreen canvas (<3ms)
 * - Sorts vivid pixels into 36 hue buckets (10° each)
 * - Scores each hue by vividness first and area second, blending neighbors at 70%
 * - Normalizes lightness into 0.54–0.72 so it glows radiantly on pure black without turning pastel
 */
export async function extractAlbumPalette(imageUrl: string): Promise<AlbumPalette> {
  if (!imageUrl) return FALLBACK_PALETTE;
  const cached = paletteCache.get(imageUrl);
  if (cached) return cached;

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      const isCrossOrigin =
        /^https?:\/\//i.test(imageUrl) && !imageUrl.startsWith(window.location.origin);
      if (isCrossOrigin) {
        el.crossOrigin = 'anonymous';
      }
      el.decoding = 'async';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image load failed'));
      el.src = imageUrl;
    });

    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return FALLBACK_PALETTE;

    ctx.drawImage(img, 0, 0, size, size);
    const { data } = ctx.getImageData(0, 0, size, size);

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

      // Ignore nearly grey, nearly black, or nearly white pixels
      if (s < 0.18 || l < 0.08 || l > 0.92) continue;
      vividCount++;

      const idx = Math.min(bucketCount - 1, Math.floor(h / 10));
      const lightnessBonus = 1 - Math.abs(l - 0.5) * 1.1;
      const weight = Math.pow(s, 1.8) * Math.max(0.25, lightnessBonus);
      buckets[idx].pixels.push({ r, g, b, sat: s });
      buckets[idx].score += weight;
    }

    // Score each hue counting immediate neighbors at 70%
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
        const circular = Math.min(diff, bucketCount - diff);
        return circular >= 4;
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

    const lum = getLuminance(highlight);
    const palette: AlbumPalette = {
      primary: toHex(primary),
      primaryRgb: toRgbStr(primary),
      secondary: toHex(secondary),
      secondaryRgb: toRgbStr(secondary),
      highlight: toHex(highlight),
      highlightRgb: toRgbStr(highlight),
      deep: toHex(deep),
      deepRgb: toRgbStr(deep),
      textOnAccent: lum > 0.36 ? '#120d0a' : '#ffffff',
      swatches: [toHex(primary), toHex(secondary), toHex(highlight), toHex(midTint)],
    };

    paletteCache.set(imageUrl, palette);
    return palette;
  } catch {
    return FALLBACK_PALETTE;
  }
}

export function applyPaletteToDocument(palette: AlbumPalette): void {
  const root = document.documentElement;
  root.style.setProperty('--sp-primary', palette.primary);
  root.style.setProperty('--sp-primary-rgb', palette.primaryRgb);
  root.style.setProperty('--sp-secondary', palette.secondary);
  root.style.setProperty('--sp-secondary-rgb', palette.secondaryRgb);
  root.style.setProperty('--sp-highlight', palette.highlight);
  root.style.setProperty('--sp-highlight-rgb', palette.highlightRgb);
  root.style.setProperty('--sp-deep', palette.deep);
  root.style.setProperty('--sp-deep-rgb', palette.deepRgb);
  root.style.setProperty('--sp-text-on-accent', palette.textOnAccent);

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', '#000000');
  }
}

export { FALLBACK_PALETTE };
