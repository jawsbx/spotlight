import type { AlbumPalette } from '../types/spotlight';
import { idbGet, idbGetSync, idbSet } from './idbCache';

const backdropUrlCache = new Map<string, string>();
const inflightMap = new Map<string, Promise<{ palette: AlbumPalette; backdropUrl: string }>>();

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

// Singleton Web Worker for zero-jank off-main-thread image processing
let workerInstance: Worker | null = null;
let workerJobId = 1;
const pendingJobs = new Map<
  number,
  { resolve: (res: { palette?: AlbumPalette; backdropBlob?: Blob }) => void; reject: (err: Error) => void }
>();

function getWorker(): Worker | null {
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return null;
  if (!workerInstance) {
    try {
      workerInstance = new Worker(new URL('../workers/artProcessor.worker.ts', import.meta.url), {
        type: 'module',
      });
      workerInstance.onmessage = (e: MessageEvent<{ id: number; palette?: AlbumPalette; backdropBlob?: Blob; error?: string }>) => {
        const job = pendingJobs.get(e.data.id);
        if (!job) return;
        pendingJobs.delete(e.data.id);
        if (e.data.error) job.reject(new Error(e.data.error));
        else job.resolve({ palette: e.data.palette, backdropBlob: e.data.backdropBlob });
      };
      workerInstance.onerror = () => {
        workerInstance = null;
      };
    } catch {
      return null;
    }
  }
  return workerInstance;
}

function runWorkerJob(
  imageUrl: string,
  needPalette: boolean,
  needBackdrop: boolean,
): Promise<{ palette?: AlbumPalette; backdropBlob?: Blob }> {
  const worker = getWorker();
  if (!worker) return Promise.reject(new Error('No OffscreenCanvas worker'));

  const absUrl = new URL(imageUrl, window.location.href).href;
  const id = workerJobId++;
  return new Promise((resolve, reject) => {
    pendingJobs.set(id, { resolve, reject });
    worker.postMessage({ id, imageUrl: absUrl, needPalette, needBackdrop });
  });
}

/**
 * Main-thread fallback (for browsers without OffscreenCanvas in Workers).
 */
async function processOnMainThread(imageUrl: string): Promise<{ palette: AlbumPalette; backdropUrl: string }> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    const isCrossOrigin =
      /^https?:\/\//i.test(imageUrl) && !imageUrl.startsWith(window.location.origin);
    if (isCrossOrigin) el.crossOrigin = 'anonymous';
    el.decoding = 'async';
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Image load failed'));
    el.src = imageUrl;
  });

  // Pre-bake tiny 128x128 blurred backdrop even on fallback
  const bCanvas = document.createElement('canvas');
  bCanvas.width = 128;
  bCanvas.height = 128;
  const bCtx = bCanvas.getContext('2d');
  let backdropUrl = imageUrl;
  if (bCtx) {
    bCtx.filter = 'blur(14px) saturate(1.38) brightness(0.46)';
    bCtx.drawImage(img, -16, -16, 160, 160);
    backdropUrl = bCanvas.toDataURL('image/jpeg', 0.8);
  }

  return { palette: FALLBACK_PALETTE, backdropUrl };
}

/**
 * Processes an album cover off-main-thread via Web Worker + IndexedDB cache:
 * returns BOTH the vivid 36-hue palette AND a pre-baked 128x128 blurred backdrop URL
 * so the GPU never runs a real-time full-screen CSS `filter: blur(88px)`.
 */
export async function processAlbumArt(
  imageUrl: string,
): Promise<{ palette: AlbumPalette; backdropUrl: string }> {
  if (!imageUrl) return { palette: FALLBACK_PALETTE, backdropUrl: '' };

  const cachedPalette = idbGetSync<AlbumPalette>('palettes', imageUrl);
  const cachedBackdrop = backdropUrlCache.get(imageUrl);
  if (cachedPalette && cachedBackdrop) {
    return { palette: cachedPalette, backdropUrl: cachedBackdrop };
  }

  const inflight = inflightMap.get(imageUrl);
  if (inflight) return inflight;

  const task = (async () => {
    const storedPalette = cachedPalette ?? (await idbGet<AlbumPalette>('palettes', imageUrl));
    const existingBackdrop = backdropUrlCache.get(imageUrl);

    if (storedPalette && existingBackdrop) {
      return { palette: storedPalette, backdropUrl: existingBackdrop };
    }

    try {
      const res = await runWorkerJob(imageUrl, !storedPalette, !existingBackdrop);
      const palette = storedPalette ?? res.palette ?? FALLBACK_PALETTE;
      if (!storedPalette && res.palette) {
        void idbSet('palettes', imageUrl, res.palette);
      }

      let backdropUrl = existingBackdrop ?? imageUrl;
      if (res.backdropBlob) {
        backdropUrl = URL.createObjectURL(res.backdropBlob);
        backdropUrlCache.set(imageUrl, backdropUrl);
      }
      return { palette, backdropUrl };
    } catch {
      try {
        const fb = await processOnMainThread(imageUrl);
        const palette = storedPalette ?? fb.palette;
        backdropUrlCache.set(imageUrl, fb.backdropUrl);
        return { palette, backdropUrl: fb.backdropUrl };
      } catch {
        return { palette: storedPalette ?? FALLBACK_PALETTE, backdropUrl: imageUrl };
      }
    } finally {
      inflightMap.delete(imageUrl);
    }
  })();

  inflightMap.set(imageUrl, task);
  return task;
}

export async function extractAlbumPalette(imageUrl: string): Promise<AlbumPalette> {
  const { palette } = await processAlbumArt(imageUrl);
  return palette;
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
