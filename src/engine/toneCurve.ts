import { CurvePoint, ToneCurveData } from './types';

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

/**
 * Evaluates a monotone cubic Hermite spline (Fritsch-Carlson) for smooth,
 * overshoot-free tone curves matching Lightroom's behavior.
 */
export function buildCurveLut256(rawPoints: CurvePoint[]): Uint8Array {
  const lut = new Uint8Array(256);
  const pts = [...(rawPoints || [])]
    .map(([x, y]): CurvePoint => [clamp01(x), clamp01(y)])
    .sort((a, b) => a[0] - b[0]);

  // Deduplicate very close X coordinates
  const clean: CurvePoint[] = [];
  for (const p of pts) {
    if (clean.length === 0 || p[0] - clean[clean.length - 1][0] > 0.008) {
      clean.push(p);
    } else {
      clean[clean.length - 1] = p;
    }
  }

  if (clean.length === 0) {
    for (let i = 0; i < 256; i++) lut[i] = i;
    return lut;
  }

  if (clean.length === 1) {
    const val = Math.round(clean[0][1] * 255);
    lut.fill(val);
    return lut;
  }

  const n = clean.length;
  const xs = clean.map((p) => p[0]);
  const ys = clean.map((p) => p[1]);

  // Secant slopes
  const d: number[] = new Array(n - 1);
  for (let i = 0; i < n - 1; i++) {
    const dx = Math.max(1e-5, xs[i + 1] - xs[i]);
    d[i] = (ys[i + 1] - ys[i]) / dx;
  }

  // Tangents
  const m: number[] = new Array(n);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) {
      m[i] = 0;
    } else {
      m[i] = (d[i - 1] + d[i]) * 0.5;
    }
  }

  // Fritsch-Carlson monotonicity clamp
  for (let i = 0; i < n - 1; i++) {
    if (Math.abs(d[i]) < 1e-6) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const h = Math.hypot(a, b);
    if (h > 3) {
      const t = 3 / h;
      m[i] = t * a * d[i];
      m[i + 1] = t * b * d[i];
    }
  }

  for (let i = 0; i < 256; i++) {
    const x = i / 255;
    let y: number;
    if (x <= xs[0]) {
      y = ys[0];
    } else if (x >= xs[n - 1]) {
      y = ys[n - 1];
    } else {
      let seg = 0;
      for (let j = 0; j < n - 1; j++) {
        if (x >= xs[j] && x <= xs[j + 1]) {
          seg = j;
          break;
        }
      }
      const dx = Math.max(1e-5, xs[seg + 1] - xs[seg]);
      const t = (x - xs[seg]) / dx;
      const t2 = t * t;
      const t3 = t2 * t;
      const h00 = 2 * t3 - 3 * t2 + 1;
      const h10 = t3 - 2 * t2 + t;
      const h01 = -2 * t3 + 3 * t2;
      const h11 = t3 - t2;
      y = h00 * ys[seg] + h10 * dx * m[seg] + h01 * ys[seg + 1] + h11 * dx * m[seg + 1];
    }
    lut[i] = Math.round(clamp01(y) * 255);
  }

  return lut;
}

/**
 * Packs RGB master + R, G, B per-channel curves into a 256x1 RGBA texture.
 * Channel order: R = red(master(x)), G = green(master(x)), B = blue(master(x)), A = 255
 */
export function packToneCurveRgba(curve: ToneCurveData): Uint8Array {
  const mLut = buildCurveLut256(curve.rgb);
  const rLut = buildCurveLut256(curve.r);
  const gLut = buildCurveLut256(curve.g);
  const bLut = buildCurveLut256(curve.b);

  const rgba = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    const masterVal = mLut[i];
    const o = i * 4;
    rgba[o] = rLut[masterVal];
    rgba[o + 1] = gLut[masterVal];
    rgba[o + 2] = bLut[masterVal];
    rgba[o + 3] = 255;
  }
  return rgba;
}

export function toneCurveKey(curve: ToneCurveData): string {
  const fmt = (pts: CurvePoint[]) =>
    pts.map(([x, y]) => `${x.toFixed(3)},${y.toFixed(3)}`).join(';');
  return `${fmt(curve.rgb)}|${fmt(curve.r)}|${fmt(curve.g)}|${fmt(curve.b)}`;
}
