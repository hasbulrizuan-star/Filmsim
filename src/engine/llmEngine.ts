import {
  CaptureFormat,
  CompPhotoOptions,
  FlashMode,
  ManualCameraSettings,
} from './nativeCamera';
import { CameraAspectRatio, CameraCaptureMode, LlmSettings, SavedGridMode, SavedTimerMode } from './settings';
import { Adjustments, FilmProfileId } from './types';

export type LlmContextMode = 'camera' | 'editor';

export interface PublicLlmCatalogItem {
  id: string;
  name: string;
  publisher: string;
  sizeLabel: string;
  approxBytes: number;
  ramEstimateGb: number;
  format: 'GGUF' | 'ONNX' | 'Task';
  tier: 'Ultra-light' | 'Phone-safe' | 'Balanced' | 'High quality';
  summary: string;
  filename: string;
  downloadUrl: string;
}

export interface StoredLlmModel {
  id: string;
  name: string;
  source: 'local-file' | 'downloaded';
  format: string;
  filename: string;
  sizeBytes: number;
  addedAt: number;
  cacheKey?: string;
  downloadUrl?: string;
  catalogId?: string;
}

export interface DeviceLlmProfile {
  isMobile: boolean;
  deviceMemoryGb: number | null;
  hasWebGpu: boolean;
  hasCacheApi: boolean;
  hasSpeechRecognition: boolean;
  recommendedTier: 'Ultra-light' | 'Phone-safe' | 'Balanced';
  note: string;
}

export type NumericAdjKey =
  | 'strength'
  | 'exposure'
  | 'contrast'
  | 'highlights'
  | 'shadows'
  | 'whites'
  | 'blacks'
  | 'warmth'
  | 'tint'
  | 'vibrance'
  | 'saturation'
  | 'texture'
  | 'clarity'
  | 'dehaze'
  | 'grain'
  | 'halation'
  | 'bloom'
  | 'bokeh'
  | 'vignette'
  | 'sharpen'
  | 'noiseReduction'
  | 'colorNoiseReduction';

export type LlmAppAction =
  | { kind: 'set_ev'; value: number; relative?: boolean }
  | { kind: 'set_aspect'; value: CameraAspectRatio }
  | { kind: 'set_format'; value: CaptureFormat }
  | { kind: 'set_flash'; value: FlashMode }
  | { kind: 'set_grid'; value: SavedGridMode }
  | { kind: 'set_timer'; value: SavedTimerMode }
  | { kind: 'set_mirror'; value: boolean }
  | { kind: 'set_portrait'; value: boolean }
  | { kind: 'set_max_res'; value: boolean }
  | { kind: 'set_capture_mode'; value: CameraCaptureMode }
  | { kind: 'set_manual'; patch: Partial<ManualCameraSettings> }
  | { kind: 'set_comp'; patch: Partial<CompPhotoOptions> }
  | { kind: 'set_profile'; value: FilmProfileId }
  | { kind: 'adjust'; key: NumericAdjKey; value: number; relative?: boolean }
  | { kind: 'set_bw'; value: boolean }
  | { kind: 'auto_balance' }
  | { kind: 'reset_edits' }
  | { kind: 'reset_camera' }
  | { kind: 'open_editor' }
  | { kind: 'open_camera' };

export interface LlmExecutionResult {
  reply: string;
  actions: LlmAppAction[];
  actionLabels: string[];
  providerLabel: string;
  latencyMs: number;
  note?: string;
}

export interface LlmContextSnapshot {
  mode: LlmContextMode;
  profileId: FilmProfileId;
  evComp?: number;
  aspectRatio?: CameraAspectRatio;
  captureFormat?: CaptureFormat;
  flashMode?: FlashMode;
  gridMode?: SavedGridMode;
  timerMode?: SavedTimerMode;
  isManualAe?: boolean;
  adjustments?: Partial<Adjustments>;
}

const DB_NAME = 'filmsim_llm_store_v1';
const DB_VERSION = 1;
const STORE_NAME = 'models';
const CACHE_NAME = 'filmsim-llm-models-v1';

export const BUILTIN_MODEL_ID = 'builtin-filmsim';

export const PUBLIC_LLM_CATALOG: PublicLlmCatalogItem[] = [
  {
    id: 'smollm2-135m-q4',
    name: 'SmolLM2 135M Instruct',
    publisher: 'HuggingFaceTB',
    sizeLabel: '105 MB',
    approxBytes: 105 * 1024 * 1024,
    ramEstimateGb: 0.4,
    format: 'GGUF',
    tier: 'Ultra-light',
    summary: 'Smallest public model for basic phone command parsing and quick replies.',
    filename: 'SmolLM2-135M-Instruct-Q4_K_M.gguf',
    downloadUrl:
      'https://huggingface.co/bartowski/SmolLM2-135M-Instruct-GGUF/resolve/main/SmolLM2-135M-Instruct-Q4_K_M.gguf?download=true',
  },
  {
    id: 'qwen25-05b-q4',
    name: 'Qwen2.5 0.5B Instruct',
    publisher: 'Qwen',
    sizeLabel: '398 MB',
    approxBytes: 398 * 1024 * 1024,
    ramEstimateGb: 0.9,
    format: 'GGUF',
    tier: 'Phone-safe',
    summary: 'Fast, compact instruct model suited for camera commands on most Android phones.',
    filename: 'Qwen2.5-0.5B-Instruct-Q4_K_M.gguf',
    downloadUrl:
      'https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf?download=true',
  },
  {
    id: 'llama32-1b-q4',
    name: 'Llama 3.2 1B Instruct',
    publisher: 'Meta',
    sizeLabel: '770 MB',
    approxBytes: 770 * 1024 * 1024,
    ramEstimateGb: 1.5,
    format: 'GGUF',
    tier: 'Balanced',
    summary: 'Strong multi-step instruction following for recipes and editing workflows.',
    filename: 'Llama-3.2-1B-Instruct-Q4_K_M.gguf',
    downloadUrl:
      'https://huggingface.co/bartowski/Llama-3.2-1B-Instruct-GGUF/resolve/main/Llama-3.2-1B-Instruct-Q4_K_M.gguf?download=true',
  },
  {
    id: 'qwen25-15b-q4',
    name: 'Qwen2.5 1.5B Instruct',
    publisher: 'Qwen',
    sizeLabel: '986 MB',
    approxBytes: 986 * 1024 * 1024,
    ramEstimateGb: 2.1,
    format: 'GGUF',
    tier: 'High quality',
    summary: 'Best compact JSON accuracy for PC or high-RAM flagship phones (8–16 GB RAM).',
    filename: 'qwen2.5-1.5b-instruct-q4_k_m.gguf',
    downloadUrl:
      'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf?download=true',
  },
];

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function detectDeviceLlmProfile(): DeviceLlmProfile {
  const isMobile =
    typeof navigator !== 'undefined' &&
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  const rawMem =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory
      : undefined;
  const deviceMemoryGb = typeof rawMem === 'number' && rawMem > 0 ? rawMem : null;
  const hasWebGpu = typeof navigator !== 'undefined' && 'gpu' in navigator;
  const hasCacheApi = typeof window !== 'undefined' && 'caches' in window;
  const hasSpeechRecognition =
    typeof window !== 'undefined' &&
    ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window);

  let recommendedTier: 'Ultra-light' | 'Phone-safe' | 'Balanced' = 'Phone-safe';
  let note = 'Built-in engine runs instantly offline using almost no RAM.';

  if (isMobile) {
    if (deviceMemoryGb !== null && deviceMemoryGb <= 4) {
      recommendedTier = 'Ultra-light';
      note = 'Low RAM detected — Built-in engine or SmolLM2 135M is safest while shooting.';
    } else if (deviceMemoryGb !== null && deviceMemoryGb >= 8) {
      recommendedTier = 'Balanced';
      note = 'Good RAM headroom — keep "Pause during capture" on for 50MP/HDR bursts.';
    } else {
      recommendedTier = 'Phone-safe';
      note = 'Mobile device — stick to Built-in or Qwen2.5 0.5B and pause during capture.';
    }
  } else {
    recommendedTier = 'Balanced';
    note = hasWebGpu
      ? 'Desktop with WebGPU — local Ollama / LM Studio endpoint works great for full LLM control.'
      : 'Desktop browser — connect Ollama / llama.cpp locally or use the Built-in engine.';
  }

  return {
    isMobile,
    deviceMemoryGb,
    hasWebGpu,
    hasCacheApi,
    hasSpeechRecognition,
    recommendedTier,
    note,
  };
}

function openModelDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable in this browser.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open model store.'));
  });
}

export async function listStoredModels(): Promise<StoredLlmModel[]> {
  try {
    const db = await openModelDb();
    return await new Promise<StoredLlmModel[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const items = (req.result as StoredLlmModel[]) || [];
        items.sort((a, b) => b.addedAt - a.addedAt);
        resolve(items);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

async function putStoredModel(model: StoredLlmModel): Promise<void> {
  const db = await openModelDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(model);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteStoredModel(model: StoredLlmModel): Promise<void> {
  try {
    if (model.cacheKey && typeof window !== 'undefined' && 'caches' in window) {
      const cache = await window.caches.open(CACHE_NAME);
      await cache.delete(model.cacheKey);
    }
  } catch {
    // Ignore cache delete errors
  }
  const db = await openModelDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(model.id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearAllDownloadedModels(): Promise<void> {
  const all = await listStoredModels();
  for (const m of all) {
    if (m.source === 'downloaded') {
      await deleteStoredModel(m);
    }
  }
}

function detectFormatFromName(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.gguf')) return 'GGUF';
  if (lower.endsWith('.onnx')) return 'ONNX';
  if (lower.endsWith('.task') || lower.endsWith('.litertlm')) return 'LiteRT';
  if (lower.endsWith('.bin')) return 'BIN';
  if (lower.endsWith('.safetensors')) return 'SafeTensors';
  if (lower.endsWith('.json')) return 'JSON';
  return 'Model';
}

export async function importLocalModelFile(file: File): Promise<StoredLlmModel> {
  const format = detectFormatFromName(file.name);
  const id = `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const model: StoredLlmModel = {
    id,
    name: file.name.replace(/\.[^.]+$/, ''),
    source: 'local-file',
    format,
    filename: file.name,
    sizeBytes: file.size,
    addedAt: Date.now(),
  };
  await putStoredModel(model);
  return model;
}

export interface DownloadProgress {
  loaded: number;
  total: number;
  percent: number;
  speedBytesPerSec: number;
}

export async function downloadPublicModel(
  item: { id: string; name: string; filename: string; downloadUrl: string; approxBytes?: number; format?: string },
  onProgress: (p: DownloadProgress) => void,
  signal: AbortSignal,
): Promise<StoredLlmModel> {
  if (typeof window === 'undefined' || !('caches' in window)) {
    throw new Error('Offline download cache is unavailable in this browser.');
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(item.downloadUrl);
  } catch {
    throw new Error('Invalid download URL.');
  }
  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new Error('Only http/https model URLs are supported.');
  }

  const res = await fetch(parsedUrl.toString(), { signal, mode: 'cors' });
  if (!res.ok) {
    throw new Error(`Download failed (HTTP ${res.status}).`);
  }

  const contentLength = Number(res.headers.get('content-length') || 0);
  const total = contentLength > 0 ? contentLength : item.approxBytes || 0;
  const startedAt = performance.now();

  if (!res.body) {
    throw new Error('Streaming download is not supported on this device.');
  }

  const reader = res.body.getReader();
  const chunks: BlobPart[] = [];
  let loaded = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.byteLength;
      const elapsedSec = Math.max(0.05, (performance.now() - startedAt) / 1000);
      const speedBytesPerSec = loaded / elapsedSec;
      const percent = total > 0 ? Math.min(99, Math.round((loaded / total) * 100)) : 0;
      onProgress({ loaded, total: total || loaded, percent, speedBytesPerSec });
    }
  }

  const blob = new Blob(chunks, { type: 'application/octet-stream' });
  const cacheKey = `https://filmsim.local/models/${encodeURIComponent(item.filename)}-${Date.now()}`;
  const cache = await window.caches.open(CACHE_NAME);
  await cache.put(
    cacheKey,
    new Response(blob, {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(blob.size),
      },
    }),
  );

  onProgress({
    loaded: blob.size,
    total: blob.size,
    percent: 100,
    speedBytesPerSec: blob.size / Math.max(0.05, (performance.now() - startedAt) / 1000),
  });

  const model: StoredLlmModel = {
    id: `dl-${item.id}-${Date.now()}`,
    name: item.name,
    source: 'downloaded',
    format: item.format || detectFormatFromName(item.filename),
    filename: item.filename,
    sizeBytes: blob.size,
    addedAt: Date.now(),
    cacheKey,
    downloadUrl: parsedUrl.toString(),
    catalogId: item.id,
  };
  await putStoredModel(model);
  return model;
}

export async function testLlmEndpoint(baseUrl: string): Promise<{
  ok: boolean;
  flavor: 'ollama' | 'openai';
  models: string[];
  error?: string;
}> {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (!clean) {
    return { ok: false, flavor: 'ollama', models: [], error: 'Enter a local runtime URL.' };
  }
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 3500);
  try {
    // 1. Try Ollama /api/tags
    try {
      const r = await fetch(`${clean}/api/tags`, { signal: ctrl.signal });
      if (r.ok) {
        const data = (await r.json()) as { models?: Array<{ name?: string }> };
        const models = (data.models ?? [])
          .map((m) => m.name)
          .filter((n): n is string => Boolean(n));
        return { ok: true, flavor: 'ollama', models };
      }
    } catch {
      // Try OpenAI-compatible path next
    }

    // 2. Try OpenAI-compatible /v1/models (LM Studio / llama.cpp server)
    const v1Base = clean.endsWith('/v1') ? clean : `${clean}/v1`;
    const r2 = await fetch(`${v1Base}/models`, { signal: ctrl.signal });
    if (r2.ok) {
      const data2 = (await r2.json()) as { data?: Array<{ id?: string }> };
      const models = (data2.data ?? [])
        .map((m) => m.id)
        .filter((n): n is string => Boolean(n));
      return { ok: true, flavor: 'openai', models };
    }
    return {
      ok: false,
      flavor: 'openai',
      models: [],
      error: `Runtime responded with HTTP ${r2.status}.`,
    };
  } catch {
    return {
      ok: false,
      flavor: 'ollama',
      models: [],
      error: 'Could not reach local runtime. Start Ollama, LM Studio, or llama.cpp server first.',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export function describeAction(action: LlmAppAction): string {
  switch (action.kind) {
    case 'set_ev':
      return action.relative
        ? `EV ${action.value >= 0 ? '+' : ''}${action.value.toFixed(1)}`
        : `EV ${action.value > 0 ? '+' : ''}${action.value.toFixed(1)}`;
    case 'set_aspect':
      return `Aspect ${action.value.toUpperCase()}`;
    case 'set_format':
      return action.value.toUpperCase();
    case 'set_flash':
      return `Flash ${action.value}`;
    case 'set_grid':
      return `Grid ${action.value}`;
    case 'set_timer':
      return action.value === 0 ? 'Timer off' : `Timer ${action.value}s`;
    case 'set_mirror':
      return action.value ? 'Mirror on' : 'Mirror off';
    case 'set_portrait':
      return action.value ? 'Portrait on' : 'Portrait off';
    case 'set_max_res':
      return action.value ? 'Full MP on' : 'Full MP off';
    case 'set_capture_mode':
      return action.value === 'final' ? 'Final mode' : 'Queue mode';
    case 'set_manual': {
      const parts: string[] = [];
      if (action.patch.mode) parts.push(action.patch.mode === 'manual' ? 'Manual AE' : 'Auto AE');
      if (action.patch.iso !== undefined && action.patch.iso !== null) parts.push(`ISO ${action.patch.iso}`);
      if (action.patch.exposureTimeNs) {
        const s = action.patch.exposureTimeNs / 1e9;
        parts.push(s < 1 ? `1/${Math.round(1 / s)}s` : `${s.toFixed(1)}s`);
      }
      if (action.patch.wbMode) parts.push(`WB ${action.patch.wbMode}`);
      return parts.join(' · ') || 'Exposure';
    }
    case 'set_comp': {
      const keys = Object.keys(action.patch);
      return keys.length > 0 ? keys.map((k) => k.toUpperCase()).join(', ') : 'Compute';
    }
    case 'set_profile': {
      const names: Record<FilmProfileId, string> = {
        natural: 'Natural',
        'classic-chrome': 'Classic Chrome',
        'velvia-50': 'Velvia 50',
        'portra-400': 'Portra 400',
        'gold-200': 'Gold 200',
        'cinestill-800t': 'CineStill 800T',
        'acros-100': 'Acros 100',
        'trix-400': 'Tri-X 400',
        'nostalgic-neg': 'Nostalgic Neg',
      };
      return names[action.value] || action.value;
    }
    case 'adjust': {
      const sign = action.value >= 0 ? '+' : '';
      const label = action.key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
      return `${label} ${action.relative ? sign : ''}${action.value}`;
    }
    case 'set_bw':
      return action.value ? 'B&W on' : 'Color';
    case 'auto_balance':
      return 'Auto Balance';
    case 'reset_edits':
      return 'Reset edits';
    case 'reset_camera':
      return 'Reset camera';
    case 'open_editor':
      return 'Open Editor';
    case 'open_camera':
      return 'Open Camera';
  }
}

interface BuiltinRecipe {
  match: RegExp;
  label: string;
  reply: string;
  actions: LlmAppAction[];
}

const BUILTIN_RECIPES: BuiltinRecipe[] = [
  {
    match: /\b(warm sunset|golden hour|sunset look|sunset)\b/i,
    label: 'Warm Sunset',
    reply: 'Applied a warm golden-hour recipe with soft highlights and gentle grain.',
    actions: [
      { kind: 'set_profile', value: 'gold-200' },
      { kind: 'adjust', key: 'warmth', value: 26 },
      { kind: 'adjust', key: 'highlights', value: -32 },
      { kind: 'adjust', key: 'shadows', value: 20 },
      { kind: 'adjust', key: 'bloom', value: 18 },
      { kind: 'adjust', key: 'grain', value: 20 },
    ],
  },
  {
    match: /\b(moody night|tokyo|neon|cyber|night street|cinestill)\b/i,
    label: 'Moody Night',
    reply: 'Set up CineStill 800T with cool balance, lifted shadows, and subtle halation.',
    actions: [
      { kind: 'set_profile', value: 'cinestill-800t' },
      { kind: 'adjust', key: 'warmth', value: -16 },
      { kind: 'adjust', key: 'contrast', value: 14 },
      { kind: 'adjust', key: 'highlights', value: -28 },
      { kind: 'adjust', key: 'shadows', value: 22 },
      { kind: 'adjust', key: 'halation', value: 38 },
      { kind: 'adjust', key: 'grain', value: 28 },
    ],
  },
  {
    match: /\b(soft portrait|portrait look|skin tone|creamy portrait|portra warm)\b/i,
    label: 'Soft Portrait',
    reply: 'Applied a gentle Portra 400 look with smooth highlights and flattering warmth.',
    actions: [
      { kind: 'set_profile', value: 'portra-400' },
      { kind: 'adjust', key: 'warmth', value: 10 },
      { kind: 'adjust', key: 'contrast', value: -8 },
      { kind: 'adjust', key: 'highlights', value: -24 },
      { kind: 'adjust', key: 'shadows', value: 18 },
      { kind: 'adjust', key: 'clarity', value: -10 },
      { kind: 'adjust', key: 'grain', value: 14 },
    ],
  },
  {
    match: /\b(film b&w|classic b&w|black and white|monochrome|high contrast bw|noir|tri-?x)\b/i,
    label: 'Film B&W',
    reply: 'Switched to gritty Tri-X 400 monochrome with punchy contrast and grain.',
    actions: [
      { kind: 'set_profile', value: 'trix-400' },
      { kind: 'set_bw', value: true },
      { kind: 'adjust', key: 'contrast', value: 18 },
      { kind: 'adjust', key: 'highlights', value: -18 },
      { kind: 'adjust', key: 'shadows', value: 12 },
      { kind: 'adjust', key: 'grain', value: 36 },
      { kind: 'adjust', key: 'vignette', value: 18 },
    ],
  },
  {
    match: /\b(vintage|retro|nostalgic|old film|90s|analog)\b/i,
    label: 'Vintage Film',
    reply: 'Dialed in a Nostalgic Negative look with warm fades and subtle vignette.',
    actions: [
      { kind: 'set_profile', value: 'nostalgic-neg' },
      { kind: 'adjust', key: 'warmth', value: 18 },
      { kind: 'adjust', key: 'contrast', value: -6 },
      { kind: 'adjust', key: 'blacks', value: 16 },
      { kind: 'adjust', key: 'grain', value: 30 },
      { kind: 'adjust', key: 'vignette', value: 22 },
    ],
  },
  {
    match: /\b(crisp landscape|vivid landscape|landscape look|velvia)\b/i,
    label: 'Crisp Landscape',
    reply: 'Applied vivid Velvia 50 colors with gentle clarity and dehaze.',
    actions: [
      { kind: 'set_profile', value: 'velvia-50' },
      { kind: 'adjust', key: 'clarity', value: 18 },
      { kind: 'adjust', key: 'dehaze', value: 14 },
      { kind: 'adjust', key: 'highlights', value: -22 },
      { kind: 'adjust', key: 'sharpen', value: 24 },
    ],
  },
  {
    match: /\b(rainy|overcast|moody day|classic chrome|documentary|street)\b/i,
    label: 'Documentary Chrome',
    reply: 'Loaded Classic Chrome with restrained saturation and deep documentary contrast.',
    actions: [
      { kind: 'set_profile', value: 'classic-chrome' },
      { kind: 'adjust', key: 'warmth', value: -8 },
      { kind: 'adjust', key: 'contrast', value: 12 },
      { kind: 'adjust', key: 'saturation', value: -14 },
      { kind: 'adjust', key: 'dehaze', value: 12 },
      { kind: 'adjust', key: 'grain', value: 18 },
    ],
  },
  {
    match: /\b(soft halation|dreamy|halation|glow)\b/i,
    label: 'Soft Halation',
    reply: 'Added gentle highlight bloom and red film halation for a dreamy glow.',
    actions: [
      { kind: 'adjust', key: 'halation', value: 36 },
      { kind: 'adjust', key: 'bloom', value: 26 },
      { kind: 'adjust', key: 'highlights', value: -18 },
    ],
  },
];

function extractSignedNumber(text: string, pattern: RegExp): number | null {
  const m = text.match(pattern);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

function parseBuiltinCommand(
  input: string,
  context: LlmContextSnapshot,
): { reply: string; actions: LlmAppAction[] } {
  const raw = input.trim();
  const q = raw.toLowerCase();
  const actions: LlmAppAction[] = [];

  // Navigation
  if (/\b(open editor|edit photo|go to edit)\b/.test(q) && context.mode === 'camera') {
    actions.push({ kind: 'open_editor' });
    return { reply: 'Opening the editor.', actions };
  }
  if (/\b(open camera|back to camera|take photo|shoot mode)\b/.test(q) && context.mode === 'editor') {
    actions.push({ kind: 'open_camera' });
    return { reply: 'Switching back to the camera viewfinder.', actions };
  }

  // Q&A checks before command mutations
  if (q.includes('why') && q.includes('ev') && q.includes('manual')) {
    return {
      reply:
        'In Manual mode you lock ISO and shutter speed directly, so Auto AE cannot shift exposure for EV compensation. Tap the EV pill or switch back to Auto AE to use EV.',
      actions: [],
    };
  }
  if (/\b(raw vs jpg|raw or jpg|should i shoot raw)\b/.test(q)) {
    return {
      reply:
        'Shoot JPG for fast sharing and smaller files. Shoot RAW or RAW+JPG when you want maximum shadow and highlight recovery in the editor.',
      actions: [],
    };
  }
  if (/\b(help|what can you do|commands|how to use)\b/.test(q)) {
    return {
      reply:
        'Try: "3:2 RAW", "+0.5 EV", "Warm Sunset", "Moody Night", "Film B&W", "lift shadows", "add grain", "ISO 800", "shutter 1/250", or "reset".',
      actions: [],
    };
  }
  if (/\b(moving subject|fast moving|dog|pet|sports|freeze motion)\b/.test(q)) {
    return {
      reply:
        'For sharp moving subjects, use a faster shutter (1/500s or faster outdoors, 1/250s indoors), keep HDR off to avoid ghosting, and raise ISO as needed.',
      actions: [],
    };
  }

  // Resets / auto
  if (/\b(reset camera|default camera|reset auto)\b/.test(q)) {
    actions.push({ kind: 'reset_camera' });
    return { reply: 'Reset camera settings back to clean Auto defaults.', actions };
  }
  if (/\b(reset edits|reset photo|reset all|clear edits)\b/.test(q)) {
    actions.push({ kind: 'reset_edits' });
    return { reply: 'Reset all photo edits back to original.', actions };
  }
  if (/\b(auto balance|auto edit|auto fix|auto enhance|fix exposure)\b/.test(q)) {
    actions.push({ kind: 'auto_balance' });
    return { reply: 'Balanced exposure, highlights, shadows, and color automatically.', actions };
  }

  // Camera aspect ratios
  if (/\b(3:2|3x2)\b/.test(q)) actions.push({ kind: 'set_aspect', value: '3:2' });
  else if (/\b(16:9|16x9|wide screen|widescreen)\b/.test(q)) actions.push({ kind: 'set_aspect', value: '16:9' });
  else if (/\b(4:3|4x3)\b/.test(q)) actions.push({ kind: 'set_aspect', value: '4:3' });
  else if (/\b(1:1|1x1|square)\b/.test(q)) actions.push({ kind: 'set_aspect', value: '1:1' });
  else if (/\bfull\s*(aspect|frame|sensor)?\b/.test(q) && context.mode === 'camera') {
    actions.push({ kind: 'set_aspect', value: 'full' });
  }

  // Formats
  if (/\braw\s*\+\s*jpg\b|\braw\s+and\s+jpg\b/.test(q)) actions.push({ kind: 'set_format', value: 'raw+jpg' });
  else if (/\braw\b/.test(q) && !/\braw vs\b/.test(q)) actions.push({ kind: 'set_format', value: 'raw' });
  else if (/\b(jpg|jpeg)\b/.test(q)) actions.push({ kind: 'set_format', value: 'jpg' });

  // Flash / Grid / Timer / Modes
  if (/\btorch\b|\bflashlight\b/.test(q)) actions.push({ kind: 'set_flash', value: 'torch' });
  else if (/\bflash\s+auto\b|\bauto\s+flash\b/.test(q)) actions.push({ kind: 'set_flash', value: 'auto' });
  else if (/\bflash\s+on\b|\benable\s+flash\b/.test(q)) actions.push({ kind: 'set_flash', value: 'on' });
  else if (/\bflash\s+off\b|\bdisable\s+flash\b|\bno\s+flash\b/.test(q)) actions.push({ kind: 'set_flash', value: 'off' });

  if (/\bgolden\s+grid\b|\bgolden\s+ratio\b/.test(q)) actions.push({ kind: 'set_grid', value: 'golden' });
  else if (/\bthirds\b|\b3x3\b|\bgrid\s+on\b/.test(q)) actions.push({ kind: 'set_grid', value: 'thirds' });
  else if (/\bgrid\s+off\b|\bno\s+grid\b/.test(q)) actions.push({ kind: 'set_grid', value: 'off' });

  if (/\b10\s*s\b|\b10\s*sec/.test(q)) actions.push({ kind: 'set_timer', value: 10 });
  else if (/\b3\s*s\b|\b3\s*sec/.test(q)) actions.push({ kind: 'set_timer', value: 3 });
  else if (/\btimer\s+off\b|\bno\s+timer\b/.test(q)) actions.push({ kind: 'set_timer', value: 0 });

  if (/\bmirror\s+off\b|\bdon'?t\s+mirror\b/.test(q)) actions.push({ kind: 'set_mirror', value: false });
  else if (/\bmirror\s+on\b|\bmirror\s+selfie\b|\bmirror\s+front\b/.test(q)) actions.push({ kind: 'set_mirror', value: true });

  if (/\bportrait\s+off\b/.test(q)) actions.push({ kind: 'set_portrait', value: false });
  else if (/\bportrait\s+(mode\s+)?on\b|\benable\s+portrait\b|\bclean\s+portrait\b/.test(q)) {
    actions.push({ kind: 'set_portrait', value: true });
  }

  if (/\b(final mode|auto save mode)\b/.test(q)) actions.push({ kind: 'set_capture_mode', value: 'final' });
  else if (/\b(queue mode|edit later)\b/.test(q)) actions.push({ kind: 'set_capture_mode', value: 'queue' });

  if (/\b(high res|full mp|50mp|200mp|unbinned)\b/.test(q)) {
    actions.push({ kind: 'set_max_res', value: !/\boff\b/.test(q) });
  }

  // Computational options
  const compPatch: Partial<CompPhotoOptions> = {};
  if (/\bhdr\s+off\b|\bno\s+hdr\b/.test(q)) compPatch.hdr = false;
  else if (/\bhdr\b/.test(q)) compPatch.hdr = true;
  if (/\bdenoise\s+off\b/.test(q)) compPatch.denoise = false;
  else if (/\bdenoise\b|\bnoise\s+reduction\b/.test(q)) compPatch.denoise = true;
  if (/\banti[- ]?blur\b|\bsharp\s+burst\b/.test(q)) compPatch.antiBlur = !/\boff\b/.test(q);
  if (/\bstabiliz/.test(q)) compPatch.stabilize = !/\boff\b/.test(q);
  if (Object.keys(compPatch).length > 0) {
    actions.push({ kind: 'set_comp', patch: compPatch });
  }

  // Manual ISO / shutter / WB
  const manualPatch: Partial<ManualCameraSettings> = {};
  const isoVal = extractSignedNumber(q, /\biso\s*(\d{2,5})\b/);
  if (isoVal !== null) {
    manualPatch.mode = 'manual';
    manualPatch.iso = Math.max(50, Math.min(12800, Math.round(isoVal)));
  }
  const shutterFrac = q.match(/\b1\s*\/\s*(\d{1,5})\s*s?\b/);
  if (shutterFrac) {
    const denom = Math.max(1, Number(shutterFrac[1]));
    manualPatch.mode = 'manual';
    manualPatch.exposureTimeNs = Math.round(1e9 / denom);
  }
  if (/\bdaylight\b|\bsunny\b/.test(q)) manualPatch.wbMode = 'daylight';
  else if (/\bcloudy\b|\bovercast\b/.test(q)) manualPatch.wbMode = 'cloudy';
  else if (/\bshade\b/.test(q)) manualPatch.wbMode = 'shade';
  else if (/\btungsten\b|\bincandescent\b|\bindoor warm\b/.test(q)) manualPatch.wbMode = 'incandescent';
  else if (/\bfluorescent\b/.test(q)) manualPatch.wbMode = 'fluorescent';
  else if (/\bauto\s+wb\b|\bwb\s+auto\b/.test(q)) manualPatch.wbMode = 'auto';
  if (/\bauto\s+(ae|exposure|mode)\b/.test(q)) {
    manualPatch.mode = 'auto';
    manualPatch.iso = null;
    manualPatch.exposureTimeNs = null;
  }
  if (Object.keys(manualPatch).length > 0) {
    actions.push({ kind: 'set_manual', patch: manualPatch });
  }

  // EV / Exposure
  const evMatch =
    q.match(/([+-]\s*\d+(?:\.\d+)?)\s*ev\b/) ||
    q.match(/\bev\s*(?:to\s*)?([+-]?\d+(?:\.\d+)?)/);
  if (evMatch) {
    const val = Number(evMatch[1].replace(/\s+/g, ''));
    if (Number.isFinite(val)) {
      if (context.mode === 'camera') {
        actions.push({ kind: 'set_ev', value: Math.max(-2, Math.min(2, val)) });
      } else {
        actions.push({ kind: 'adjust', key: 'exposure', value: Math.max(-3, Math.min(3, val)) });
      }
    }
  } else if (/\b(brighter|brighten|bump exposure|exposure up)\b/.test(q)) {
    if (context.mode === 'camera') {
      actions.push({ kind: 'set_ev', value: 0.5, relative: true });
    } else {
      actions.push({ kind: 'adjust', key: 'exposure', value: 0.4, relative: true });
    }
  } else if (/\b(darker|darken|lower exposure|exposure down)\b/.test(q)) {
    if (context.mode === 'camera') {
      actions.push({ kind: 'set_ev', value: -0.5, relative: true });
    } else {
      actions.push({ kind: 'adjust', key: 'exposure', value: -0.4, relative: true });
    }
  }

  // Check named mood recipes
  for (const recipe of BUILTIN_RECIPES) {
    if (recipe.match.test(q)) {
      const relevantActions =
        context.mode === 'camera'
          ? recipe.actions.filter((a) => a.kind === 'set_profile' || a.kind === 'set_bw')
          : recipe.actions;
      const merged = [...actions, ...relevantActions];
      const extraNote =
        context.mode === 'camera' && relevantActions.length < recipe.actions.length
          ? ' (Full slider recipe applies inside the Editor.)'
          : '';
      return {
        reply: `${recipe.reply}${extraNote}`,
        actions: merged.length > 0 ? merged : actions,
      };
    }
  }

  // Direct film profile names
  if (/\bclassic\s*chrome\b|\bchrome\b/.test(q)) actions.push({ kind: 'set_profile', value: 'classic-chrome' });
  else if (/\bvelvia\b/.test(q)) actions.push({ kind: 'set_profile', value: 'velvia-50' });
  else if (/\bportra\b/.test(q)) actions.push({ kind: 'set_profile', value: 'portra-400' });
  else if (/\bgold\s*200\b|\bkodak gold\b/.test(q)) actions.push({ kind: 'set_profile', value: 'gold-200' });
  else if (/\bcinestill\b|\b800t\b/.test(q)) actions.push({ kind: 'set_profile', value: 'cinestill-800t' });
  else if (/\bacros\b/.test(q)) {
    actions.push({ kind: 'set_profile', value: 'acros-100' });
    if (context.mode === 'editor') actions.push({ kind: 'set_bw', value: true });
  } else if (/\btri[- ]?x\b/.test(q)) {
    actions.push({ kind: 'set_profile', value: 'trix-400' });
    if (context.mode === 'editor') actions.push({ kind: 'set_bw', value: true });
  } else if (/\bnostalgic\b/.test(q)) actions.push({ kind: 'set_profile', value: 'nostalgic-neg' });
  else if (/\bnatural\b|\bno film\b/.test(q)) actions.push({ kind: 'set_profile', value: 'natural' });

  // Editor slider tweaks
  if (context.mode === 'editor' || /\b(shadow|highlight|contrast|warm|cool|grain|sharpen|saturation|clarity|dehaze|vignette|bloom|bokeh|halation)\b/.test(q)) {
    if (/\b(lift shadows|raise shadows|brighter shadows|more shadow)\b/.test(q)) {
      actions.push({ kind: 'adjust', key: 'shadows', value: 25, relative: true });
    } else if (/\b(crush shadows|darker shadows|deepen shadows)\b/.test(q)) {
      actions.push({ kind: 'adjust', key: 'shadows', value: -20, relative: true });
    }
    if (/\b(recover highlights|lower highlights|softer highlights|tame highlights|pull highlights)\b/.test(q)) {
      actions.push({ kind: 'adjust', key: 'highlights', value: -30, relative: true });
    } else if (/\b(boost highlights|brighter highlights)\b/.test(q)) {
      actions.push({ kind: 'adjust', key: 'highlights', value: 20, relative: true });
    }
    if (/\b(more contrast|punchy|boost contrast|add contrast)\b/.test(q)) {
      actions.push({ kind: 'adjust', key: 'contrast', value: 14, relative: true });
    } else if (/\b(less contrast|softer contrast|flat look|low contrast)\b/.test(q)) {
      actions.push({ kind: 'adjust', key: 'contrast', value: -14, relative: true });
    }
    if (/\b(warmer|warm up|more warm)\b/.test(q)) {
      actions.push({ kind: 'adjust', key: 'warmth', value: 16, relative: true });
    } else if (/\b(cooler|cool down|bluer)\b/.test(q)) {
      actions.push({ kind: 'adjust', key: 'warmth', value: -16, relative: true });
    }
    if (/\b(more saturation|vivid|punchy color|richer color)\b/.test(q)) {
      actions.push({ kind: 'adjust', key: 'saturation', value: 18, relative: true });
    } else if (/\b(desaturate|muted|less saturation|subtle color)\b/.test(q)) {
      actions.push({ kind: 'adjust', key: 'saturation', value: -18, relative: true });
    }
    if (/\b(remove grain|no grain|grain off)\b/.test(q)) {
      actions.push({ kind: 'adjust', key: 'grain', value: 0 });
    } else if (/\b(more grain|add grain|grainy|grain)\b/.test(q)) {
      actions.push({ kind: 'adjust', key: 'grain', value: 22, relative: true });
    }
    if (/\b(sharpen|crisper|more sharp)\b/.test(q)) {
      actions.push({ kind: 'adjust', key: 'sharpen', value: 22, relative: true });
    }
    if (/\b(dehaze|clear haze|cut haze)\b/.test(q)) {
      actions.push({ kind: 'adjust', key: 'dehaze', value: 18, relative: true });
    }
    if (/\b(clarity|more clarity)\b/.test(q)) {
      actions.push({ kind: 'adjust', key: 'clarity', value: 18, relative: true });
    }
    if (/\b(vignette)\b/.test(q)) {
      actions.push({ kind: 'adjust', key: 'vignette', value: /\boff\b|\bremove\b/.test(q) ? 0 : 22 });
    }
    if (/\b(bokeh|blur background)\b/.test(q)) {
      actions.push({ kind: 'adjust', key: 'bokeh', value: /\boff\b|\bremove\b/.test(q) ? 0 : 35 });
    }
    if (/\b(bloom)\b/.test(q)) {
      actions.push({ kind: 'adjust', key: 'bloom', value: /\boff\b|\bremove\b/.test(q) ? 0 : 24 });
    }
    if (/\b(halation)\b/.test(q)) {
      actions.push({ kind: 'adjust', key: 'halation', value: /\boff\b|\bremove\b/.test(q) ? 0 : 30 });
    }
    if (/\b(color mode|disable b&w|back to color)\b/.test(q)) {
      actions.push({ kind: 'set_bw', value: false });
    } else if (/\b(b&w|black & white|monochrome)\b/.test(q)) {
      actions.push({ kind: 'set_bw', value: true });
    }
  }

  if (actions.length > 0) {
    const labels = actions.map(describeAction).join(', ');
    return {
      reply: `Done — updated ${labels}.`,
      actions,
    };
  }

  return {
    reply:
      'I did not match a specific camera or edit command. Try phrases like "3:2 RAW", "+0.5 EV", "Warm Sunset", "lift shadows", "ISO 400", or "reset".',
    actions: [],
  };
}

function buildSystemPrompt(context: LlmContextSnapshot): string {
  return [
    'You are the local assistant inside FilmSim Pocket (a camera & film simulation editor).',
    'Respond ONLY with valid JSON: {"reply":"short plain text","actions":[...]}',
    'Allowed action objects:',
    '{"kind":"set_ev","value":-2..2,"relative":boolean}',
    '{"kind":"set_aspect","value":"full"|"4:3"|"3:2"|"16:9"|"1:1"}',
    '{"kind":"set_format","value":"jpg"|"raw"|"raw+jpg"}',
    '{"kind":"set_flash","value":"off"|"auto"|"on"|"torch"}',
    '{"kind":"set_grid","value":"off"|"thirds"|"golden"}',
    '{"kind":"set_timer","value":0|3|10}',
    '{"kind":"set_mirror","value":boolean}',
    '{"kind":"set_portrait","value":boolean}',
    '{"kind":"set_max_res","value":boolean}',
    '{"kind":"set_capture_mode","value":"queue"|"final"}',
    '{"kind":"set_profile","value":"natural"|"classic-chrome"|"velvia-50"|"portra-400"|"gold-200"|"cinestill-800t"|"acros-100"|"trix-400"|"nostalgic-neg"}',
    '{"kind":"adjust","key":"exposure"|"contrast"|"highlights"|"shadows"|"whites"|"blacks"|"warmth"|"tint"|"vibrance"|"saturation"|"texture"|"clarity"|"dehaze"|"grain"|"halation"|"bloom"|"bokeh"|"vignette"|"sharpen"|"noiseReduction","value":number,"relative":boolean}',
    '{"kind":"set_bw","value":boolean}',
    '{"kind":"auto_balance"} | {"kind":"reset_edits"} | {"kind":"reset_camera"} | {"kind":"open_editor"} | {"kind":"open_camera"}',
    `Current screen: ${context.mode}, profile: ${context.profileId}, ev: ${context.evComp ?? 0}, aspect: ${context.aspectRatio ?? 'full'}, format: ${context.captureFormat ?? 'jpg'}.`,
  ].join('\n');
}

function tryExtractJson(text: string): { reply?: string; actions?: LlmAppAction[] } | null {
  const trimmed = text.trim();
  const candidates = [trimmed];
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) candidates.unshift(fence[1].trim());
  const braceStart = trimmed.indexOf('{');
  const braceEnd = trimmed.lastIndexOf('}');
  if (braceStart >= 0 && braceEnd > braceStart) {
    candidates.push(trimmed.slice(braceStart, braceEnd + 1));
  }
  for (const c of candidates) {
    try {
      const parsed = JSON.parse(c) as { reply?: string; actions?: unknown };
      if (parsed && typeof parsed === 'object') {
        const actions = Array.isArray(parsed.actions)
          ? (parsed.actions.filter(
              (a) => a && typeof a === 'object' && typeof (a as { kind?: unknown }).kind === 'string',
            ) as LlmAppAction[])
          : [];
        return {
          reply: typeof parsed.reply === 'string' ? parsed.reply : undefined,
          actions,
        };
      }
    } catch {
      // Try next candidate
    }
  }
  return null;
}

async function callLocalEndpoint(
  prompt: string,
  settings: LlmSettings,
  context: LlmContextSnapshot,
): Promise<{ reply: string; actions: LlmAppAction[] }> {
  const base = settings.endpointUrl.trim().replace(/\/+$/, '');
  const system = buildSystemPrompt(context);
  const model = settings.endpointModel.trim() || 'qwen2.5:0.5b';

  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 18000);
  try {
    // Prefer Ollama /api/chat first unless user explicitly typed /v1
    if (!base.endsWith('/v1')) {
      try {
        const r = await fetch(`${base}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ctrl.signal,
          body: JSON.stringify({
            model,
            stream: false,
            format: 'json',
            messages: [
              { role: 'system', content: system },
              { role: 'user', content: prompt },
            ],
          }),
        });
        if (r.ok) {
          const data = (await r.json()) as { message?: { content?: string } };
          const text = data.message?.content ?? '';
          const parsed = tryExtractJson(text);
          if (parsed) {
            return {
              reply: parsed.reply || text || 'Done.',
              actions: parsed.actions || [],
            };
          }
          return { reply: text || 'Done.', actions: [] };
        }
      } catch {
        // Fallback to OpenAI-compatible path
      }
    }

    const v1Base = base.endsWith('/v1') ? base : `${base}/v1`;
    const r2 = await fetch(`${v1Base}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: ctrl.signal,
      body: JSON.stringify({
        model,
        temperature: 0.2,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: prompt },
        ],
      }),
    });
    if (!r2.ok) {
      throw new Error(`HTTP ${r2.status}`);
    }
    const data2 = (await r2.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text2 = data2.choices?.[0]?.message?.content ?? '';
    const parsed2 = tryExtractJson(text2);
    if (parsed2) {
      return {
        reply: parsed2.reply || text2 || 'Done.',
        actions: parsed2.actions || [],
      };
    }
    return { reply: text2 || 'Done.', actions: [] };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function runLlmCommand(
  prompt: string,
  settings: LlmSettings,
  context: LlmContextSnapshot,
  selectedStoredModel?: StoredLlmModel | null,
): Promise<LlmExecutionResult> {
  const t0 = performance.now();

  if (settings.activeSource === 'endpoint' && settings.endpointUrl.trim()) {
    try {
      const out = await callLocalEndpoint(prompt, settings, context);
      return {
        reply: out.reply,
        actions: out.actions,
        actionLabels: out.actions.map(describeAction),
        providerLabel: settings.endpointModel || 'Local Runtime',
        latencyMs: Math.round(performance.now() - t0),
      };
    } catch {
      const fallback = parseBuiltinCommand(prompt, context);
      return {
        reply: fallback.reply,
        actions: fallback.actions,
        actionLabels: fallback.actions.map(describeAction),
        providerLabel: 'Built-in fallback',
        latencyMs: Math.round(performance.now() - t0),
        note: 'Local runtime unreachable — handled offline by Built-in engine.',
      };
    }
  }

  const built = parseBuiltinCommand(prompt, context);
  const usingStoredFile =
    (settings.activeSource === 'local-file' || settings.activeSource === 'downloaded') &&
    Boolean(selectedStoredModel);

  return {
    reply: built.reply,
    actions: built.actions,
    actionLabels: built.actions.map(describeAction),
    providerLabel: usingStoredFile
      ? `${selectedStoredModel!.name} (via Built-in)`
      : 'Built-in Engine',
    latencyMs: Math.round(performance.now() - t0),
    note: usingStoredFile
      ? 'Raw GGUF/ONNX weights stored offline; connect a local runtime (Ollama / llama.cpp) for full generative replies.'
      : undefined,
  };
}
