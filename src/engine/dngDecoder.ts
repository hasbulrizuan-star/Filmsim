import { getMaxEdgePx } from './types';

interface TiffIfd {
  width: number;
  height: number;
  bitsPerSample: number[];
  compression: number;
  photometric: number;
  samplesPerPixel: number;
  orientation: number;
  planarConfig: number;
  rowsPerStrip: number;
  stripOffsets: number[];
  stripByteCounts: number[];
  tileWidth: number;
  tileLength: number;
  tileOffsets: number[];
  tileByteCounts: number[];
  cfaPattern: number[];
  cfaRepeatW: number;
  cfaRepeatH: number;
  blackLevel: number[];
  blackRepeatW: number;
  blackRepeatH: number;
  whiteLevel: number;
  asShotNeutral: [number, number, number] | null;
  colorMatrix: number[] | null;
  activeArea: [number, number, number, number] | null; // top, left, bottom, right
  subIfds: number[];
  little: boolean;
}

export interface DngDecodeResult {
  canvas: HTMLCanvasElement;
  orientation: number;
  width: number;
  height: number;
}

export interface DngInspectSummary {
  result: DngDecodeResult | null;
  diagnostic: string | null;
}

function readUIntArray(
  view: DataView,
  entry: number,
  type: number,
  count: number,
  little: boolean,
): number[] {
  const typeSize = type === 1 ? 1 : type === 3 ? 2 : type === 4 ? 4 : type === 5 || type === 10 ? 8 : 1;
  const totalBytes = count * typeSize;
  const base = totalBytes <= 4 ? entry + 8 : view.getUint32(entry + 8, little);
  if (base < 0 || base + totalBytes > view.byteLength) return [];

  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const off = base + i * typeSize;
    if (type === 1) {
      out.push(view.getUint8(off));
    } else if (type === 3) {
      out.push(view.getUint16(off, little));
    } else if (type === 4) {
      out.push(view.getUint32(off, little));
    } else if (type === 5) {
      const n = view.getUint32(off, little);
      const d = view.getUint32(off + 4, little);
      out.push(d !== 0 ? n / d : 0);
    } else if (type === 10) {
      const n = view.getInt32(off, little);
      const d = view.getInt32(off + 4, little);
      out.push(d !== 0 ? n / d : 0);
    } else {
      out.push(view.getUint8(off));
    }
  }
  return out;
}

function parseIfd(view: DataView, offset: number, little: boolean, visited: Set<number>, out: TiffIfd[]): void {
  if (offset <= 0 || offset + 2 > view.byteLength || visited.has(offset)) return;
  visited.add(offset);

  const count = view.getUint16(offset, little);
  if (count === 0 || count > 2048) return;

  const ifd: TiffIfd = {
    width: 0,
    height: 0,
    bitsPerSample: [8],
    compression: 1,
    photometric: 2,
    samplesPerPixel: 1,
    orientation: 1,
    planarConfig: 1,
    rowsPerStrip: 0,
    stripOffsets: [],
    stripByteCounts: [],
    tileWidth: 0,
    tileLength: 0,
    tileOffsets: [],
    tileByteCounts: [],
    cfaPattern: [0, 1, 1, 2],
    cfaRepeatW: 2,
    cfaRepeatH: 2,
    blackLevel: [0],
    blackRepeatW: 1,
    blackRepeatH: 1,
    whiteLevel: 0,
    asShotNeutral: null,
    colorMatrix: null,
    activeArea: null,
    subIfds: [],
    little,
  };

  let cm1: number[] | null = null;
  let cm2: number[] | null = null;

  for (let i = 0; i < count; i++) {
    const entry = offset + 2 + i * 12;
    if (entry + 12 > view.byteLength) break;
    const tag = view.getUint16(entry, little);
    const type = view.getUint16(entry + 2, little);
    const num = view.getUint32(entry + 4, little);

    switch (tag) {
      case 0x0100: {
        const v = readUIntArray(view, entry, type, 1, little);
        if (v.length) ifd.width = v[0];
        break;
      }
      case 0x0101: {
        const v = readUIntArray(view, entry, type, 1, little);
        if (v.length) ifd.height = v[0];
        break;
      }
      case 0x0102: {
        const v = readUIntArray(view, entry, type, Math.min(num, 4), little);
        if (v.length) ifd.bitsPerSample = v;
        break;
      }
      case 0x0103: {
        const v = readUIntArray(view, entry, type, 1, little);
        if (v.length) ifd.compression = v[0];
        break;
      }
      case 0x0106: {
        const v = readUIntArray(view, entry, type, 1, little);
        if (v.length) ifd.photometric = v[0];
        break;
      }
      case 0x0111:
        ifd.stripOffsets = readUIntArray(view, entry, type, Math.min(num, 65536), little);
        break;
      case 0x0112: {
        const v = readUIntArray(view, entry, type, 1, little);
        if (v.length && v[0] >= 1 && v[0] <= 8) ifd.orientation = v[0];
        break;
      }
      case 0x0115: {
        const v = readUIntArray(view, entry, type, 1, little);
        if (v.length) ifd.samplesPerPixel = v[0];
        break;
      }
      case 0x0116: {
        const v = readUIntArray(view, entry, type, 1, little);
        if (v.length) ifd.rowsPerStrip = v[0];
        break;
      }
      case 0x0117:
        ifd.stripByteCounts = readUIntArray(view, entry, type, Math.min(num, 65536), little);
        break;
      case 0x011c: {
        const v = readUIntArray(view, entry, type, 1, little);
        if (v.length) ifd.planarConfig = v[0];
        break;
      }
      case 0x0142: {
        const v = readUIntArray(view, entry, type, 1, little);
        if (v.length) ifd.tileWidth = v[0];
        break;
      }
      case 0x0143: {
        const v = readUIntArray(view, entry, type, 1, little);
        if (v.length) ifd.tileLength = v[0];
        break;
      }
      case 0x0144:
        ifd.tileOffsets = readUIntArray(view, entry, type, Math.min(num, 65536), little);
        break;
      case 0x0145:
        ifd.tileByteCounts = readUIntArray(view, entry, type, Math.min(num, 65536), little);
        break;
      case 0x014a:
        ifd.subIfds = readUIntArray(view, entry, type, Math.min(num, 32), little);
        break;
      case 0x828d: {
        const v = readUIntArray(view, entry, type, Math.min(num, 2), little);
        if (v.length === 2 && v[0] > 0 && v[1] > 0) {
          ifd.cfaRepeatH = v[0];
          ifd.cfaRepeatW = v[1];
        }
        break;
      }
      case 0x828e: {
        const v = readUIntArray(view, entry, type, Math.min(num, 16), little);
        if (v.length >= 4) ifd.cfaPattern = v;
        break;
      }
      case 0xc619: {
        const v = readUIntArray(view, entry, type, Math.min(num, 2), little);
        if (v.length === 2 && v[0] > 0 && v[1] > 0) {
          ifd.blackRepeatH = v[0];
          ifd.blackRepeatW = v[1];
        }
        break;
      }
      case 0xc61a: {
        const v = readUIntArray(view, entry, type, Math.min(num, 16), little);
        if (v.length > 0) ifd.blackLevel = v;
        break;
      }
      case 0xc61d: {
        const v = readUIntArray(view, entry, type, 1, little);
        if (v.length > 0 && v[0] > 0) ifd.whiteLevel = v[0];
        break;
      }
      case 0xc621: {
        const v = readUIntArray(view, entry, type, Math.min(num, 9), little);
        if (v.length === 9) cm1 = v;
        break;
      }
      case 0xc622: {
        const v = readUIntArray(view, entry, type, Math.min(num, 9), little);
        if (v.length === 9) cm2 = v;
        break;
      }
      case 0xc628: {
        const v = readUIntArray(view, entry, type, Math.min(num, 3), little);
        if (v.length === 3 && v[0] > 0 && v[1] > 0 && v[2] > 0) {
          ifd.asShotNeutral = [v[0], v[1], v[2]];
        }
        break;
      }
      case 0xc68d: {
        const v = readUIntArray(view, entry, type, Math.min(num, 4), little);
        if (v.length === 4) ifd.activeArea = [v[0], v[1], v[2], v[3]];
        break;
      }
      default:
        break;
    }
  }

  // Prefer ColorMatrix2 (usually D65/D55 daylight) over ColorMatrix1 (often StdA tungsten)
  ifd.colorMatrix = cm2 ?? cm1;
  out.push(ifd);

  for (const sub of ifd.subIfds) {
    parseIfd(view, sub, little, visited, out);
  }

  const nextOffPos = offset + 2 + count * 12;
  if (nextOffPos + 4 <= view.byteLength) {
    const nextIfd = view.getUint32(nextOffPos, little);
    if (nextIfd > 0) {
      parseIfd(view, nextIfd, little, visited, out);
    }
  }
}

function invert3x3(m: number[]): number[] | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const D = -(b * i - c * h);
  const E = a * i - c * g;
  const F = -(a * h - b * g);
  const G = b * f - c * e;
  const H = -(a * f - c * d);
  const I = a * e - b * d;
  const det = a * A + b * B + c * C;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-6) return null;
  const inv = 1 / det;
  return [A * inv, D * inv, G * inv, B * inv, E * inv, H * inv, C * inv, F * inv, I * inv];
}

function mul3x3(a: number[], b: number[]): number[] {
  return [
    a[0] * b[0] + a[1] * b[3] + a[2] * b[6],
    a[0] * b[1] + a[1] * b[4] + a[2] * b[7],
    a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
    a[3] * b[0] + a[4] * b[3] + a[5] * b[6],
    a[3] * b[1] + a[4] * b[4] + a[5] * b[7],
    a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
    a[6] * b[0] + a[7] * b[3] + a[8] * b[6],
    a[6] * b[1] + a[7] * b[4] + a[8] * b[7],
    a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
  ];
}

// Bradford-adapted XYZ D50 -> Linear sRGB D65
const XYZ_D50_TO_SRGB = [
  3.1338561, -1.6168667, -0.4906146,
  -0.9787684, 1.9161415, 0.033454,
  0.0719453, -0.2289914, 1.4052427,
];

function buildCamToSrgbMatrix(
  colorMatrix: number[] | null,
  wbGain: [number, number, number],
): number[] {
  const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  if (!colorMatrix) return identity;

  const camToXyz = invert3x3(colorMatrix);
  if (!camToXyz) return identity;

  // Apply AsShotNeutral white balance in camera space before converting to XYZ -> sRGB
  const wbDiag = [
    wbGain[0], 0, 0,
    0, wbGain[1], 0,
    0, 0, wbGain[2],
  ];
  const combined = mul3x3(XYZ_D50_TO_SRGB, mul3x3(camToXyz, wbDiag));

  // Normalize rows so white-balanced [1, 1, 1] stays neutral [1, 1, 1]
  const out = new Array<number>(9);
  for (let r = 0; r < 3; r++) {
    const s = combined[r * 3] + combined[r * 3 + 1] + combined[r * 3 + 2];
    if (!Number.isFinite(s) || Math.abs(s) < 0.05) return identity;
    out[r * 3] = combined[r * 3] / s;
    out[r * 3 + 1] = combined[r * 3 + 1] / s;
    out[r * 3 + 2] = combined[r * 3 + 2] / s;
  }

  // Sanity guard against inverted/corrupt vendor matrices
  if (out[0] < 0.4 || out[4] < 0.4 || out[8] < 0.4) return identity;
  return out;
}

function readPackedSample(
  bytes: Uint8Array,
  view: DataView,
  chunkStart: number,
  chunkLen: number,
  indexInChunk: number,
  bps: number,
  little: boolean,
): number {
  if (bps === 16) {
    const off = chunkStart + indexInChunk * 2;
    if (off + 2 > bytes.length || indexInChunk * 2 + 2 > chunkLen) return 0;
    return view.getUint16(off, little);
  }
  if (bps === 8) {
    const off = chunkStart + indexInChunk;
    if (off >= bytes.length || indexInChunk >= chunkLen) return 0;
    return bytes[off];
  }
  if (bps === 12) {
    const off = chunkStart + ((indexInChunk >> 1) * 3);
    if (off + 3 > bytes.length) return 0;
    if ((indexInChunk & 1) === 0) {
      return (bytes[off] << 4) | (bytes[off + 1] >> 4);
    }
    return ((bytes[off + 1] & 0x0f) << 8) | bytes[off + 2];
  }
  if (bps === 10) {
    const off = chunkStart + ((indexInChunk >> 2) * 5);
    if (off + 5 > bytes.length) return 0;
    const rem = indexInChunk & 3;
    if (rem === 0) return (bytes[off] << 2) | (bytes[off + 1] >> 6);
    if (rem === 1) return ((bytes[off + 1] & 0x3f) << 4) | (bytes[off + 2] >> 4);
    if (rem === 2) return ((bytes[off + 2] & 0x0f) << 6) | (bytes[off + 3] >> 2);
    return ((bytes[off + 3] & 0x03) << 8) | bytes[off + 4];
  }
  if (bps === 14) {
    const bitPos = indexInChunk * 14;
    const bytePos = chunkStart + (bitPos >> 3);
    if (bytePos + 3 > bytes.length) return 0;
    const shift = bitPos & 7;
    const combined = (bytes[bytePos] << 16) | (bytes[bytePos + 1] << 8) | bytes[bytePos + 2];
    return (combined >> (10 - shift)) & 0x3fff;
  }
  return 0;
}

function makePixelReader(ifd: TiffIfd, bytes: Uint8Array, view: DataView) {
  const bps = ifd.bitsPerSample[0] || 16;
  const spp = ifd.samplesPerPixel || 1;
  const hasTiles = ifd.tileWidth > 0 && ifd.tileLength > 0 && ifd.tileOffsets.length > 0;
  const hasStrips = ifd.stripOffsets.length > 0;

  if (!hasTiles && !hasStrips) return null;

  const tilesAcross = hasTiles ? Math.ceil(ifd.width / ifd.tileWidth) : 0;
  const rowsPerStrip = ifd.rowsPerStrip > 0 ? ifd.rowsPerStrip : ifd.height;

  const readSample = (x: number, y: number, ch = 0): number => {
    const cx = x < 0 ? 0 : x >= ifd.width ? ifd.width - 1 : x;
    const cy = y < 0 ? 0 : y >= ifd.height ? ifd.height - 1 : y;

    if (hasTiles) {
      const tx = Math.floor(cx / ifd.tileWidth);
      const ty = Math.floor(cy / ifd.tileLength);
      const tIdx = ty * tilesAcross + tx;
      if (tIdx >= ifd.tileOffsets.length) return 0;
      const chunkStart = ifd.tileOffsets[tIdx];
      const chunkLen = ifd.tileByteCounts[tIdx] || bytes.length - chunkStart;
      const lx = cx - tx * ifd.tileWidth;
      const ly = cy - ty * ifd.tileLength;
      if (ifd.planarConfig === 2 && spp > 1) {
        const planePixels = ifd.tileWidth * ifd.tileLength;
        return readPackedSample(bytes, view, chunkStart, chunkLen, ch * planePixels + ly * ifd.tileWidth + lx, bps, ifd.little);
      }
      const idx = (ly * ifd.tileWidth + lx) * spp + ch;
      return readPackedSample(bytes, view, chunkStart, chunkLen, idx, bps, ifd.little);
    }

    const sIdx = Math.floor(cy / rowsPerStrip);
    if (sIdx >= ifd.stripOffsets.length) return 0;
    const chunkStart = ifd.stripOffsets[sIdx];
    const chunkLen = ifd.stripByteCounts[sIdx] || bytes.length - chunkStart;
    const ly = cy - sIdx * rowsPerStrip;
    if (ifd.planarConfig === 2 && spp > 1) {
      const planePixels = ifd.width * rowsPerStrip;
      return readPackedSample(bytes, view, chunkStart, chunkLen, ch * planePixels + ly * ifd.width + cx, bps, ifd.little);
    }
    const idx = (ly * ifd.width + cx) * spp + ch;
    return readPackedSample(bytes, view, chunkStart, chunkLen, idx, bps, ifd.little);
  };

  return readSample;
}

const SRGB_LUT_SIZE = 4096;
const LIN_TO_SRGB_LUT = new Uint8Array(SRGB_LUT_SIZE);
for (let i = 0; i < SRGB_LUT_SIZE; i++) {
  const c = i / (SRGB_LUT_SIZE - 1);
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  LIN_TO_SRGB_LUT[i] = s <= 0 ? 0 : s >= 1 ? 255 : Math.round(s * 255);
}

function linToSrgbByte(v: number): number {
  if (v <= 0) return 0;
  if (v >= 1) return 255;
  return LIN_TO_SRGB_LUT[(v * (SRGB_LUT_SIZE - 1) + 0.5) | 0];
}

function softHighlightRolloff(v: number): number {
  if (v <= 0.85) return v > 0 ? v : 0;
  const excess = v - 0.85;
  return 0.85 + (0.15 * excess) / (0.15 + excess);
}

function decodeCfaBayerIfd(
  ifd: TiffIfd,
  bytes: Uint8Array,
  view: DataView,
  rootOrientation: number,
  colorMatrixFallback: number[] | null,
  wbFallback: [number, number, number] | null,
): DngDecodeResult | null {
  const readSample = makePixelReader(ifd, bytes, view);
  if (!readSample) return null;

  const bps = ifd.bitsPerSample[0] || 16;
  const maxPossible = (1 << bps) - 1;
  const white = ifd.whiteLevel > 0 ? ifd.whiteLevel : maxPossible;

  // Respect ActiveArea if valid
  let cropX0 = 0;
  let cropY0 = 0;
  let cropX1 = ifd.width;
  let cropY1 = ifd.height;
  if (ifd.activeArea) {
    const [top, left, bottom, right] = ifd.activeArea;
    if (left >= 0 && top >= 0 && right > left + 16 && bottom > top + 16 && right <= ifd.width && bottom <= ifd.height) {
      cropX0 = left;
      cropY0 = top;
      cropX1 = right;
      cropY1 = bottom;
    }
  }
  const srcW = cropX1 - cropX0;
  const srcH = cropY1 - cropY0;
  if (srcW < 16 || srcH < 16) return null;

  // Decode at full native resolution up to adaptive device cap (4K mobile web, 6K-12K native)
  const scale = Math.min(1, getMaxEdgePx() / Math.max(srcW, srcH));
  const useSuperpixel = scale < 0.999;
  const outW = Math.max(1, Math.round(srcW * scale));
  const outH = Math.max(1, Math.round(srcH * scale));

  const patW = ifd.cfaRepeatW || 2;
  const patH = ifd.cfaRepeatH || 2;
  const pat = ifd.cfaPattern;

  const blackW = ifd.blackRepeatW || 1;
  const blackH = ifd.blackRepeatH || 1;
  const blackArr = ifd.blackLevel;

  const sampleNorm = (x: number, y: number): number => {
    const raw = readSample(x, y, 0);
    const bIdx = (y % blackH) * blackW + (x % blackW);
    const black = blackArr[bIdx % blackArr.length] ?? blackArr[0] ?? 0;
    const denom = Math.max(1, white - black);
    const v = (raw - black) / denom;
    return v < 0 ? 0 : v > 1.4 ? 1.4 : v;
  };

  const cfaColor = (x: number, y: number): number => {
    return pat[(y % patH) * patW + (x % patW)] ?? 1;
  };

  const neutral = ifd.asShotNeutral ?? wbFallback;
  let wb: [number, number, number] = [1, 1, 1];
  if (neutral && neutral[0] > 0 && neutral[1] > 0 && neutral[2] > 0) {
    wb = [neutral[1] / neutral[0], 1, neutral[1] / neutral[2]];
  }
  const m = buildCamToSrgbMatrix(ifd.colorMatrix ?? colorMatrixFallback, wb);

  // If matrix fell back to identity, apply WB directly
  const matrixIsIdentity =
    Math.abs(m[0] - 1) < 1e-4 &&
    Math.abs(m[1]) < 1e-4 &&
    Math.abs(m[4] - 1) < 1e-4 &&
    Math.abs(m[8] - 1) < 1e-4;

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(outW, outH);
  const dst = img.data;

  for (let oy = 0; oy < outH; oy++) {
    const sy = useSuperpixel
      ? cropY0 + Math.min(srcH - 1, Math.floor(oy / scale))
      : cropY0 + oy;
    for (let ox = 0; ox < outW; ox++) {
      const sx = useSuperpixel
        ? cropX0 + Math.min(srcW - 1, Math.floor(ox / scale))
        : cropX0 + ox;
      let r = 0;
      let g = 0;
      let b = 0;

      if (useSuperpixel) {
        // Superpixel sampling over the local 2x2 Bayer cell (alias-free at 4096px)
        let rc = 0;
        let gc = 0;
        let bc = 0;
        const bx = sx & ~1;
        const by = sy & ~1;
        for (let dy = 0; dy < 2; dy++) {
          for (let dx = 0; dx < 2; dx++) {
            const px = Math.min(ifd.width - 1, bx + dx);
            const py = Math.min(ifd.height - 1, by + dy);
            const val = sampleNorm(px, py);
            const c = cfaColor(px, py);
            if (c === 0) {
              r += val;
              rc++;
            } else if (c === 2) {
              b += val;
              bc++;
            } else {
              g += val;
              gc++;
            }
          }
        }
        r = rc ? r / rc : 0;
        g = gc ? g / gc : 0;
        b = bc ? b / bc : 0;
      } else {
        // Full-res bilinear Bayer demosaic
        const c = cfaColor(sx, sy);
        const v = sampleNorm(sx, sy);
        if (c === 0) {
          r = v;
          g =
            (sampleNorm(sx - 1, sy) +
              sampleNorm(sx + 1, sy) +
              sampleNorm(sx, sy - 1) +
              sampleNorm(sx, sy + 1)) *
            0.25;
          b =
            (sampleNorm(sx - 1, sy - 1) +
              sampleNorm(sx + 1, sy - 1) +
              sampleNorm(sx - 1, sy + 1) +
              sampleNorm(sx + 1, sy + 1)) *
            0.25;
        } else if (c === 2) {
          b = v;
          g =
            (sampleNorm(sx - 1, sy) +
              sampleNorm(sx + 1, sy) +
              sampleNorm(sx, sy - 1) +
              sampleNorm(sx, sy + 1)) *
            0.25;
          r =
            (sampleNorm(sx - 1, sy - 1) +
              sampleNorm(sx + 1, sy - 1) +
              sampleNorm(sx - 1, sy + 1) +
              sampleNorm(sx + 1, sy + 1)) *
            0.25;
        } else {
          g = v;
          const horizColor = cfaColor(sx + 1, sy);
          if (horizColor === 0) {
            r = (sampleNorm(sx - 1, sy) + sampleNorm(sx + 1, sy)) * 0.5;
            b = (sampleNorm(sx, sy - 1) + sampleNorm(sx, sy + 1)) * 0.5;
          } else {
            b = (sampleNorm(sx - 1, sy) + sampleNorm(sx + 1, sy)) * 0.5;
            r = (sampleNorm(sx, sy - 1) + sampleNorm(sx, sy + 1)) * 0.5;
          }
        }
      }

      // White balance & Camera->sRGB transform
      const wr = r * wb[0];
      const wg = g * wb[1];
      const wbB = b * wb[2];

      let sr: number;
      let sg: number;
      let sb: number;
      if (matrixIsIdentity) {
        sr = wr;
        sg = wg;
        sb = wbB;
      } else {
        // Matrix already includes wbDiag normalized to white
        sr = m[0] * r + m[1] * g + m[2] * b;
        sg = m[3] * r + m[4] * g + m[5] * b;
        sb = m[6] * r + m[7] * g + m[8] * b;
      }

      const idx = (oy * outW + ox) * 4;
      dst[idx] = linToSrgbByte(softHighlightRolloff(sr));
      dst[idx + 1] = linToSrgbByte(softHighlightRolloff(sg));
      dst[idx + 2] = linToSrgbByte(softHighlightRolloff(sb));
      dst[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const orientation = ifd.orientation > 1 ? ifd.orientation : rootOrientation;
  return { canvas, orientation, width: outW, height: outH };
}

function decodeRgbIfd(
  ifd: TiffIfd,
  bytes: Uint8Array,
  view: DataView,
  rootOrientation: number,
  isLinearRaw: boolean,
): DngDecodeResult | null {
  const readSample = makePixelReader(ifd, bytes, view);
  if (!readSample) return null;

  const bps = ifd.bitsPerSample[0] || 8;
  const maxVal = ifd.whiteLevel > 0 ? ifd.whiteLevel : (1 << bps) - 1;
  const black = ifd.blackLevel[0] ?? 0;
  const denom = Math.max(1, maxVal - black);

  // Decode at full native resolution up to adaptive device cap (4K mobile web, 6K-12K native)
  const scale = Math.min(1, getMaxEdgePx() / Math.max(ifd.width, ifd.height));
  const outW = Math.max(1, Math.round(ifd.width * scale));
  const outH = Math.max(1, Math.round(ifd.height * scale));

  const neutral = ifd.asShotNeutral;
  const wb: [number, number, number] =
    isLinearRaw && neutral && neutral[0] > 0 && neutral[1] > 0 && neutral[2] > 0
      ? [neutral[1] / neutral[0], 1, neutral[1] / neutral[2]]
      : [1, 1, 1];
  const m = isLinearRaw ? buildCamToSrgbMatrix(ifd.colorMatrix, wb) : null;

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(outW, outH);
  const dst = img.data;

  for (let oy = 0; oy < outH; oy++) {
    const sy = Math.min(ifd.height - 1, Math.floor(oy / scale));
    for (let ox = 0; ox < outW; ox++) {
      const sx = Math.min(ifd.width - 1, Math.floor(ox / scale));
      const rRaw = (readSample(sx, sy, 0) - black) / denom;
      const gRaw = (readSample(sx, sy, 1) - black) / denom;
      const bRaw = (readSample(sx, sy, 2) - black) / denom;
      const idx = (oy * outW + ox) * 4;

      if (isLinearRaw) {
        const sr = m ? m[0] * rRaw + m[1] * gRaw + m[2] * bRaw : rRaw * wb[0];
        const sg = m ? m[3] * rRaw + m[4] * gRaw + m[5] * bRaw : gRaw * wb[1];
        const sb = m ? m[6] * rRaw + m[7] * gRaw + m[8] * bRaw : bRaw * wb[2];
        dst[idx] = linToSrgbByte(softHighlightRolloff(sr));
        dst[idx + 1] = linToSrgbByte(softHighlightRolloff(sg));
        dst[idx + 2] = linToSrgbByte(softHighlightRolloff(sb));
      } else {
        dst[idx] = Math.max(0, Math.min(255, Math.round(rRaw * 255)));
        dst[idx + 1] = Math.max(0, Math.min(255, Math.round(gRaw * 255)));
        dst[idx + 2] = Math.max(0, Math.min(255, Math.round(bRaw * 255)));
      }
      dst[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const orientation = ifd.orientation > 1 ? ifd.orientation : rootOrientation;
  return { canvas, orientation, width: outW, height: outH };
}

function describeCompression(code: number): string {
  switch (code) {
    case 1:
      return 'uncompressed';
    case 6:
    case 7:
      return 'JPEG / lossless JPEG';
    case 8:
      return 'Deflate';
    case 34892:
      return 'lossy JPEG';
    case 52546:
      return 'JPEG XL';
    default:
      return `compression ${code}`;
  }
}

const SUPPORTED_BPS = new Set([8, 10, 12, 14, 16]);

export function decodeUncompressedDng(buffer: ArrayBuffer): DngInspectSummary {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  if (bytes.length < 16) {
    return { result: null, diagnostic: null };
  }

  const bo = view.getUint16(0, false);
  if (bo !== 0x4949 && bo !== 0x4d4d) {
    return { result: null, diagnostic: null };
  }
  const little = bo === 0x4949;
  const magic = view.getUint16(2, little);
  if (magic !== 42) {
    return { result: null, diagnostic: null };
  }
  const firstIfd = view.getUint32(4, little);

  const ifds: TiffIfd[] = [];
  parseIfd(view, firstIfd, little, new Set<number>(), ifds);
  if (ifds.length === 0) {
    return { result: null, diagnostic: 'No readable image directory found.' };
  }

  const rootOrientation = ifds[0].orientation || 1;
  const colorMatrixFallback = ifds.find((i) => i.colorMatrix)?.colorMatrix ?? null;
  const wbFallback = ifds.find((i) => i.asShotNeutral)?.asShotNeutral ?? null;

  // 1. Prefer largest uncompressed CFA Bayer image (true RAW sensor data!)
  const cfaCandidates = ifds
    .filter(
      (i) =>
        i.photometric === 32803 &&
        i.compression === 1 &&
        i.width >= 64 &&
        i.height >= 64 &&
        SUPPORTED_BPS.has(i.bitsPerSample[0] || 16) &&
        (i.stripOffsets.length > 0 || i.tileOffsets.length > 0),
    )
    .sort((a, b) => b.width * b.height - a.width * a.height);

  for (const ifd of cfaCandidates) {
    const decoded = decodeCfaBayerIfd(ifd, bytes, view, rootOrientation, colorMatrixFallback, wbFallback);
    if (decoded) return { result: decoded, diagnostic: null };
  }

  // 2. Fallback: largest uncompressed LinearRaw or RGB image (3 samples/pixel)
  const rgbCandidates = ifds
    .filter(
      (i) =>
        (i.photometric === 34892 || i.photometric === 2) &&
        i.compression === 1 &&
        i.samplesPerPixel >= 3 &&
        i.width >= 64 &&
        i.height >= 64 &&
        SUPPORTED_BPS.has(i.bitsPerSample[0] || 8) &&
        (i.stripOffsets.length > 0 || i.tileOffsets.length > 0),
    )
    .sort((a, b) => b.width * b.height - a.width * a.height);

  for (const ifd of rgbCandidates) {
    const decoded = decodeRgbIfd(ifd, bytes, view, rootOrientation, ifd.photometric === 34892);
    if (decoded) return { result: decoded, diagnostic: null };
  }

  // Provide helpful diagnostic on largest IFD if decoding wasn't possible
  const largest = [...ifds].sort((a, b) => b.width * b.height - a.width * a.height)[0];
  if (largest && largest.width >= 64) {
    return {
      result: null,
      diagnostic: `Uses ${describeCompression(largest.compression)} (${largest.bitsPerSample[0]}-bit).`,
    };
  }
  return { result: null, diagnostic: null };
}
