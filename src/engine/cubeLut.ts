import { LutData } from './types';

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function parseCubeLut(text: string, fileName: string): LutData {
  const lines = text.split(/\r?\n/);
  let title = fileName.replace(/\.cube$/i, '').trim() || 'Custom LUT';
  let size3D = 0;
  let size1D = 0;
  let domainMin: [number, number, number] = [0, 0, 0];
  let domainMax: [number, number, number] = [1, 1, 1];
  const values: number[] = [];

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw || raw.startsWith('#')) continue;

    if (raw.startsWith('TITLE')) {
      const match = raw.match(/^TITLE\s+"?([^"]*)"?/i);
      if (match && match[1].trim()) {
        title = match[1].trim();
      }
      continue;
    }

    if (raw.startsWith('LUT_3D_SIZE')) {
      const n = parseInt(raw.split(/\s+/)[1], 10);
      if (!Number.isFinite(n) || n < 2 || n > 129) {
        throw new Error(`Unsupported LUT_3D_SIZE (${raw}). Expected 2–129.`);
      }
      size3D = n;
      continue;
    }

    if (raw.startsWith('LUT_1D_SIZE')) {
      const n = parseInt(raw.split(/\s+/)[1], 10);
      if (!Number.isFinite(n) || n < 2 || n > 65536) {
        throw new Error(`Unsupported LUT_1D_SIZE (${raw}).`);
      }
      size1D = n;
      continue;
    }

    if (raw.startsWith('DOMAIN_MIN')) {
      const parts = raw.split(/\s+/).slice(1).map(Number);
      if (parts.length === 3 && parts.every(Number.isFinite)) {
        domainMin = [parts[0], parts[1], parts[2]];
      }
      continue;
    }

    if (raw.startsWith('DOMAIN_MAX')) {
      const parts = raw.split(/\s+/).slice(1).map(Number);
      if (parts.length === 3 && parts.every(Number.isFinite)) {
        domainMax = [parts[0], parts[1], parts[2]];
      }
      continue;
    }

    if (/^[A-Z_]+\s+/i.test(raw) && !/^[-+.\d]/.test(raw)) {
      continue;
    }

    const parts = raw.split(/\s+/);
    if (parts.length >= 3) {
      const r = Number(parts[0]);
      const g = Number(parts[1]);
      const b = Number(parts[2]);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        values.push(r, g, b);
      }
    }
  }

  if (size3D === 0 && size1D === 0) {
    throw new Error('Missing LUT_3D_SIZE or LUT_1D_SIZE header in .cube file.');
  }

  const rangeR = domainMax[0] - domainMin[0] || 1;
  const rangeG = domainMax[1] - domainMin[1] || 1;
  const rangeB = domainMax[2] - domainMin[2] || 1;

  let size: number;
  let data: Float32Array;
  let sourceType: '1D' | '3D';

  if (size3D > 0) {
    sourceType = '3D';
    const expected = size3D * size3D * size3D * 3;
    if (values.length < expected) {
      throw new Error(
        `Incomplete 3D LUT: expected ${size3D * size3D * size3D} RGB entries, found ${Math.floor(values.length / 3)}.`,
      );
    }
    size = size3D;
    data = new Float32Array(expected);
    for (let i = 0; i < expected; i += 3) {
      data[i] = clamp01((values[i] - domainMin[0]) / rangeR);
      data[i + 1] = clamp01((values[i + 1] - domainMin[1]) / rangeG);
      data[i + 2] = clamp01((values[i + 2] - domainMin[2]) / rangeB);
    }
  } else {
    sourceType = '1D';
    const expected = size1D * 3;
    if (values.length < expected) {
      throw new Error(
        `Incomplete 1D LUT: expected ${size1D} RGB entries, found ${Math.floor(values.length / 3)}.`,
      );
    }
    const sample1D = (channel: number, t: number): number => {
      const scaled = clamp01(t) * (size1D - 1);
      const i0 = Math.floor(scaled);
      const i1 = Math.min(size1D - 1, i0 + 1);
      const f = scaled - i0;
      const v0 = values[i0 * 3 + channel];
      const v1 = values[i1 * 3 + channel];
      const min = domainMin[channel];
      const rng = domainMax[channel] - min || 1;
      return clamp01(((v0 + (v1 - v0) * f) - min) / rng);
    };

    size = 33;
    data = new Float32Array(size * size * size * 3);
    let out = 0;
    for (let b = 0; b < size; b++) {
      const bv = sample1D(2, b / (size - 1));
      for (let g = 0; g < size; g++) {
        const gv = sample1D(1, g / (size - 1));
        for (let r = 0; r < size; r++) {
          data[out++] = sample1D(0, r / (size - 1));
          data[out++] = gv;
          data[out++] = bv;
        }
      }
    }
  }

  const totalTexels = size * size * size;
  const rgba3d = new Uint8Array(totalTexels * 4);
  for (let i = 0; i < totalTexels; i++) {
    rgba3d[i * 4] = Math.round(data[i * 3] * 255);
    rgba3d[i * 4 + 1] = Math.round(data[i * 3 + 1] * 255);
    rgba3d[i * 4 + 2] = Math.round(data[i * 3 + 2] * 255);
    rgba3d[i * 4 + 3] = 255;
  }

  const atlasCols = Math.ceil(Math.sqrt(size));
  const atlasRows = Math.ceil(size / atlasCols);
  const atlasWidth = atlasCols * size;
  const atlasHeight = atlasRows * size;
  const atlas = new Uint8Array(atlasWidth * atlasHeight * 4);

  for (let b = 0; b < size; b++) {
    const tileX = (b % atlasCols) * size;
    const tileY = Math.floor(b / atlasCols) * size;
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        const srcIdx = (b * size * size + g * size + r) * 3;
        const dstIdx = ((tileY + g) * atlasWidth + (tileX + r)) * 4;
        atlas[dstIdx] = Math.round(data[srcIdx] * 255);
        atlas[dstIdx + 1] = Math.round(data[srcIdx + 1] * 255);
        atlas[dstIdx + 2] = Math.round(data[srcIdx + 2] * 255);
        atlas[dstIdx + 3] = 255;
      }
    }
  }

  return {
    id: `lut-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title,
    fileName,
    size,
    sourceType,
    data,
    rgba3d,
    atlas,
    atlasCols,
    atlasRows,
    atlasWidth,
    atlasHeight,
  };
}

export function sampleLutTrilinear(
  lut: LutData,
  r: number,
  g: number,
  b: number,
): [number, number, number] {
  const s = lut.size;
  const max = s - 1;
  const rx = clamp01(r) * max;
  const gx = clamp01(g) * max;
  const bx = clamp01(b) * max;

  const r0 = Math.floor(rx);
  const g0 = Math.floor(gx);
  const b0 = Math.floor(bx);
  const r1 = r0 < max ? r0 + 1 : max;
  const g1 = g0 < max ? g0 + 1 : max;
  const b1 = b0 < max ? b0 + 1 : max;

  const fr = rx - r0;
  const fg = gx - g0;
  const fb = bx - b0;

  const d = lut.data;
  const idx = (ri: number, gi: number, bi: number) => (bi * s * s + gi * s + ri) * 3;

  const i000 = idx(r0, g0, b0);
  const i100 = idx(r1, g0, b0);
  const i010 = idx(r0, g1, b0);
  const i110 = idx(r1, g1, b0);
  const i001 = idx(r0, g0, b1);
  const i101 = idx(r1, g0, b1);
  const i011 = idx(r0, g1, b1);
  const i111 = idx(r1, g1, b1);

  const out: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const c00 = d[i000 + c] + (d[i100 + c] - d[i000 + c]) * fr;
    const c10 = d[i010 + c] + (d[i110 + c] - d[i010 + c]) * fr;
    const c01 = d[i001 + c] + (d[i101 + c] - d[i001 + c]) * fr;
    const c11 = d[i011 + c] + (d[i111 + c] - d[i011 + c]) * fr;
    const c0 = c00 + (c10 - c00) * fg;
    const c1 = c01 + (c11 - c01) * fg;
    out[c] = c0 + (c1 - c0) * fb;
  }
  return out;
}
