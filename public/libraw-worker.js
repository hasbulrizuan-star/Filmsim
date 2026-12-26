// Dedicated ES module Web Worker for parallel multi-core LibRaw WASM decoding.
// Runs in public/ so it resolves cleanly under Vite base: './', Capacitor APK WebView, and Electron.

const moduleCache = new Map();

function loadModule(url) {
  let cached = moduleCache.get(url);
  if (cached) return cached;
  const loader = (async () => {
    try {
      const isRemote =
        /^https?:/i.test(url) &&
        (typeof self.location === 'undefined' || !url.startsWith(self.location.origin));
      const mod = isRemote
        ? await Promise.race([
            import(/* @vite-ignore */ url),
            new Promise((resolve) => setTimeout(() => resolve(null), 20000)),
          ])
        : await import(/* @vite-ignore */ url);
      if (mod && typeof mod.default === 'function') {
        return mod;
      }
      return null;
    } catch {
      return null;
    }
  })();
  moduleCache.set(url, loader);
  loader.then((res) => {
    if (!res) moduleCache.delete(url);
  });
  return loader;
}

async function disposeInstance(raw) {
  if (!raw) return;
  try {
    if (typeof raw.dispose === 'function') {
      await raw.dispose();
      return;
    }
    if (typeof raw.close === 'function') {
      await raw.close();
      return;
    }
    if (raw._libraw && typeof raw._libraw.delete === 'function') {
      if (typeof raw._libraw.isDeleted !== 'function' || !raw._libraw.isDeleted()) {
        raw._libraw.delete();
      }
    }
  } catch {
    // Ignore cleanup errors
  }
}

function buildToneMatchLut(srcData, srcW, srcH, channels, refPts) {
  if (!Array.isArray(refPts) || refPts.length !== 5) return null;

  const sample = 64;
  const hist = new Uint32Array(256);
  const total = sample * sample;
  const maxSx = srcW - 1;
  const maxSy = srcH - 1;
  const rowStride = srcW * channels;

  for (let sy = 0; sy < sample; sy++) {
    const y = Math.min(maxSy, Math.round((sy / (sample - 1)) * maxSy));
    const rowOff = y * rowStride;
    for (let sx = 0; sx < sample; sx++) {
      const x = Math.min(maxSx, Math.round((sx / (sample - 1)) * maxSx));
      const idx = rowOff + x * channels;
      const l = Math.min(
        255,
        Math.max(
          0,
          Math.round(0.2126 * srcData[idx] + 0.7152 * srcData[idx + 1] + 0.0722 * srcData[idx + 2]),
        ),
      );
      hist[l]++;
    }
  }

  const fracs = [0.05, 0.25, 0.5, 0.75, 0.95];
  const srcPts = fracs.map((f) => {
    const target = Math.max(0, Math.min(total - 1, Math.round(f * (total - 1))));
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc > target) return v;
    }
    return 255;
  });

  let maxDiff = 0;
  for (let i = 0; i < 5; i++) {
    maxDiff = Math.max(maxDiff, Math.abs(refPts[i] - srcPts[i]));
  }
  if (maxDiff < 5) return null;
  if (srcPts[4] - srcPts[0] < 12 || refPts[4] - refPts[0] < 12) return null;

  const xs = [0, ...srcPts, 255];
  const ys = [0, ...refPts, 255];
  for (let i = 1; i < xs.length; i++) {
    if (xs[i] <= xs[i - 1]) xs[i] = Math.min(255, xs[i - 1] + 1);
    if (ys[i] < ys[i - 1]) ys[i] = ys[i - 1];
  }
  xs[xs.length - 1] = 255;
  ys[ys.length - 1] = 255;

  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    let seg = 0;
    while (seg < xs.length - 2 && v > xs[seg + 1]) seg++;
    const x0 = xs[seg];
    const x1 = xs[seg + 1];
    const y0 = ys[seg];
    const y1 = ys[seg + 1];
    const t = x1 > x0 ? Math.max(0, Math.min(1, (v - x0) / (x1 - x0))) : 0;
    lut[v] = Math.max(0, Math.min(255, Math.round(y0 + (y1 - y0) * t)));
  }

  const smooth = new Uint8Array(256);
  smooth[0] = 0;
  smooth[255] = 255;
  for (let v = 1; v < 255; v++) {
    smooth[v] = Math.round(lut[v - 1] * 0.25 + lut[v] * 0.5 + lut[v + 1] * 0.25);
  }
  return smooth;
}

function packRgbaWithOptionalTone(img, targetMaxEdge, maxEdgeCap, refLumaPts) {
  if (!img || !img.width || !img.height || !img.data || img.data.length === 0) {
    return null;
  }

  const cap = targetMaxEdge && targetMaxEdge > 0 ? Math.min(targetMaxEdge, maxEdgeCap) : maxEdgeCap;
  const srcW = img.width;
  const srcH = img.height;
  const scale = Math.min(1, cap / Math.max(srcW, srcH));
  const outW = Math.max(1, Math.round(srcW * scale));
  const outH = Math.max(1, Math.round(srcH * scale));

  const src = img.data;
  const channels = img.colors === 4 || src.length >= srcW * srcH * 4 ? 4 : 3;
  const dst = new Uint8ClampedArray(outW * outH * 4);
  const lut = buildToneMatchLut(src, srcW, srcH, channels, refLumaPts);

  if (scale === 1 && channels === 4) {
    const pixelCount = outW * outH;
    if (!lut) {
      for (let i = 0; i < pixelCount; i++) {
        const idx = i * 4;
        dst[idx] = src[idx];
        dst[idx + 1] = src[idx + 1];
        dst[idx + 2] = src[idx + 2];
        dst[idx + 3] = 255;
      }
    } else {
      for (let i = 0; i < pixelCount; i++) {
        const idx = i * 4;
        const r = src[idx];
        const g = src[idx + 1];
        const b = src[idx + 2];
        const lum = Math.min(255, Math.max(0, Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)));
        if (lum > 1) {
          const s = Math.min(3.0, lut[lum] / lum);
          const lr = Math.min(255, r * s);
          const lg = Math.min(255, g * s);
          const lb = Math.min(255, b * s);
          dst[idx] = Math.round(lr * 0.55 + lut[r] * 0.45);
          dst[idx + 1] = Math.round(lg * 0.55 + lut[g] * 0.45);
          dst[idx + 2] = Math.round(lb * 0.55 + lut[b] * 0.45);
        } else {
          dst[idx] = lut[r];
          dst[idx + 1] = lut[g];
          dst[idx + 2] = lut[b];
        }
        dst[idx + 3] = 255;
      }
    }
    return { width: outW, height: outH, rgba: dst };
  }

  const scaleInv = 1 / scale;
  const sxOffsets = new Uint32Array(outW);
  const maxSx = srcW - 1;
  for (let ox = 0; ox < outW; ox++) {
    const sx = (ox * scaleInv) | 0;
    sxOffsets[ox] = (sx < maxSx ? sx : maxSx) * channels;
  }

  const maxSy = srcH - 1;
  const srcRowStride = srcW * channels;
  let di = 0;
  if (!lut) {
    for (let oy = 0; oy < outH; oy++) {
      const sy = (oy * scaleInv) | 0;
      const sRowOff = (sy < maxSy ? sy : maxSy) * srcRowStride;
      for (let ox = 0; ox < outW; ox++) {
        const si = sRowOff + sxOffsets[ox];
        dst[di] = src[si];
        dst[di + 1] = src[si + 1];
        dst[di + 2] = src[si + 2];
        dst[di + 3] = 255;
        di += 4;
      }
    }
  } else {
    for (let oy = 0; oy < outH; oy++) {
      const sy = (oy * scaleInv) | 0;
      const sRowOff = (sy < maxSy ? sy : maxSy) * srcRowStride;
      for (let ox = 0; ox < outW; ox++) {
        const si = sRowOff + sxOffsets[ox];
        const r = src[si];
        const g = src[si + 1];
        const b = src[si + 2];
        const lum = Math.min(255, Math.max(0, Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)));
        if (lum > 1) {
          const s = Math.min(3.0, lut[lum] / lum);
          const lr = Math.min(255, r * s);
          const lg = Math.min(255, g * s);
          const lb = Math.min(255, b * s);
          dst[di] = Math.round(lr * 0.55 + lut[r] * 0.45);
          dst[di + 1] = Math.round(lg * 0.55 + lut[g] * 0.45);
          dst[di + 2] = Math.round(lb * 0.55 + lut[b] * 0.45);
        } else {
          dst[di] = lut[r];
          dst[di + 1] = lut[g];
          dst[di + 2] = lut[b];
        }
        dst[di + 3] = 255;
        di += 4;
      }
    }
  }

  return { width: outW, height: outH, rgba: dst };
}

self.onmessage = async (event) => {
  const { id, buffer, targetMaxEdge, maxEdgeCap, preferHalfSize, libRawUrls, refLumaPts } =
    event.data || {};
  if (!id || !buffer) {
    self.postMessage({ id, ok: false, error: 'Missing RAW buffer' });
    return;
  }

  const urls = Array.isArray(libRawUrls) && libRawUrls.length > 0 ? libRawUrls : ['./libraw-wasm/index.js'];
  const modes = preferHalfSize ? [true, false] : [false, true];
  let lastError = 'Unsupported or out-of-memory RAW frame';

  for (const url of urls) {
    const mod = await loadModule(url);
    if (!mod || typeof mod.default !== 'function') continue;
    const LibRaw = mod.default;

    for (const halfSize of modes) {
      let raw = null;
      try {
        raw = new LibRaw();
        // Copy buffer so Worker transfers (libraw-wasm 1.6+) cannot detach caller's copy before fallback.
        await raw.open(new Uint8Array(buffer.slice(0)), {
          useCameraWb: true,
          outputColor: 1,
          outputBps: 8,
          noAutoBright: true,
          halfSize,
        });
        const img = await raw.imageData();
        const packed = packRgbaWithOptionalTone(
          img,
          targetMaxEdge,
          maxEdgeCap || 8192,
          refLumaPts,
        );
        if (packed) {
          self.postMessage(
            {
              id,
              ok: true,
              width: packed.width,
              height: packed.height,
              rgba: packed.rgba,
              usedHalfSize: halfSize,
            },
            [packed.rgba.buffer],
          );
          return;
        }
      } catch (err) {
        lastError = err && err.message ? String(err.message) : String(err);
      } finally {
        await disposeInstance(raw);
      }
    }
  }

  self.postMessage({ id, ok: false, error: lastError });
};
