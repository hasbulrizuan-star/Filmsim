import { Adjustments, AutoBase, SceneAnalysis } from './types';
import { estimateAutoWhiteBalance } from './whiteBalance';

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function linearToSrgb(c: number): number {
  const cl = c <= 0 ? 0 : c >= 1 ? 1 : c;
  return cl <= 0.0031308 ? cl * 12.92 : 1.055 * Math.pow(cl, 1 / 2.4) - 0.055;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function labF(t: number): number {
  return t > 0.008856451679035631 ? Math.cbrt(t) : t / 0.12841854934601665 + 4 / 29;
}

interface LabColor {
  L: number;
  a: number;
  b: number;
}

function linearRgbToLab(r: number, g: number, b: number): LabColor {
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
  const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883;
  const fx = labF(Math.max(0, x));
  const fy = labF(Math.max(0, y));
  const fz = labF(Math.max(0, z));
  return {
    L: 116 * fy - 16,
    a: 500 * (fx - fy),
    b: 200 * (fy - fz),
  };
}

function rgbToHueSat(r: number, g: number, b: number): { hue: number; sat: number; val: number } {
  const maxC = Math.max(r, g, b);
  const minC = Math.min(r, g, b);
  const delta = maxC - minC;
  const sat = maxC > 0.004 ? delta / maxC : 0;
  let hue = 0;
  if (delta > 1e-5) {
    if (maxC === r) {
      hue = ((g - b) / delta) % 6;
    } else if (maxC === g) {
      hue = (b - r) / delta + 2;
    } else {
      hue = (r - g) / delta + 4;
    }
    hue *= 60;
    if (hue < 0) hue += 360;
  }
  return { hue, sat, val: maxC };
}

function rgb8ToYCbCr(r8: number, g8: number, b8: number): { cb: number; cr: number } {
  return {
    cb: 128 - 0.168736 * r8 - 0.331264 * g8 + 0.5 * b8,
    cr: 128 + 0.5 * r8 - 0.418688 * g8 - 0.081312 * b8,
  };
}

function isSkinChromaLab(lab: LabColor, r8: number, g8: number, b8: number): boolean {
  if (lab.a < 1.5 || lab.b < 2.5) return false;
  const hue = Math.atan2(lab.b, lab.a) * (180 / Math.PI);
  const chroma = Math.hypot(lab.a, lab.b);
  return (
    hue >= 22 &&
    hue <= 78 &&
    chroma >= 4.0 &&
    chroma <= 56 &&
    r8 >= g8 - 3 &&
    g8 >= b8 - 8 &&
    r8 - b8 >= 6
  );
}

/**
 * Confident mid-tone skin tone (YCbCr + CIE Lab union) evaluated on post-autoBase RGB.
 */
function isSkinCore(
  lab: LabColor,
  r8: number,
  g8: number,
  b8: number,
  lSrgb: number,
): boolean {
  if (lSrgb < 0.09 || lSrgb > 0.91 || lab.L < 12 || lab.L > 92) return false;
  const { cb, cr } = rgb8ToYCbCr(r8, g8, b8);
  const ycbcrHit =
    cb >= 77 &&
    cb <= 127 &&
    cr >= 133 &&
    cr <= 175 &&
    r8 >= g8 - 3 &&
    g8 >= b8 - 8 &&
    r8 - b8 >= 6;
  return ycbcrHit || isSkinChromaLab(lab, r8, g8, b8);
}

/**
 * Exposure-invariant shadow skin detector for dark/underexposed/backlit faces.
 * Scales linear RGB so max(r, g, b) ~= 140/255 sRGB (0.262 linear) before testing
 * skin chroma, so RGB(48, 34, 27) tests identically to a properly exposed face.
 */
function isSkinShadow(rLin: number, gLin: number, bLin: number, lSrgb: number): boolean {
  if (lSrgb < 0.025 || lSrgb > 0.38) return false;
  const maxLin = Math.max(rLin, gLin, bLin);
  if (maxLin <= 0.002) return false;
  // Reject neutral dark grey/black hair, asphalt, and cool shadows
  if (!(rLin > gLin * 1.1 && gLin >= bLin * 0.94)) return false;

  const scale = 0.26225 / maxLin;
  const rN = rLin * scale;
  const gN = gLin * scale;
  const bN = bLin * scale;
  const rN8 = Math.round(linearToSrgb(rN) * 255);
  const gN8 = Math.round(linearToSrgb(gN) * 255);
  const bN8 = Math.round(linearToSrgb(bN) * 255);
  const { cb, cr } = rgb8ToYCbCr(rN8, gN8, bN8);
  if (cb >= 77 && cb <= 124 && cr >= 135 && cr <= 175 && rN8 - bN8 >= 10) {
    return true;
  }
  const labN = linearRgbToLab(rN, gN, bN);
  return labN.a >= 2.2 && labN.b >= 3.5 && isSkinChromaLab(labN, rN8, gN8, bN8);
}

/**
 * Warm bright highlight / softly clipped skin roll-off.
 * Only ever merged into a face cluster when spatially adjacent to confident core skin,
 * preventing white walls, bright clouds, or snow from triggering false positives.
 */
function isSkinHighlight(r8: number, g8: number, b8: number): boolean {
  return (
    r8 >= 220 &&
    g8 >= 190 &&
    b8 >= 170 &&
    r8 > g8 &&
    g8 >= b8 - 4 &&
    r8 - b8 >= 3 &&
    r8 - b8 <= 96
  );
}

function medianOf(arr: number[], fallback: number): number {
  if (arr.length === 0) return fallback;
  const s = arr.slice().sort((a, b) => a - b);
  return s[Math.floor(s.length * 0.5)];
}

export interface AutoEditResult {
  patch: Partial<Adjustments>;
  summary: string;
}

/**
 * Color-, face-, and salient-object-aware 1-click Auto Exposure & Balance analyzer.
 * Runs 100% locally in milliseconds per image (ideal for single & batch edits):
 *  - Detects overblown and underexposed human faces using exposure-invariant skin
 *    classification (YCbCr + Lab core, linear-normalized shadow skin, and warm
 *    highlight-ring clustering on a 20x20 grid with unfiltered luminance stats).
 *  - Isolates foreground objects via 16x16 edge + CIE Delta-E background-contrast saliency
 *    (plus detected scene subject boxes when available).
 *  - Recognizes sky, foliage/grass, snow/high-key backdrops, warm golden/sunset scenes,
 *    vivid colored subjects, and human skin tones calibrated by Individual Typology Angle (ITA°).
 */
export function computeAutoEdit(
  canvas: HTMLCanvasElement,
  autoBase: AutoBase,
  autoBaseEnabled: boolean,
  scene: SceneAnalysis,
): AutoEditResult {
  const sampleEdge = 160;
  const scale = Math.min(1, sampleEdge / Math.max(canvas.width || 1, canvas.height || 1));
  const w = Math.max(16, Math.round((canvas.width || 16) * scale));
  const h = Math.max(16, Math.round((canvas.height || 16) * scale));

  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  const ctx = tmp.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return { patch: {}, summary: 'No image data available' };
  }
  ctx.drawImage(canvas, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  tmp.width = 0;
  tmp.height = 0;

  const gEv = autoBaseEnabled ? autoBase.ev : 0;
  const evMul = Math.pow(2, gEv);
  const gR = (autoBaseEnabled ? autoBase.wbGain[0] : 1) * evMul;
  const gG = (autoBaseEnabled ? autoBase.wbGain[1] : 1) * evMul;
  const gB = (autoBaseEnabled ? autoBase.wbGain[2] : 1) * evMul;

  const n = w * h;
  const lSrgbArr = new Float32Array(n);
  const labLArr = new Float32Array(n);
  const labAArr = new Float32Array(n);
  const labBArr = new Float32Array(n);
  // Per-pixel flags:
  // bit 0 = core skin, bit 1 = sky, bit 2 = foliage, bit 3 = deadClip,
  // bit 4 = brightWhiteBg, bit 5 = warmGolden, bit 6 = shadowSkin, bit 7 = highlightSkin
  const flags = new Uint8Array(n);
  // Extra bitmask for hard warm clip (used for unfiltered blown-face accounting)
  const clipWarm = new Uint8Array(n);

  const hist = new Uint32Array(256);
  const skinLumas: number[] = [];
  const skinITAs: number[] = [];
  const skyLumas: number[] = [];
  const vividLumas: number[] = [];

  let sumSat = 0;
  let wbR = 0;
  let wbG = 0;
  let wbB = 0;
  let wbW = 0;

  let skinPixels = 0;
  let skyPixels = 0;
  let foliagePixels = 0;
  let warmGoldenPixels = 0;
  let brightWhitePixels = 0;
  let vividColorPixels = 0;
  let deadClippedCount = 0;

  const subjectBoxes = scene.subjects?.map((s) => s.box) ?? (scene.subjectBox ? [scene.subjectBox] : []);
  const lights = scene.lightSources ?? [];

  for (let y = 0; y < h; y++) {
    const ny = (y + 0.5) / h;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const nx = (x + 0.5) / w;
      const i = row + x;
      const o = i * 4;
      const r8 = data[o];
      const g8 = data[o + 1];
      const b8 = data[o + 2];

      const rRaw = srgbToLinear(r8 / 255);
      const gRaw = srgbToLinear(g8 / 255);
      const bRaw = srgbToLinear(b8 / 255);

      const r = rRaw * gR;
      const g = gRaw * gG;
      const b = bRaw * gB;

      // Post-autoBase 8-bit sRGB (matches raw JPEGs when autoBaseEnabled is false)
      const sr8 = autoBaseEnabled ? Math.round(linearToSrgb(r) * 255) : r8;
      const sg8 = autoBaseEnabled ? Math.round(linearToSrgb(g) * 255) : g8;
      const sb8 = autoBaseEnabled ? Math.round(linearToSrgb(b) * 255) : b8;

      const lLin = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const lSrgb = linearToSrgb(lLin);
      lSrgbArr[i] = lSrgb;
      hist[Math.min(255, Math.max(0, Math.round(lSrgb * 255)))]++;

      const lab = linearRgbToLab(Math.min(1.5, r), Math.min(1.5, g), Math.min(1.5, b));
      labLArr[i] = lab.L;
      labAArr[i] = lab.a;
      labBArr[i] = lab.b;

      const { hue, sat } = rgbToHueSat(
        clamp(r, 0, 1.5),
        clamp(g, 0, 1.5),
        clamp(b, 0, 1.5),
      );
      sumSat += sat;

      let f = 0;
      const inLight = lights.some((l) => (nx - l.x) ** 2 + (ny - l.y) ** 2 <= l.r * l.r);
      const isDeadClipped =
        inLight || (r8 >= 249 && g8 >= 249 && b8 >= 249) || lSrgb >= 0.965;
      if (isDeadClipped) {
        f |= 8;
        deadClippedCount++;
      }

      const isNeutralWhite =
        Math.abs(sr8 - sg8) <= 2 && Math.abs(sg8 - sb8) <= 2 && lSrgb >= 0.9;
      const isWarmClip =
        (r8 >= 245 && g8 >= 240 && b8 >= 230) ||
        (sr8 >= 245 && sg8 >= 240 && sb8 >= 230) ||
        (lSrgb >= 0.9 && sr8 >= sg8 - 4 && sg8 >= sb8 - 6);
      if (isWarmClip) {
        // bit 1 = neutral white/clipped (needs enclosure), bit 2 = warm clipped
        clipWarm[i] = isNeutralWhite ? 1 : 2;
      }

      const coreSkin = isSkinCore(lab, sr8, sg8, sb8, lSrgb);
      if (coreSkin) {
        f |= 1;
        skinPixels++;
        skinLumas.push(lSrgb);
        const ita = Math.atan2(lab.L - 50, Math.max(0.5, lab.b)) * (180 / Math.PI);
        skinITAs.push(ita);
      } else if (isSkinShadow(r, g, b, lSrgb)) {
        f |= 64;
      }

      const hiSkin =
        isSkinHighlight(sr8, sg8, sb8) || (autoBaseEnabled && isSkinHighlight(r8, g8, b8));
      if (hiSkin && !coreSkin) {
        f |= 128;
      }

      // Sky detection: blue/cyan upper region OR bright low-sat overcast upper sky
      const isBlueSky =
        ny < 0.64 && hue >= 182 && hue <= 258 && sat >= 0.13 && lSrgb >= 0.24;
      const isOvercastSky =
        ny < 0.44 && sat <= 0.11 && lSrgb >= 0.68;
      if ((isBlueSky || isOvercastSky) && !coreSkin) {
        f |= 2;
        skyPixels++;
        if (!isDeadClipped) skyLumas.push(lSrgb);
      }

      // Foliage / grass / vegetation detection
      const isFoliage =
        hue >= 66 && hue <= 168 && sat >= 0.15 && lSrgb >= 0.06 && lSrgb <= 0.8 && !coreSkin;
      if (isFoliage) {
        f |= 4;
        foliagePixels++;
      }

      // Bright white wall / snow / high-key backdrop
      const isBrightWhite = sat <= 0.1 && lSrgb >= 0.72 && !isDeadClipped;
      if (isBrightWhite) {
        f |= 16;
        brightWhitePixels++;
      }

      // Warm golden hour / sunset / amber food glow
      const isWarmGolden =
        hue >= 10 && hue <= 54 && sat >= 0.3 && lSrgb >= 0.18 && lSrgb <= 0.92;
      if (isWarmGolden && !coreSkin) {
        f |= 32;
        warmGoldenPixels++;
      }

      if (sat >= 0.42 && lSrgb >= 0.08 && lSrgb <= 0.88 && (f & 2) === 0) {
        vividColorPixels++;
        vividLumas.push(lSrgb);
      }

      flags[i] = f;

      // Exclude skin (core + shadow), sky, and clipped whites from neutral WB grey-world anchor
      if (
        lLin > 0.04 &&
        lLin < 0.85 &&
        !coreSkin &&
        (f & 64) === 0 &&
        (f & 2) === 0 &&
        !isDeadClipped
      ) {
        const weight = 1 / (1 + sat * 7.5);
        wbR += r * weight;
        wbG += g * weight;
        wbB += b * weight;
        wbW += weight;
      }
    }
  }

  const percentile = (p: number): number => {
    const target = p * n;
    let acc = 0;
    for (let i = 0; i < 256; i++) {
      acc += hist[i];
      if (acc >= target) return i / 255;
    }
    return 1;
  };

  const p01 = percentile(0.01);
  const p05 = percentile(0.05);
  const p25 = percentile(0.25);
  const p50 = percentile(0.5);
  const p95 = percentile(0.95);
  const p99 = percentile(0.99);

  const avgSat = sumSat / n;
  const skinPct = (skinPixels / n) * 100;
  const skyPct = (skyPixels / n) * 100;
  const foliagePct = (foliagePixels / n) * 100;
  const warmPct = (warmGoldenPixels / n) * 100;
  const whiteBgPct = (brightWhitePixels / n) * 100;
  const vividPct = (vividColorPixels / n) * 100;
  const deadClippedPct = (deadClippedCount / n) * 100;

  // --- 20x20 Spatial Face-Region Finder (unfiltered luminance including blown & shadow pixels!) ---
  const FG = 20;
  const fCellCount = FG * FG;
  const fCore = new Uint16Array(fCellCount);
  const fShadow = new Uint16Array(fCellCount);
  const fHi = new Uint16Array(fCellCount);
  const fClip = new Uint16Array(fCellCount);
  const fSky = new Uint16Array(fCellCount);
  const fTotal = new Uint16Array(fCellCount);
  const fLumaSum = new Float32Array(fCellCount);
  const fEdgeSum = new Float32Array(fCellCount);

  for (let y = 0; y < h; y++) {
    const gy = Math.min(FG - 1, Math.floor((y * FG) / h));
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const gx = Math.min(FG - 1, Math.floor((x * FG) / w));
      const ci = gy * FG + gx;
      const i = row + x;
      const f = flags[i];

      fTotal[ci]++;
      fLumaSum[ci] += lSrgbArr[i];
      if ((f & 1) !== 0) fCore[ci]++;
      if ((f & 64) !== 0) fShadow[ci]++;
      if ((f & 128) !== 0) fHi[ci]++;
      if (clipWarm[i] !== 0) fClip[ci]++;
      if ((f & 2) !== 0) fSky[ci]++;
      if (x + 1 < w && y + 1 < h) {
        fEdgeSum[ci] +=
          Math.abs(lSrgbArr[i + 1] - lSrgbArr[i]) + Math.abs(lSrgbArr[i + w] - lSrgbArr[i]);
      }
    }
  }

  // Track cluster membership: 0 = not face, 1 = core/shadow seed, 2 = expanded halo/core/shadow, 3 = enclosed neutral blown core
  const fMember = new Uint8Array(fCellCount);
  let seedCount = 0;
  let coreSeedCount = 0;

  for (let gy = 0; gy < FG; gy++) {
    for (let gx = 0; gx < FG; gx++) {
      const ci = gy * FG + gx;
      const tot = fTotal[ci];
      if (tot < 6) continue;
      const coreFrac = fCore[ci] / tot;
      const shadowFrac = fShadow[ci] / tot;
      const skyFrac = fSky[ci] / tot;
      const edgeMean = fEdgeSum[ci] / tot;
      if (skyFrac >= 0.45) continue;

      if (coreFrac >= 0.16) {
        fMember[ci] = 1;
        seedCount++;
        coreSeedCount++;
      } else if (
        gy <= 16 &&
        edgeMean <= 0.26 &&
        coreFrac + shadowFrac * 0.85 >= 0.3 &&
        (coreFrac >= 0.04 || shadowFrac >= 0.48)
      ) {
        fMember[ci] = 1;
        seedCount++;
      }
    }
  }

  // Expand up to 2 steps around seeds to pull in adjacent warm blown highlights & shadow skin.
  // For pure-neutral clipped cells (e.g. a dead-white blown forehead or nose bridge), require
  // enclosure (already-included face cells on opposite sides horizontally/vertically, or within
  // a 2-cell ray on both sides, or >= 5 adjacent face cells) so a white studio wall touching
  // the outer rim of a face is never absorbed into the face cluster.
  const isNeutralBrightCell = (ci: number): boolean => {
    const tot = fTotal[ci];
    if (tot < 6) return false;
    return fClip[ci] / tot >= 0.32 && fHi[ci] / tot < 0.28 && fSky[ci] / tot < 0.35;
  };

  const isEnclosedByFace = (gx: number, gy: number): boolean => {
    const hasLeft =
      (gx >= 1 && fMember[gy * FG + gx - 1] !== 0) ||
      (gx >= 2 && fMember[gy * FG + gx - 2] !== 0) ||
      (gx >= 3 && fMember[gy * FG + gx - 3] !== 0);
    const hasRight =
      (gx + 1 < FG && fMember[gy * FG + gx + 1] !== 0) ||
      (gx + 2 < FG && fMember[gy * FG + gx + 2] !== 0) ||
      (gx + 3 < FG && fMember[gy * FG + gx + 3] !== 0);
    const hasUp =
      (gy >= 1 && fMember[(gy - 1) * FG + gx] !== 0) ||
      (gy >= 2 && fMember[(gy - 2) * FG + gx] !== 0) ||
      (gy >= 3 && fMember[(gy - 3) * FG + gx] !== 0);
    const hasDown =
      (gy + 1 < FG && fMember[(gy + 1) * FG + gx] !== 0) ||
      (gy + 2 < FG && fMember[(gy + 2) * FG + gx] !== 0) ||
      (gy + 3 < FG && fMember[(gy + 3) * FG + gx] !== 0);
    return (hasLeft && hasRight) && (hasUp && hasDown);
  };

  for (let step = 0; step < 2; step++) {
    const toAdd: Array<{ ci: number; tag: number }> = [];
    for (let gy = 0; gy < FG; gy++) {
      for (let gx = 0; gx < FG; gx++) {
        const ci = gy * FG + gx;
        if (fMember[ci] !== 0) continue;
        const tot = fTotal[ci];
        if (tot < 6 || fSky[ci] / tot >= 0.35) continue;

        let adjFace = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = gy + dy;
          if (ny < 0 || ny >= FG) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = gx + dx;
            if (nx < 0 || nx >= FG || (dx === 0 && dy === 0)) continue;
            if (fMember[ny * FG + nx] !== 0) adjFace++;
          }
        }
        if (adjFace === 0) continue;

        const coreFrac = fCore[ci] / tot;
        const shadowFrac = fShadow[ci] / tot;
        const hiFrac = fHi[ci] / tot;

        const joinCore = coreFrac >= 0.1;
        const joinShadow = shadowFrac >= 0.25;
        const joinWarmHi = hiFrac >= 0.32;
        const joinEnclosedClip =
          isNeutralBrightCell(ci) && (adjFace >= 5 || isEnclosedByFace(gx, gy));

        if (joinCore || joinShadow || joinWarmHi) {
          toAdd.push({ ci, tag: 2 });
        } else if (joinEnclosedClip) {
          toAdd.push({ ci, tag: 3 });
        }
      }
    }
    for (let k = 0; k < toAdd.length; k++) {
      fMember[toAdd[k].ci] = toAdd[k].tag;
    }
  }

  // Filter out pure bottom-edge shadow strips or giant shadow-only brown walls/floors
  let clusterCells = 0;
  let clusterNonBottom = 0;
  let clusterPixels = 0;
  for (let gy = 0; gy < FG; gy++) {
    for (let gx = 0; gx < FG; gx++) {
      const ci = gy * FG + gx;
      if (fMember[ci] === 0) continue;
      clusterCells++;
      if (gy <= 16) clusterNonBottom++;
      clusterPixels += fTotal[ci];
    }
  }
  const clusterFrac = clusterPixels / n;
  const shadowOnlyTooBig = coreSeedCount === 0 && clusterFrac > 0.38;
  const faceFound =
    seedCount > 0 &&
    clusterCells >= 4 &&
    clusterNonBottom >= 2 &&
    clusterFrac >= 0.012 &&
    !shadowOnlyTooBig;

  // Gather UNFILTERED luminance & blown/shadow ratios across the entire face cluster
  const faceLumas: number[] = [];
  const faceCoreITAs: number[] = [];
  let faceBlownCount = 0;
  let faceShadowCount = 0;
  if (faceFound) {
    for (let y = 0; y < h; y++) {
      const gy = Math.min(FG - 1, Math.floor((y * FG) / h));
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const gx = Math.min(FG - 1, Math.floor((x * FG) / w));
        const ci = gy * FG + gx;
        if (fMember[ci] === 0) continue;
        const i = row + x;
        const f = flags[i];
        // Include pixels that belong to skin/highlight/shadow/enclosed-clip inside face cluster;
        // exclude unenclosed pure-neutral white backdrop pixels inside boundary seed cells
        const isEnclosedCell = fMember[ci] === 3;
        const isWarmClipPx = clipWarm[i] === 2;
        const isNeutralClipPx = clipWarm[i] === 1;
        const inFaceTone =
          (f & 1) !== 0 ||
          (f & 64) !== 0 ||
          (f & 128) !== 0 ||
          isWarmClipPx ||
          (isNeutralClipPx && isEnclosedCell) ||
          (fMember[ci] === 2 && !isNeutralClipPx);
        if (!inFaceTone) continue;
        const l = lSrgbArr[i];
        faceLumas.push(l);
        if (l >= 0.84 || isWarmClipPx || (isNeutralClipPx && isEnclosedCell)) faceBlownCount++;
        if (l <= 0.32) faceShadowCount++;
        if ((f & 1) !== 0 && l >= 0.1 && l <= 0.86) {
          faceCoreITAs.push(
            Math.atan2(labLArr[i] - 50, Math.max(0.5, labBArr[i])) * (180 / Math.PI),
          );
        }
      }
    }
  }
  faceLumas.sort((a, b) => a - b);
  faceCoreITAs.sort((a, b) => a - b);

  const pickPct = (arr: number[], p: number, fallback: number) =>
    arr.length >= 16 ? arr[Math.floor(arr.length * p)] : fallback;

  const faceValid = faceFound && faceLumas.length >= 40;
  const faceMedianLuma = faceValid ? pickPct(faceLumas, 0.5, p50) : p50;
  const faceP90Luma = faceValid ? pickPct(faceLumas, 0.9, p95) : p95;
  const faceP95Luma = faceValid ? pickPct(faceLumas, 0.95, p95) : p95;
  const faceP15Luma = faceValid ? pickPct(faceLumas, 0.15, p25) : p25;
  const faceBlownPct = faceValid ? faceBlownCount / faceLumas.length : 0;
  const faceShadowPct = faceValid ? faceShadowCount / faceLumas.length : 0;

  const isOverblownFace =
    faceValid &&
    (faceBlownPct >= 0.14 || faceP90Luma >= 0.85 || faceMedianLuma >= 0.71);
  const isUnderexposedFace =
    faceValid &&
    !isOverblownFace &&
    (faceMedianLuma < 0.39 || faceShadowPct >= 0.55);
  const isSplitLitFace = isOverblownFace && (faceShadowPct >= 0.25 || faceP15Luma < 0.3);

  const hasUnrecoverableBlown = !isOverblownFace && (deadClippedPct >= 1.5 || lights.length > 0);

  // --- 16x16 Grid Salient Object & Background Separation ---
  const G = 16;
  const cellCount = G * G;
  const cellL = new Float32Array(cellCount);
  const cellA = new Float32Array(cellCount);
  const cellB = new Float32Array(cellCount);
  const cellEdge = new Float32Array(cellCount);
  const cellSkinFrac = new Float32Array(cellCount);
  const cellSkyFrac = new Float32Array(cellCount);
  const cellWhiteFrac = new Float32Array(cellCount);
  const cellSrgb = new Float32Array(cellCount);
  const cellN = new Uint16Array(cellCount);

  for (let y = 0; y < h; y++) {
    const gy = Math.min(G - 1, Math.floor((y * G) / h));
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const gx = Math.min(G - 1, Math.floor((x * G) / w));
      const ci = gy * G + gx;
      const i = row + x;
      const f = flags[i];
      if ((f & 8) !== 0) continue; // skip dead-clipped highlights
      cellL[ci] += labLArr[i];
      cellA[ci] += labAArr[i];
      cellB[ci] += labBArr[i];
      cellSrgb[ci] += lSrgbArr[i];
      if ((f & 1) !== 0 || (f & 64) !== 0) cellSkinFrac[ci] += 1;
      if ((f & 2) !== 0) cellSkyFrac[ci] += 1;
      if ((f & 16) !== 0) cellWhiteFrac[ci] += 1;
      if (x + 1 < w && y + 1 < h) {
        const dRight = Math.abs(lSrgbArr[i + 1] - lSrgbArr[i]);
        const dDown = Math.abs(lSrgbArr[i + w] - lSrgbArr[i]);
        const dChroma =
          Math.abs(labAArr[i + 1] - labAArr[i]) * 0.012 +
          Math.abs(labBArr[i + w] - labBArr[i]) * 0.012;
        cellEdge[ci] += dRight + dDown + dChroma;
      }
      cellN[ci]++;
    }
  }

  const borderL: number[] = [];
  const borderA: number[] = [];
  const borderB: number[] = [];
  for (let gy = 0; gy < G; gy++) {
    for (let gx = 0; gx < G; gx++) {
      const ci = gy * G + gx;
      const cnt = cellN[ci];
      if (cnt === 0) continue;
      cellL[ci] /= cnt;
      cellA[ci] /= cnt;
      cellB[ci] /= cnt;
      cellSrgb[ci] /= cnt;
      cellEdge[ci] /= cnt;
      cellSkinFrac[ci] /= cnt;
      cellSkyFrac[ci] /= cnt;
      cellWhiteFrac[ci] /= cnt;
      if (gx === 0 || gx === G - 1 || gy === 0 || gy === G - 1) {
        borderL.push(cellL[ci]);
        borderA.push(cellA[ci]);
        borderB.push(cellB[ci]);
      }
    }
  }

  const bgLabL = medianOf(borderL, 50);
  const bgLabA = medianOf(borderA, 0);
  const bgLabB = medianOf(borderB, 0);

  const cellSaliency = new Float32Array(cellCount);
  const salSamples: number[] = [];
  for (let gy = 0; gy < G; gy++) {
    const ny = (gy + 0.5) / G;
    for (let gx = 0; gx < G; gx++) {
      const nx = (gx + 0.5) / G;
      const ci = gy * G + gx;
      if (cellN[ci] < 4) continue;
      const dE = Math.hypot(
        (cellL[ci] - bgLabL) * 0.85,
        (cellA[ci] - bgLabA) * 1.4,
        (cellB[ci] - bgLabB) * 1.4,
      );
      const colorContrast = clamp(dE / 42, 0, 1.5);
      const edgeScore = clamp(cellEdge[ci] * 9.5, 0, 1.6);
      const dist = Math.hypot((nx - 0.5) * 1.1, (ny - 0.52) * 1.0);
      const centerPrior = Math.exp(-(dist * dist) / 0.38);
      const skinBoost = cellSkinFrac[ci] * 1.1;
      const skyPenalty = cellSkyFrac[ci] * 0.85;
      const flatWhitePenalty = cellWhiteFrac[ci] > 0.65 && edgeScore < 0.25 ? 0.55 : 0;

      const score = Math.max(
        0,
        (edgeScore * 0.48 + colorContrast * 0.42 + skinBoost * 0.38) * (0.45 + 0.55 * centerPrior) -
          skyPenalty -
          flatWhitePenalty,
      );
      cellSaliency[ci] = score;
      salSamples.push(score);
    }
  }

  salSamples.sort((a, b) => a - b);
  const salThresh =
    salSamples.length >= 24 ? salSamples[Math.floor(salSamples.length * 0.72)] : 0.2;

  const explicitObjLumas: number[] = [];
  const salientObjLumas: number[] = [];
  const bgLumas: number[] = [];
  let salWeightSum = 0;
  let salLumaWeighted = 0;
  let salCount = 0;

  for (let gy = 0; gy < G; gy++) {
    for (let gx = 0; gx < G; gx++) {
      const ci = gy * G + gx;
      if (cellN[ci] < 4) continue;
      if (cellSaliency[ci] >= salThresh && cellSkyFrac[ci] < 0.55 && salThresh > 0.08) {
        salCount++;
        const wgt = cellSaliency[ci];
        salLumaWeighted += cellSrgb[ci] * wgt;
        salWeightSum += wgt;
      } else {
        bgLumas.push(cellSrgb[ci]);
      }
    }
  }

  for (let y = 0; y < h; y++) {
    const ny = (y + 0.5) / h;
    const gy = Math.min(G - 1, Math.floor((y * G) / h));
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const nx = (x + 0.5) / w;
      const gx = Math.min(G - 1, Math.floor((x * G) / w));
      const i = row + x;
      const f = flags[i];
      if ((f & 8) !== 0) continue; // skip dead-clipped highlights
      const lSrgb = lSrgbArr[i];
      const inExplicit =
        subjectBoxes.length > 0 &&
        subjectBoxes.some((bx) => nx >= bx.x && nx <= bx.x + bx.w && ny >= bx.y && ny <= bx.y + bx.h);
      if (inExplicit) {
        explicitObjLumas.push(lSrgb);
      } else {
        const ci = gy * G + gx;
        if (cellN[ci] >= 4 && cellSaliency[ci] >= salThresh && cellSkyFrac[ci] < 0.55 && (f & 2) === 0) {
          salientObjLumas.push(lSrgb);
        }
      }
    }
  }

  explicitObjLumas.sort((a, b) => a - b);
  salientObjLumas.sort((a, b) => a - b);
  bgLumas.sort((a, b) => a - b);
  skinLumas.sort((a, b) => a - b);
  skinITAs.sort((a, b) => a - b);
  skyLumas.sort((a, b) => a - b);
  vividLumas.sort((a, b) => a - b);

  const salMedian = pickPct(salientObjLumas, 0.5, salWeightSum > 0 ? salLumaWeighted / salWeightSum : p50);
  const bgMedian = pickPct(bgLumas, 0.5, p50);
  const skyP85 = pickPct(skyLumas, 0.85, p95);
  const skinMedian = pickPct(skinLumas, 0.5, p50);
  const skinITA =
    faceCoreITAs.length >= 20
      ? faceCoreITAs[Math.floor(faceCoreITAs.length * 0.5)]
      : skinITAs.length >= 24 && !isOverblownFace && !isUnderexposedFace
        ? skinITAs[Math.floor(skinITAs.length * 0.5)]
        : 30;

  // Classify dominant color & scene attributes
  const hasPortrait =
    faceValid ||
    scene.scene === 'portrait' ||
    scene.subjectType === 'human' ||
    Boolean(scene.skinTone) ||
    (skinPct >= 3.2 && skinLumas.length >= 28);
  const hasBlueSky = skyPct >= 10 && skyLumas.length >= 40;
  const hasFoliage = foliagePct >= 18;
  const isSnowOrHighKey =
    scene.scene === 'high_key' || (whiteBgPct >= 28 && p50 >= 0.54 && !hasPortrait);
  const isWarmScene = warmPct >= 16 && !hasPortrait;
  const isVividObject = vividPct >= 18 && !hasPortrait && !hasFoliage && !hasBlueSky;
  const isNight =
    !isUnderexposedFace &&
    (scene.scene === 'night_lights' ||
      scene.scene === 'low_key' ||
      (p50 < 0.23 && p95 < 0.68 && whiteBgPct < 10));
  const isBacklit =
    scene.scene === 'backlit' ||
    scene.sceneLabel.toLowerCase().includes('backlit') ||
    (isUnderexposedFace && (bgMedian > faceMedianLuma + 0.18 || hasBlueSky || whiteBgPct >= 8 || p95 > 0.76)) ||
    (salCount >= 6 && bgMedian > salMedian + 0.16 && salMedian < 0.43 && (hasBlueSky || whiteBgPct >= 8 || p95 > 0.78));

  // Skin-tone aware target luminance using ITA° (Individual Typology Angle)
  const skinTargetSrgb = hasPortrait
    ? skinITA > 41
      ? isOverblownFace || isUnderexposedFace
        ? 0.6
        : 0.63 // light / very light skin
      : skinITA > 10
        ? isOverblownFace || isUnderexposedFace
          ? 0.55
          : 0.56 // medium / olive / tan skin
        : 0.49 // deep / dark skin
    : 0.55;

  // Object- & color-aware metered luminance + target luminance
  let meteredSubjectSrgb = salMedian;
  let targetMid = 0.5;
  let meterSourceTag = 'object';

  if (isOverblownFace) {
    meteredSubjectSrgb = faceMedianLuma * 0.75 + faceP90Luma * 0.25;
    targetMid = skinTargetSrgb;
    meterSourceTag = 'overblown face';
  } else if (isUnderexposedFace) {
    meteredSubjectSrgb = faceMedianLuma;
    targetMid = skinTargetSrgb;
    meterSourceTag = 'underexposed face';
  } else if (explicitObjLumas.length >= 24) {
    meteredSubjectSrgb = pickPct(explicitObjLumas, 0.5, salMedian);
    targetMid = hasPortrait ? skinTargetSrgb : isBacklit ? 0.52 : 0.5;
    meterSourceTag = 'subject';
  } else if (faceValid) {
    meteredSubjectSrgb = faceMedianLuma * 0.8 + salMedian * 0.2;
    targetMid = skinTargetSrgb;
    meterSourceTag = skinITA > 41 ? 'light skin' : skinITA > 10 ? 'skin' : 'deep skin';
  } else if (hasPortrait && skinLumas.length >= 28) {
    meteredSubjectSrgb = skinMedian * 0.72 + salMedian * 0.28;
    targetMid = skinTargetSrgb;
    meterSourceTag = skinITA > 41 ? 'light skin' : skinITA > 10 ? 'skin' : 'deep skin';
  } else if (isSnowOrHighKey) {
    meteredSubjectSrgb = p50 * 0.55 + salMedian * 0.45;
    targetMid = clamp(Math.max(0.62, p50 * 0.98), 0.6, 0.74);
    meterSourceTag = 'high-key';
  } else if (isNight) {
    meteredSubjectSrgb = salCount >= 6 ? salMedian * 0.65 + p50 * 0.35 : p50;
    targetMid = isBacklit ? 0.38 : 0.32;
    meterSourceTag = 'night';
  } else if (hasFoliage && !isBacklit) {
    meteredSubjectSrgb = salMedian * 0.6 + p50 * 0.4;
    targetMid = 0.46;
    meterSourceTag = 'foliage';
  } else if (isWarmScene && !isBacklit) {
    meteredSubjectSrgb = salMedian * 0.7 + p50 * 0.3;
    targetMid = 0.48;
    meterSourceTag = 'warm scene';
  } else if (isVividObject) {
    const vividMed = pickPct(vividLumas, 0.5, salMedian);
    meteredSubjectSrgb = salMedian * 0.6 + vividMed * 0.4;
    targetMid = 0.5;
    meterSourceTag = 'color object';
  } else if (hasBlueSky && salCount >= 4) {
    meteredSubjectSrgb = salMedian;
    targetMid = isBacklit ? 0.52 : 0.49;
    meterSourceTag = 'sky + object';
  } else {
    meteredSubjectSrgb = salCount >= 4 ? salMedian * 0.72 + p50 * 0.28 : p50;
    targetMid = isBacklit ? 0.52 : 0.5;
  }

  const dynRange = p95 - p05;
  // Strict face highlight ceiling so auto exposure NEVER pushes bright cheeks/forehead into clipping
  const skinP90Srgb = pickPct(skinLumas, 0.9, faceP90Luma);
  const safeFaceP90Lin = skinITA > 41 ? 0.58 : skinITA > 10 ? 0.52 : 0.46;
  const safeFaceP95Lin = skinITA > 41 ? 0.66 : skinITA > 10 ? 0.6 : 0.54;
  const faceHighlightRef = faceValid ? Math.max(faceP90Luma, faceP95Luma * 0.94) : skinP90Srgb;
  const hasFaceHighlightGuard = faceValid || (hasPortrait && skinLumas.length >= 24);
  const maxFaceSafeEv = hasFaceHighlightGuard
    ? Math.min(
        Math.log2(safeFaceP90Lin / Math.max(0.03, srgbToLinear(faceHighlightRef))),
        Math.log2(safeFaceP95Lin / Math.max(0.03, srgbToLinear(faceValid ? faceP95Luma : skinP90Srgb))),
      )
    : 4.0;

  let exposure = 0;

  if (isOverblownFace) {
    const medEv = Math.log2(
      Math.max(0.02, srgbToLinear(targetMid)) / Math.max(0.04, srgbToLinear(faceMedianLuma)),
    );
    const p90Ev = Math.log2(
      srgbToLinear(0.77) / Math.max(0.08, srgbToLinear(faceP90Luma)),
    );
    const severity = clamp(
      Math.max(faceBlownPct * 1.35, (faceP90Luma - 0.8) * 3.2, (faceMedianLuma - 0.66) * 2.8),
      0.16,
      1.0,
    );
    // For split-lit faces (blown cheek + shadowed cheek), use a gentler global EV drop and let monotonic highlights/shadows balance both sides
    const desiredEv = isSplitLitFace
      ? Math.min(medEv * 0.58, p90Ev * 0.55)
      : Math.min(medEv * 0.85, p90Ev * 0.8) - severity * 0.2;
    exposure = Number(clamp(Math.min(desiredEv, -0.3), -1.65, -0.3).toFixed(2));
  } else if (isUnderexposedFace) {
    const faceEv = Math.log2(
      Math.max(0.02, srgbToLinear(targetMid)) / Math.max(0.008, srgbToLinear(faceMedianLuma)),
    );
    // Prefer balanced EV + clean monotonic shadow lift over blasting global exposure upward
    const softCeiling = faceP90Luma < 0.32 ? 1.65 : 1.45;
    const bgGuard =
      hasBlueSky || p95 > 0.82 ? Math.min(faceEv * 0.68, softCeiling - 0.1) : faceEv * 0.72;
    // Enforce strict highlight ceiling so forehead/cheek highlights NEVER blow out during recovery
    exposure = Number(clamp(Math.min(bgGuard, maxFaceSafeEv), 0.1, softCeiling).toFixed(2));
  } else {
    const rawEv = Math.log2(
      Math.max(0.02, srgbToLinear(targetMid)) / Math.max(0.015, srgbToLinear(meteredSubjectSrgb)),
    );
    const protectP = hasBlueSky ? Math.max(skyP85, p95) : p98Safe(p95, p99);
    const maxSafeEv = hasUnrecoverableBlown
      ? hasFaceHighlightGuard
        ? Math.min(1.15, maxFaceSafeEv)
        : 1.35
      : Math.log2((hasBlueSky ? 0.9 : 0.92) / Math.max(0.18, srgbToLinear(protectP)));
    const evBlend = isNight ? 0.5 : hasPortrait ? 0.74 : isBacklit ? 0.72 : 0.7;
    const evFloor = isNight ? -0.35 : -1.25;
    const evCeiling = isNight ? 0.95 : isSnowOrHighKey ? 1.05 : hasFaceHighlightGuard ? 1.35 : 1.65;
    // Never add clipping allowance bonus when a face/skin is present
    const clipBonus = hasFaceHighlightGuard ? 0.0 : isBacklit || hasUnrecoverableBlown ? 0.24 : 0.14;
    const cappedEv = Math.min(rawEv * evBlend, maxSafeEv + clipBonus, maxFaceSafeEv);
    exposure = Number(clamp(cappedEv, evFloor, evCeiling).toFixed(2));
  }

  const expGain = Math.pow(2, exposure);
  const estP99 = Math.min(1.5, srgbToLinear(p99) * expGain);
  const estP95 = Math.min(1.3, srgbToLinear(p95) * expGain);
  const estP05 = Math.max(0, srgbToLinear(p05) * expGain);
  const estFaceP90 = Math.min(1.5, srgbToLinear(faceP90Luma) * expGain);

  // 2. Highlights & Shadows (calibrated for strictly monotonic zone curves)
  let highlights = 0;
  if (isOverblownFace) {
    const hiStrength = clamp(
      Math.round(52 + faceBlownPct * 48 + Math.max(0, estFaceP90 - 0.45) * 42 + (isSplitLitFace ? 10 : 0)),
      52,
      90,
    );
    highlights = -hiStrength;
  } else if (isUnderexposedFace) {
    if (estP99 > 0.7 || hasBlueSky || isBacklit || p95 > 0.72) {
      highlights = -clamp(Math.round(28 + Math.max(0, estP99 - 0.6) * 50 + (isBacklit ? 14 : 0)), 28, 72);
    } else if (estFaceP90 > 0.48 || estP95 > 0.6) {
      highlights = -clamp(Math.round((Math.max(estFaceP90, estP95) - 0.44) * 55), 10, 42);
    }
  } else if (hasFaceHighlightGuard && estFaceP90 > 0.5) {
    highlights = -clamp(Math.round((estFaceP90 - 0.44) * 85), 12, 58);
  } else if (hasUnrecoverableBlown) {
    highlights = isBacklit ? -48 : -36;
  } else if (hasBlueSky && skyP85 * Math.pow(2, exposure * 0.5) > 0.68) {
    highlights = -clamp(Math.round((estP99 - 0.55) * 76), 18, 56);
  } else if (estP99 > 0.76) {
    highlights = -clamp(Math.round((estP99 - 0.58) * 78), 14, 62);
  } else if (estP95 < 0.5 && !isNight) {
    highlights = clamp(Math.round((0.56 - estP95) * 32), 4, 16);
  }

  let shadows = 0;
  if (isUnderexposedFace) {
    // Lean on monotonic shadow lift whenever exposure was capped to protect face highlights
    const evGapBoost = Math.max(0, 0.9 - exposure) * 24;
    shadows = clamp(
      Math.round(42 + (0.42 - Math.min(0.42, faceMedianLuma)) * 115 + faceShadowPct * 16 + evGapBoost),
      42,
      86,
    );
  } else if (isOverblownFace && isSplitLitFace) {
    shadows = clamp(Math.round(28 + faceShadowPct * 44 + Math.max(0, 0.34 - faceP15Luma) * 40), 28, 58);
  } else if (isOverblownFace && (p25 < 0.28 || faceP15Luma < 0.32)) {
    shadows = clamp(Math.round((0.35 - Math.min(p25, faceP15Luma)) * 80), 12, 42);
  } else if (hasFaceHighlightGuard && faceMedianLuma < 0.46 && exposure < 0.35) {
    shadows = clamp(Math.round((0.48 - faceMedianLuma) * 145), 14, 56);
  } else if (p25 < 0.3 || isBacklit || (hasUnrecoverableBlown && meteredSubjectSrgb < 0.5)) {
    shadows = clamp(
      Math.round((0.35 - Math.min(p25, meteredSubjectSrgb)) * 95 + (isBacklit ? 16 : 0)),
      8,
      hasPortrait ? 46 : 52,
    );
  } else if (p05 > 0.16 && !isNight && !isSnowOrHighKey) {
    shadows = -clamp(Math.round((p05 - 0.12) * 50), 2, 12);
  }
  if (isNight) {
    shadows = clamp(Math.round(shadows * 0.65), 0, 28);
  }

  // 3. Whites & Blacks
  let whites = hasPortrait ? 8 : isSnowOrHighKey ? 16 : 12;
  if (isOverblownFace) {
    whites = -clamp(Math.round(12 + faceBlownPct * 42 + Math.max(0, faceP90Luma - 0.85) * 60), 12, 42);
  } else if (isUnderexposedFace) {
    whites = estP99 > 0.9 ? -clamp(Math.round((estP99 - 0.85) * 30), 4, 22) : 2;
  } else if (hasUnrecoverableBlown) {
    whites = 4;
  } else if (hasBlueSky && estP99 > 0.92) {
    whites = 2;
  } else if (p99 < 0.94 && !isNight) {
    whites = clamp(Math.round((0.96 - p99) * 100 + 8), 8, hasPortrait ? 22 : 30);
  } else if (estP99 > 1.12) {
    whites = -4;
  } else if (isNight) {
    whites = 4;
  }

  // --- Intelligent Dark-Object Detection ("things supposed to be dark": black hair, clothes, tires, crevices) ---
  // Tracks low-chroma non-skin dark pixels clustered on the 20x20 grid so a hazy lifted black jacket/hair
  // is pulled back down to crisp rich black while skin tones (above 0.08 linear) stay 100% untouched.
  const darkObjLumas: number[] = [];
  const DG = 20;
  const dCellDark = new Uint16Array(DG * DG);
  const dCellTot = new Uint16Array(DG * DG);
  for (let y = 0; y < h; y++) {
    const gy = Math.min(DG - 1, Math.floor((y * DG) / h));
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const gx = Math.min(DG - 1, Math.floor((x * DG) / w));
      const ci = gy * DG + gx;
      const i = row + x;
      const f = flags[i];
      dCellTot[ci]++;
      const l = lSrgbArr[i];
      // Exclude core skin, shadow skin, and blue sky so dark faces are NEVER mistaken for black objects
      if (l <= 0.3 && (f & 1) === 0 && (f & 64) === 0 && (f & 2) === 0) {
        const chroma = Math.hypot(labAArr[i], labBArr[i]);
        if (chroma <= 15) {
          dCellDark[ci]++;
        }
      }
    }
  }
  for (let y = 0; y < h; y++) {
    const gy = Math.min(DG - 1, Math.floor((y * DG) / h));
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const gx = Math.min(DG - 1, Math.floor((x * DG) / w));
      const ci = gy * DG + gx;
      if (dCellTot[ci] < 6 || dCellDark[ci] / dCellTot[ci] < 0.28) continue;
      const i = row + x;
      const f = flags[i];
      const l = lSrgbArr[i];
      if (l <= 0.3 && (f & 1) === 0 && (f & 64) === 0 && (f & 2) === 0) {
        if (Math.hypot(labAArr[i], labBArr[i]) <= 15) {
          darkObjLumas.push(l);
        }
      }
    }
  }
  darkObjLumas.sort((a, b) => a - b);
  const hasDarkObjects = darkObjLumas.length >= Math.max(40, n * 0.015);
  const darkAnchorSrgb = hasDarkObjects ? darkObjLumas[Math.floor(darkObjLumas.length * 0.28)] : p01;
  // Project dark anchor through exposure + monotonic shadow lift so we see if lifting shadows made black things hazy!
  let estDarkLin = srgbToLinear(darkAnchorSrgb) * expGain;
  if (estDarkLin > 1e-5 && estDarkLin < 0.19 && shadows > 0) {
    const u = clamp(estDarkLin / 0.19, 0, 1);
    const s = clamp(shadows / 100, 0, 1);
    estDarkLin = clamp((u + s * 1.75 * u * (1 - u) * (1 - u)) * 0.19, 0, 0.19);
  }
  const hasSceneContrast = p95 - darkAnchorSrgb >= 0.28;
  const darkDistinctFromFace = !faceValid || darkAnchorSrgb < faceMedianLuma - 0.08;
  const hazyDarkObjects =
    hasDarkObjects &&
    hasSceneContrast &&
    darkDistinctFromFace &&
    estDarkLin > 0.0055 &&
    estDarkLin < 0.095;

  // Skin-safe deep black anchoring: blacks curve ONLY affects [0, 0.08] linear (< 0.31 sRGB),
  // so well-exposed skin tones stay 100% untouched. Soften slightly only if deep skin sits near blacks.
  const deepSkinNearBlack = faceValid && faceP15Luma < 0.28;
  let blacks = hasPortrait ? -6 : hasFoliage ? -10 : -8;
  let anchoredDarkObjects = false;
  if (hazyDarkObjects) {
    // Target crisp rich black (~0.0035..0.008 linear -> ~0.04..0.08 sRGB) without crushing deep skin
    const targetDarkLin = deepSkinNearBlack ? 0.01 : isNight ? 0.006 : 0.004;
    const hazeExcess = Math.max(0, estDarkLin - targetDarkLin);
    // Solve approximate monotonic blacks pull: u_out = u + (b * 0.88) * u * (1 - u)^2
    const u = clamp(estDarkLin / 0.08, 0.02, 0.92);
    const uTarget = clamp(targetDarkLin / 0.08, 0.01, u);
    const denom = Math.max(0.02, 0.88 * u * (1 - u) * (1 - u));
    const solvedPull = Math.round(((u - uTarget) / denom) * 100);
    const maxBlackPull = deepSkinNearBlack ? 42 : isNight ? 36 : 82;
    blacks = -clamp(Math.max(solvedPull, Math.round(hazeExcess * 1250 + 18)), 18, maxBlackPull);
    anchoredDarkObjects = blacks <= -20;
  } else if (isUnderexposedFace && !hasDarkObjects) {
    blacks = clamp(Math.round(4 + Math.max(0, 0.25 - faceMedianLuma) * 40), 4, 14);
  } else if (isOverblownFace && isSplitLitFace) {
    blacks = clamp(Math.round(2 + faceShadowPct * 12), 2, 8);
  } else if (p01 > 0.04) {
    blacks = -clamp(Math.round((p01 - 0.025) * 180 + 8), 8, deepSkinNearBlack ? 26 : 56);
    anchoredDarkObjects = blacks <= -20;
  } else if (estP05 < 0.008 && !isNight && !hasDarkObjects) {
    blacks = clamp(Math.round((0.014 - estP05) * 650), 4, 12);
  }

  // 4. Contrast, Dehaze & Clarity
  let contrast = hasPortrait ? 2 : hasFoliage ? 6 : 4;
  if (isOverblownFace || isUnderexposedFace) {
    contrast = dynRange < 0.45 ? 2 : 0;
  } else if (dynRange < 0.56) {
    contrast = clamp(Math.round((0.64 - dynRange) * 28 + 2), 2, hasPortrait ? 6 : 10);
  } else if (dynRange > 0.8) {
    contrast = hasPortrait ? 0 : 2;
  }

  const dehaze =
    isOverblownFace || isUnderexposedFace
      ? 0
      : hasBlueSky && p05 > 0.08 && dynRange < 0.68
        ? clamp(Math.round((p05 - 0.06) * 85 + 4), 4, 16)
        : p05 > 0.1 && dynRange < 0.62
          ? clamp(Math.round((p05 - 0.08) * 90), 2, hasPortrait ? 8 : 14)
          : 0;
  const clarity =
    isOverblownFace
      ? 0
      : isUnderexposedFace
        ? 1
        : hasPortrait
          ? 2
          : isNight
            ? 8
            : clamp(Math.round((0.7 - dynRange) * 16 + 4), 4, 10);

  // 5. Intelligent Multi-Cue White Balance (catches blue/green/orange face casts & histogram skew)
  const wbEst = estimateAutoWhiteBalance(canvas, autoBase, autoBaseEnabled);
  let warmth = 0;
  let tint = 0;
  if (wbEst.isOff || Math.abs(wbEst.warmth) >= 4 || Math.abs(wbEst.tint) >= 4) {
    // Stronger correction when a genuine cast (especially on a face or across the whole histogram) is detected;
    // gentler on intentional golden-hour / sunset scenes.
    const wbStrength = wbEst.faceCastDetected
      ? 0.9
      : isWarmScene
        ? 0.25
        : wbEst.isOff
          ? clamp(0.5 + wbEst.confidence * 0.35, 0.5, 0.85)
          : 0.25;
    warmth = clamp(
      Math.round(wbEst.warmth * wbStrength),
      isOverblownFace && !wbEst.faceCastDetected ? -4 : -48,
      48,
    );
    tint = clamp(Math.round(wbEst.tint * Math.max(wbStrength, 0.3)), -38, 38);
    if (Math.abs(warmth) <= 2) warmth = 0;
    if (Math.abs(tint) <= 2) tint = 0;
  }

  // 6. Vibrance & Saturation: restore washed-out overblown skin subtly without overcooking vivid scenes
  let vibrance = hasPortrait ? 8 : hasFoliage || isVividObject ? 6 : 12;
  if (isOverblownFace) {
    vibrance = clamp(Math.round(8 + faceBlownPct * 14), 8, 16);
  } else if (avgSat < 0.34) {
    vibrance = clamp(Math.round((0.38 - avgSat) * 68 + 4), 6, hasPortrait ? 14 : 22);
  } else if (avgSat > 0.54) {
    vibrance = -clamp(Math.round((avgSat - 0.5) * 32), 0, 12);
  }
  const saturation = hasPortrait
    ? avgSat > 0.56
      ? -4
      : 0
    : avgSat < 0.24
      ? 5
      : avgSat > 0.62
        ? -6
        : 0;
  const sharpen = isOverblownFace ? 8 : isUnderexposedFace ? 8 : hasPortrait ? 10 : hasFoliage ? 16 : 14;

  const tags: string[] = [meterSourceTag];
  if (wbEst.faceCastDetected) tags.push(wbEst.castLabel);
  else if (isSplitLitFace) tags.push('split light');
  else if (isBacklit) tags.push('backlit');
  else if (hasBlueSky && !meterSourceTag.includes('sky')) tags.push('blue sky');
  if (anchoredDarkObjects) tags.push('deep blacks');
  else if (hasUnrecoverableBlown && !tags.includes('backlit')) tags.push('hdr recover');
  if (Math.abs(exposure) >= 0.05) tags.push(`${exposure > 0 ? '+' : ''}${exposure.toFixed(2)} EV`);

  return {
    patch: {
      exposure,
      contrast,
      highlights,
      shadows,
      whites,
      blacks,
      warmth,
      tint,
      vibrance,
      saturation,
      clarity,
      dehaze,
      sharpen,
    },
    summary: `Auto (${tags.slice(0, 3).join(' · ')})`,
  };
}

function p98Safe(p95: number, p99: number): number {
  return p95 * 0.45 + p99 * 0.55;
}
