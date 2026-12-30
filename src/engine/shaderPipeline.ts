import { sampleLutTrilinear } from './cubeLut';
import { PROFILE_MAP } from './profiles';
import { buildCurveLut256, packToneCurveRgba, toneCurveKey } from './toneCurve';
import {
  Adjustments,
  AutoBase,
  createDefaultAdjustments,
  DEFAULT_AUTO_BASE,
  FilmProfile,
  hasAnyGradingEdit,
  hasAnyHslEdit,
  hasAnyToneCurveEdit,
  HSL_CHANNELS,
  LinearHdrBuffer,
  LutData,
  MaskItem,
  Mat3,
} from './types';

export interface PackedMaskTexData {
  w: number;
  h: number;
  data: Uint8Array;
}

export interface RenderParams {
  profileId: FilmProfile['id'];
  adjustments: Adjustments;
  autoBase: AutoBase;
  autoBaseEnabled: boolean;
  lut: LutData | null;
  lutStrength: number;
  compareOriginal: boolean;
  showClipping?: boolean;
  masks?: MaskItem[];
  maskTex0?: PackedMaskTexData | null;
  maskTex1?: PackedMaskTexData | null;
  maskTexToken?: number;
  maskOverlayIndex?: number; // -1 = off, 0..7 = enabled mask index
  maskOverlayMode?: 'red' | 'bw';
  /** Optional linear floating-point RAW source (preserves 14-bit sensor highlight & shadow headroom). */
  linearSource?: LinearHdrBuffer;
}

function toColumnMajor(m: Mat3): Float32Array {
  return new Float32Array([
    m[0], m[3], m[6],
    m[1], m[4], m[7],
    m[2], m[5], m[8],
  ]);
}

function hueToTintRgb(deg: number, sat: number): [number, number, number] {
  const s = Math.max(0, Math.min(1, sat / 100));
  if (s < 0.001) return [0, 0, 0];
  const h = (((deg % 360) + 360) % 360) / 60;
  const x = 1 - Math.abs((h % 2) - 1);
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 1) { r = 1; g = x; }
  else if (h < 2) { r = x; g = 1; }
  else if (h < 3) { g = 1; b = x; }
  else if (h < 4) { g = x; b = 1; }
  else if (h < 5) { r = x; b = 1; }
  else { r = 1; b = x; }
  // Center tint around zero luminance shift so grading shifts hue cleanly
  const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return [(r - l) * s * 0.42, (g - l) * s * 0.42, (b - l) * s * 0.42];
}

// ============================================================================
// GLSL ES 1.00 SHADERS
// Uses highp when supported + branch-safe pow (no 0^y / subnormal NaNs).
// ============================================================================

const PRECISION_HEADER = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
`;

const VERTEX_SHADER = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const COMMON_MATH_GLSL = `
float safePow1(float x, float y) {
  if (x <= 0.00025) return 0.0;
  return exp2(y * log2(x));
}

vec3 safePow3(vec3 x, vec3 y) {
  return vec3(
    safePow1(x.r, y.r),
    safePow1(x.g, y.g),
    safePow1(x.b, y.b)
  );
}

vec3 srgbToLinear(vec3 c) {
  vec3 cl = clamp(c, 0.0, 1.0);
  vec3 low = cl / 12.92;
  vec3 high = safePow3((cl + 0.055) / 1.055, vec3(2.4));
  return mix(low, high, step(vec3(0.04045), cl));
}

vec3 linearToSrgb(vec3 c) {
  vec3 cl = clamp(c, 0.0, 1.0);
  vec3 low = cl * 12.92;
  vec3 high = 1.055 * safePow3(cl, vec3(1.0 / 2.4)) - 0.055;
  return clamp(mix(low, high, step(vec3(0.0031308), cl)), 0.0, 1.0);
}

// Decodes texture sample into scene-referred linear light:
// encoding 0 = 8-bit sRGB, encoding 1 = true linear float RGBA, encoding 2 = sqrt-HDR [0..4.0]
vec3 decodeSourceLinear(vec3 raw, float encoding) {
  if (encoding > 1.5) {
    vec3 c = max(raw, vec3(0.0));
    return c * c * 4.0;
  }
  if (encoding > 0.5) {
    return max(raw, vec3(0.0));
  }
  return srgbToLinear(raw);
}

vec3 softPreviewRolloff(vec3 lin) {
  vec3 v = max(lin, vec3(0.0));
  vec3 excess = max(v - vec3(0.85), vec3(0.0));
  return mix(v, vec3(0.85) + (0.15 * excess) / (vec3(0.15) + excess), step(vec3(0.85), v));
}

float luma709(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

vec3 rgbToHsl(vec3 c) {
  float mx = max(c.r, max(c.g, c.b));
  float mn = min(c.r, min(c.g, c.b));
  float d = mx - mn;
  float l = 0.5 * (mx + mn);
  float s = 0.0;
  float h = 0.0;
  if (d > 0.0001) {
    s = d / max(0.0001, 1.0 - abs(2.0 * l - 1.0));
    if (mx == c.r) h = mod((c.g - c.b) / d + 6.0, 6.0);
    else if (mx == c.g) h = (c.b - c.r) / d + 2.0;
    else h = (c.r - c.g) / d + 4.0;
    h /= 6.0;
  }
  return vec3(h, s, l);
}

float hue2rgb(float p, float q, float t) {
  float tt = t;
  if (tt < 0.0) tt += 1.0;
  if (tt > 1.0) tt -= 1.0;
  if (tt < 1.0 / 6.0) return p + (q - p) * 6.0 * tt;
  if (tt < 0.5) return q;
  if (tt < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - tt) * 6.0;
  return p;
}

vec3 hslToRgb(vec3 hsl) {
  float h = hsl.x;
  float s = clamp(hsl.y, 0.0, 1.0);
  float l = clamp(hsl.z, 0.0, 1.0);
  if (s < 0.0001) return vec3(l);
  float q = l < 0.5 ? l * (1.0 + s) : l + s - l * s;
  float p = 2.0 * l - q;
  return vec3(
    hue2rgb(p, q, h + 1.0 / 3.0),
    hue2rgb(p, q, h),
    hue2rgb(p, q, h - 1.0 / 3.0)
  );
}

float hueDist(float h, float center) {
  float d = abs(h - center);
  return min(d, 1.0 - d);
}

vec3 applyWhiteBalance(vec3 lin, float warmth, float tint) {
  float w = warmth * 0.85;
  float t = tint * 0.85;
  vec3 gain = vec3(
    exp2(w * 0.72 + t * 0.42),
    exp2(-abs(w) * 0.04 - t * 0.58),
    exp2(-w * 0.72 + t * 0.42)
  );
  return lin * gain;
}

vec3 applyToneZones(vec3 lin, float highlights, float shadows) {
  vec3 c = max(lin, vec3(0.0));
  float l = luma709(c);
  if (l <= 1e-5) {
    return c;
  }

  float lOut = l;

  // Strictly monotonic, C1-smooth SHADOW curve isolated to [0, 0.19] linear (below middle grey / skin).
  // Uses g(u) = u + k*u*(1-u)^2 with g(0)=0, g(1)=1, g'(1)=1, g'(u) > 0 everywhere for k in (-1, 3).
  // Shadows can NEVER overtake midtones no matter how far the slider is pushed.
  const float S_END = 0.19;
  if (lOut < S_END && abs(shadows) > 0.001) {
    float u = clamp(lOut / S_END, 0.0, 1.0);
    float s = clamp(shadows, -1.0, 1.0);
    float k = s >= 0.0 ? s * 1.75 : s * 0.85;
    float uOut = u + k * u * (1.0 - u) * (1.0 - u);
    lOut = clamp(uOut * S_END, 0.0, S_END);
  }

  // Strictly monotonic, C1-smooth HIGHLIGHT curve isolated to (0.36, inf) linear (above skin midtones).
  // Recovery uses d/(1 + k*d) -> g(0)=0, g'(0)=1, g'(d)=1/(1+k*d)^2 > 0 everywhere.
  // Highlights can NEVER drop below midtones or invert brighter tones below darker ones.
  const float H_START = 0.36;
  if (lOut > H_START && abs(highlights) > 0.001) {
    float d = lOut - H_START;
    float h = clamp(highlights, -1.0, 1.0);
    float dOut = d;
    if (h < 0.0) {
      float rec = -h;
      dOut = d / (1.0 + rec * 1.85 * d);
    } else {
      dOut = d * (1.0 + h * 1.15 * (d / (d + 0.35)));
    }
    lOut = H_START + max(dOut, 0.0);
  }

  // Scale RGB by luminance ratio to preserve natural hue & skin chromaticity without plastic shifts
  float prePeak = max(c.r, max(c.g, c.b));
  float ratio = clamp(lOut / l, 0.0, 6.0);
  c *= ratio;

  // Only soften extreme clipped HDR channel spikes (never desaturate normal skin highlights)
  if (highlights < -0.001 && prePeak > 1.0 && l > 0.52) {
    float rec = clamp(-highlights, 0.0, 1.0);
    float lPost = luma709(c);
    float peakPost = max(c.r, max(c.g, c.b));
    float chroma = peakPost - min(c.r, min(c.g, c.b));
    float desat = smoothstep(1.0, 1.85, prePeak) * smoothstep(0.08, 0.55, chroma) * rec * 0.28;
    c = mix(c, vec3(lPost), desat);
  }

  return clamp(c, 0.0, 16.0);
}

vec3 applyWhitesBlacks(vec3 lin, float whites, float blacks) {
  vec3 c = max(lin, vec3(0.0));
  float l = luma709(c);
  if (l <= 1e-5 && blacks <= 0.001) {
    return c;
  }

  float lOut = l;

  // Strictly monotonic BLACKS curve isolated to [0, 0.08] linear (deep toe only)
  const float B_END = 0.08;
  if (lOut < B_END && abs(blacks) > 0.001) {
    float u = clamp(lOut / B_END, 0.0, 1.0);
    float b = clamp(blacks, -1.0, 1.0);
    float k = b >= 0.0 ? b * 1.55 : b * 0.88;
    float uOut = u + k * u * (1.0 - u) * (1.0 - u);
    float toeLift = b > 0.0 ? b * 0.01 * (1.0 - u) * (1.0 - u) * (1.0 - u) : 0.0;
    lOut = clamp(uOut * B_END + toeLift, 0.0, B_END);
  }

  // Strictly monotonic WHITES curve isolated to (0.52, inf) linear (specular/bright whites only)
  const float W_START = 0.52;
  if (lOut > W_START && abs(whites) > 0.001) {
    float d = lOut - W_START;
    float w = clamp(whites, -1.0, 1.0);
    float dOut = d;
    if (w < 0.0) {
      dOut = d / (1.0 + (-w) * 1.65 * d);
    } else {
      dOut = d * (1.0 + w * 1.35 * (d / (d + 0.30)));
    }
    lOut = W_START + max(dOut, 0.0);
  }

  if (l > 1e-5) {
    c *= clamp(lOut / l, 0.0, 6.0);
  } else {
    c = vec3(lOut);
  }

  return clamp(c, 0.0, 16.0);
}

vec3 applyHDCurve(vec3 x, vec3 toe, vec3 gamma, vec3 shoulder, vec3 dMin, vec3 dMax) {
  vec3 v = max(x, vec3(0.0));
  vec3 toeLifted = v + toe * 0.075 * exp(-v * 6.5);
  vec3 pivoted = 0.18 * safePow3(toeLifted / 0.18, clamp(gamma, vec3(0.2), vec3(4.0)));
  vec3 sh = clamp(shoulder, vec3(0.0), vec3(1.2));
  vec3 compressed = pivoted / (1.0 + sh * max(pivoted - 0.18, vec3(0.0)) * 0.85);
  vec3 whiteRef = 1.0 / (1.0 + sh * 0.82 * 0.85);
  vec3 shaped = mix(pivoted, compressed / mix(vec3(1.0), whiteRef, 0.58), step(vec3(0.001), sh));
  return max(dMin + shaped * (dMax - dMin), vec3(0.0));
}
`;

const BRIGHT_EXTRACT_FRAG = `
${PRECISION_HEADER}
varying vec2 vUv;
uniform sampler2D uImage;
uniform float uExposure;
uniform float uAutoEv;
uniform float uSourceEncoding;
${COMMON_MATH_GLSL}
void main() {
  vec3 lin = decodeSourceLinear(texture2D(uImage, vUv).rgb, uSourceEncoding);
  lin *= exp2(clamp(uAutoEv + uExposure, -4.0, 4.0));
  float peak = max(luma709(lin), max(lin.r, max(lin.g, lin.b)));
  float excess = max(peak - 0.85, 0.0);
  float haloEnergy = excess / (0.18 + excess);
  float lum = luma709(lin);
  float bloomMask = smoothstep(0.45, 0.92, max(lum, peak * 0.85));
  vec3 bloomRgb = clamp(lin, 0.0, 2.0) * bloomMask * 0.65;
  gl_FragColor = vec4(clamp(bloomRgb, 0.0, 1.0), clamp(haloEnergy, 0.0, 1.0));
}
`;

const BLUR_FRAG = `
${PRECISION_HEADER}
varying vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uDirection;
uniform vec2 uTexelSize;
void main() {
  vec2 stepUv = uDirection * uTexelSize;
  vec4 sum = texture2D(uTex, vUv) * 0.22702703;
  sum += texture2D(uTex, vUv + stepUv * 1.38461538) * 0.31621622;
  sum += texture2D(uTex, vUv - stepUv * 1.38461538) * 0.31621622;
  sum += texture2D(uTex, vUv + stepUv * 3.23076923) * 0.07027027;
  sum += texture2D(uTex, vUv - stepUv * 3.23076923) * 0.07027027;
  gl_FragColor = clamp(sum, 0.0, 1.0);
}
`;

const FILM_MASTER_FRAG = `
${PRECISION_HEADER}
varying vec2 vUv;

uniform sampler2D uImage;
uniform sampler2D uHalationTex;
uniform sampler2D uLutAtlas;
uniform sampler2D uCurveTex;

uniform float uCompare;
uniform float uSourceEncoding;
uniform float uStrength;
uniform float uExposure;
uniform float uContrast;
uniform float uHighlights;
uniform float uShadows;
uniform float uWhites;
uniform float uBlacks;
uniform float uHasCurve;
uniform float uWarmth;
uniform float uTint;
uniform float uVibrance;
uniform float uUserSat;
uniform float uForceMono;

uniform float uHasHsl;
uniform vec3 uHsl[8];

uniform float uHasGrading;
uniform vec3 uGradeShRgb;
uniform vec3 uGradeMidRgb;
uniform vec3 uGradeHiRgb;
uniform float uGradeShL;
uniform float uGradeMidL;
uniform float uGradeHiL;
uniform float uGradeBalance;

uniform float uTexture;
uniform float uClarity;
uniform float uDehaze;

uniform float uAutoEv;
uniform vec3 uAutoWbGain;
uniform float uAutoShadowLift;
uniform float uAutoHighlightRec;

uniform mat3 uEmulsionMatrix;
uniform vec3 uToe;
uniform vec3 uGamma;
uniform vec3 uShoulder;
uniform vec3 uDMin;
uniform vec3 uDMax;
uniform float uSaturation;
uniform float uIsMono;
uniform vec3 uMonoWeights;

uniform float uHasLut;
uniform float uLutSize;
uniform float uAtlasCols;
uniform float uAtlasRows;
uniform float uLutStrength;

uniform float uHalation;
uniform float uBloom;
uniform float uBokeh;
uniform float uGrain;
uniform float uGrainScale;
uniform float uVignette;
uniform float uVignetteMid;
uniform float uVignetteFeather;

uniform float uSharpen;
uniform float uNoiseRed;
uniform float uColorNoiseRed;
uniform float uDeepDenoise;
uniform float uPureDetail;
uniform float uLensDistortion;
uniform float uChromaticAberr;
uniform float uShowClipping;
uniform vec2 uResolution;

uniform sampler2D uMaskTex0;
uniform sampler2D uMaskTex1;
uniform float uMaskCount;
uniform float uMaskOverlayIdx;
uniform float uMaskOverlayBw;
uniform vec4 uMaskA[8]; // (amount, exposureEV, contrast, saturation)
uniform vec4 uMaskB[8]; // (highlights, shadows, whites, blacks)
uniform vec4 uMaskC[8]; // (warmth, tint, clarity, dehaze)
uniform vec4 uMaskD[8]; // (texture, invert, 0, 0)

${COMMON_MATH_GLSL}

vec3 sampleLutSlice(vec2 rg, float slice) {
  float s = max(uLutSize, 2.0);
  float cols = max(uAtlasCols, 1.0);
  float rows = max(uAtlasRows, 1.0);
  float col = mod(slice, cols);
  float row = floor(slice / cols);
  vec2 atlasSize = vec2(cols * s, rows * s);
  vec2 px = vec2(col * s, row * s) + rg * (s - 1.0) + 0.5;
  return texture2D(uLutAtlas, px / atlasSize).rgb;
}

vec3 sampleLut(vec3 srgb) {
  vec3 c = clamp(srgb, 0.0, 1.0);
  float maxIdx = max(uLutSize - 1.0, 1.0);
  float bScaled = c.b * maxIdx;
  float b0 = floor(bScaled);
  float b1 = min(maxIdx, b0 + 1.0);
  float f = bScaled - b0;
  return mix(sampleLutSlice(c.rg, b0), sampleLutSlice(c.rg, b1), f);
}

float hash12(vec2 p) {
  vec2 mp = mod(p, 289.0);
  vec3 p3 = fract(vec3(mp.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float filmNoise(vec2 px, float scale) {
  vec2 g = px / max(scale, 0.5);
  vec2 i = floor(g);
  vec2 f = fract(g);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  float smoothN = mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  float fineN = hash12(px + vec2(17.3, 9.1));
  return (mix(fineN, smoothN, 0.55) - 0.5) * 2.0;
}

vec2 distortUv(vec2 uv, float k) {
  if (abs(k) < 0.001) return uv;
  vec2 d = uv * 2.0 - 1.0;
  float r2 = dot(d, d);
  // Subtle zoom compensation so edges stay filled on barrel/pincushion correction
  float zoom = k > 0.0 ? 1.0 / (1.0 + k * 0.42) : 1.0 / (1.0 + k * 0.04);
  vec2 w = d * (1.0 + k * 0.24 * r2) * zoom;
  return clamp(w * 0.5 + 0.5, vec2(0.0), vec2(1.0));
}

vec3 sampleLensRgb(vec2 uv) {
  vec2 baseUv = distortUv(uv, uLensDistortion);
  if (uChromaticAberr < 0.001) {
    return texture2D(uImage, baseUv).rgb;
  }
  vec2 off = (baseUv - 0.5) * uChromaticAberr * 0.0065;
  float r = texture2D(uImage, clamp(baseUv - off, 0.0, 1.0)).r;
  float g = texture2D(uImage, baseUv).g;
  float b = texture2D(uImage, clamp(baseUv + off, 0.0, 1.0)).b;
  return vec3(r, g, b);
}

vec3 applyHslMix(vec3 srgb) {
  vec3 hsl = rgbToHsl(srgb);
  if (hsl.y < 0.03) return srgb;

  float centers[8];
  centers[0] = 0.0;
  centers[1] = 30.0 / 360.0;
  centers[2] = 58.0 / 360.0;
  centers[3] = 118.0 / 360.0;
  centers[4] = 180.0 / 360.0;
  centers[5] = 222.0 / 360.0;
  centers[6] = 272.0 / 360.0;
  centers[7] = 318.0 / 360.0;

  float dH = 0.0;
  float dS = 0.0;
  float dL = 0.0;
  for (int i = 0; i < 8; i++) {
    float dist = hueDist(hsl.x, centers[i]);
    float w = max(0.0, 1.0 - dist / 0.14);
    w = w * w * (3.0 - 2.0 * w);
    dH += uHsl[i].x * w;
    dS += uHsl[i].y * w;
    dL += uHsl[i].z * w;
  }

  float satMask = smoothstep(0.03, 0.2, hsl.y);
  hsl.x = fract(hsl.x + dH * 0.085 * satMask + 1.0);
  hsl.y = clamp(hsl.y * (1.0 + dS * 0.85 * satMask), 0.0, 1.0);
  float lShift = dL * 0.34 * satMask * (1.0 - abs(hsl.z - 0.5) * 1.15);
  hsl.z = clamp(hsl.z + lShift, 0.0, 1.0);
  return hslToRgb(hsl);
}

void accBilateral(
  vec3 sc,
  float spL,
  float spC,
  float pC,
  float invSigL2,
  float invSigC2,
  float nrAmt,
  float cnrAmt,
  inout float bilatL,
  inout float wLSum,
  inout vec3 bilatChroma,
  inout float wCSum
) {
  float ls = luma709(sc);
  float dp = sqrt(max(ls, 0.0)) - pC;
  float dp2 = dp * dp;
  if (nrAmt > 0.001) {
    float wl = spL * exp(-dp2 * invSigL2);
    bilatL += ls * wl;
    wLSum += wl;
  }
  if (cnrAmt > 0.001) {
    float wc = spC * exp(-dp2 * invSigC2);
    bilatChroma += (sc - vec3(ls)) * wc;
    wCSum += wc;
  }
}

void accPureNlm(
  vec3 sc,
  float spatialW,
  float pC,
  vec3 cC,
  float invHL2,
  float invHC2,
  float invHChromaGate2,
  inout float sumL,
  inout float sumWL,
  inout vec3 sumC,
  inout float sumWC
) {
  float ls = luma709(sc);
  float ps = sqrt(max(ls, 0.0));
  float dp = ps - pC;
  float dp2 = dp * dp;
  vec3 cs = sc - vec3(ls);
  vec3 dcVec = cs - cC;
  float dc2 = dot(dcVec, dcVec);

  // Luma weight uses both perceptual luma similarity AND chroma gate so color edges never bleed
  float wl = spatialW * exp(-dp2 * invHL2 - dc2 * invHChromaGate2);
  sumL += ls * wl;
  sumWL += wl;

  // Outlier-rejected wide chroma weight erases magenta/green high-ISO blotches completely
  float wc = spatialW * exp(-dp2 * invHL2 * 0.45) / (1.0 + dc2 * invHC2);
  sumC += cs * wc;
  sumWC += wc;
}

void main() {
  vec3 src = sampleLensRgb(vUv);
  if (uCompare > 0.5) {
    if (uSourceEncoding > 0.5) {
      vec3 disp = linearToSrgb(softPreviewRolloff(decodeSourceLinear(src, uSourceEncoding)));
      gl_FragColor = vec4(disp, 1.0);
    } else {
      gl_FragColor = vec4(src, 1.0);
    }
    return;
  }

  vec3 lin = decodeSourceLinear(src, uSourceEncoding);
  vec2 texel = 1.0 / max(uResolution, vec2(1.0));

  // 1. Optional Golden-Angle Disc Bokeh (smooth portrait depth-of-field blur)
  if (uBokeh > 0.001) {
    vec2 focusCenter = vec2(0.5, uResolution.y >= uResolution.x ? 0.43 : 0.46);
    vec2 rel = (vUv - focusCenter) / vec2(0.36, 0.42);
    float focusMask = smoothstep(0.68, 1.55, length(rel));
    float coc = focusMask * uBokeh;
    if (coc > 0.008) {
      float aspect = uResolution.y / max(uResolution.x, 1.0);
      float maxRad = clamp(max(uResolution.x, uResolution.y) * 0.012, 4.0, 26.0) * coc;
      vec2 radUv = vec2(maxRad / max(uResolution.x, 1.0), (maxRad * aspect) / max(uResolution.y, 1.0));
      vec3 acc = lin;
      float wSum = 1.0;
      const float GOLDEN = 2.39996323;
      for (int k = 1; k <= 16; k++) {
        float fk = float(k);
        float r = sqrt(fk / 16.0);
        float a = fk * GOLDEN;
        vec2 off = vec2(cos(a), sin(a)) * r * radUv;
        vec3 s = decodeSourceLinear(sampleLensRgb(clamp(vUv + off, 0.0, 1.0)), uSourceEncoding);
        // Weight bright specular highlights higher for creamy optical bokeh circles
        float l = luma709(s);
        float w = 1.0 + smoothstep(0.55, 1.2, l) * 2.2 * coc;
        acc += s * w;
        wSum += w;
      }
      lin = mix(lin, acc / max(wSum, 0.001), clamp(focusMask * (0.25 + 0.75 * uBokeh), 0.0, 1.0));
    }
  }

  // 1a. Detail: Pure Denoise (multi-scale NLM + adaptive flatness + chroma outlier) &
  //     Pure Detail (two-scale halo-clamped deconvolution sharpening) + classic NR/Sharpen
  bool needFine =
    (uSharpen > 0.001) ||
    (uPureDetail > 0.001) ||
    (uNoiseRed > 0.001) ||
    (uColorNoiseRed > 0.001) ||
    (uDeepDenoise > 0.001) ||
    (abs(uTexture) > 0.001);
  if (needFine) {
    float lC0 = luma709(lin);
    float rad = clamp(max(uResolution.x, uResolution.y) / 900.0, 0.9, 3.0);
    vec2 s1 = texel * (rad * 1.15);
    vec2 s2 = texel * (rad * 2.55);
    vec2 s3 = texel * (rad * 4.2);

    // Ring 1 (8 taps around center)
    vec3 n0 = decodeSourceLinear(sampleLensRgb(vUv + vec2(-s1.x, -s1.y)), uSourceEncoding);
    vec3 n1 = decodeSourceLinear(sampleLensRgb(vUv + vec2( 0.0,  -s1.y)), uSourceEncoding);
    vec3 n2 = decodeSourceLinear(sampleLensRgb(vUv + vec2( s1.x, -s1.y)), uSourceEncoding);
    vec3 n3 = decodeSourceLinear(sampleLensRgb(vUv + vec2(-s1.x,  0.0 )), uSourceEncoding);
    vec3 n5 = decodeSourceLinear(sampleLensRgb(vUv + vec2( s1.x,  0.0 )), uSourceEncoding);
    vec3 n6 = decodeSourceLinear(sampleLensRgb(vUv + vec2(-s1.x,  s1.y)), uSourceEncoding);
    vec3 n7 = decodeSourceLinear(sampleLensRgb(vUv + vec2( 0.0,   s1.y)), uSourceEncoding);
    vec3 n8 = decodeSourceLinear(sampleLensRgb(vUv + vec2( s1.x,  s1.y)), uSourceEncoding);

    vec3 innerBlur = (n1 + n3 + n5 + n7) * 0.125 + (n0 + n2 + n6 + n8) * 0.0625 + lin * 0.25;
    float lB = luma709(innerBlur);
    float lMidAvg = lB;

    // Exact 3x3 luminance bounds (used for halo-free overshoot clamping in Pure Detail)
    float ln0 = luma709(n0); float ln1 = luma709(n1); float ln2 = luma709(n2);
    float ln3 = luma709(n3); float ln5 = luma709(n5); float ln6 = luma709(n6);
    float ln7 = luma709(n7); float ln8 = luma709(n8);
    float lMin3 = min(lC0, min(min(min(ln0, ln1), min(ln2, ln3)), min(min(ln5, ln6), min(ln7, ln8))));
    float lMax3 = max(lC0, max(max(max(ln0, ln1), max(ln2, ln3)), max(max(ln5, ln6), max(ln7, ln8))));

    // Fetch Ring 2 whenever any denoise or Pure Detail is active
    bool needRing2 = (uNoiseRed > 0.001) || (uColorNoiseRed > 0.001) || (uDeepDenoise > 0.001) || (uPureDetail > 0.001);
    if (needRing2) {
      vec3 o0 = decodeSourceLinear(sampleLensRgb(vUv + vec2( 0.0,   -s2.y)), uSourceEncoding);
      vec3 o1 = decodeSourceLinear(sampleLensRgb(vUv + vec2( 0.0,    s2.y)), uSourceEncoding);
      vec3 o2 = decodeSourceLinear(sampleLensRgb(vUv + vec2(-s2.x,   0.0 )), uSourceEncoding);
      vec3 o3 = decodeSourceLinear(sampleLensRgb(vUv + vec2( s2.x,   0.0 )), uSourceEncoding);
      vec3 o4 = decodeSourceLinear(sampleLensRgb(vUv + vec2(-s2.x * 0.72, -s2.y * 0.72)), uSourceEncoding);
      vec3 o5 = decodeSourceLinear(sampleLensRgb(vUv + vec2( s2.x * 0.72, -s2.y * 0.72)), uSourceEncoding);
      vec3 o6 = decodeSourceLinear(sampleLensRgb(vUv + vec2(-s2.x * 0.72,  s2.y * 0.72)), uSourceEncoding);
      vec3 o7 = decodeSourceLinear(sampleLensRgb(vUv + vec2( s2.x * 0.72,  s2.y * 0.72)), uSourceEncoding);

      lMidAvg = (luma709(o0 + o1 + o2 + o3) * 0.14 + luma709(o4 + o5 + o6 + o7) * 0.11);

      // Step 1: Classic bilateral NR (when enabled)
      if (uNoiseRed > 0.001 || uColorNoiseRed > 0.001) {
        float pC = sqrt(max(lC0, 0.0));
        float invSigL = 1.0 / max(0.001, mix(0.032, 0.24, uNoiseRed));
        float invSigC = 1.0 / max(0.001, mix(0.07, 0.36, uColorNoiseRed));
        float invSigL2 = invSigL * invSigL;
        float invSigC2 = invSigC * invSigC;
        float spOuterL = mix(0.35, 0.95, uNoiseRed);

        float wLSum = 1.0;
        float bilatL = lC0;
        float wCSum = 0.6;
        vec3 bilatChroma = (lin - vec3(lC0)) * 0.6;

        accBilateral(n0, 1.0, 0.85, pC, invSigL2, invSigC2, uNoiseRed, uColorNoiseRed, bilatL, wLSum, bilatChroma, wCSum);
        accBilateral(n1, 1.0, 0.85, pC, invSigL2, invSigC2, uNoiseRed, uColorNoiseRed, bilatL, wLSum, bilatChroma, wCSum);
        accBilateral(n2, 1.0, 0.85, pC, invSigL2, invSigC2, uNoiseRed, uColorNoiseRed, bilatL, wLSum, bilatChroma, wCSum);
        accBilateral(n3, 1.0, 0.85, pC, invSigL2, invSigC2, uNoiseRed, uColorNoiseRed, bilatL, wLSum, bilatChroma, wCSum);
        accBilateral(n5, 1.0, 0.85, pC, invSigL2, invSigC2, uNoiseRed, uColorNoiseRed, bilatL, wLSum, bilatChroma, wCSum);
        accBilateral(n6, 1.0, 0.85, pC, invSigL2, invSigC2, uNoiseRed, uColorNoiseRed, bilatL, wLSum, bilatChroma, wCSum);
        accBilateral(n7, 1.0, 0.85, pC, invSigL2, invSigC2, uNoiseRed, uColorNoiseRed, bilatL, wLSum, bilatChroma, wCSum);
        accBilateral(n8, 1.0, 0.85, pC, invSigL2, invSigC2, uNoiseRed, uColorNoiseRed, bilatL, wLSum, bilatChroma, wCSum);
        accBilateral(o0, spOuterL, 1.15, pC, invSigL2, invSigC2, uNoiseRed, uColorNoiseRed, bilatL, wLSum, bilatChroma, wCSum);
        accBilateral(o1, spOuterL, 1.15, pC, invSigL2, invSigC2, uNoiseRed, uColorNoiseRed, bilatL, wLSum, bilatChroma, wCSum);
        accBilateral(o2, spOuterL, 1.15, pC, invSigL2, invSigC2, uNoiseRed, uColorNoiseRed, bilatL, wLSum, bilatChroma, wCSum);
        accBilateral(o3, spOuterL, 1.15, pC, invSigL2, invSigC2, uNoiseRed, uColorNoiseRed, bilatL, wLSum, bilatChroma, wCSum);
        accBilateral(o4, spOuterL, 1.15, pC, invSigL2, invSigC2, uNoiseRed, uColorNoiseRed, bilatL, wLSum, bilatChroma, wCSum);
        accBilateral(o5, spOuterL, 1.15, pC, invSigL2, invSigC2, uNoiseRed, uColorNoiseRed, bilatL, wLSum, bilatChroma, wCSum);
        accBilateral(o6, spOuterL, 1.15, pC, invSigL2, invSigC2, uNoiseRed, uColorNoiseRed, bilatL, wLSum, bilatChroma, wCSum);
        accBilateral(o7, spOuterL, 1.15, pC, invSigL2, invSigC2, uNoiseRed, uColorNoiseRed, bilatL, wLSum, bilatChroma, wCSum);

        float targetL = lC0;
        if (uNoiseRed > 0.001) {
          targetL = mix(lC0, bilatL / max(wLSum, 0.0001), clamp(uNoiseRed, 0.0, 1.0));
        }
        vec3 targetChroma = lin - vec3(lC0);
        if (uColorNoiseRed > 0.001) {
          targetChroma = mix(targetChroma, bilatChroma / max(wCSum, 0.0001), clamp(uColorNoiseRed * 0.98, 0.0, 1.0));
        }
        lin = max(vec3(targetL) + targetChroma, vec3(0.0));
      }

      // Step 2: Pure Denoise (DxO PureRAW-inspired multi-scale NLM + adaptive flatness + chroma outlier cleanup)
      if (uDeepDenoise > 0.001) {
        float dd = clamp(uDeepDenoise, 0.0, 1.0);
        float lCur = luma709(lin);
        float pCur = sqrt(max(lCur, 0.0));
        vec3 cCur = lin - vec3(lCur);

        // Distinguish real directional step edges from isotropic sensor noise in perceptual gamma space
        float p0 = sqrt(max(ln0, 0.0)); float p1 = sqrt(max(ln1, 0.0));
        float p2 = sqrt(max(ln2, 0.0)); float p3 = sqrt(max(ln3, 0.0));
        float p5 = sqrt(max(ln5, 0.0)); float p6 = sqrt(max(ln6, 0.0));
        float p7 = sqrt(max(ln7, 0.0)); float p8 = sqrt(max(ln8, 0.0));
        float stepH = abs(p5 - p3);
        float stepV = abs(p7 - p1);
        float stepD1 = abs(p8 - p0);
        float stepD2 = abs(p6 - p2);
        float stepEnergy = max(max(stepH, stepV), max(stepD1, stepD2));
        float flatness = 1.0 - smoothstep(0.018 + dd * 0.055, 0.085 + dd * 0.165, stepEnergy);

        // Adaptive perceptual bandwidth: wider in flat skies/shadows/walls, tighter along real edges/hair
        float hL = mix(0.04, 0.25, dd) * (1.0 + flatness * 1.15 * dd);
        float invHL2 = 1.0 / max(0.0004, hL * hL);
        float hC = mix(0.05, 0.22, dd);
        float invHC2 = 1.0 / max(0.001, hC * hC * 0.25);
        float invHChromaGate2 = 1.0 / max(0.002, mix(0.08, 0.28, dd) * mix(0.08, 0.28, dd));

        // Lower center weight in flat regions so strong high-ISO grain is erased completely
        float wCenterL = mix(0.9, mix(0.45, 0.14, flatness), dd);
        float wCenterC = mix(0.45, 0.08, dd);
        float sumL = lCur * wCenterL;
        float sumWL = wCenterL;
        vec3 sumC = cCur * wCenterC;
        float sumWC = wCenterC;

        // Ring 1 (8 taps)
        accPureNlm(n0, 0.85, pCur, cCur, invHL2, invHC2, invHChromaGate2, sumL, sumWL, sumC, sumWC);
        accPureNlm(n1, 1.0,  pCur, cCur, invHL2, invHC2, invHChromaGate2, sumL, sumWL, sumC, sumWC);
        accPureNlm(n2, 0.85, pCur, cCur, invHL2, invHC2, invHChromaGate2, sumL, sumWL, sumC, sumWC);
        accPureNlm(n3, 1.0,  pCur, cCur, invHL2, invHC2, invHChromaGate2, sumL, sumWL, sumC, sumWC);
        accPureNlm(n5, 1.0,  pCur, cCur, invHL2, invHC2, invHChromaGate2, sumL, sumWL, sumC, sumWC);
        accPureNlm(n6, 0.85, pCur, cCur, invHL2, invHC2, invHChromaGate2, sumL, sumWL, sumC, sumWC);
        accPureNlm(n7, 1.0,  pCur, cCur, invHL2, invHC2, invHChromaGate2, sumL, sumWL, sumC, sumWC);
        accPureNlm(n8, 0.85, pCur, cCur, invHL2, invHC2, invHChromaGate2, sumL, sumWL, sumC, sumWC);

        // Ring 2 (8 wider isotropic taps)
        float wRing2 = mix(0.55, 1.0, dd) * (0.75 + 0.35 * flatness);
        accPureNlm(o0, wRing2, pCur, cCur, invHL2, invHC2, invHChromaGate2, sumL, sumWL, sumC, sumWC);
        accPureNlm(o1, wRing2, pCur, cCur, invHL2, invHC2, invHChromaGate2, sumL, sumWL, sumC, sumWC);
        accPureNlm(o2, wRing2, pCur, cCur, invHL2, invHC2, invHChromaGate2, sumL, sumWL, sumC, sumWC);
        accPureNlm(o3, wRing2, pCur, cCur, invHL2, invHC2, invHChromaGate2, sumL, sumWL, sumC, sumWC);
        accPureNlm(o4, wRing2 * 0.85, pCur, cCur, invHL2, invHC2, invHChromaGate2, sumL, sumWL, sumC, sumWC);
        accPureNlm(o5, wRing2 * 0.85, pCur, cCur, invHL2, invHC2, invHChromaGate2, sumL, sumWL, sumC, sumWC);
        accPureNlm(o6, wRing2 * 0.85, pCur, cCur, invHL2, invHC2, invHChromaGate2, sumL, sumWL, sumC, sumWC);
        accPureNlm(o7, wRing2 * 0.85, pCur, cCur, invHL2, invHC2, invHChromaGate2, sumL, sumWL, sumC, sumWC);

        // Ring 3 (4 far cardinal taps to flatten coarse low-frequency blotchy high-ISO chroma & luma noise)
        vec3 f0 = decodeSourceLinear(sampleLensRgb(vUv + vec2( 0.0,  -s3.y)), uSourceEncoding);
        vec3 f1 = decodeSourceLinear(sampleLensRgb(vUv + vec2( 0.0,   s3.y)), uSourceEncoding);
        vec3 f2 = decodeSourceLinear(sampleLensRgb(vUv + vec2(-s3.x,  0.0 )), uSourceEncoding);
        vec3 f3 = decodeSourceLinear(sampleLensRgb(vUv + vec2( s3.x,  0.0 )), uSourceEncoding);
        float wRing3 = dd * (0.45 + 0.55 * flatness);
        accPureNlm(f0, wRing3, pCur, cCur, invHL2, invHC2, invHChromaGate2, sumL, sumWL, sumC, sumWC);
        accPureNlm(f1, wRing3, pCur, cCur, invHL2, invHC2, invHChromaGate2, sumL, sumWL, sumC, sumWC);
        accPureNlm(f2, wRing3, pCur, cCur, invHL2, invHC2, invHChromaGate2, sumL, sumWL, sumC, sumWC);
        accPureNlm(f3, wRing3, pCur, cCur, invHL2, invHC2, invHChromaGate2, sumL, sumWL, sumC, sumWC);

        float cleanL = sumL / max(sumWL, 0.0001);
        vec3 cleanC = sumC / max(sumWC, 0.0001);
        float lMix = clamp(dd * (0.84 + 0.16 * flatness), 0.0, 1.0);
        float cMix = clamp(dd * 1.12, 0.0, 1.0);
        lin = max(vec3(mix(lCur, cleanL, lMix)) + mix(cCur, cleanC, cMix), vec3(0.0));
      }
    }

    float lC = luma709(lin);

    // Classic Luminance-only halo-clamped Sharpen & Texture (noise-cored when NR/Pure Denoise is active)
    float nrGuard = max(uNoiseRed, uDeepDenoise);
    float fineBoost = uSharpen * 2.4 + uTexture * 1.4;
    if (abs(fineBoost) > 0.001) {
      float detail = lC - lB;
      float nrCore = nrGuard > 0.001 ? smoothstep(0.0, 0.02 + nrGuard * 0.035, abs(detail)) : 1.0;
      float damped = (detail * nrCore) / (1.0 + abs(detail) * 6.0);
      float lGain = clamp(lC + damped * fineBoost, 0.0, 12.0);
      float ratio = lC > 0.0005 ? lGain / lC : 1.0;
      lin = max(lin * clamp(ratio, 0.25, 2.5), vec3(0.0));
      lC = luma709(lin);
    }

    // Pure Detail: Two-scale deconvolution-inspired sharpening with noise coring & strict halo clamping
    if (uPureDetail > 0.001) {
      float pd = clamp(uPureDetail, 0.0, 1.0);
      float dFine = lC - lB;
      float dMicro = lC - lMidAvg;
      float rawDetail = dFine * 0.72 + dMicro * 0.48;
      float coreThr = 0.003 + nrGuard * 0.022;
      float coreMask = smoothstep(0.0, coreThr, abs(rawDetail));
      float boost = pd * 3.1;
      float lSharp = lC + (rawDetail * coreMask * boost) / (1.0 + abs(rawDetail) * 4.5);
      // Asymmetric overshoot clamping to local 3x3 envelope eliminates white/dark ringing halos
      float overshoot = (lMax3 - lMin3) * 0.16 + 0.003;
      float lClamped = clamp(lSharp, max(0.0, lMin3 - overshoot), min(12.0, lMax3 + overshoot));
      float ratio = lC > 0.0005 ? lClamped / lC : 1.0;
      lin = max(lin * clamp(ratio, 0.35, 2.2), vec3(0.0));
    }
  }

  // 1b. Clarity (wider-radius midtone local contrast)
  if (abs(uClarity) > 0.001) {
    float cRad = clamp(max(uResolution.x, uResolution.y) / 260.0, 2.5, 9.0);
    vec2 sUv = texel * cRad;
    vec3 b0 = decodeSourceLinear(sampleLensRgb(vUv + vec2(-sUv.x, 0.0)), uSourceEncoding);
    vec3 b1 = decodeSourceLinear(sampleLensRgb(vUv + vec2( sUv.x, 0.0)), uSourceEncoding);
    vec3 b2 = decodeSourceLinear(sampleLensRgb(vUv + vec2(0.0, -sUv.y)), uSourceEncoding);
    vec3 b3 = decodeSourceLinear(sampleLensRgb(vUv + vec2(0.0,  sUv.y)), uSourceEncoding);
    float lC = luma709(lin);
    float lWide = luma709((b0 + b1 + b2 + b3) * 0.25);
    float midMask = clamp(4.0 * lC * (1.0 - lC), 0.0, 1.0);
    float diff = (lC - lWide) * uClarity * 1.35 * midMask;
    float lOut = clamp(lC + diff / (1.0 + abs(diff) * 2.2), 0.0, 12.0);
    float ratio = lC > 0.0005 ? lOut / lC : 1.0;
    lin = max(lin * clamp(ratio, 0.3, 2.4), vec3(0.0));
  }

  // 2. Auto-Base Corrections + User WB / Exposure / Tone Zones / Whites & Blacks / Dehaze
  lin *= exp2(clamp(uAutoEv, -4.0, 4.0)) * uAutoWbGain;
  if (uAutoShadowLift > 0.001 || uAutoHighlightRec > 0.001) {
    lin = applyToneZones(lin, -uAutoHighlightRec, uAutoShadowLift);
  }
  lin = applyWhiteBalance(lin, uWarmth, uTint);
  lin *= exp2(clamp(uExposure, -4.0, 4.0));

  // Dehaze: adjusts haze floor, contrast slope & saturation
  if (abs(uDehaze) > 0.001) {
    float dh = uDehaze;
    if (dh > 0.0) {
      lin = max(lin - vec3(dh * 0.032), vec3(0.0));
      lin = 0.18 * safePow3(lin / 0.18, vec3(1.0 + dh * 0.42));
    } else {
      lin += vec3(-dh * 0.065);
      lin = 0.18 * safePow3(lin / 0.18, vec3(1.0 + dh * 0.28));
    }
    float dl = luma709(lin);
    lin = max(mix(vec3(dl), lin, 1.0 + dh * 0.24), vec3(0.0));
  }

  lin = applyToneZones(lin, uHighlights, uShadows);
  lin = applyWhitesBlacks(lin, uWhites, uBlacks);

  vec3 neutralLin = lin;
  if (abs(uContrast) > 0.001) {
    float cGamma = exp2(clamp(uContrast * 0.55, -2.0, 2.0));
    neutralLin = 0.18 * safePow3(neutralLin / 0.18, vec3(cGamma));
  }

  // 3. Film Emulsion Matrix + Monochrome / Saturation
  vec3 film = max(uEmulsionMatrix * lin, vec3(0.0));
  if (uIsMono > 0.5) {
    float m = max(dot(film, uMonoWeights), 0.0);
    film = vec3(m);
  } else if (abs(uSaturation - 1.0) > 0.001) {
    float l = luma709(film);
    film = max(mix(vec3(l), film, uSaturation), vec3(0.0));
  }

  // 4. Characteristic H&D Density Curve + Contrast Gamma
  float userGamma = exp2(clamp(uContrast * 0.55, -2.0, 2.0));
  film = applyHDCurve(film, uToe, uGamma * userGamma, uShoulder, uDMin, uDMax);

  // 5. Optional 3D .cube LUT Pass
  if (uHasLut > 0.5 && uLutStrength > 0.001) {
    vec3 lutIn = linearToSrgb(film);
    vec3 lutOut = srgbToLinear(sampleLut(lutIn));
    film = mix(film, lutOut, clamp(uLutStrength, 0.0, 1.0));
  }

  vec3 outLin = clamp(mix(neutralLin, film, clamp(uStrength, 0.0, 1.0)), 0.0, 16.0);

  // 6. Physical Halation + Highlight Bloom (Screen blend)
  if (uHalation > 0.001 || uBloom > 0.001) {
    vec4 glowSample = texture2D(uHalationTex, vUv);
    if (uHalation > 0.001) {
      vec3 halationTint = vec3(1.0, 0.2, 0.098);
      outLin += halationTint * glowSample.a * uHalation * 0.85;
    }
    if (uBloom > 0.001) {
      vec3 bRgb = clamp(glowSample.rgb * uBloom * 0.95, 0.0, 1.0);
      vec3 base01 = clamp(outLin, 0.0, 1.0);
      vec3 screened = 1.0 - (1.0 - base01) * (1.0 - bRgb);
      outLin = screened + max(outLin - vec3(1.0), vec3(0.0));
    }
  }

  // 7. Silver Halide Grain
  if (uGrain > 0.001) {
    float l = clamp(luma709(outLin), 0.0, 1.0);
    float weight = 4.0 * l * (1.0 - l);
    float refFactor = max(uResolution.x, uResolution.y) / 1400.0;
    float n = filmNoise(gl_FragCoord.xy / max(refFactor * 0.75, 0.4), uGrainScale);
    float amp = uGrain * 0.14 * weight;
    outLin = max(outLin + vec3(n * amp), vec3(0.0));
  }

  // 8. Encode sRGB -> Apply Tone Curve, Vibrance, Saturation, B&W, HSL Mix, Color Grading
  vec3 outSrgb = linearToSrgb(outLin);

  if (uHasCurve > 0.5) {
    float cr = texture2D(uCurveTex, vec2(outSrgb.r, 0.5)).r;
    float cg = texture2D(uCurveTex, vec2(outSrgb.g, 0.5)).g;
    float cb = texture2D(uCurveTex, vec2(outSrgb.b, 0.5)).b;
    outSrgb = clamp(vec3(cr, cg, cb), 0.0, 1.0);
  }

  if (uForceMono > 0.5) {
    float m = luma709(outSrgb);
    outSrgb = vec3(m);
  } else {
    if (abs(uVibrance) > 0.001) {
      float mx = max(outSrgb.r, max(outSrgb.g, outSrgb.b));
      float mn = min(outSrgb.r, min(outSrgb.g, outSrgb.b));
      float sat = mx - mn;
      // Protect skin tones gently when boosting vibrance
      float skin = clamp(1.0 - abs(outSrgb.r - outSrgb.g * 1.18) * 3.0, 0.0, 1.0) *
        step(outSrgb.b, outSrgb.g) * step(outSrgb.g, outSrgb.r);
      float amt = uVibrance * (1.0 - sat) * (uVibrance > 0.0 ? (1.0 - skin * 0.45) : 1.0);
      float l = luma709(outSrgb);
      outSrgb = clamp(mix(vec3(l), outSrgb, 1.0 + amt), 0.0, 1.0);
    }
    if (abs(uUserSat) > 0.001) {
      float l = luma709(outSrgb);
      outSrgb = clamp(mix(vec3(l), outSrgb, 1.0 + uUserSat), 0.0, 1.0);
    }
    if (uHasHsl > 0.5) {
      outSrgb = applyHslMix(outSrgb);
    }
  }

  // 3-Way Color Grading (Shadows / Midtones / Highlights + Balance)
  if (uHasGrading > 0.5) {
    float l = clamp(luma709(outSrgb) + uGradeBalance * 0.22, 0.0, 1.0);
    float wSh = pow(clamp(1.0 - l * 1.45, 0.0, 1.0), 1.4);
    float wHi = pow(clamp((l - 0.31) * 1.45, 0.0, 1.0), 1.4);
    float wMid = clamp(4.0 * l * (1.0 - l), 0.0, 1.0);
    outSrgb += uGradeShRgb * wSh + uGradeMidRgb * wMid + uGradeHiRgb * wHi;
    outSrgb += vec3(uGradeShL * wSh * 0.22 + uGradeMidL * wMid * 0.22 + uGradeHiL * wHi * 0.22);
    outSrgb = clamp(outSrgb, 0.0, 1.0);
  }

  // Local Masking Adjustments (up to 8 enabled masks packed across 2 RGBA textures)
  float overlayMaskVal = 0.0;
  if (uMaskCount > 0.5) {
    vec2 mUv = vec2(vUv.x, 1.0 - vUv.y);
    vec4 pack0 = texture2D(uMaskTex0, mUv);
    vec4 pack1 = uMaskCount > 4.5 ? texture2D(uMaskTex1, mUv) : vec4(0.0);

    // Precompute single cheap local-contrast estimate only when needed
    vec3 mBlurred = vec3(0.0);
    bool haveBlur = false;
    vec2 mStep = texel * clamp(max(uResolution.x, uResolution.y) / 360.0, 1.5, 6.0);

    for (int i = 0; i < 8; i++) {
      float fi = float(i);
      if (fi >= uMaskCount) break;
      float rawM = 0.0;
      if (i == 0) rawM = pack0.r;
      else if (i == 1) rawM = pack0.g;
      else if (i == 2) rawM = pack0.b;
      else if (i == 3) rawM = pack0.a;
      else if (i == 4) rawM = pack1.r;
      else if (i == 5) rawM = pack1.g;
      else if (i == 6) rawM = pack1.b;
      else rawM = pack1.a;

      vec4 mD = uMaskD[i];
      if (mD.y > 0.5) rawM = 1.0 - rawM;

      if (abs(fi - uMaskOverlayIdx) < 0.25) {
        overlayMaskVal = rawM;
      }

      vec4 mA = uMaskA[i];
      float wMask = clamp(rawM * mA.x, 0.0, 1.0);
      if (wMask < 0.002) continue;

      vec4 mB = uMaskB[i];
      vec4 mC = uMaskC[i];
      bool hasLocalAdj =
        abs(mA.y) > 0.002 || abs(mA.z) > 0.002 || abs(mA.w) > 0.002 ||
        abs(mB.x) > 0.002 || abs(mB.y) > 0.002 || abs(mB.z) > 0.002 || abs(mB.w) > 0.002 ||
        abs(mC.x) > 0.002 || abs(mC.y) > 0.002 || abs(mC.z) > 0.002 || abs(mC.w) > 0.002 ||
        abs(mD.x) > 0.002;
      if (!hasLocalAdj) continue;

      vec3 ml = srgbToLinear(outSrgb);
      if (abs(mC.x) > 0.002 || abs(mC.y) > 0.002) {
        ml = applyWhiteBalance(ml, mC.x, mC.y);
      }
      if (abs(mA.y) > 0.002) {
        ml *= exp2(clamp(mA.y, -4.0, 4.0));
      }
      if (abs(mC.w) > 0.002) {
        float dh = mC.w;
        if (dh > 0.0) {
          ml = max(ml - vec3(dh * 0.028), vec3(0.0));
          ml = 0.18 * safePow3(ml / 0.18, vec3(1.0 + dh * 0.36));
        } else {
          ml += vec3(-dh * 0.058);
          ml = 0.18 * safePow3(ml / 0.18, vec3(1.0 + dh * 0.24));
        }
      }
      if (abs(mB.x) > 0.002 || abs(mB.y) > 0.002) {
        ml = applyToneZones(ml, mB.x, mB.y);
      }
      if (abs(mB.z) > 0.002 || abs(mB.w) > 0.002) {
        ml = applyWhitesBlacks(ml, mB.z, mB.w);
      }
      if (abs(mA.z) > 0.002) {
        float mg = exp2(clamp(mA.z * 0.65, -2.0, 2.0));
        ml = 0.18 * safePow3(ml / 0.18, vec3(mg));
      }

      vec3 ms = linearToSrgb(ml);

      if (abs(mC.z) > 0.002 || abs(mD.x) > 0.002) {
        if (!haveBlur) {
          vec3 b0 = sampleLensRgb(vUv + vec2(-mStep.x, 0.0));
          vec3 b1 = sampleLensRgb(vUv + vec2( mStep.x, 0.0));
          vec3 b2 = sampleLensRgb(vUv + vec2(0.0, -mStep.y));
          vec3 b3 = sampleLensRgb(vUv + vec2(0.0,  mStep.y));
          mBlurred = (b0 + b1 + b2 + b3) * 0.25;
          haveBlur = true;
        }
        float lCur = luma709(src);
        float lBl = luma709(mBlurred);
        float dlt = (lCur - lBl) * (mC.z * 1.15 + mD.x * 1.6);
        ms = clamp(ms + vec3(dlt / (1.0 + abs(dlt) * 2.5)), 0.0, 1.0);
      }

      if (abs(mA.w) > 0.002) {
        float lSat = luma709(ms);
        ms = clamp(mix(vec3(lSat), ms, 1.0 + mA.w), 0.0, 1.0);
      }

      outSrgb = mix(outSrgb, ms, wMask);
    }
  }

  // Optical Vignette (amount + midpoint + feather)
  if (uVignette > 0.001) {
    vec2 centered = (vUv - 0.5) * 2.0;
    float dist = length(centered) / 1.4142;
    float inner = mix(0.18, 0.78, uVignetteMid);
    float feather = max(0.08, mix(0.08, 0.78, uVignetteFeather));
    float mask = smoothstep(inner, inner + feather, dist);
    outSrgb *= clamp(1.0 - mask * uVignette * 0.78, 0.14, 1.0);
  }

  // Optional Lightroom-style active mask overlay (ruby red or B&W matte)
  if (uMaskOverlayIdx >= -0.25 && uMaskOverlayIdx < uMaskCount - 0.25) {
    if (uMaskOverlayBw > 0.5) {
      outSrgb = vec3(overlayMaskVal);
    } else {
      vec3 ruby = vec3(0.95, 0.20, 0.16);
      outSrgb = mix(outSrgb, ruby, clamp(overlayMaskVal * 0.58, 0.0, 0.65));
    }
  }

  // Optional Lightroom Highlight / Shadow Clipping Indicator
  if (uShowClipping > 0.5) {
    float peak = max(outSrgb.r, max(outSrgb.g, outSrgb.b));
    float floorV = min(outSrgb.r, min(outSrgb.g, outSrgb.b));
    if (peak >= 0.992) {
      outSrgb = vec3(1.0, 0.22, 0.18);
    } else if (floorV <= 0.008) {
      outSrgb = vec3(0.15, 0.45, 1.0);
    }
  }

  gl_FragColor = vec4(clamp(outSrgb, 0.0, 1.0), 1.0);
}
`;

interface ProgramBundle {
  prog: WebGLProgram;
  aPos: number;
}

interface FboTarget {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  width: number;
  height: number;
}

export class FilmSimEngine {
  private canvas: HTMLCanvasElement;
  private gl: WebGLRenderingContext | null = null;
  private quadVbo: WebGLBuffer | null = null;
  private progFilm: ProgramBundle | null = null;
  private progBright: ProgramBundle | null = null;
  private progBlur: ProgramBundle | null = null;

  private sourceTex: WebGLTexture | null = null;
  private sourceKey: HTMLCanvasElement | null = null;
  private sourceLinearKey: Float32Array | null = null;
  private sourceEncoding = 0;
  private isWebGL2 = false;
  private hasFloatTex = false;
  private hasFloatLinear = false;
  private lutTex: WebGLTexture | null = null;
  private curveTex: WebGLTexture | null = null;
  private curveKey: string | null = null;
  private maskTex0: WebGLTexture | null = null;
  private maskTex1: WebGLTexture | null = null;
  private maskTexToken = -1;
  private dummyTex: WebGLTexture | null = null;
  private lutKey: string | null = null;

  private fboBright: FboTarget | null = null;
  private fboBlurA: FboTarget | null = null;
  private fboBlurB: FboTarget | null = null;

  private contextLost = false;
  private failed = false;
  private maxTexSize = 4096;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.initWebGL();
  }

  public get isReady(): boolean {
    return Boolean(this.gl && !this.contextLost && !this.failed && this.progFilm && this.dummyTex);
  }

  private initWebGL(): void {
    const attrs: WebGLContextAttributes = {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: true,
      powerPreference: 'default',
    };

    const gl =
      (this.canvas.getContext('webgl', attrs) as WebGLRenderingContext | null) ||
      (this.canvas.getContext('experimental-webgl', attrs) as WebGLRenderingContext | null) ||
      (this.canvas.getContext('webgl2', attrs) as WebGLRenderingContext | null);

    if (!gl) {
      this.failed = true;
      return;
    }
    this.gl = gl;
    this.isWebGL2 =
      typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
    this.hasFloatTex = this.isWebGL2 || Boolean(gl.getExtension('OES_texture_float'));
    this.hasFloatLinear = Boolean(gl.getExtension('OES_texture_float_linear'));
    try {
      const mt = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 4096;
      const mr = Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)) || mt;
      this.maxTexSize = Math.max(1024, Math.min(mt, mr));
    } catch {
      this.maxTexSize = 4096;
    }

    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
    });
    this.canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      this.failed = false;
      this.sourceKey = null;
      this.sourceLinearKey = null;
      this.sourceEncoding = 0;
      this.lutKey = null;
      this.curveKey = null;
      this.maskTex0 = null;
      this.maskTex1 = null;
      this.maskTexToken = -1;
      this.hasFloatTex = this.isWebGL2 || Boolean(gl.getExtension('OES_texture_float'));
      this.hasFloatLinear = Boolean(gl.getExtension('OES_texture_float_linear'));
      try {
        const mt = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 4096;
        const mr = Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)) || mt;
        this.maxTexSize = Math.max(1024, Math.min(mt, mr));
      } catch {
        this.maxTexSize = 4096;
      }
      this.setupAndVerify();
    });

    if (!this.setupAndVerify()) {
      this.failed = true;
    }
  }

  private compileShader(type: number, source: string): WebGLShader | null {
    const gl = this.gl;
    if (!gl) return null;
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.error('FilmSim shader compile error:', gl.getShaderInfoLog(shader));
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  private linkProgram(vsSrc: string, fsSrc: string): ProgramBundle | null {
    const gl = this.gl;
    if (!gl) return null;
    const vs = this.compileShader(gl.VERTEX_SHADER, vsSrc);
    const fs = this.compileShader(gl.FRAGMENT_SHADER, fsSrc);
    if (!vs || !fs) return null;
    const prog = gl.createProgram();
    if (!prog) return null;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.error('FilmSim program link error:', gl.getProgramInfoLog(prog));
      gl.deleteProgram(prog);
      return null;
    }
    const aPos = gl.getAttribLocation(prog, 'aPos');
    if (aPos < 0) {
      gl.deleteProgram(prog);
      return null;
    }
    return { prog, aPos };
  }

  private setupAndVerify(): boolean {
    const gl = this.gl;
    if (!gl) return false;

    this.progFilm = this.linkProgram(VERTEX_SHADER, FILM_MASTER_FRAG);
    this.progBright = this.linkProgram(VERTEX_SHADER, BRIGHT_EXTRACT_FRAG);
    this.progBlur = this.linkProgram(VERTEX_SHADER, BLUR_FRAG);

    if (!this.progFilm || !this.progBright || !this.progBlur) {
      return false;
    }

    this.quadVbo = gl.createBuffer();
    if (!this.quadVbo) return false;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadVbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW,
    );

    const dummy = gl.createTexture();
    if (!dummy) return false;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, dummy);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([0, 0, 0, 255]),
    );
    this.dummyTex = dummy;

    // Self-test through progFilm
    const testCanvas = document.createElement('canvas');
    testCanvas.width = 4;
    testCanvas.height = 4;
    const tctx = testCanvas.getContext('2d');
    if (!tctx) return false;
    tctx.fillStyle = 'rgb(191, 140, 107)';
    tctx.fillRect(0, 0, 4, 4);

    const ok = this.render(testCanvas, {
      profileId: 'portra-400',
      adjustments: createDefaultAdjustments(),
      autoBase: { ...DEFAULT_AUTO_BASE, wbGain: [1, 1, 1] },
      autoBaseEnabled: false,
      lut: null,
      lutStrength: 100,
      compareOriginal: false,
    });

    const px = new Uint8Array(4);
    gl.readPixels(2, 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);

    if (this.sourceTex) {
      gl.deleteTexture(this.sourceTex);
      this.sourceTex = null;
      this.sourceKey = null;
    }
    testCanvas.width = 0;
    testCanvas.height = 0;

    const passed =
      ok &&
      Math.abs(px[0] - 193) < 35 &&
      Math.abs(px[1] - 153) < 35 &&
      Math.abs(px[2] - 127) < 35;

    if (!passed) {
      console.warn('FilmSim self-test failed, switching to 2D Canvas fallback. Got RGB:', Array.from(px));
      return false;
    }

    return true;
  }

  private ensureFbo(current: FboTarget | null, width: number, height: number): FboTarget | null {
    const gl = this.gl;
    if (!gl) return null;
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    if (current && current.width === w && current.height === h) return current;

    if (current) {
      gl.deleteTexture(current.tex);
      gl.deleteFramebuffer(current.fbo);
    }

    const tex = gl.createTexture();
    const fbo = gl.createFramebuffer();
    if (!tex || !fbo) return null;

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteTexture(tex);
      gl.deleteFramebuffer(fbo);
      return null;
    }

    return { fbo, tex, width: w, height: h };
  }

  private uploadSource(source: HTMLCanvasElement): void {
    const gl = this.gl;
    if (!gl) return;
    if (this.sourceKey === source && this.sourceLinearKey === null && this.sourceTex) return;

    if (this.sourceTex) gl.deleteTexture(this.sourceTex);
    const tex = gl.createTexture();
    if (!tex) return;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    this.sourceTex = tex;
    this.sourceKey = source;
    this.sourceLinearKey = null;
    this.sourceEncoding = 0;
  }

  private uploadLinearSource(hdr: LinearHdrBuffer): void {
    const gl = this.gl;
    if (!gl) return;
    if (this.sourceLinearKey === hdr.data && this.sourceTex) return;

    if (this.sourceTex) gl.deleteTexture(this.sourceTex);
    const tex = gl.createTexture();
    if (!tex) return;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    let uploadedFloat = false;
    if (this.hasFloatTex) {
      // Clear any stale GL errors before attempting large RGBA32F texture upload
      while (gl.getError() !== gl.NO_ERROR) {
        // drain
      }
      const filter = this.hasFloatLinear ? gl.LINEAR : gl.NEAREST;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      const internalFmt = this.isWebGL2 ? (gl as WebGL2RenderingContext).RGBA32F : gl.RGBA;
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        internalFmt,
        hdr.width,
        hdr.height,
        0,
        gl.RGBA,
        gl.FLOAT,
        hdr.data,
      );
      if (gl.getError() === gl.NO_ERROR) {
        this.sourceEncoding = 1;
        uploadedFloat = true;
      }
    }

    if (!uploadedFloat) {
      // Fallback for GPUs without float textures OR when a 24MP+ RGBA32F upload hits OUT_OF_MEMORY:
      // pack full-resolution sqrt-HDR [0..4.0] in RGBA8 (1/4 the VRAM while preserving highlight headroom).
      const px = hdr.width * hdr.height * 4;
      const packed = new Uint8Array(px);
      for (let i = 0; i < px; i += 4) {
        const sr = Math.sqrt(Math.max(0, Math.min(4, hdr.data[i])) * 0.25);
        const sg = Math.sqrt(Math.max(0, Math.min(4, hdr.data[i + 1])) * 0.25);
        const sb = Math.sqrt(Math.max(0, Math.min(4, hdr.data[i + 2])) * 0.25);
        packed[i] = Math.round(sr * 255);
        packed[i + 1] = Math.round(sg * 255);
        packed[i + 2] = Math.round(sb * 255);
        packed[i + 3] = 255;
      }
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        hdr.width,
        hdr.height,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        packed,
      );
      this.sourceEncoding = 2;
    }

    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    this.sourceTex = tex;
    this.sourceKey = null;
    this.sourceLinearKey = hdr.data;
  }

  private uploadLut(lut: LutData | null): void {
    const gl = this.gl;
    if (!gl) return;
    const key = lut ? lut.id : null;
    if (this.lutKey === key && (key === null || this.lutTex)) return;

    if (this.lutTex) {
      gl.deleteTexture(this.lutTex);
      this.lutTex = null;
    }
    this.lutKey = key;
    if (!lut) return;

    const tex = gl.createTexture();
    if (!tex) return;
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, lut.atlasWidth, lut.atlasHeight, 0, gl.RGBA, gl.UNSIGNED_BYTE, lut.atlas);
    gl.activeTexture(gl.TEXTURE0);
    this.lutTex = tex;
  }

  private uploadCurve(adj: Adjustments): boolean {
    const gl = this.gl;
    if (!gl) return false;
    const hasCurve = hasAnyToneCurveEdit(adj.toneCurve);
    if (!hasCurve) return false;

    const key = toneCurveKey(adj.toneCurve);
    if (this.curveKey === key && this.curveTex) return true;

    const rgba = packToneCurveRgba(adj.toneCurve);
    if (!this.curveTex) {
      const tex = gl.createTexture();
      if (!tex) return false;
      this.curveTex = tex;
    }
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    gl.activeTexture(gl.TEXTURE0);
    this.curveKey = key;
    return true;
  }

  private uploadMaskTexture(
    unit: number,
    existing: WebGLTexture | null,
    pack: PackedMaskTexData,
  ): WebGLTexture | null {
    const gl = this.gl;
    if (!gl) return null;
    const tex = existing ?? gl.createTexture();
    if (!tex) return null;
    gl.activeTexture(unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      pack.w,
      pack.h,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      pack.data,
    );
    gl.activeTexture(gl.TEXTURE0);
    return tex;
  }

  private drawQuad(bundle: ProgramBundle): void {
    const gl = this.gl;
    if (!gl || !this.quadVbo) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadVbo);
    gl.enableVertexAttribArray(bundle.aPos);
    gl.vertexAttribPointer(bundle.aPos, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  public render(source: HTMLCanvasElement, params: RenderParams): boolean {
    const gl = this.gl;
    if (!gl || !this.progFilm || !this.progBright || !this.progBlur || !this.dummyTex || this.contextLost || this.failed) {
      return false;
    }

    const linSrc = params.linearSource;
    const w = linSrc ? linSrc.width : source.width;
    const h = linSrc ? linSrc.height : source.height;
    if (w === 0 || h === 0) return true;
    // Do not permanently poison the engine when a single full-res RAW exceeds GPU limits.
    if (w > this.maxTexSize || h > this.maxTexSize) {
      return false;
    }

    // Drain stale errors so an earlier oversized upload probe never spoils this frame.
    while (gl.getError() !== gl.NO_ERROR) {
      // drain
    }

    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    if (linSrc) {
      this.uploadLinearSource(linSrc);
    } else {
      this.uploadSource(source);
    }
    this.uploadLut(params.lut);
    if (!this.sourceTex) return false;
    if (gl.getError() !== gl.NO_ERROR) {
      this.releaseFrameMemory();
      return false;
    }

    const profile = PROFILE_MAP[params.profileId];
    const adj = params.adjustments;
    const autoOn = params.autoBaseEnabled;
    const halationAmt = params.compareOriginal ? 0 : adj.halation / 100;
    const bloomAmt = params.compareOriginal ? 0 : (adj.bloom ?? 0) / 100;
    const hasCurve = this.uploadCurve(adj);
    const hasHsl = hasAnyHslEdit(adj.hsl);
    const hasGrading = hasAnyGradingEdit(adj.grading);

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
    gl.colorMask(true, true, true, true);

    let halationTex: WebGLTexture = this.dummyTex;
    if (halationAmt > 0.001 || bloomAmt > 0.001) {
      const bw = Math.max(16, Math.round(w / 4));
      const bh = Math.max(16, Math.round(h / 4));
      this.fboBright = this.ensureFbo(this.fboBright, bw, bh);
      this.fboBlurA = this.ensureFbo(this.fboBlurA, bw, bh);
      this.fboBlurB = this.ensureFbo(this.fboBlurB, bw, bh);

      if (this.fboBright && this.fboBlurA && this.fboBlurB) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboBright.fbo);
        gl.viewport(0, 0, bw, bh);
        gl.useProgram(this.progBright.prog);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.sourceTex);
        gl.uniform1i(gl.getUniformLocation(this.progBright.prog, 'uImage'), 0);
        gl.uniform1f(gl.getUniformLocation(this.progBright.prog, 'uExposure'), adj.exposure);
        gl.uniform1f(gl.getUniformLocation(this.progBright.prog, 'uAutoEv'), autoOn ? params.autoBase.ev : 0);
        gl.uniform1f(gl.getUniformLocation(this.progBright.prog, 'uSourceEncoding'), this.sourceEncoding);
        this.drawQuad(this.progBright);

        gl.useProgram(this.progBlur.prog);
        const uTex = gl.getUniformLocation(this.progBlur.prog, 'uTex');
        const uDir = gl.getUniformLocation(this.progBlur.prog, 'uDirection');
        const uTexel = gl.getUniformLocation(this.progBlur.prog, 'uTexelSize');
        const radiusScale = Math.max(1.0, Math.min(3.5, Math.max(w, h) / 900));
        gl.uniform2f(uTexel, radiusScale / bw, radiusScale / bh);

        const blurPass = (src: WebGLTexture, dst: FboTarget, dx: number, dy: number) => {
          gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
          gl.viewport(0, 0, bw, bh);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, src);
          gl.uniform1i(uTex, 0);
          gl.uniform2f(uDir, dx, dy);
          this.drawQuad(this.progBlur!);
        };

        blurPass(this.fboBright.tex, this.fboBlurA, 1, 0);
        blurPass(this.fboBlurA.tex, this.fboBlurB, 0, 1);
        blurPass(this.fboBlurB.tex, this.fboBlurA, 1.8, 0);
        blurPass(this.fboBlurA.tex, this.fboBlurB, 0, 1.8);
        halationTex = this.fboBlurB.tex;
      }
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.useProgram(this.progFilm.prog);

    const p = this.progFilm.prog;

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.sourceTex);
    gl.uniform1i(gl.getUniformLocation(p, 'uImage'), 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, halationTex);
    gl.uniform1i(gl.getUniformLocation(p, 'uHalationTex'), 1);

    const hasLut = Boolean(params.lut && this.lutTex);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, hasLut && this.lutTex ? this.lutTex : this.dummyTex);
    gl.uniform1i(gl.getUniformLocation(p, 'uLutAtlas'), 2);

    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, hasCurve && this.curveTex ? this.curveTex : this.dummyTex);
    gl.uniform1i(gl.getUniformLocation(p, 'uCurveTex'), 3);

    // Masking textures (TEXTURE4 & TEXTURE5 hold up to 8 independent 8-bit masks)
    const activeMasks = (params.masks ?? []).filter((m) => m.enabled).slice(0, 8);
    const hasMasks = activeMasks.length > 0 && Boolean(params.maskTex0);
    const incomingToken = params.maskTexToken ?? -1;
    if (hasMasks && (incomingToken !== this.maskTexToken || incomingToken < 0)) {
      if (params.maskTex0) {
        this.maskTex0 = this.uploadMaskTexture(gl.TEXTURE4, this.maskTex0, params.maskTex0);
      }
      if (params.maskTex1) {
        this.maskTex1 = this.uploadMaskTexture(gl.TEXTURE5, this.maskTex1, params.maskTex1);
      }
      this.maskTexToken = incomingToken;
    }
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, hasMasks && this.maskTex0 ? this.maskTex0 : this.dummyTex);
    gl.uniform1i(gl.getUniformLocation(p, 'uMaskTex0'), 4);
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(
      gl.TEXTURE_2D,
      hasMasks && activeMasks.length > 4 && this.maskTex1 ? this.maskTex1 : this.dummyTex,
    );
    gl.uniform1i(gl.getUniformLocation(p, 'uMaskTex1'), 5);
    gl.activeTexture(gl.TEXTURE0);

    gl.uniform1f(gl.getUniformLocation(p, 'uMaskCount'), hasMasks ? activeMasks.length : 0);
    gl.uniform1f(
      gl.getUniformLocation(p, 'uMaskOverlayIdx'),
      hasMasks && typeof params.maskOverlayIndex === 'number' ? params.maskOverlayIndex : -1,
    );
    gl.uniform1f(
      gl.getUniformLocation(p, 'uMaskOverlayBw'),
      params.maskOverlayMode === 'bw' ? 1 : 0,
    );
    if (hasMasks) {
      const mA = new Float32Array(32);
      const mB = new Float32Array(32);
      const mC = new Float32Array(32);
      const mD = new Float32Array(32);
      activeMasks.forEach((m, idx) => {
        const o = idx * 4;
        const a = m.adjustments;
        mA[o] = Math.max(0, Math.min(1, m.amount / 100));
        mA[o + 1] = a.exposure;
        mA[o + 2] = a.contrast / 100;
        mA[o + 3] = a.saturation / 100;
        mB[o] = a.highlights / 100;
        mB[o + 1] = a.shadows / 100;
        mB[o + 2] = a.whites / 100;
        mB[o + 3] = a.blacks / 100;
        mC[o] = a.warmth / 100;
        mC[o + 1] = a.tint / 100;
        mC[o + 2] = a.clarity / 100;
        mC[o + 3] = a.dehaze / 100;
        mD[o] = a.texture / 100;
        mD[o + 1] = m.inverted ? 1 : 0;
      });
      gl.uniform4fv(gl.getUniformLocation(p, 'uMaskA[0]'), mA);
      gl.uniform4fv(gl.getUniformLocation(p, 'uMaskB[0]'), mB);
      gl.uniform4fv(gl.getUniformLocation(p, 'uMaskC[0]'), mC);
      gl.uniform4fv(gl.getUniformLocation(p, 'uMaskD[0]'), mD);
    }

    gl.uniform1f(gl.getUniformLocation(p, 'uCompare'), params.compareOriginal ? 1 : 0);
    gl.uniform1f(gl.getUniformLocation(p, 'uSourceEncoding'), this.sourceEncoding);
    gl.uniform1f(gl.getUniformLocation(p, 'uStrength'), adj.strength / 100);
    gl.uniform1f(gl.getUniformLocation(p, 'uExposure'), adj.exposure);
    gl.uniform1f(gl.getUniformLocation(p, 'uContrast'), adj.contrast / 50);
    gl.uniform1f(gl.getUniformLocation(p, 'uHighlights'), adj.highlights / 100);
    gl.uniform1f(gl.getUniformLocation(p, 'uShadows'), adj.shadows / 100);
    gl.uniform1f(gl.getUniformLocation(p, 'uWhites'), (adj.whites ?? 0) / 100);
    gl.uniform1f(gl.getUniformLocation(p, 'uBlacks'), (adj.blacks ?? 0) / 100);
    gl.uniform1f(gl.getUniformLocation(p, 'uHasCurve'), hasCurve ? 1 : 0);
    gl.uniform1f(gl.getUniformLocation(p, 'uWarmth'), adj.warmth / 100);
    gl.uniform1f(gl.getUniformLocation(p, 'uTint'), adj.tint / 100);
    gl.uniform1f(gl.getUniformLocation(p, 'uVibrance'), (adj.vibrance ?? 0) / 100);
    gl.uniform1f(gl.getUniformLocation(p, 'uUserSat'), (adj.saturation ?? 0) / 100);
    gl.uniform1f(gl.getUniformLocation(p, 'uForceMono'), adj.isBlackAndWhite ? 1 : 0);

    // Pack 8 HSL bands into flat Float32Array(24)
    gl.uniform1f(gl.getUniformLocation(p, 'uHasHsl'), hasHsl ? 1 : 0);
    if (hasHsl) {
      const hslArr = new Float32Array(24);
      HSL_CHANNELS.forEach(({ id }, idx) => {
        const ch = adj.hsl[id];
        hslArr[idx * 3] = ch.h / 100;
        hslArr[idx * 3 + 1] = ch.s / 100;
        hslArr[idx * 3 + 2] = ch.l / 100;
      });
      gl.uniform3fv(gl.getUniformLocation(p, 'uHsl[0]'), hslArr);
    }

    gl.uniform1f(gl.getUniformLocation(p, 'uHasGrading'), hasGrading ? 1 : 0);
    if (hasGrading) {
      gl.uniform3fv(gl.getUniformLocation(p, 'uGradeShRgb'), hueToTintRgb(adj.grading.shadows.h, adj.grading.shadows.s));
      gl.uniform3fv(gl.getUniformLocation(p, 'uGradeMidRgb'), hueToTintRgb(adj.grading.midtones.h, adj.grading.midtones.s));
      gl.uniform3fv(gl.getUniformLocation(p, 'uGradeHiRgb'), hueToTintRgb(adj.grading.highlights.h, adj.grading.highlights.s));
      gl.uniform1f(gl.getUniformLocation(p, 'uGradeShL'), adj.grading.shadows.l / 100);
      gl.uniform1f(gl.getUniformLocation(p, 'uGradeMidL'), adj.grading.midtones.l / 100);
      gl.uniform1f(gl.getUniformLocation(p, 'uGradeHiL'), adj.grading.highlights.l / 100);
      gl.uniform1f(gl.getUniformLocation(p, 'uGradeBalance'), adj.grading.balance / 100);
    }

    gl.uniform1f(gl.getUniformLocation(p, 'uTexture'), (adj.texture ?? 0) / 100);
    gl.uniform1f(gl.getUniformLocation(p, 'uClarity'), (adj.clarity ?? 0) / 100);
    gl.uniform1f(gl.getUniformLocation(p, 'uDehaze'), (adj.dehaze ?? 0) / 100);

    gl.uniform1f(gl.getUniformLocation(p, 'uAutoEv'), autoOn ? params.autoBase.ev : 0);
    gl.uniform3fv(gl.getUniformLocation(p, 'uAutoWbGain'), autoOn ? params.autoBase.wbGain : [1, 1, 1]);
    gl.uniform1f(gl.getUniformLocation(p, 'uAutoShadowLift'), autoOn ? params.autoBase.shadowLift : 0);
    gl.uniform1f(gl.getUniformLocation(p, 'uAutoHighlightRec'), autoOn ? params.autoBase.highlightRecovery : 0);

    gl.uniformMatrix3fv(gl.getUniformLocation(p, 'uEmulsionMatrix'), false, toColumnMajor(profile.matrix));
    gl.uniform3fv(gl.getUniformLocation(p, 'uToe'), profile.toe);
    gl.uniform3fv(gl.getUniformLocation(p, 'uGamma'), profile.gamma);
    gl.uniform3fv(gl.getUniformLocation(p, 'uShoulder'), profile.shoulder);
    gl.uniform3fv(gl.getUniformLocation(p, 'uDMin'), profile.dMin);
    gl.uniform3fv(gl.getUniformLocation(p, 'uDMax'), profile.dMax);
    gl.uniform1f(gl.getUniformLocation(p, 'uSaturation'), profile.saturation);
    gl.uniform1f(gl.getUniformLocation(p, 'uIsMono'), profile.isMono ? 1 : 0);
    gl.uniform3fv(gl.getUniformLocation(p, 'uMonoWeights'), profile.monoWeights);

    gl.uniform1f(gl.getUniformLocation(p, 'uHasLut'), hasLut ? 1 : 0);
    gl.uniform1f(gl.getUniformLocation(p, 'uLutSize'), params.lut ? params.lut.size : 2);
    gl.uniform1f(gl.getUniformLocation(p, 'uAtlasCols'), params.lut ? params.lut.atlasCols : 1);
    gl.uniform1f(gl.getUniformLocation(p, 'uAtlasRows'), params.lut ? params.lut.atlasRows : 1);
    gl.uniform1f(gl.getUniformLocation(p, 'uLutStrength'), params.lutStrength / 100);

    gl.uniform1f(gl.getUniformLocation(p, 'uHalation'), halationAmt);
    gl.uniform1f(gl.getUniformLocation(p, 'uBloom'), bloomAmt);
    gl.uniform1f(gl.getUniformLocation(p, 'uBokeh'), params.compareOriginal ? 0 : (adj.bokeh ?? 0) / 100);
    gl.uniform1f(gl.getUniformLocation(p, 'uGrain'), adj.grain / 100);
    gl.uniform1f(gl.getUniformLocation(p, 'uGrainScale'), profile.grainScale);
    gl.uniform1f(gl.getUniformLocation(p, 'uVignette'), adj.vignette / 100);
    gl.uniform1f(gl.getUniformLocation(p, 'uVignetteMid'), (adj.vignetteMidpoint ?? 50) / 100);
    gl.uniform1f(gl.getUniformLocation(p, 'uVignetteFeather'), (adj.vignetteFeather ?? 65) / 100);

    gl.uniform1f(gl.getUniformLocation(p, 'uSharpen'), (adj.sharpen ?? 0) / 100);
    gl.uniform1f(gl.getUniformLocation(p, 'uNoiseRed'), (adj.noiseReduction ?? 0) / 100);
    gl.uniform1f(gl.getUniformLocation(p, 'uColorNoiseRed'), (adj.colorNoiseReduction ?? 0) / 100);
    gl.uniform1f(gl.getUniformLocation(p, 'uDeepDenoise'), (adj.deepDenoise ?? 0) / 100);
    gl.uniform1f(gl.getUniformLocation(p, 'uPureDetail'), (adj.pureDetail ?? 0) / 100);
    gl.uniform1f(gl.getUniformLocation(p, 'uLensDistortion'), (adj.lensDistortion ?? 0) / 100);
    gl.uniform1f(gl.getUniformLocation(p, 'uChromaticAberr'), (adj.chromaticAberration ?? 0) / 100);
    gl.uniform1f(gl.getUniformLocation(p, 'uShowClipping'), params.showClipping ? 1 : 0);
    gl.uniform2f(gl.getUniformLocation(p, 'uResolution'), w, h);

    this.drawQuad(this.progFilm);
    gl.flush();

    const err = gl.getError();
    if (err !== gl.NO_ERROR) {
      console.warn('FilmSim WebGL draw error:', err);
      // Release frame VRAM and fall back to full-parity 2D for THIS frame only,
      // keeping the shared batch renderer alive on GPU for subsequent photos.
      this.releaseFrameMemory();
      return false;
    }
    return true;
  }

  public releaseFrameMemory(): void {
    const gl = this.gl;
    if (!gl) return;
    if (this.sourceTex) {
      gl.deleteTexture(this.sourceTex);
      this.sourceTex = null;
      this.sourceKey = null;
      this.sourceLinearKey = null;
      this.sourceEncoding = 0;
    }
    const freeFbo = (t: FboTarget | null) => {
      if (!t) return null;
      gl.deleteTexture(t.tex);
      gl.deleteFramebuffer(t.fbo);
      return null;
    };
    this.fboBright = freeFbo(this.fboBright);
    this.fboBlurA = freeFbo(this.fboBlurA);
    this.fboBlurB = freeFbo(this.fboBlurB);
  }

  public dispose(loseContext = false): void {
    const gl = this.gl;
    this.releaseFrameMemory();
    if (gl) {
      if (this.lutTex) gl.deleteTexture(this.lutTex);
      if (this.curveTex) gl.deleteTexture(this.curveTex);
      if (this.maskTex0) gl.deleteTexture(this.maskTex0);
      if (this.maskTex1) gl.deleteTexture(this.maskTex1);
      if (this.dummyTex) gl.deleteTexture(this.dummyTex);
      if (this.quadVbo) gl.deleteBuffer(this.quadVbo);
      if (this.progFilm) gl.deleteProgram(this.progFilm.prog);
      if (this.progBright) gl.deleteProgram(this.progBright.prog);
      if (this.progBlur) gl.deleteProgram(this.progBlur.prog);
      if (loseContext) {
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      }
    }
    this.gl = null;
    this.canvas.width = 0;
    this.canvas.height = 0;
  }
}

export interface BatchExportRenderer {
  engine: FilmSimEngine;
  canvas: HTMLCanvasElement;
  dispose: () => void;
}

export function createBatchExportRenderer(): BatchExportRenderer {
  const canvas = document.createElement('canvas');
  const engine = new FilmSimEngine(canvas);
  return {
    engine,
    canvas,
    dispose: () => {
      engine.dispose(true);
    },
  };
}

export async function renderPhotoToBlob(
  source: HTMLCanvasElement,
  params: RenderParams,
  mimeType: 'image/jpeg' | 'image/png' = 'image/jpeg',
  quality = 0.94,
  shared?: BatchExportRenderer,
): Promise<Blob> {
  const offscreen = shared ? shared.canvas : document.createElement('canvas');
  const engine = shared ? shared.engine : new FilmSimEngine(offscreen);
  try {
    const ok = engine.render(source, { ...params, compareOriginal: false, showClipping: false });
    if (ok) {
      const blob = await new Promise<Blob | null>((resolve) =>
        offscreen.toBlob((b) => resolve(b), mimeType, quality),
      );
      if (blob) return blob;
    }
    const fb = document.createElement('canvas');
    renderFallback2D(fb, source, { ...params, compareOriginal: false, showClipping: false });
    const blob = await new Promise<Blob | null>((resolve) =>
      fb.toBlob((b) => resolve(b), mimeType, quality),
    );
    fb.width = 0;
    fb.height = 0;
    if (!blob) throw new Error('Failed to encode exported image.');
    return blob;
  } finally {
    if (!shared) {
      engine.dispose(true);
    }
  }
}

// ============================================================================
// Guaranteed 2D Canvas CPU Fallback (matches all Lightroom controls)
// ============================================================================

const SRGB_TO_LIN = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  SRGB_TO_LIN[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function linToSrgbByte(c: number): number {
  const cl = c <= 0 ? 0 : c >= 1 ? 1 : c;
  const s = cl <= 0.0031308 ? cl * 12.92 : 1.055 * Math.pow(cl, 1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(s * 255)));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-5, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

const HSL_CENTERS_2D = [
  0,
  30 / 360,
  58 / 360,
  118 / 360,
  180 / 360,
  222 / 360,
  272 / 360,
  318 / 360,
];

function hue2rgb2D(p: number, q: number, t: number): number {
  let tt = t;
  if (tt < 0) tt += 1;
  if (tt > 1) tt -= 1;
  if (tt < 1 / 6) return p + (q - p) * 6 * tt;
  if (tt < 0.5) return q;
  if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
  return p;
}

function applyHslMix2D(
  sr: number,
  sg: number,
  sb: number,
  hslAdj: Adjustments['hsl'],
): [number, number, number] {
  const mx = Math.max(sr, sg, sb);
  const mn = Math.min(sr, sg, sb);
  const d = mx - mn;
  let l = 0.5 * (mx + mn);
  if (d <= 0.0001) return [sr, sg, sb];
  let s = d / Math.max(0.0001, 1 - Math.abs(2 * l - 1));
  if (s < 0.03) return [sr, sg, sb];
  let h = 0;
  if (mx === sr) h = ((sg - sb) / d + 6) % 6;
  else if (mx === sg) h = (sb - sr) / d + 2;
  else h = (sr - sg) / d + 4;
  h /= 6;

  let dH = 0;
  let dS = 0;
  let dL = 0;
  for (let i = 0; i < 8; i++) {
    const ch = hslAdj[HSL_CHANNELS[i].id];
    const rawDist = Math.abs(h - HSL_CENTERS_2D[i]);
    const dist = Math.min(rawDist, 1 - rawDist);
    let wt = Math.max(0, 1 - dist / 0.14);
    wt = wt * wt * (3 - 2 * wt);
    dH += (ch.h / 100) * wt;
    dS += (ch.s / 100) * wt;
    dL += (ch.l / 100) * wt;
  }

  const satMask = smoothstep(0.03, 0.2, s);
  h = (((h + dH * 0.085 * satMask) % 1) + 1) % 1;
  s = Math.max(0, Math.min(1, s * (1 + dS * 0.85 * satMask)));
  l = Math.max(0, Math.min(1, l + dL * 0.34 * satMask * (1 - Math.abs(l - 0.5) * 1.15)));
  if (s < 0.0001) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    Math.max(0, Math.min(1, hue2rgb2D(p, q, h + 1 / 3))),
    Math.max(0, Math.min(1, hue2rgb2D(p, q, h))),
    Math.max(0, Math.min(1, hue2rgb2D(p, q, h - 1 / 3))),
  ];
}

export function renderFallback2D(
  target: HTMLCanvasElement,
  source: HTMLCanvasElement,
  params: RenderParams,
): void {
  const linSrc = params.linearSource;
  const w = linSrc ? linSrc.width : source.width;
  const h = linSrc ? linSrc.height : source.height;
  if (w === 0 || h === 0) return;
  if (target.width !== w || target.height !== h) {
    target.width = w;
    target.height = h;
  }
  const ctx = target.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;

  if (!linSrc) {
    ctx.drawImage(source, 0, 0);
    if (params.compareOriginal) return;
  }

  const imgData = linSrc ? ctx.createImageData(w, h) : ctx.getImageData(0, 0, w, h);
  const d = imgData.data;
  const linBuf = linSrc ? linSrc.data : null;
  if (linBuf && params.compareOriginal) {
    for (let i = 0; i < w * h * 4; i += 4) {
      const rl = linBuf[i] > 0.85 ? 0.85 + (0.15 * (linBuf[i] - 0.85)) / (0.15 + linBuf[i] - 0.85) : Math.max(0, linBuf[i]);
      const gl2 = linBuf[i + 1] > 0.85 ? 0.85 + (0.15 * (linBuf[i + 1] - 0.85)) / (0.15 + linBuf[i + 1] - 0.85) : Math.max(0, linBuf[i + 1]);
      const bl = linBuf[i + 2] > 0.85 ? 0.85 + (0.15 * (linBuf[i + 2] - 0.85)) / (0.15 + linBuf[i + 2] - 0.85) : Math.max(0, linBuf[i + 2]);
      d[i] = linToSrgbByte(rl);
      d[i + 1] = linToSrgbByte(gl2);
      d[i + 2] = linToSrgbByte(bl);
      d[i + 3] = 255;
    }
    ctx.putImageData(imgData, 0, 0);
    return;
  }
  const profile = PROFILE_MAP[params.profileId];
  const adj = params.adjustments;
  const autoOn = params.autoBaseEnabled;

  const strength = adj.strength / 100;
  const expMul = Math.pow(2, adj.exposure + (autoOn ? params.autoBase.ev : 0));
  const wbW = (adj.warmth / 100) * 0.85;
  const wbT = (adj.tint / 100) * 0.85;
  const wbR = Math.pow(2, wbW * 0.72 + wbT * 0.42) * (autoOn ? params.autoBase.wbGain[0] : 1);
  const wbG = Math.pow(2, -Math.abs(wbW) * 0.04 - wbT * 0.58) * (autoOn ? params.autoBase.wbGain[1] : 1);
  const wbB = Math.pow(2, -wbW * 0.72 + wbT * 0.42) * (autoOn ? params.autoBase.wbGain[2] : 1);

  const hi = adj.highlights / 100 - (autoOn ? params.autoBase.highlightRecovery : 0);
  const sh = adj.shadows / 100 + (autoOn ? params.autoBase.shadowLift : 0);
  const whites = (adj.whites ?? 0) / 100;
  const blacks = (adj.blacks ?? 0) / 100;
  const dehaze = (adj.dehaze ?? 0) / 100;
  const userGamma = Math.pow(2, (adj.contrast / 50) * 0.55);
  const vib = (adj.vibrance ?? 0) / 100;
  const uSat = (adj.saturation ?? 0) / 100;
  const forceMono = Boolean(adj.isBlackAndWhite);

  const hasCurve = hasAnyToneCurveEdit(adj.toneCurve);
  const cM = hasCurve ? buildCurveLut256(adj.toneCurve.rgb) : null;
  const cR = hasCurve ? buildCurveLut256(adj.toneCurve.r) : null;
  const cG = hasCurve ? buildCurveLut256(adj.toneCurve.g) : null;
  const cB = hasCurve ? buildCurveLut256(adj.toneCurve.b) : null;

  const hasHsl = hasAnyHslEdit(adj.hsl);
  const clarity = (adj.clarity ?? 0) / 100;
  const hasGrading = hasAnyGradingEdit(adj.grading);
  const shTint = hasGrading ? hueToTintRgb(adj.grading.shadows.h, adj.grading.shadows.s) : [0, 0, 0];
  const midTint = hasGrading ? hueToTintRgb(adj.grading.midtones.h, adj.grading.midtones.s) : [0, 0, 0];
  const hiTint = hasGrading ? hueToTintRgb(adj.grading.highlights.h, adj.grading.highlights.s) : [0, 0, 0];

  const m = profile.matrix;
  const grainAmt = (adj.grain / 100) * 0.14;
  const halationAmt = adj.halation / 100;
  const bloomAmt = (adj.bloom ?? 0) / 100;
  let bloomBuf: Float32Array | null = null;
  let bloomW = 0;
  let bloomH = 0;
  if (bloomAmt > 0.001 && w > 0 && h > 0) {
    bloomW = Math.max(16, Math.round(w / 4));
    bloomH = Math.max(16, Math.round(h / 4));
    const rawB = new Float32Array(bloomW * bloomH * 3);
    const tmpB = new Float32Array(bloomW * bloomH * 3);
    bloomBuf = new Float32Array(bloomW * bloomH * 3);
    const expGainB = Math.pow(2, Math.max(-4, Math.min(4, (params.autoBaseEnabled ? params.autoBase.ev : 0) + adj.exposure)));
    for (let by = 0; by < bloomH; by++) {
      const sy = Math.min(h - 1, Math.floor((by / bloomH) * h));
      for (let bx = 0; bx < bloomW; bx++) {
        const sx = Math.min(w - 1, Math.floor((bx / bloomW) * w));
        const si = (sy * w + sx) * 4;
        const lr = (linBuf ? Math.max(0, linBuf[si]) : SRGB_TO_LIN[d[si]]) * expGainB;
        const lg = (linBuf ? Math.max(0, linBuf[si + 1]) : SRGB_TO_LIN[d[si + 1]]) * expGainB;
        const lb = (linBuf ? Math.max(0, linBuf[si + 2]) : SRGB_TO_LIN[d[si + 2]]) * expGainB;
        const lum = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
        const peak = Math.max(lum, lr, lg, lb);
        const t = Math.max(0, Math.min(1, (Math.max(lum, peak * 0.85) - 0.45) / (0.92 - 0.45)));
        const mask = t * t * (3 - 2 * t) * 0.65;
        const bi = (by * bloomW + bx) * 3;
        rawB[bi] = Math.min(1, Math.max(0, Math.min(2, lr) * mask));
        rawB[bi + 1] = Math.min(1, Math.max(0, Math.min(2, lg) * mask));
        rawB[bi + 2] = Math.min(1, Math.max(0, Math.min(2, lb) * mask));
      }
    }
    const kw = [0.06136, 0.24477, 0.38774, 0.24477, 0.06136];
    const runBlur = (src: Float32Array, dst: Float32Array, step: number, horiz: boolean) => {
      for (let by = 0; by < bloomH; by++) {
        for (let bx = 0; bx < bloomW; bx++) {
          let sr = 0, sg = 0, sb = 0;
          for (let k = -2; k <= 2; k++) {
            const ox = horiz ? Math.max(0, Math.min(bloomW - 1, bx + k * step)) : bx;
            const oy = horiz ? by : Math.max(0, Math.min(bloomH - 1, by + k * step));
            const oi = (oy * bloomW + ox) * 3;
            const wt = kw[k + 2];
            sr += src[oi] * wt;
            sg += src[oi + 1] * wt;
            sb += src[oi + 2] * wt;
          }
          const di = (by * bloomW + bx) * 3;
          dst[di] = sr;
          dst[di + 1] = sg;
          dst[di + 2] = sb;
        }
      }
    };
    const bStep = Math.max(1, Math.min(4, Math.round(Math.max(w, h) / 900)));
    runBlur(rawB, tmpB, bStep, true);
    runBlur(tmpB, bloomBuf, bStep, false);
    runBlur(bloomBuf, tmpB, bStep * 2, true);
    runBlur(tmpB, bloomBuf, bStep * 2, false);
  }
  const vigAmt = adj.vignette / 100;
  const vigInner = 0.18 + ((adj.vignetteMidpoint ?? 50) / 100) * 0.6;
  const vigFeather = Math.max(0.08, 0.08 + ((adj.vignetteFeather ?? 65) / 100) * 0.7);

  // CPU fallback portrait Bokeh pass (matches GPU shader radial focus falloff)
  const bokehAmt = (adj.bokeh ?? 0) / 100;
  if (bokehAmt > 0.005 && w >= 32 && h >= 32) {
    const scale = Math.max(2, Math.min(8, Math.round(Math.max(w, h) / 420)));
    const bw = Math.max(24, Math.floor(w / scale));
    const bh = Math.max(24, Math.floor(h / scale));
    const bn = bw * bh;
    const br0 = new Float32Array(bn);
    const bg0 = new Float32Array(bn);
    const bb0 = new Float32Array(bn);
    for (let by = 0; by < bh; by++) {
      const sy = Math.min(h - 1, Math.floor((by * h) / bh));
      for (let bx = 0; bx < bw; bx++) {
        const sx = Math.min(w - 1, Math.floor((bx * w) / bw));
        const si = (sy * w + sx) * 4;
        const bi = by * bw + bx;
        br0[bi] = d[si]; bg0[bi] = d[si + 1]; bb0[bi] = d[si + 2];
      }
    }
    const br1 = new Float32Array(bn);
    const bg1 = new Float32Array(bn);
    const bb1 = new Float32Array(bn);
    const bRad = Math.max(2, Math.min(10, Math.round(3 + 6 * bokehAmt)));
    const bInv = 1 / (2 * bRad + 1);
    for (let pass = 0; pass < 2; pass++) {
      for (let by = 0; by < bh; by++) {
        const row = by * bw;
        let sr = 0; let sg = 0; let sb = 0;
        for (let k = -bRad; k <= bRad; k++) {
          const cx = Math.max(0, Math.min(bw - 1, k));
          sr += br0[row + cx]; sg += bg0[row + cx]; sb += bb0[row + cx];
        }
        for (let bx = 0; bx < bw; bx++) {
          br1[row + bx] = sr * bInv; bg1[row + bx] = sg * bInv; bb1[row + bx] = sb * bInv;
          const xa = Math.min(bw - 1, bx + bRad + 1);
          const xs = Math.max(0, bx - bRad);
          sr += br0[row + xa] - br0[row + xs];
          sg += bg0[row + xa] - bg0[row + xs];
          sb += bb0[row + xa] - bb0[row + xs];
        }
      }
      for (let bx = 0; bx < bw; bx++) {
        let sr = 0; let sg = 0; let sb = 0;
        for (let k = -bRad; k <= bRad; k++) {
          const cy = Math.max(0, Math.min(bh - 1, k));
          const ci = cy * bw + bx;
          sr += br1[ci]; sg += bg1[ci]; sb += bb1[ci];
        }
        for (let by = 0; by < bh; by++) {
          const ci = by * bw + bx;
          br0[ci] = sr * bInv; bg0[ci] = sg * bInv; bb0[ci] = sb * bInv;
          const ya = Math.min(bh - 1, by + bRad + 1);
          const ys = Math.max(0, by - bRad);
          sr += br1[ya * bw + bx] - br1[ys * bw + bx];
          sg += bg1[ya * bw + bx] - bg1[ys * bw + bx];
          sb += bb1[ya * bw + bx] - bb1[ys * bw + bx];
        }
      }
    }
    const fCy = h >= w ? 0.43 : 0.46;
    for (let py = 0; py < h; py++) {
      const ry = (py / Math.max(1, h - 1) - fCy) / 0.42;
      const fy = (py * (bh - 1)) / Math.max(1, h - 1);
      const y0 = fy | 0;
      const y1 = Math.min(bh - 1, y0 + 1);
      const ty = fy - y0;
      for (let px = 0; px < w; px++) {
        const rx = (px / Math.max(1, w - 1) - 0.5) / 0.36;
        const dist = Math.sqrt(rx * rx + ry * ry);
        let t = (dist - 0.68) / 0.87;
        if (t <= 0) continue;
        if (t > 1) t = 1;
        const mask = t * t * (3 - 2 * t) * Math.min(1, 0.25 + 0.75 * bokehAmt);
        const fx = (px * (bw - 1)) / Math.max(1, w - 1);
        const x0 = fx | 0;
        const x1 = Math.min(bw - 1, x0 + 1);
        const tx = fx - x0;
        const w00 = (1 - tx) * (1 - ty);
        const w10 = tx * (1 - ty);
        const w01 = (1 - tx) * ty;
        const w11 = tx * ty;
        const r = br0[y0 * bw + x0] * w00 + br0[y0 * bw + x1] * w10 + br0[y1 * bw + x0] * w01 + br0[y1 * bw + x1] * w11;
        const g = bg0[y0 * bw + x0] * w00 + bg0[y0 * bw + x1] * w10 + bg0[y1 * bw + x0] * w01 + bg0[y1 * bw + x1] * w11;
        const b = bb0[y0 * bw + x0] * w00 + bb0[y0 * bw + x1] * w10 + bb0[y1 * bw + x0] * w01 + bb0[y1 * bw + x1] * w11;
        const di = (py * w + px) * 4;
        d[di] = Math.round(d[di] + (r - d[di]) * mask);
        d[di + 1] = Math.round(d[di + 1] + (g - d[di + 1]) * mask);
        d[di + 2] = Math.round(d[di + 2] + (b - d[di + 2]) * mask);
      }
    }
  }

  const fineBoost = ((adj.sharpen ?? 0) / 100) * 2.4 + ((adj.texture ?? 0) / 100) * 1.4;
  const nrAmt = (adj.noiseReduction ?? 0) / 100;
  const cnrAmt = (adj.colorNoiseReduction ?? 0) / 100;
  const deepDenoiseAmt = Math.max(0, Math.min(1, (adj.deepDenoise ?? 0) / 100));
  const pureDetailAmt = Math.max(0, Math.min(1, (adj.pureDetail ?? 0) / 100));
  const needCpuClarity = Math.abs(clarity) > 0.001;
  const needCpuFine =
    Math.abs(fineBoost) > 0.001 ||
    nrAmt > 0.001 ||
    cnrAmt > 0.001 ||
    deepDenoiseAmt > 0.001 ||
    pureDetailAmt > 0.001 ||
    needCpuClarity;
  const srcCopy = needCpuFine && !linBuf ? new Uint8ClampedArray(d) : null;
  const linCopy = needCpuFine && linBuf ? new Float32Array(linBuf) : null;
  const radStep = Math.max(1, Math.min(3, Math.round(Math.max(w, h) / 900)));
  const clarityStep = Math.max(2, Math.min(9, Math.round(Math.max(w, h) / 260)));
  const lut = params.lut;
  const lutStr = params.lutStrength / 100;

  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let y = 0; y < h; y++) {
    const ny = (y / Math.max(1, h - 1) - 0.5) * 2;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let baseR = linBuf ? Math.max(0, linBuf[i]) : SRGB_TO_LIN[d[i]];
      let baseG = linBuf ? Math.max(0, linBuf[i + 1]) : SRGB_TO_LIN[d[i + 1]];
      let baseB = linBuf ? Math.max(0, linBuf[i + 2]) : SRGB_TO_LIN[d[i + 2]];

      if (srcCopy || linCopy) {
        const readRgb = (px: number, py: number): [number, number, number] => {
          const idx = (py * w + px) * 4;
          if (linCopy) {
            return [Math.max(0, linCopy[idx]), Math.max(0, linCopy[idx + 1]), Math.max(0, linCopy[idx + 2])];
          }
          return [SRGB_TO_LIN[srcCopy![idx]], SRGB_TO_LIN[srcCopy![idx + 1]], SRGB_TO_LIN[srcCopy![idx + 2]]];
        };
        const r1 = radStep;
        const r2 = Math.max(2, Math.round(radStep * 2.2));
        const r3 = Math.max(4, Math.round(radStep * 4.0));
        const xm1 = x >= r1 ? x - r1 : 0;
        const xp1 = x + r1 < w ? x + r1 : w - 1;
        const ym1 = y >= r1 ? y - r1 : 0;
        const yp1 = y + r1 < h ? y + r1 : h - 1;
        const xm2 = x >= r2 ? x - r2 : 0;
        const xp2 = x + r2 < w ? x + r2 : w - 1;
        const ym2 = y >= r2 ? y - r2 : 0;
        const yp2 = y + r2 < h ? y + r2 : h - 1;
        const xm3 = x >= r3 ? x - r3 : 0;
        const xp3 = x + r3 < w ? x + r3 : w - 1;
        const ym3 = y >= r3 ? y - r3 : 0;
        const yp3 = y + r3 < h ? y + r3 : h - 1;

        const lC0 = 0.2126 * baseR + 0.7152 * baseG + 0.0722 * baseB;
        const pC = Math.sqrt(Math.max(0, lC0));
        const invSigL2 = 1 / Math.max(0.0001, (0.032 + (0.24 - 0.032) * nrAmt) ** 2);
        const invSigC2 = 1 / Math.max(0.0001, (0.07 + (0.36 - 0.07) * cnrAmt) ** 2);

        const coords: Array<[number, number, number]> = [
          [xm1, y, 1], [xp1, y, 1], [x, ym1, 1], [x, yp1, 1],
          [xm1, ym1, 0.75], [xp1, ym1, 0.75], [xm1, yp1, 0.75], [xp1, yp1, 0.75],
          [xm2, y, 0.65], [xp2, y, 0.65], [x, ym2, 0.65], [x, yp2, 0.65],
        ];
        const ring2Diag: Array<[number, number, number]> = [
          [Math.max(0, Math.round(x - r2 * 0.72)), Math.max(0, Math.round(y - r2 * 0.72)), 0.85],
          [Math.min(w - 1, Math.round(x + r2 * 0.72)), Math.max(0, Math.round(y - r2 * 0.72)), 0.85],
          [Math.max(0, Math.round(x - r2 * 0.72)), Math.min(h - 1, Math.round(y + r2 * 0.72)), 0.85],
          [Math.min(w - 1, Math.round(x + r2 * 0.72)), Math.min(h - 1, Math.round(y + r2 * 0.72)), 0.85],
        ];

        let lBlur = lC0 * 0.25;
        let lMidSum = 0;
        let lMin3 = lC0;
        let lMax3 = lC0;
        const innerP = new Float32Array(8);
        let wLSum = 1;
        let bilatL = lC0;
        let wCSum = 0.6;
        let cR = (baseR - lC0) * 0.6;
        let cG = (baseG - lC0) * 0.6;
        let cB = (baseB - lC0) * 0.6;

        const tapSamples: Array<[number, number, number, number, number]> = [];

        for (let ci = 0; ci < coords.length; ci++) {
          const [sx, sy, sp] = coords[ci];
          const [sr, sg, sb] = readRgb(sx, sy);
          const ls = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
          const ps = Math.sqrt(Math.max(0, ls));
          if (ci < 4) {
            lBlur += ls * 0.125;
            innerP[ci] = ps;
            if (ls < lMin3) lMin3 = ls;
            if (ls > lMax3) lMax3 = ls;
          } else if (ci < 8) {
            lBlur += ls * 0.0625;
            innerP[ci] = ps;
            if (ls < lMin3) lMin3 = ls;
            if (ls > lMax3) lMax3 = ls;
          } else {
            lMidSum += ls * 0.14;
          }
          if (deepDenoiseAmt > 0.001) {
            tapSamples.push([sr, sg, sb, ls, ci < 4 ? 1.0 : ci < 8 ? 0.85 : 0.9]);
          }
          const dp = ps - pC;
          const dp2 = dp * dp;
          if (nrAmt > 0.001) {
            const wl = sp * Math.exp(-dp2 * invSigL2);
            bilatL += ls * wl;
            wLSum += wl;
          }
          if (cnrAmt > 0.001) {
            const wc = (ci >= 8 ? 1.15 : 0.85) * Math.exp(-dp2 * invSigC2);
            cR += (sr - ls) * wc;
            cG += (sg - ls) * wc;
            cB += (sb - ls) * wc;
            wCSum += wc;
          }
        }

        if (deepDenoiseAmt > 0.001 || pureDetailAmt > 0.001) {
          for (let di = 0; di < ring2Diag.length; di++) {
            const [sx, sy, sp] = ring2Diag[di];
            const [sr, sg, sb] = readRgb(sx, sy);
            const ls = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
            lMidSum += ls * 0.11;
            if (deepDenoiseAmt > 0.001) {
              tapSamples.push([sr, sg, sb, ls, sp * 0.82]);
            }
          }
        }

        let targetL = nrAmt > 0.001 ? lC0 + (bilatL / wLSum - lC0) * nrAmt : lC0;
        let dR = baseR - lC0;
        let dG = baseG - lC0;
        let dB = baseB - lC0;
        if (cnrAmt > 0.001) {
          const cf = Math.min(1, cnrAmt * 0.98);
          dR += (cR / wCSum - dR) * cf;
          dG += (cG / wCSum - dG) * cf;
          dB += (cB / wCSum - dB) * cf;
        }

        if (deepDenoiseAmt > 0.001) {
          const dd = deepDenoiseAmt;
          const stepEnergy = Math.max(
            Math.abs(innerP[1] - innerP[0]),
            Math.abs(innerP[3] - innerP[2]),
            Math.abs(innerP[7] - innerP[4]),
            Math.abs(innerP[6] - innerP[5]),
          );
          const fLo = 0.018 + dd * 0.055;
          const fHi = 0.085 + dd * 0.165;
          const ft = Math.max(0, Math.min(1, (stepEnergy - fLo) / Math.max(0.0001, fHi - fLo)));
          const flatness = 1 - ft * ft * (3 - 2 * ft);

          const pCur = Math.sqrt(Math.max(0, targetL));
          const hL = (0.04 + (0.25 - 0.04) * dd) * (1 + flatness * 1.15 * dd);
          const invHL2 = 1 / Math.max(0.0004, hL * hL);
          const hC = 0.05 + (0.22 - 0.05) * dd;
          const invHC2 = 1 / Math.max(0.001, hC * hC * 0.25);
          const hCg = 0.08 + (0.28 - 0.08) * dd;
          const invHCg2 = 1 / Math.max(0.002, hCg * hCg);

          const wCenterL = 0.9 + (0.45 + (0.14 - 0.45) * flatness - 0.9) * dd;
          const wCenterC = 0.45 + (0.08 - 0.45) * dd;
          let sumL = targetL * wCenterL;
          let sumWL = wCenterL;
          let sumCR = dR * wCenterC;
          let sumCG = dG * wCenterC;
          let sumCB = dB * wCenterC;
          let sumWC = wCenterC;

          // Far cardinal taps for coarse high-ISO chroma & luma blotches
          const farW = dd * (0.45 + 0.55 * flatness);
          const farCoords: Array<[number, number]> = [[x, ym3], [x, yp3], [xm3, y], [xp3, y]];
          for (let fi = 0; fi < farCoords.length; fi++) {
            const [sr, sg, sb] = readRgb(farCoords[fi][0], farCoords[fi][1]);
            tapSamples.push([sr, sg, sb, 0.2126 * sr + 0.7152 * sg + 0.0722 * sb, farW]);
          }

          for (let ti = 0; ti < tapSamples.length; ti++) {
            const [sr, sg, sb, ls, sw] = tapSamples[ti];
            const dp = Math.sqrt(Math.max(0, ls)) - pCur;
            const dp2 = dp * dp;
            const csr = sr - ls;
            const csg = sg - ls;
            const csb = sb - ls;
            const dcr = csr - dR;
            const dcg = csg - dG;
            const dcb = csb - dB;
            const dc2 = dcr * dcr + dcg * dcg + dcb * dcb;
            const wl = sw * Math.exp(-dp2 * invHL2 - dc2 * invHCg2);
            sumL += ls * wl;
            sumWL += wl;
            const wc = (sw * Math.exp(-dp2 * invHL2 * 0.45)) / (1 + dc2 * invHC2);
            sumCR += csr * wc;
            sumCG += csg * wc;
            sumCB += csb * wc;
            sumWC += wc;
          }

          const cleanL = sumL / Math.max(0.0001, sumWL);
          const lMix = Math.min(1, dd * (0.84 + 0.16 * flatness));
          const cMix = Math.min(1, dd * 1.12);
          targetL = targetL + (cleanL - targetL) * lMix;
          dR = dR + (sumCR / Math.max(0.0001, sumWC) - dR) * cMix;
          dG = dG + (sumCG / Math.max(0.0001, sumWC) - dG) * cMix;
          dB = dB + (sumCB / Math.max(0.0001, sumWC) - dB) * cMix;
        }

        const nrGuard = Math.max(nrAmt, deepDenoiseAmt);
        if (Math.abs(fineBoost) > 0.001) {
          const det = targetL - lBlur;
          const coreThr = nrGuard > 0.001 ? 0.02 + nrGuard * 0.035 : 0;
          const coreT = coreThr > 0 ? Math.max(0, Math.min(1, Math.abs(det) / coreThr)) : 1;
          const nrCore = coreThr > 0 ? coreT * coreT * (3 - 2 * coreT) : 1;
          const damped = (det * nrCore) / (1 + Math.abs(det) * 6);
          targetL = Math.max(0, Math.min(12, targetL + damped * fineBoost));
        }
        if (pureDetailAmt > 0.001) {
          const dFine = targetL - lBlur;
          const dMicro = targetL - lMidSum;
          const rawDetail = dFine * 0.72 + dMicro * 0.48;
          const coreThr = 0.003 + nrGuard * 0.022;
          const ct = Math.max(0, Math.min(1, Math.abs(rawDetail) / coreThr));
          const coreMask = ct * ct * (3 - 2 * ct);
          const lSharp = targetL + (rawDetail * coreMask * (pureDetailAmt * 3.1)) / (1 + Math.abs(rawDetail) * 4.5);
          const overshoot = (lMax3 - lMin3) * 0.16 + 0.003;
          targetL = Math.max(Math.max(0, lMin3 - overshoot), Math.min(Math.min(12, lMax3 + overshoot), lSharp));
        }
        baseR = Math.max(0, targetL + dR);
        baseG = Math.max(0, targetL + dG);
        baseB = Math.max(0, targetL + dB);

        if (needCpuClarity) {
          const cl = Math.max(0, x - clarityStep);
          const cr = Math.min(w - 1, x + clarityStep);
          const cu = Math.max(0, y - clarityStep);
          const cd = Math.min(h - 1, y + clarityStep);
          const [b0r, b0g, b0b] = readRgb(cl, y);
          const [b1r, b1g, b1b] = readRgb(cr, y);
          const [b2r, b2g, b2b] = readRgb(x, cu);
          const [b3r, b3g, b3b] = readRgb(x, cd);
          const lCur = 0.2126 * baseR + 0.7152 * baseG + 0.0722 * baseB;
          const lWide =
            0.2126 * ((b0r + b1r + b2r + b3r) * 0.25) +
            0.7152 * ((b0g + b1g + b2g + b3g) * 0.25) +
            0.0722 * ((b0b + b1b + b2b + b3b) * 0.25);
          const midMask = Math.max(0, Math.min(1, 4 * lCur * (1 - lCur)));
          const cDiff = (lCur - lWide) * clarity * 1.35 * midMask;
          const lOut = Math.max(0, Math.min(12, lCur + cDiff / (1 + Math.abs(cDiff) * 2.2)));
          const ratio = lCur > 0.0005 ? Math.max(0.3, Math.min(2.4, lOut / lCur)) : 1;
          baseR = Math.max(0, baseR * ratio);
          baseG = Math.max(0, baseG * ratio);
          baseB = Math.max(0, baseB * ratio);
        }
      }

      let r = baseR * expMul * wbR;
      let g = baseG * expMul * wbG;
      let b = baseB * expMul * wbB;

      if (Math.abs(dehaze) > 0.001) {
        if (dehaze > 0) {
          r = Math.max(0, r - dehaze * 0.032);
          g = Math.max(0, g - dehaze * 0.032);
          b = Math.max(0, b - dehaze * 0.032);
          const dg = 1 + dehaze * 0.42;
          r = 0.18 * Math.pow(Math.max(r / 0.18, 1e-5), dg);
          g = 0.18 * Math.pow(Math.max(g / 0.18, 1e-5), dg);
          b = 0.18 * Math.pow(Math.max(b / 0.18, 1e-5), dg);
        } else {
          r += -dehaze * 0.065;
          g += -dehaze * 0.065;
          b += -dehaze * 0.065;
          const dg = 1 + dehaze * 0.28;
          r = 0.18 * Math.pow(Math.max(r / 0.18, 1e-5), dg);
          g = 0.18 * Math.pow(Math.max(g / 0.18, 1e-5), dg);
          b = 0.18 * Math.pow(Math.max(b / 0.18, 1e-5), dg);
        }
        const dl = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const dSat = 1 + dehaze * 0.24;
        r = Math.max(0, dl + (r - dl) * dSat);
        g = Math.max(0, dl + (g - dl) * dSat);
        b = Math.max(0, dl + (b - dl) * dSat);
      }

      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const prePeak = Math.max(r, g, b);
      let lOut = l;

      // Strictly monotonic, C1-smooth SHADOW curve isolated to [0, 0.19] linear
      if (lOut > 1e-5 && lOut < 0.19 && Math.abs(sh) > 0.001) {
        const u = Math.max(0, Math.min(1, lOut / 0.19));
        const s = Math.max(-1, Math.min(1, sh));
        const k = s >= 0 ? s * 1.75 : s * 0.85;
        lOut = Math.max(0, Math.min(0.19, (u + k * u * (1 - u) * (1 - u)) * 0.19));
      }

      // Strictly monotonic, C1-smooth HIGHLIGHT curve isolated to (0.36, inf) linear
      if (lOut > 0.36 && Math.abs(hi) > 0.001) {
        const d = lOut - 0.36;
        const h = Math.max(-1, Math.min(1, hi));
        const dOut = h < 0 ? d / (1 + -h * 1.85 * d) : d * (1 + h * 1.15 * (d / (d + 0.35)));
        lOut = 0.36 + Math.max(0, dOut);
      }

      if (l > 1e-5) {
        const ratio = Math.min(6, Math.max(0, lOut / l));
        r *= ratio; g *= ratio; b *= ratio;
      }

      if (hi < -0.001 && prePeak > 1.0 && l > 0.52) {
        const rec = Math.min(1, -hi);
        const postPeak = Math.max(r, g, b);
        const postMin = Math.min(r, g, b);
        const lPost = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const desat =
          smoothstep(1.0, 1.85, prePeak) *
          smoothstep(0.08, 0.55, postPeak - postMin) *
          rec *
          0.28;
        if (desat > 0.001) {
          r += (lPost - r) * desat;
          g += (lPost - g) * desat;
          b += (lPost - b) * desat;
        }
      }

      if (Math.abs(whites) > 0.001 || Math.abs(blacks) > 0.001) {
        const lwb = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        let lwbOut = lwb;
        if (lwbOut < 0.08 && Math.abs(blacks) > 0.001) {
          const u = Math.max(0, Math.min(1, lwbOut / 0.08));
          const bl = Math.max(-1, Math.min(1, blacks));
          const k = bl >= 0 ? bl * 1.55 : bl * 0.88;
          const toeLift = bl > 0 ? bl * 0.01 * (1 - u) * (1 - u) * (1 - u) : 0;
          lwbOut = Math.max(0, Math.min(0.08, (u + k * u * (1 - u) * (1 - u)) * 0.08 + toeLift));
        }
        if (lwbOut > 0.52 && Math.abs(whites) > 0.001) {
          const d = lwbOut - 0.52;
          const wt = Math.max(-1, Math.min(1, whites));
          const dOut = wt < 0 ? d / (1 + -wt * 1.65 * d) : d * (1 + wt * 1.35 * (d / (d + 0.30)));
          lwbOut = 0.52 + Math.max(0, dOut);
        }
        if (lwb > 1e-5) {
          const wRatio = Math.min(6, Math.max(0, lwbOut / lwb));
          r *= wRatio; g *= wRatio; b *= wRatio;
        } else if (lwbOut > 0) {
          r = lwbOut; g = lwbOut; b = lwbOut;
        }
      }

      const nr = 0.18 * Math.pow(Math.max(r / 0.18, 1e-5), userGamma);
      const ng = 0.18 * Math.pow(Math.max(g / 0.18, 1e-5), userGamma);
      const nb = 0.18 * Math.pow(Math.max(b / 0.18, 1e-5), userGamma);

      let fr = Math.max(0, m[0] * r + m[1] * g + m[2] * b);
      let fg = Math.max(0, m[3] * r + m[4] * g + m[5] * b);
      let fb = Math.max(0, m[6] * r + m[7] * g + m[8] * b);

      if (profile.isMono) {
        const mv = Math.max(0, fr * profile.monoWeights[0] + fg * profile.monoWeights[1] + fb * profile.monoWeights[2]);
        fr = fg = fb = mv;
      } else if (profile.saturation !== 1) {
        const fl = 0.2126 * fr + 0.7152 * fg + 0.0722 * fb;
        fr = Math.max(0, fl + (fr - fl) * profile.saturation);
        fg = Math.max(0, fl + (fg - fl) * profile.saturation);
        fb = Math.max(0, fl + (fb - fl) * profile.saturation);
      }

      const hd = (v: number, c: number) => {
        const tl = v + profile.toe[c] * 0.075 * Math.exp(-v * 6.5);
        const pv = 0.18 * Math.pow(Math.max(tl / 0.18, 1e-5), profile.gamma[c] * userGamma);
        const s = profile.shoulder[c];
        const shaped =
          s > 0.001
            ? (pv / (1 + s * Math.max(pv - 0.18, 0) * 0.85)) / (1 + (1 / (1 + s * 0.82 * 0.85) - 1) * 0.58)
            : pv;
        return profile.dMin[c] + shaped * (profile.dMax[c] - profile.dMin[c]);
      };

      fr = hd(fr, 0); fg = hd(fg, 1); fb = hd(fb, 2);

      if (lut && lutStr > 0.001) {
        const [lr, lg, lb] = sampleLutTrilinear(lut, linToSrgbByte(fr) / 255, linToSrgbByte(fg) / 255, linToSrgbByte(fb) / 255);
        fr += (SRGB_TO_LIN[Math.round(Math.max(0, Math.min(255, lr * 255)))] - fr) * lutStr;
        fg += (SRGB_TO_LIN[Math.round(Math.max(0, Math.min(255, lg * 255)))] - fg) * lutStr;
        fb += (SRGB_TO_LIN[Math.round(Math.max(0, Math.min(255, lb * 255)))] - fb) * lutStr;
      }

      let or = nr + (fr - nr) * strength;
      let og = ng + (fg - ng) * strength;
      let ob = nb + (fb - nb) * strength;

      if (halationAmt > 0.001) {
        const peak = Math.max(0.2126 * or + 0.7152 * og + 0.0722 * ob, or, og, ob);
        if (peak > 0.85) {
          const hVal = ((peak - 0.85) / (0.18 + peak - 0.85)) * halationAmt * 0.55;
          or += hVal; og += hVal * 0.2; ob += hVal * 0.098;
        }
      }

      if (bloomBuf && bloomAmt > 0.001) {
        const bx = Math.min(bloomW - 1, Math.floor((x / Math.max(1, w)) * bloomW));
        const by = Math.min(bloomH - 1, Math.floor((y / Math.max(1, h)) * bloomH));
        const bi = (by * bloomW + bx) * 3;
        const br = Math.min(1, bloomBuf[bi] * bloomAmt * 0.95);
        const bg = Math.min(1, bloomBuf[bi + 1] * bloomAmt * 0.95);
        const bb = Math.min(1, bloomBuf[bi + 2] * bloomAmt * 0.95);
        or = (1 - (1 - Math.max(0, Math.min(1, or))) * (1 - br)) + Math.max(0, or - 1);
        og = (1 - (1 - Math.max(0, Math.min(1, og))) * (1 - bg)) + Math.max(0, og - 1);
        ob = (1 - (1 - Math.max(0, Math.min(1, ob))) * (1 - bb)) + Math.max(0, ob - 1);
      }

      if (grainAmt > 0.0001) {
        const ol = Math.max(0, Math.min(1, 0.2126 * or + 0.7152 * og + 0.0722 * ob));
        const n = (rand() - 0.5) * 2 * grainAmt * 4 * ol * (1 - ol);
        or = Math.max(0, or + n); og = Math.max(0, og + n); ob = Math.max(0, ob + n);
      }

      let sr = linToSrgbByte(or) / 255;
      let sg = linToSrgbByte(og) / 255;
      let sb = linToSrgbByte(ob) / 255;

      if (hasCurve && cM && cR && cG && cB) {
        sr = cR[cM[Math.round(sr * 255)]] / 255;
        sg = cG[cM[Math.round(sg * 255)]] / 255;
        sb = cB[cM[Math.round(sb * 255)]] / 255;
      }

      if (forceMono) {
        const mv = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
        sr = sg = sb = mv;
      } else {
        if (Math.abs(vib) > 0.001) {
          const mx = Math.max(sr, sg, sb);
          const mn = Math.min(sr, sg, sb);
          const amt = vib * (1 - (mx - mn));
          const sl = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
          sr = Math.max(0, Math.min(1, sl + (sr - sl) * (1 + amt)));
          sg = Math.max(0, Math.min(1, sl + (sg - sl) * (1 + amt)));
          sb = Math.max(0, Math.min(1, sl + (sb - sl) * (1 + amt)));
        }
        if (Math.abs(uSat) > 0.001) {
          const sl = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
          sr = Math.max(0, Math.min(1, sl + (sr - sl) * (1 + uSat)));
          sg = Math.max(0, Math.min(1, sl + (sg - sl) * (1 + uSat)));
          sb = Math.max(0, Math.min(1, sl + (sb - sl) * (1 + uSat)));
        }
        if (hasHsl) {
          const [hr, hg, hb] = applyHslMix2D(sr, sg, sb, adj.hsl);
          sr = hr; sg = hg; sb = hb;
        }
      }

      if (hasGrading) {
        const gl = Math.max(0, Math.min(1, 0.2126 * sr + 0.7152 * sg + 0.0722 * sb + adj.grading.balance * 0.0022));
        const wSh = Math.pow(Math.max(0, 1 - gl * 1.45), 1.4);
        const wHi = Math.pow(Math.max(0, (gl - 0.31) * 1.45), 1.4);
        const wMid = Math.max(0, Math.min(1, 4 * gl * (1 - gl)));
        sr += shTint[0] * wSh + midTint[0] * wMid + hiTint[0] * wHi;
        sg += shTint[1] * wSh + midTint[1] * wMid + hiTint[1] * wHi;
        sb += shTint[2] * wSh + midTint[2] * wMid + hiTint[2] * wHi;
        const lOff = (adj.grading.shadows.l * wSh + adj.grading.midtones.l * wMid + adj.grading.highlights.l * wHi) * 0.0022;
        sr = Math.max(0, Math.min(1, sr + lOff));
        sg = Math.max(0, Math.min(1, sg + lOff));
        sb = Math.max(0, Math.min(1, sb + lOff));
      }

      // 2D CPU fallback masking support
      const activeMasks2d = (params.masks ?? []).filter((m) => m.enabled).slice(0, 8);
      if (activeMasks2d.length > 0 && params.maskTex0) {
        const mt0 = params.maskTex0;
        const mt1 = params.maskTex1;
        const mx = Math.min(mt0.w - 1, Math.floor((x / Math.max(1, w)) * mt0.w));
        const my = Math.min(mt0.h - 1, Math.floor((y / Math.max(1, h)) * mt0.h));
        const mi = (my * mt0.w + mx) * 4;
        for (let k = 0; k < activeMasks2d.length; k++) {
          const mk = activeMasks2d[k];
          const srcBuf = k < 4 ? mt0.data : mt1?.data;
          if (!srcBuf) continue;
          let rawM = srcBuf[mi + (k % 4)] / 255;
          if (mk.inverted) rawM = 1 - rawM;
          const wm = Math.max(0, Math.min(1, rawM * (mk.amount / 100)));
          if (wm > 0.004) {
            const ma = mk.adjustments;
            const ev = Math.pow(2, ma.exposure);
            let mr = sr * ev;
            let mg = sg * ev;
            let mb = sb * ev;
            if (Math.abs(ma.contrast) > 0.5) {
              const cg = Math.pow(2, (ma.contrast / 100) * 0.55);
              mr = Math.pow(Math.max(0, mr), cg);
              mg = Math.pow(Math.max(0, mg), cg);
              mb = Math.pow(Math.max(0, mb), cg);
            }
            if (Math.abs(ma.highlights) > 0.5 || Math.abs(ma.shadows) > 0.5) {
              const ml = 0.2126 * mr + 0.7152 * mg + 0.0722 * mb;
              let mlOut = ml;
              const mSh = Math.max(-1, Math.min(1, ma.shadows / 100));
              const mHi = Math.max(-1, Math.min(1, ma.highlights / 100));
              if (mlOut > 1e-5 && mlOut < 0.19 && Math.abs(mSh) > 0.005) {
                const u = Math.max(0, Math.min(1, mlOut / 0.19));
                const k = mSh >= 0 ? mSh * 1.75 : mSh * 0.85;
                mlOut = Math.max(0, Math.min(0.19, (u + k * u * (1 - u) * (1 - u)) * 0.19));
              }
              if (mlOut > 0.36 && Math.abs(mHi) > 0.005) {
                const d = mlOut - 0.36;
                const dOut = mHi < 0 ? d / (1 + -mHi * 1.85 * d) : d * (1 + mHi * 1.15 * (d / (d + 0.35)));
                mlOut = 0.36 + Math.max(0, dOut);
              }
              if (ml > 1e-5) {
                const gain = Math.min(6, Math.max(0, mlOut / ml));
                mr *= gain; mg *= gain; mb *= gain;
              }
            }
            if (Math.abs(ma.whites) > 0.5 || Math.abs(ma.blacks) > 0.5) {
              const ml = 0.2126 * mr + 0.7152 * mg + 0.0722 * mb;
              let mlOut = ml;
              const mWt = Math.max(-1, Math.min(1, ma.whites / 100));
              const mBl = Math.max(-1, Math.min(1, ma.blacks / 100));
              if (mlOut < 0.08 && Math.abs(mBl) > 0.005) {
                const u = Math.max(0, Math.min(1, mlOut / 0.08));
                const k = mBl >= 0 ? mBl * 1.55 : mBl * 0.88;
                const toeLift = mBl > 0 ? mBl * 0.01 * (1 - u) * (1 - u) * (1 - u) : 0;
                mlOut = Math.max(0, Math.min(0.08, (u + k * u * (1 - u) * (1 - u)) * 0.08 + toeLift));
              }
              if (mlOut > 0.52 && Math.abs(mWt) > 0.005) {
                const d = mlOut - 0.52;
                const dOut = mWt < 0 ? d / (1 + -mWt * 1.65 * d) : d * (1 + mWt * 1.35 * (d / (d + 0.30)));
                mlOut = 0.52 + Math.max(0, dOut);
              }
              if (ml > 1e-5) {
                const gain = Math.min(6, Math.max(0, mlOut / ml));
                mr *= gain; mg *= gain; mb *= gain;
              } else if (mlOut > 0) {
                mr = mlOut; mg = mlOut; mb = mlOut;
              }
            }
            if (Math.abs(ma.warmth) > 0.5 || Math.abs(ma.tint) > 0.5) {
              const wv = ma.warmth / 100;
              const tv = ma.tint / 100;
              mr *= Math.pow(2, wv * 0.3 + tv * 0.16);
              mg *= Math.pow(2, -tv * 0.22);
              mb *= Math.pow(2, -wv * 0.3 + tv * 0.16);
            }
            if (Math.abs(ma.saturation) > 0.5) {
              const sl = 0.2126 * mr + 0.7152 * mg + 0.0722 * mb;
              const sf = 1 + ma.saturation / 100;
              mr = sl + (mr - sl) * sf;
              mg = sl + (mg - sl) * sf;
              mb = sl + (mb - sl) * sf;
            }
            sr = Math.max(0, Math.min(1, sr + (mr - sr) * wm));
            sg = Math.max(0, Math.min(1, sg + (mg - sg) * wm));
            sb = Math.max(0, Math.min(1, sb + (mb - sb) * wm));
          }
          if (params.maskOverlayIndex === k) {
            if (params.maskOverlayMode === 'bw') {
              sr = sg = sb = rawM;
            } else {
              const ov = Math.min(0.65, rawM * 0.58);
              sr = sr + (0.95 - sr) * ov;
              sg = sg + (0.20 - sg) * ov;
              sb = sb + (0.16 - sb) * ov;
            }
          }
        }
      }

      if (vigAmt > 0.001) {
        const nx = (x / Math.max(1, w - 1) - 0.5) * 2;
        const dist = Math.hypot(nx, ny) / 1.4142;
        const vm = smoothstep(vigInner, vigInner + vigFeather, dist);
        const vig = Math.max(0.14, 1 - vm * vigAmt * 0.78);
        sr *= vig; sg *= vig; sb *= vig;
      }

      if (params.showClipping) {
        const pk = Math.max(sr, sg, sb);
        const fl = Math.min(sr, sg, sb);
        if (pk >= 0.992) { sr = 1; sg = 0.22; sb = 0.18; }
        else if (fl <= 0.008) { sr = 0.15; sg = 0.45; sb = 1; }
      }

      d[i] = Math.round(sr * 255);
      d[i + 1] = Math.round(sg * 255);
      d[i + 2] = Math.round(sb * 255);
      d[i + 3] = 255;
    }
  }

  ctx.putImageData(imgData, 0, 0);
}
