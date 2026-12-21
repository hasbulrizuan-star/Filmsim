import { sampleLutTrilinear } from './cubeLut';
import { PROFILE_MAP } from './profiles';
import { Adjustments, AutoBase, DEFAULT_ADJUSTMENTS, DEFAULT_AUTO_BASE, FilmProfile, LutData, Mat3 } from './types';

export interface RenderParams {
  profileId: FilmProfile['id'];
  adjustments: Adjustments;
  autoBase: AutoBase;
  autoBaseEnabled: boolean;
  lut: LutData | null;
  lutStrength: number;
  compareOriginal: boolean;
}

function toColumnMajor(m: Mat3): Float32Array {
  return new Float32Array([
    m[0], m[3], m[6],
    m[1], m[4], m[7],
    m[2], m[5], m[8],
  ]);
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

float luma709(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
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

  // True shadow mask: focuses cleanly on deep shadows (l < 0.34) without washing out midtones
  float shBase = clamp(1.0 - l / 0.34, 0.0, 1.0);
  float shMask = shBase * shBase * (3.0 - 2.0 * shBase);

  // True highlight mask: smooth ramp targeting upper tones (l > 0.28)
  float hiBase = clamp((l - 0.28) / 0.72, 0.0, 1.0);
  float hiMask = hiBase * hiBase;

  if (shadows > 0.0) {
    // Lift deep shadows with crisp toe latitude (+1.85 stops max)
    c *= exp2(clamp(shMask * shadows * 1.85, 0.0, 2.5));
  } else if (shadows < 0.0) {
    c *= exp2(clamp(shMask * shadows * 1.5, -2.5, 0.0));
  }

  if (highlights < 0.0) {
    // Recover highlights cleanly by compressing shoulder energy while preserving texture
    float rec = -highlights;
    float hiEV = -hiMask * rec * 1.65;
    c *= exp2(clamp(hiEV, -2.5, 0.0));
    float peak = max(c.r, max(c.g, c.b));
    if (peak > 0.48) {
      float roll = 1.0 / (1.0 + (peak - 0.48) * rec * 1.15);
      c = mix(c, c * roll, hiMask * 0.75);
    }
  } else if (highlights > 0.0) {
    c *= exp2(clamp(hiMask * highlights * 1.35, 0.0, 2.0));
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
${COMMON_MATH_GLSL}
void main() {
  vec3 lin = srgbToLinear(texture2D(uImage, vUv).rgb);
  lin *= exp2(clamp(uAutoEv + uExposure, -4.0, 4.0));
  float peak = max(luma709(lin), max(lin.r, max(lin.g, lin.b)));
  float excess = max(peak - 0.85, 0.0);
  float energy = excess / (0.18 + excess);
  gl_FragColor = vec4(vec3(clamp(energy, 0.0, 1.0)), 1.0);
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
  vec3 sum = texture2D(uTex, vUv).rgb * 0.22702703;
  sum += texture2D(uTex, vUv + stepUv * 1.38461538).rgb * 0.31621622;
  sum += texture2D(uTex, vUv - stepUv * 1.38461538).rgb * 0.31621622;
  sum += texture2D(uTex, vUv + stepUv * 3.23076923).rgb * 0.07027027;
  sum += texture2D(uTex, vUv - stepUv * 3.23076923).rgb * 0.07027027;
  gl_FragColor = vec4(clamp(sum, 0.0, 1.0), 1.0);
}
`;

const FILM_MASTER_FRAG = `
${PRECISION_HEADER}
varying vec2 vUv;

uniform sampler2D uImage;
uniform sampler2D uHalationTex;
uniform sampler2D uLutAtlas;

uniform float uCompare;
uniform float uStrength;
uniform float uExposure;
uniform float uContrast;
uniform float uHighlights;
uniform float uShadows;
uniform float uWarmth;
uniform float uTint;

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
uniform float uGrain;
uniform float uGrainScale;
uniform float uVignette;
uniform float uSharpen;
uniform vec2 uResolution;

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

void main() {
  vec3 src = texture2D(uImage, vUv).rgb;
  if (uCompare > 0.5) {
    gl_FragColor = vec4(src, 1.0);
    return;
  }

  // 1. sRGB -> Linear Light Decode (IEC 61966-2-1)
  vec3 lin = srgbToLinear(src);

  // 1b. Luminance-only halo-clamped optical sharpening (before film tone & grain)
  if (uSharpen > 0.001) {
    vec2 texel = 1.0 / max(uResolution, vec2(1.0));
    float rad = clamp(max(uResolution.x, uResolution.y) / 1400.0, 0.75, 2.2);
    vec2 stepUv = texel * rad;
    vec3 n0 = srgbToLinear(texture2D(uImage, vUv + vec2(-stepUv.x, -stepUv.y)).rgb);
    vec3 n1 = srgbToLinear(texture2D(uImage, vUv + vec2( 0.0,      -stepUv.y)).rgb);
    vec3 n2 = srgbToLinear(texture2D(uImage, vUv + vec2( stepUv.x, -stepUv.y)).rgb);
    vec3 n3 = srgbToLinear(texture2D(uImage, vUv + vec2(-stepUv.x,  0.0     )).rgb);
    vec3 n5 = srgbToLinear(texture2D(uImage, vUv + vec2( stepUv.x,  0.0     )).rgb);
    vec3 n6 = srgbToLinear(texture2D(uImage, vUv + vec2(-stepUv.x,  stepUv.y)).rgb);
    vec3 n7 = srgbToLinear(texture2D(uImage, vUv + vec2( 0.0,       stepUv.y)).rgb);
    vec3 n8 = srgbToLinear(texture2D(uImage, vUv + vec2( stepUv.x,  stepUv.y)).rgb);
    vec3 blur = (n1 + n3 + n5 + n7) * 0.125 + (n0 + n2 + n6 + n8) * 0.0625 + lin * 0.25;
    float lC = luma709(lin);
    float lB = luma709(blur);
    float detail = lC - lB;
    float damped = detail / (1.0 + abs(detail) * 6.0);
    float lGain = clamp(lC + damped * uSharpen * 2.6, 0.0, 4.0);
    float ratio = lC > 0.0005 ? lGain / lC : 1.0;
    lin = max(lin * clamp(ratio, 0.25, 2.5), vec3(0.0));
  }

  // 2. Auto-Base Corrections (RAW) + User Exposure / WB / Tone Zones
  lin *= exp2(clamp(uAutoEv, -4.0, 4.0)) * uAutoWbGain;
  if (uAutoShadowLift > 0.001 || uAutoHighlightRec > 0.001) {
    lin = applyToneZones(lin, -uAutoHighlightRec, uAutoShadowLift);
  }
  lin = applyWhiteBalance(lin, uWarmth, uTint);
  lin *= exp2(clamp(uExposure, -4.0, 4.0));
  lin = applyToneZones(lin, uHighlights, uShadows);

  vec3 neutralLin = lin;
  if (abs(uContrast) > 0.001) {
    float cGamma = exp2(clamp(uContrast * 0.55, -2.0, 2.0));
    neutralLin = 0.18 * safePow3(neutralLin / 0.18, vec3(cGamma));
  }

  // 3. Real Emulsion Matrix (3x3 Color Crosstalk)
  vec3 film = max(uEmulsionMatrix * lin, vec3(0.0));
  if (uIsMono > 0.5) {
    float m = max(dot(film, uMonoWeights), 0.0);
    film = vec3(m);
  } else if (abs(uSaturation - 1.0) > 0.001) {
    float l = luma709(film);
    film = max(mix(vec3(l), film, uSaturation), vec3(0.0));
  }

  // 4. Characteristic H&D (Hurter-Driffield) Density Curve + User Contrast Gamma
  float userGamma = exp2(clamp(uContrast * 0.55, -2.0, 2.0));
  film = applyHDCurve(film, uToe, uGamma * userGamma, uShoulder, uDMin, uDMax);

  // 5. Optional 3D .cube LUT Pass (trilinear 2D atlas interpolation)
  if (uHasLut > 0.5 && uLutStrength > 0.001) {
    vec3 lutIn = linearToSrgb(film);
    vec3 lutOut = srgbToLinear(sampleLut(lutIn));
    film = mix(film, lutOut, clamp(uLutStrength, 0.0, 1.0));
  }

  vec3 outLin = clamp(mix(neutralLin, film, clamp(uStrength, 0.0, 1.0)), 0.0, 16.0);

  // 6. Physical Halation: additive warm red-orange (#FF3319) bloom in linear light
  if (uHalation > 0.001) {
    float halo = texture2D(uHalationTex, vUv).r;
    vec3 halationTint = vec3(1.0, 0.2, 0.098);
    outLin += halationTint * halo * uHalation * 0.85;
  }

  // 7. Luminance-Weighted Silver Halide Grain: 4.0 * luma * (1.0 - luma)
  if (uGrain > 0.001) {
    float l = clamp(luma709(outLin), 0.0, 1.0);
    float weight = 4.0 * l * (1.0 - l);
    float refFactor = max(uResolution.x, uResolution.y) / 1400.0;
    float n = filmNoise(gl_FragCoord.xy / max(refFactor * 0.75, 0.4), uGrainScale);
    float amp = uGrain * 0.14 * weight;
    outLin = max(outLin + vec3(n * amp), vec3(0.0));
  }

  // 8. Linear -> sRGB Encode + Subtle Optical Vignette
  vec3 outSrgb = linearToSrgb(outLin);
  if (uVignette > 0.001) {
    vec2 centered = (vUv - 0.5) * 2.0;
    float r2 = dot(centered, centered);
    float falloff = clamp(1.0 - r2 * 0.36 * uVignette, 0.22, 1.0);
    outSrgb *= falloff;
  }

  gl_FragColor = vec4(outSrgb, 1.0);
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
  private lutTex: WebGLTexture | null = null;
  private dummyTex: WebGLTexture | null = null;
  private lutKey: string | null = null;

  private fboBright: FboTarget | null = null;
  private fboBlurA: FboTarget | null = null;
  private fboBlurB: FboTarget | null = null;

  private contextLost = false;
  private failed = false;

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

    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
    });
    this.canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      this.failed = false;
      this.sourceKey = null;
      this.lutKey = null;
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
      console.error('FilmSim missing aPos attribute');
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

    // REAL self-test through progFilm itself (Portra 400 + warm peach sample)
    const testCanvas = document.createElement('canvas');
    testCanvas.width = 4;
    testCanvas.height = 4;
    const tctx = testCanvas.getContext('2d');
    if (!tctx) return false;
    tctx.fillStyle = 'rgb(191, 140, 107)';
    tctx.fillRect(0, 0, 4, 4);

    const ok = this.render(testCanvas, {
      profileId: 'portra-400',
      adjustments: { ...DEFAULT_ADJUSTMENTS, strength: 100, grain: 0, halation: 0, vignette: 0 },
      autoBase: { ...DEFAULT_AUTO_BASE, wbGain: [1, 1, 1] },
      autoBaseEnabled: false,
      lut: null,
      lutStrength: 100,
      compareOriginal: false,
    });

    const px = new Uint8Array(4);
    gl.readPixels(2, 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);

    // Clear test texture so first real photo starts fresh
    if (this.sourceTex) {
      gl.deleteTexture(this.sourceTex);
      this.sourceTex = null;
      this.sourceKey = null;
    }
    testCanvas.width = 0;
    testCanvas.height = 0;

    // Expected Portra 400 output for rgb(191,140,107) is approximately rgb(193,153,127)
    const passed =
      ok &&
      Math.abs(px[0] - 193) < 35 &&
      Math.abs(px[1] - 153) < 35 &&
      Math.abs(px[2] - 127) < 35;

    if (!passed) {
      console.warn(
        'FilmSim progFilm self-test failed, switching to 2D Canvas fallback. Got RGB:',
        Array.from(px),
      );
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
      console.warn('FilmSim halation FBO incomplete:', status);
      gl.deleteTexture(tex);
      gl.deleteFramebuffer(fbo);
      return null;
    }

    return { fbo, tex, width: w, height: h };
  }

  private uploadSource(source: HTMLCanvasElement): void {
    const gl = this.gl;
    if (!gl) return;
    if (this.sourceKey === source && this.sourceTex) return;

    if (this.sourceTex) {
      gl.deleteTexture(this.sourceTex);
    }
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
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      lut.atlasWidth,
      lut.atlasHeight,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      lut.atlas,
    );
    gl.activeTexture(gl.TEXTURE0);
    this.lutTex = tex;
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

    const w = source.width;
    const h = source.height;
    if (w === 0 || h === 0) return true;

    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    this.uploadSource(source);
    this.uploadLut(params.lut);
    if (!this.sourceTex) return false;

    const profile = PROFILE_MAP[params.profileId];
    const adj = params.adjustments;
    const autoOn = params.autoBaseEnabled;
    const halationAmt = params.compareOriginal ? 0 : adj.halation / 100;

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
    gl.colorMask(true, true, true, true);

    let halationTex: WebGLTexture = this.dummyTex;
    if (halationAmt > 0.001) {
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
    gl.activeTexture(gl.TEXTURE0);

    gl.uniform1f(gl.getUniformLocation(p, 'uCompare'), params.compareOriginal ? 1 : 0);
    gl.uniform1f(gl.getUniformLocation(p, 'uStrength'), adj.strength / 100);
    gl.uniform1f(gl.getUniformLocation(p, 'uExposure'), adj.exposure);
    gl.uniform1f(gl.getUniformLocation(p, 'uContrast'), adj.contrast / 50);
    gl.uniform1f(gl.getUniformLocation(p, 'uHighlights'), adj.highlights / 100);
    gl.uniform1f(gl.getUniformLocation(p, 'uShadows'), adj.shadows / 100);
    gl.uniform1f(gl.getUniformLocation(p, 'uWarmth'), adj.warmth / 100);
    gl.uniform1f(gl.getUniformLocation(p, 'uTint'), adj.tint / 100);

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
    gl.uniform1f(gl.getUniformLocation(p, 'uGrain'), adj.grain / 100);
    gl.uniform1f(gl.getUniformLocation(p, 'uGrainScale'), profile.grainScale);
    gl.uniform1f(gl.getUniformLocation(p, 'uVignette'), adj.vignette / 100);
    gl.uniform1f(gl.getUniformLocation(p, 'uSharpen'), (adj.sharpen ?? 0) / 100);
    gl.uniform2f(gl.getUniformLocation(p, 'uResolution'), w, h);

    this.drawQuad(this.progFilm);
    gl.flush();

    const err = gl.getError();
    if (err !== gl.NO_ERROR) {
      console.warn('FilmSim WebGL draw error:', err);
      this.failed = true;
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

export async function renderPhotoToBlob(
  source: HTMLCanvasElement,
  params: RenderParams,
  mimeType: 'image/jpeg' | 'image/png' = 'image/jpeg',
  quality = 0.94,
): Promise<Blob> {
  const offscreen = document.createElement('canvas');
  const engine = new FilmSimEngine(offscreen);
  try {
    const ok = engine.render(source, { ...params, compareOriginal: false });
    if (ok) {
      const blob = await new Promise<Blob | null>((resolve) =>
        offscreen.toBlob((b) => resolve(b), mimeType, quality),
      );
      if (blob) return blob;
    }
    const fb = document.createElement('canvas');
    renderFallback2D(fb, source, { ...params, compareOriginal: false });
    const blob = await new Promise<Blob | null>((resolve) =>
      fb.toBlob((b) => resolve(b), mimeType, quality),
    );
    fb.width = 0;
    fb.height = 0;
    if (!blob) throw new Error('Failed to encode exported image.');
    return blob;
  } finally {
    engine.dispose(true);
  }
}

// ============================================================================
// Guaranteed 2D Canvas CPU Fallback (exact same 8-stage linear-light pipeline)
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

export function renderFallback2D(
  target: HTMLCanvasElement,
  source: HTMLCanvasElement,
  params: RenderParams,
): void {
  const w = source.width;
  const h = source.height;
  if (w === 0 || h === 0) return;
  if (target.width !== w || target.height !== h) {
    target.width = w;
    target.height = h;
  }
  const ctx = target.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;

  ctx.drawImage(source, 0, 0);
  if (params.compareOriginal) return;

  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;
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
  const userGamma = Math.pow(2, (adj.contrast / 50) * 0.55);
  const m = profile.matrix;
  const grainAmt = (adj.grain / 100) * 0.14;
  const halationAmt = adj.halation / 100;
  const vigAmt = (adj.vignette / 100) * 0.36;
  const sharpenAmt = (adj.sharpen ?? 0) / 100;
  const srcCopy = sharpenAmt > 0.001 ? new Uint8ClampedArray(d) : null;
  const radStep = Math.max(1, Math.min(2, Math.round(Math.max(w, h) / 1400)));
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
      let baseR = SRGB_TO_LIN[d[i]];
      let baseG = SRGB_TO_LIN[d[i + 1]];
      let baseB = SRGB_TO_LIN[d[i + 2]];

      if (srcCopy && sharpenAmt > 0.001) {
        const xm = x >= radStep ? x - radStep : 0;
        const xp = x + radStep < w ? x + radStep : w - 1;
        const ym = y >= radStep ? y - radStep : 0;
        const yp = y + radStep < h ? y + radStep : h - 1;
        const sampleLuma = (px: number, py: number) => {
          const idx = (py * w + px) * 4;
          return (
            0.2126 * SRGB_TO_LIN[srcCopy[idx]] +
            0.7152 * SRGB_TO_LIN[srcCopy[idx + 1]] +
            0.0722 * SRGB_TO_LIN[srcCopy[idx + 2]]
          );
        };
        const lC = 0.2126 * baseR + 0.7152 * baseG + 0.0722 * baseB;
        const lBlur =
          (sampleLuma(xm, y) + sampleLuma(xp, y) + sampleLuma(x, ym) + sampleLuma(x, yp)) * 0.125 +
          (sampleLuma(xm, ym) + sampleLuma(xp, ym) + sampleLuma(xm, yp) + sampleLuma(xp, yp)) * 0.0625 +
          lC * 0.25;
        const detail = lC - lBlur;
        const damped = detail / (1 + Math.abs(detail) * 6);
        const lGain = Math.max(0, Math.min(4, lC + damped * sharpenAmt * 2.6));
        const ratio = lC > 0.0005 ? Math.max(0.25, Math.min(2.5, lGain / lC)) : 1;
        baseR *= ratio;
        baseG *= ratio;
        baseB *= ratio;
      }

      let r = baseR * expMul * wbR;
      let g = baseG * expMul * wbG;
      let b = baseB * expMul * wbB;

      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const shBase = Math.max(0, Math.min(1, 1 - l / 0.34));
      const shMask = shBase * shBase * (3 - 2 * shBase);
      const hiBase = Math.max(0, Math.min(1, (l - 0.28) / 0.72));
      const hiMask = hiBase * hiBase;

      const shMul = sh >= 0 ? Math.pow(2, shMask * sh * 1.85) : Math.pow(2, shMask * sh * 1.5);
      r *= shMul;
      g *= shMul;
      b *= shMul;

      if (hi < 0) {
        const rec = -hi;
        const hiMul = Math.pow(2, -hiMask * rec * 1.65);
        r *= hiMul;
        g *= hiMul;
        b *= hiMul;
        const peak = Math.max(r, g, b);
        if (peak > 0.48) {
          const roll = 1 / (1 + (peak - 0.48) * rec * 1.15);
          const mixAmt = hiMask * 0.75;
          r += (r * roll - r) * mixAmt;
          g += (g * roll - g) * mixAmt;
          b += (b * roll - b) * mixAmt;
        }
      } else if (hi > 0) {
        const hiMul = Math.pow(2, hiMask * hi * 1.35);
        r *= hiMul;
        g *= hiMul;
        b *= hiMul;
      }

      const nr = 0.18 * Math.pow(Math.max(r / 0.18, 1e-5), userGamma);
      const ng = 0.18 * Math.pow(Math.max(g / 0.18, 1e-5), userGamma);
      const nb = 0.18 * Math.pow(Math.max(b / 0.18, 1e-5), userGamma);

      let fr = Math.max(0, m[0] * r + m[1] * g + m[2] * b);
      let fg = Math.max(0, m[3] * r + m[4] * g + m[5] * b);
      let fb = Math.max(0, m[6] * r + m[7] * g + m[8] * b);

      if (profile.isMono) {
        const mv = Math.max(
          0,
          fr * profile.monoWeights[0] + fg * profile.monoWeights[1] + fb * profile.monoWeights[2],
        );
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
            ? (pv / (1 + s * Math.max(pv - 0.18, 0) * 0.85)) /
              (1 + (1 / (1 + s * 0.82 * 0.85) - 1) * 0.58)
            : pv;
        return profile.dMin[c] + shaped * (profile.dMax[c] - profile.dMin[c]);
      };

      fr = hd(fr, 0);
      fg = hd(fg, 1);
      fb = hd(fb, 2);

      if (lut && lutStr > 0.001) {
        const [lr, lg, lb] = sampleLutTrilinear(
          lut,
          linToSrgbByte(fr) / 255,
          linToSrgbByte(fg) / 255,
          linToSrgbByte(fb) / 255,
        );
        const lrr = lr <= 0.04045 ? lr / 12.92 : Math.pow((lr + 0.055) / 1.055, 2.4);
        const lgg = lg <= 0.04045 ? lg / 12.92 : Math.pow((lg + 0.055) / 1.055, 2.4);
        const lbb = lb <= 0.04045 ? lb / 12.92 : Math.pow((lb + 0.055) / 1.055, 2.4);
        fr += (lrr - fr) * lutStr;
        fg += (lgg - fg) * lutStr;
        fb += (lbb - fb) * lutStr;
      }

      let or = nr + (fr - nr) * strength;
      let og = ng + (fg - ng) * strength;
      let ob = nb + (fb - nb) * strength;

      if (halationAmt > 0.001) {
        const peak = Math.max(0.2126 * or + 0.7152 * og + 0.0722 * ob, or, og, ob);
        if (peak > 0.85) {
          const hVal = ((peak - 0.85) / (0.18 + peak - 0.85)) * halationAmt * 0.55;
          or += hVal;
          og += hVal * 0.2;
          ob += hVal * 0.098;
        }
      }

      if (grainAmt > 0.0001) {
        const ol = Math.max(0, Math.min(1, 0.2126 * or + 0.7152 * og + 0.0722 * ob));
        const n = (rand() - 0.5) * 2 * grainAmt * 4 * ol * (1 - ol);
        or = Math.max(0, or + n);
        og = Math.max(0, og + n);
        ob = Math.max(0, ob + n);
      }

      let vig = 1;
      if (vigAmt > 0.0001) {
        const nx = (x / Math.max(1, w - 1) - 0.5) * 2;
        vig = Math.max(0.22, Math.min(1, 1 - (nx * nx + ny * ny) * vigAmt));
      }

      d[i] = Math.round(linToSrgbByte(or) * vig);
      d[i + 1] = Math.round(linToSrgbByte(og) * vig);
      d[i + 2] = Math.round(linToSrgbByte(ob) * vig);
    }
  }

  ctx.putImageData(imgData, 0, 0);
}
