import { AutoBase } from './types';

export interface WbPreset {
  id: string;
  label: string;
  kelvin?: number;
  warmth: number;
  tint: number;
}

export const WB_PRESETS: WbPreset[] = [
  { id: 'daylight', label: 'Day', kelvin: 5500, warmth: 0, tint: 0 },
  { id: 'cloudy', label: 'Cloudy', kelvin: 6500, warmth: 20, tint: 4 },
  { id: 'shade', label: 'Shade', kelvin: 7500, warmth: 40, tint: 8 },
  { id: 'tungsten', label: 'Tungsten', kelvin: 3200, warmth: -76, tint: 4 },
  { id: 'fluorescent', label: 'Fluor', kelvin: 4200, warmth: -43, tint: 22 },
];

export function warmthToKelvin(warmth: number): number {
  const w = Math.max(-100, Math.min(100, warmth));
  return Math.round(5500 + (w < 0 ? w * 30 : w * 50));
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/**
 * Exact closed-form inverse of shaderPipeline.applyWhiteBalance(lin, warmth, tint).
 * Given a linear RGB sample that should become neutral gray, solves for warmth & tint (-100..+100).
 */
export function solveWhiteBalanceFromLinear(
  rIn: number,
  gIn: number,
  bIn: number,
): { warmth: number; tint: number } {
  const r = Math.max(1e-4, rIn);
  const g = Math.max(1e-4, gIn);
  const b = Math.max(1e-4, bIn);

  const w = Math.log2(b / r) / 1.3;
  const warmth = Math.max(-100, Math.min(100, Math.round((w / 0.5) * 100)));

  const rbGeo = Math.sqrt(r * b);
  const t = (Math.log2(g / rbGeo) - 0.04 * Math.abs(w)) / 0.74;
  const tint = Math.max(-100, Math.min(100, Math.round((t / 0.28) * 100)));

  return { warmth, tint };
}

/**
 * Samples a 5x5 patch centered at normalized UV (u, v) on previewCanvas in linear light
 * and solves the exact temperature + tint to neutralize that spot.
 */
export function sampleWhiteBalanceAtUv(
  canvas: HTMLCanvasElement,
  u: number,
  v: number,
  autoBase: AutoBase,
  autoBaseEnabled: boolean,
): { warmth: number; tint: number } | null {
  const w = canvas.width;
  const h = canvas.height;
  if (w === 0 || h === 0) return null;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  const cx = Math.max(0, Math.min(w - 1, Math.round(u * (w - 1))));
  const cy = Math.max(0, Math.min(h - 1, Math.round(v * (h - 1))));
  const x0 = Math.max(0, cx - 2);
  const y0 = Math.max(0, cy - 2);
  const sw = Math.min(w - x0, cx + 3 - x0);
  const sh = Math.min(h - y0, cy + 3 - y0);

  const data = ctx.getImageData(x0, y0, sw, sh).data;
  let sr = 0;
  let sg = 0;
  let sb = 0;
  const count = sw * sh;
  for (let i = 0; i < data.length; i += 4) {
    sr += srgbToLinear(data[i] / 255);
    sg += srgbToLinear(data[i + 1] / 255);
    sb += srgbToLinear(data[i + 2] / 255);
  }
  const gR = autoBaseEnabled ? autoBase.wbGain[0] : 1;
  const gG = autoBaseEnabled ? autoBase.wbGain[1] : 1;
  const gB = autoBaseEnabled ? autoBase.wbGain[2] : 1;

  return solveWhiteBalanceFromLinear((sr / count) * gR, (sg / count) * gG, (sb / count) * gB);
}

/**
 * Estimates Auto White Balance (warmth + tint) via low-chroma neutral-patch weighting in linear light.
 */
export function estimateAutoWhiteBalance(
  canvas: HTMLCanvasElement,
  autoBase: AutoBase,
  autoBaseEnabled: boolean,
): { warmth: number; tint: number } {
  const sampleEdge = 160;
  const scale = Math.min(1, sampleEdge / Math.max(canvas.width, canvas.height));
  const w = Math.max(8, Math.round(canvas.width * scale));
  const h = Math.max(8, Math.round(canvas.height * scale));
  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  const ctx = tmp.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { warmth: 0, tint: 0 };

  ctx.drawImage(canvas, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  tmp.width = 0;
  tmp.height = 0;

  const gR = autoBaseEnabled ? autoBase.wbGain[0] : 1;
  const gG = autoBaseEnabled ? autoBase.wbGain[1] : 1;
  const gB = autoBaseEnabled ? autoBase.wbGain[2] : 1;

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let wSum = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = srgbToLinear(data[i] / 255) * gR;
    const g = srgbToLinear(data[i + 1] / 255) * gG;
    const b = srgbToLinear(data[i + 2] / 255) * gB;
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (luma > 0.04 && luma < 0.9) {
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const chroma = maxC > 0 ? (maxC - minC) / maxC : 0;
      const weight = 1 / (1 + chroma * 6);
      sumR += r * weight;
      sumG += g * weight;
      sumB += b * weight;
      wSum += weight;
    }
  }
  if (wSum < 10) return { warmth: 0, tint: 0 };
  const solved = solveWhiteBalanceFromLinear(sumR / wSum, sumG / wSum, sumB / wSum);
  return {
    warmth: Math.max(-85, Math.min(85, solved.warmth)),
    tint: Math.max(-65, Math.min(65, solved.tint)),
  };
}
