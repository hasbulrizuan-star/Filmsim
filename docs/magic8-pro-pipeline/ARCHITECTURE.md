# HONOR Magic8 Pro Custom Computational Photography Pipeline

Target device: **HONOR Magic8 Pro** — MagicOS 10 (Android 16 / API 36, `minSdk 33`), Snapdragon 8 Elite Gen 5, Adreno 840 GPU, Hexagon NPU (LiteRT + QNN HTP delegate), 12GB–16GB LPDDR5X RAM.

## 1. End-to-End Threading & Zero-Copy `AHardwareBuffer` Dataflow

```text
+---------------------------------------------------------------------------------+
| THREAD 1: Camera2 HandlerThread (RT Priority, -8 nice)                          |
|  CameraCaptureSession -> AImageReader(RAW_SENSOR, USAGE_GPU_SAMPLED_IMAGE       |
|                                       | USAGE_GPU_DATA_BUFFER)                  |
|  TotalCaptureResult  -> { timestampNs, exposureNs, iso, oisShiftX/Y, focalMm }  |
+------------------------------------+--------------------------------------------+
                                     | Zero-copy AHardwareBuffer* fd + sync fence
                                     v
+---------------------------------------------------------------------------------+
| THREAD 2: SensorManager IMU Thread (400 Hz GYROSCOPE_UNCALIBRATED)              |
|  Lock-free SPSC ring -> quaternion / angular delta integrated across [t_i, t_0] |
+------------------------------------+--------------------------------------------+
                                     | Gyro seed homography H_i + OIS shift
                                     v
+---------------------------------------------------------------------------------+
| SHARED MEMORY: ZSL Ring Buffer (8–12 slots, AHardwareBuffer ref-counted)        |
|  No CPU memcpy! Reference frame selected on shutter (sharpness + low gyro rate) |
|  Snapshot pins N frames (8–12); capture continues immediately without blocking  |
+------------------------------------+--------------------------------------------+
                                     | VkImportAndroidHardwareBufferInfoANDROID
                                     v
+---------------------------------------------------------------------------------+
| THREAD 3: Vulkan 1.3 Compute Queue (Adreno 840, FP16 storage + arithmetic)      |
|  Pass A: Black-level subtract + Lens Shading Correction (gain map per lens)     |
|  Pass B: Tile pyramid (1/4 -> 1/2 -> full) + Gyro/OIS-seeded block matching     |
|  Pass C: Robust Cauchy/Wiener sub-pixel align & merge (MFNR / handheld SR)      |
|  Pass D: Per-lens output FP16 tensor (linear RGB Bayer-plane or 4-ch RGGB)      |
+------------------------------------+--------------------------------------------+
                                     | Zero-copy AHardwareBuffer / dmabuf interop
                                     v
+---------------------------------------------------------------------------------+
| THREAD 4: NPU Denoiser Worker (Hexagon QNN HTP delegate via LiteRT)             |
|  Input: Merged 4-ch RGGB FP16/INT8 + noise sigma map  | Target: <350 ms         |
|  Fallback (if QNN init fails / MagicOS throttles HTP):                          |
|    -> Vulkan 1.3 FP16 edge-preserving spatial bilateral + chroma denoiser       |
+------------------------------------+--------------------------------------------+
                                     | VkBuffer / AHardwareBuffer
                                     v
+---------------------------------------------------------------------------------+
| THREAD 5: Vulkan Post-ISP + Async Export Worker Pool (2 threads)                |
|  Pass E: Edge-aware demosaic (RCD/LMMSE-style)                                  |
|  Pass F: Per-lens mild Wiener / Richardson-Lucy deconvolution                   |
|          (UW 0.5x: stronger | Main 1x: light | Periscope 3.7x: medium-light)    |
|  Pass G: Per-lens CCM -> Natural filmic tone curve (no MagicOS haloing)         |
|  Output: 12/16-bit DNG (DngCreator) + JPEG (q=99) / AVIF (10-bit HEIF/AVIF)     |
+---------------------------------------------------------------------------------+
```

## 2. Strict Memory Budget Math (Hard Ceiling: 1.2 GB – 1.5 GB)

Because MagicOS aggressively applies LMK (Low Memory Killer) to background/high-RAM third-party apps during camera bursts, cap peak pipeline memory strictly below **1.25 GB** on 12 GB SKUs (soft ceiling 1.15 GB):

### Case A: 12.5 MP Binned `RAW_SENSOR` (4080 × 3072, 16-bit Bayer = 2 B/px)
| Buffer / Stage | Formula | Peak Footprint |
| --- | --- | --- |
| ZSL Ring Buffer (12 RAW frames) | `12 × 4080 × 3072 × 2 B` | **286.9 MB** |
| Vulkan Tile Pyramid (ref + 1 mov, FP16) | `2 × (12.5M × 0.33) × 2 B` | **16.5 MB** |
| Optical Flow / Motion Vectors (`i16vec2` per 8×8 tile) | `12 × (510 × 384) × 4 B` | **9.0 MB** |
| SR / Merge Accumulator (`RGGB` FP16 + weight FP16) | `12.5M × 2 × (4+1) × 2 B` (2× SR optional: `25M`?) | **120 MB** (1x) / **240 MB** (1.4x–2x grid) |
| QNN HTP Denoiser Tensors (in + out + scratch, INT8/FP16) | Tiled `512×512×4` overlap=32 (avoids full-frame tensor!) | **~64 MB** |
| Demosaiced Linear RGB FP16 (`RGBA16F`) | `12.5M × 8 B` | **95.6 MB** |
| Export Encoding Staging (JPEG/AVIF + DNG) | `~1.5× frame` | **~50 MB** |
| **Total Peak (12.5 MP × 12 ZSL frames)** | **With 1.5× SR accumulator** | **~642 MB – 762 MB** (**Safe!** < 1.2 GB) |

### Case B: 50 MP Unbinned `RAW_SENSOR` (8160 × 6144, 16-bit Bayer = 2 B/px)
| Buffer / Stage | Formula | Peak Footprint |
| --- | --- | --- |
| ZSL Ring Buffer (**cap to 6–8 frames!**) | `6 × 8160 × 6144 × 2 B` | **573.8 MB** (`8`: 765 MB) |
| Vulkan Tile Pyramid (ref + 1 mov, FP16) | `2 × (50M × 0.25) × 2 B` | **47.8 MB** |
| Motion Vectors (per 16×16 tile) | `6 × (510 × 384) × 4 B` | **4.5 MB** |
| Merge Accumulator (1× unbinned, FP16 Bayer + weight) | `50M × (1+1) × 2 B` | **191.2 MB** |
| QNN HTP Tiled Denoiser (`512×512×4`, INT8/FP16) | Streaming tile dispatch | **~64 MB** |
| Demosaiced Linear RGB (`RGBA16F` **tiled strips!**) | `2 strips × 8160 × 1024 × 8 B` | **127.5 MB** |
| Export Staging | Streaming DNG + JPEG | **~110 MB** |
| **Total Peak (50 MP × 6 frames, strip-demosaiced)** | **Hard-capped safely** | **~1.12 GB** (**Under 1.25 GB ceiling!**) |

**Rule:** Never allocate a full-frame `RGBA16F` buffer for 50 MP (`382 MB`) simultaneously with an 8-frame ZSL ring (`765 MB`) — strip-process demosaicing & export in `1024`-row overlapping bands (`pad = 32 px`)! If `ActivityManager.MemoryInfo.lowMemory` or `availMem < 2.2 GB`, automatically shrink the ZSL ring from `12 -> 8` (12.5 MP) or `6 -> 4` (50 MP).

## 3. Magic8 Pro Sensor Tuning Profiles

| Lens | Sensor / Optics | Expected Camera2 `RAW_SENSOR` | Deconvolution (RL/Wiener) | Lens Shading & Color Notes |
| --- | --- | --- | --- | --- |
| **Main (1x, 23mm)** | 50MP 1/1.3", f/1.6, OIS | 12.5MP binned (probe `MAX_RES` for 50MP) | **Light** (`σ = 0.65`, strength `0.28`, halo clamp `0.06`) | Mild corner vignette; preserve natural highlights |
| **Periscope (3.7x, 85mm)** | 200MP 1/1.4", f/2.6, 5.5-stop OIS | 12.5MP binned (200MP locked behind MagicOS) | **Medium-light** (`σ = 0.72`, strength `0.38`) + handheld SR | Mandatory gyro+OIS seed; reject >0.6 px parallax tiles |
| **Ultra-Wide (0.5x, 12mm)** | 50MP 1/2.88", f/2.0, 122° FOV | 12.5MP binned | **Stronger mild** (`σ = 0.85`, strength `0.50`, chroma-safe) | Heavy radial green/magenta cast fix via `LENS_SHADING_MAP` |

## 4. HONOR Magic8 Pro Failure-Mode Mitigation Checklist

- [ ] **MagicOS HAL throttling on continuous ZSL bursts:** Limit `AImageReader` `maxImages` to `ringSize + 2`, pace `RAW_SENSOR` repeating requests to `<= 15 fps` when idle and `<= 20 fps` during bursts, and dynamically drop to `8` frames (12.5 MP) or `4` frames (50 MP) when `onCaptureSequenceAborted` or frame drops exceed `2/sec`.
- [ ] **Green/magenta shading casts on the 122° ultra-wide (`0.5x`):** Read `CaptureResult.STATISTICS_LENS_SHADING_CORRECTION_MAP` per frame and apply bicubic-interpolated 4-channel `(R, Gr, Gb, B)` gains **before** demosaicing. If HAL returns an identity/flat map, apply a calibrated radial polynomial LUT per lens (`Gr/Gb` cross-talk balance + `R/B` edge compensation) stored in app assets.
- [ ] **Periscope focus breathing & ghosting at 85mm (`3.7x`):**
  - Lock `CONTROL_AF_MODE_AUTO` + `CONTROL_AE_LOCK` during burst capture so focus distance never breathes mid-stack.
  - Seed Vulkan tile alignment with both `SensorManager` gyro rotation **and** `STATISTICS_OIS_SAMPLES` (`xShift`, `yShift` in pixels).
  - Use a strict Cauchy temporal weight (`σ_ghost = 2.8 * σ_noise`) plus luminance-normalized SSD gate to reject moving foliage, reflections, or double edges.
- [ ] **Thermal throttling during sustained bursts:** Monitor `PowerManager.getCurrentThermalStatus()` (`THERMAL_STATUS_MODERATE` / `SEVERE`):
  - `NONE/LIGHT`: full 10–12 frame ZSL + QNN HTP denoise + optional 1.4×–2× SR merge.
  - `MODERATE`: cap merge stack to `6` frames, disable SR grid upscale, enforce `1.2s` cooldown between bursts.
  - `SEVERE+`: fall back to `4`-frame fast MFNR + lightweight Vulkan bilateral denoiser (skip QNN HTP initialization / inference).
- [ ] **QNN HTP / LiteRT delegate failures or MagicOS background kill:** Guard delegate initialization with a strict `1.5s` watchdog and clean catch block. If `libQnnHtp.so` fails to bind, returns `TfLiteStatus::kTfLiteError`, or exceeds `500 ms`, automatically switch to the Vulkan 1.3 `FP16` spatial/bilateral fallback shader for the rest of the thermal session.
- [ ] **Hidden physical camera IDs or binned-only RAW:** Always probe `CameraCharacteristics.getPhysicalCameraIds()` alongside `CONTROL_ZOOM_RATIO_RANGE` (`0.5x`–`10x`). If MagicOS hides a lens ID from `openCamera()`, keep the logical camera open and switch lenses cleanly via `CONTROL_ZOOM_RATIO` (`0.5`, `1.0`, `3.7`) while keeping `CaptureRequest.SENSOR_PIXEL_MODE_DEFAULT` fallback ready.
