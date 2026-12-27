import type { AlbumPalette } from '../types/spotlight';

const paletteCache = new Map<string, AlbumPalette>();

const FALLBACK_PALETTE: AlbumPalette = {
  primary: '#e87a3d',
  primaryRgb: '232, 122, 61',
  secondary: '#f2b45a',
  secondaryRgb: '242, 180, 90',
  highlight: '#ffd996',
  highlightRgb: '255, 217, 150',
  deep: '#1b100b',
  deepRgb: '27, 16, 11',
  textOnAccent: '#130c08',
  swatches: ['#e87a3d', '#f2b45a', '#ffd996', '#5e2c16'],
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
  const hn = ((h % 360) + 360) % 360 / 360;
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

function clampVibrant(rgb: Rgb, minSat = 0.54, minLight = 0.44, maxLight = 0.64): Rgb {
  const [h, s, l] = rgbToHsl(rgb.r, rgb.g, rgb.b);
  return hslToRgb(h, Math.max(minSat, Math.min(0.92, s * 1.18)), Math.max(minLight, Math.min(maxLight, l)));
}

/**
 * Extracts a vibrant, harmonious 4-tone palette from an album cover image
 * using quantized hue-vibrancy clustering on a tiny offscreen canvas (<3ms).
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

    const size = 48;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return FALLBACK_PALETTE;

    ctx.drawImage(img, 0, 0, size, size);
    const { data } = ctx.getImageData(0, 0, size, size);

    // 18 hue buckets (20 deg each) weighted by saturation & mid-luminance
    const buckets: Array<{ r: number; g: number; b: number; weight: number; count: number }> = Array.from(
      { length: 18 },
      () => ({ r: 0, g: 0, b: 0, weight: 0, count: 0 }),
    );

    let avgR = 0;
    let avgG = 0;
    let avgB = 0;
    let totalPixels = 0;

    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a < 180) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];

      avgR += r;
      avgG += g;
      avgB += b;
      totalPixels++;

      const [h, s, l] = rgbToHsl(r, g, b);
      // Skip near-black, near-white, or washed gray pixels
      if (l < 0.08 || l > 0.93 || s < 0.14) continue;

      const idx = Math.min(17, Math.floor(h / 20));
      const lightnessFactor = 1 - Math.abs(l - 0.52) * 1.4;
      const weight = (s * 1.65 + 0.15) * Math.max(0.15, lightnessFactor);

      buckets[idx].r += r * weight;
      buckets[idx].g += g * weight;
      buckets[idx].b += b * weight;
      buckets[idx].weight += weight;
      buckets[idx].count++;
    }

    const ranked = buckets
      .map((b, idx) => ({
        idx,
        weight: b.weight,
        rgb:
          b.weight > 0
            ? { r: b.r / b.weight, g: b.g / b.weight, b: b.b / b.weight }
            : null,
      }))
      .filter((b): b is { idx: number; weight: number; rgb: Rgb } => b.rgb !== null && b.weight > 0.5)
      .sort((a, b) => b.weight - a.weight);

    const avgRgb: Rgb =
      totalPixels > 0
        ? { r: avgR / totalPixels, g: avgG / totalPixels, b: avgB / totalPixels }
        : { r: 220, g: 130, b: 80 };

    const primaryRaw = ranked[0]?.rgb ?? avgRgb;
    const primary = clampVibrant(primaryRaw, 0.58, 0.48, 0.62);

    // Pick a secondary color at least 2 hue buckets away for visual richness
    const secondaryBucket = ranked.find(
      (b) => Math.min(Math.abs(b.idx - ranked[0].idx), 18 - Math.abs(b.idx - ranked[0].idx)) >= 2,
    );

    const [pH, pS] = rgbToHsl(primary.r, primary.g, primary.b);
    const secondary = secondaryBucket
      ? clampVibrant(secondaryBucket.rgb, 0.52, 0.52, 0.68)
      : hslToRgb((pH + 34) % 360, Math.min(0.85, pS * 0.95), 0.62);

    const highlight = hslToRgb((pH + 14) % 360, Math.min(0.88, pS * 0.92), 0.78);
    const deep = hslToRgb(pH, Math.min(0.55, pS * 0.72), 0.1);
    const midTint = hslToRgb((pH + 350) % 360, Math.min(0.65, pS), 0.3);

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
      textOnAccent: lum > 0.36 ? '#120d0a' : '#fffcf8',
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
    metaTheme.setAttribute('content', palette.deep);
  }
}

export { FALLBACK_PALETTE };
