import { computeAutoEdit } from './autoEdit';
import {
  CaptureFormat,
  CompPhotoOptions,
  FlashMode,
  ManualCameraSettings,
} from './nativeCamera';
import { CameraAspectRatio, CameraCaptureMode, LlmSettings, SavedGridMode, SavedTimerMode } from './settings';
import { LlmSubjectDetection } from './sceneMeter';
import {
  getLocalRuntimeState,
  isLocalRuntimeReady,
  runLocalLlmChat,
  startLocalLlmRuntime,
  stopLocalLlmRuntime,
} from './localLlmRuntime';
import {
  Adjustments,
  AutoBase,
  DetectedSubject,
  FilmProfileId,
  LightSourceMark,
  SceneAnalysis,
  SceneKind,
  SubjectCategory,
} from './types';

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

const localBlobMap = new Map<string, Blob>();

export async function getStoredModelBlob(model: StoredLlmModel): Promise<Blob | null> {
  const mem = localBlobMap.get(model.id);
  if (mem) return mem;
  if (model.cacheKey && typeof window !== 'undefined' && 'caches' in window) {
    try {
      const cache = await window.caches.open(CACHE_NAME);
      const res = await cache.match(model.cacheKey);
      if (res) {
        const blob = await res.blob();
        if (blob.size > 0) return blob;
      }
    } catch {
      // Ignore cache read errors
    }
  }
  return null;
}

export async function startEmbeddedLlm(model: StoredLlmModel): Promise<void> {
  if (model.format !== 'GGUF' && !model.filename.toLowerCase().endsWith('.gguf')) {
    throw new Error('Only GGUF models can run directly on the built-in WASM engine.');
  }
  const blob = await getStoredModelBlob(model);
  if (!blob) {
    throw new Error(
      'Model file bytes are no longer in memory/cache. Re-pick the .gguf file or re-download it.',
    );
  }
  await startLocalLlmRuntime(model.id, model.name, blob);
}

export async function stopEmbeddedLlm(): Promise<void> {
  await stopLocalLlmRuntime();
}

export async function deleteStoredModel(model: StoredLlmModel): Promise<void> {
  localBlobMap.delete(model.id);
  if (getLocalRuntimeState().modelId === model.id) {
    await stopLocalLlmRuntime();
  }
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
  localBlobMap.set(id, file);

  // Best-effort offline cache so the on-device engine can reload the GGUF after restart
  let cacheKey: string | undefined;
  if (
    format === 'GGUF' &&
    file.size <= 1200 * 1024 * 1024 &&
    typeof window !== 'undefined' &&
    'caches' in window
  ) {
    try {
      cacheKey = `https://filmsim.local/local/${encodeURIComponent(file.name)}-${Date.now()}`;
      const cache = await window.caches.open(CACHE_NAME);
      await cache.put(
        cacheKey,
        new Response(file, {
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(file.size),
          },
        }),
      );
    } catch {
      cacheKey = undefined;
    }
  }

  const model: StoredLlmModel = {
    id,
    name: file.name.replace(/\.[^.]+$/, ''),
    source: 'local-file',
    format,
    filename: file.name,
    sizeBytes: file.size,
    addedAt: Date.now(),
    cacheKey,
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
  if (contentLength > 0 && blob.size < contentLength) {
    throw new Error(
      `Incomplete download (${formatBytes(blob.size)} of ${formatBytes(contentLength)}). Please try again.`,
    );
  }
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
    match: /\b(soft halation|dreamy|halation|glow|ethereal)\b/i,
    label: 'Soft Halation',
    reply: 'Added gentle highlight bloom and red film halation for a dreamy glow.',
    actions: [
      { kind: 'adjust', key: 'halation', value: 36 },
      { kind: 'adjust', key: 'bloom', value: 26 },
      { kind: 'adjust', key: 'highlights', value: -14 },
    ],
  },
  {
    match: /\b(pop|ready to post|social media|instagram|ig ready|clean bright|bright pop|editorial|magazine|vibrant clean|crisp pop)\b/i,
    label: 'Bright Pop',
    reply: 'Gave it a clean, bright, high-detail look with gentle contrast and flattering skin tones.',
    actions: [
      { kind: 'adjust', key: 'exposure', value: 0.25, relative: true },
      { kind: 'adjust', key: 'contrast', value: 5, relative: true },
      { kind: 'adjust', key: 'whites', value: 14, relative: true },
      { kind: 'adjust', key: 'blacks', value: -5, relative: true },
      { kind: 'adjust', key: 'vibrance', value: 10, relative: true },
      { kind: 'adjust', key: 'clarity', value: 4, relative: true },
      { kind: 'adjust', key: 'sharpen', value: 12, relative: true },
    ],
  },
  {
    match: /\b(airy|light and airy|bright and airy|fresh|pastel)\b/i,
    label: 'Light & Airy',
    reply: 'Opened the midtones and whites for a clean, fresh, airy feel.',
    actions: [
      { kind: 'adjust', key: 'exposure', value: 0.35, relative: true },
      { kind: 'adjust', key: 'whites', value: 22, relative: true },
      { kind: 'adjust', key: 'shadows', value: 20, relative: true },
      { kind: 'adjust', key: 'contrast', value: 6, relative: true },
      { kind: 'adjust', key: 'blacks', value: -8, relative: true },
      { kind: 'adjust', key: 'vibrance', value: 12, relative: true },
    ],
  },
  {
    match: /\b(cinematic|movie|film look|teal and orange|dramatic|hollywood)\b/i,
    label: 'Cinematic',
    reply: 'Dialed in a rich cinematic look with deep contrast and subtle warmth.',
    actions: [
      { kind: 'set_profile', value: 'classic-chrome' },
      { kind: 'adjust', key: 'contrast', value: 18, relative: true },
      { kind: 'adjust', key: 'blacks', value: -16, relative: true },
      { kind: 'adjust', key: 'highlights', value: -18, relative: true },
      { kind: 'adjust', key: 'clarity', value: 10, relative: true },
      { kind: 'adjust', key: 'vignette', value: 18 },
      { kind: 'adjust', key: 'grain', value: 16 },
    ],
  },
];

function extractSignedNumber(text: string, pattern: RegExp): number | null {
  const m = text.match(pattern);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

function parseIntensityMultiplier(q: string): number {
  if (/\b(tiny bit|tiny|barely|just a touch|a touch|hint of|subtle|subtly|slightly|a little bit|a little|a bit|mildly|gently)\b/.test(q)) {
    return 0.5;
  }
  if (/\b(way more|way|much more|much|a lot|heavily|super|very|extremely|strongly|extra|dramatically|tons of|really)\b/.test(q)) {
    return 1.6;
  }
  return 1;
}

function pushUniqueAdjust(
  list: LlmAppAction[],
  key: NumericAdjKey,
  value: number,
  relative = true,
) {
  const existing = list.findIndex((a) => a.kind === 'adjust' && a.key === key);
  const rounded = key === 'exposure' ? Number(value.toFixed(2)) : Math.round(value);
  const next: LlmAppAction = { kind: 'adjust', key, value: rounded, relative };
  if (existing >= 0) list[existing] = next;
  else list.push(next);
}

function parseBuiltinCommand(
  input: string,
  context: LlmContextSnapshot,
): { reply: string; actions: LlmAppAction[] } {
  const raw = input.trim();
  const q = raw.toLowerCase();
  const actions: LlmAppAction[] = [];
  const mult = parseIntensityMultiplier(q);

  // Navigation
  if (/\b(open editor|edit photo|go to edit|start editing|edit this)\b/.test(q) && context.mode === 'camera') {
    actions.push({ kind: 'open_editor' });
    return { reply: 'Opening the editor.', actions };
  }
  if (/\b(open camera|back to camera|take photo|take a picture|shoot mode|viewfinder)\b/.test(q) && context.mode === 'editor') {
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
        'Just talk normally! Try: "it looks flat and dull", "sky is blown out and faces are dark", "too yellow", "make it bright and pop", "a tiny bit warmer", "blur the background", "ISO 800", or "reset".',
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
  if (/\b(reset edits|reset photo|reset all|clear edits|start over|undo everything|go back to original)\b/.test(q)) {
    actions.push({ kind: 'reset_edits' });
    return { reply: 'Reset all photo edits back to original.', actions };
  }
  if (/\b(auto balance|auto edit|auto fix|auto enhance|fix exposure|fix my photo|make it look good|enhance this|optimize|auto)\b/.test(q) && !/\bauto\s+(flash|wb|ae|focus|save)\b/.test(q)) {
    actions.push({ kind: 'auto_balance' });
    return { reply: 'Applied a bright, punchy Auto Balance with crisp contrast and natural color.', actions };
  }

  // Camera aspect ratios
  if (/\b(3:2|3x2)\b/.test(q)) actions.push({ kind: 'set_aspect', value: '3:2' });
  else if (/\b(16:9|16x9|wide screen|widescreen|youtube|landscape wide)\b/.test(q)) actions.push({ kind: 'set_aspect', value: '16:9' });
  else if (/\b(4:3|4x3)\b/.test(q)) actions.push({ kind: 'set_aspect', value: '4:3' });
  else if (/\b(1:1|1x1|square)\b/.test(q)) actions.push({ kind: 'set_aspect', value: '1:1' });
  else if (/\bfull\s*(aspect|frame|sensor)?\b/.test(q) && context.mode === 'camera') {
    actions.push({ kind: 'set_aspect', value: 'full' });
  }

  // Formats
  if (/\braw\s*\+\s*jpg\b|\braw\s+and\s+jpg\b|\bboth\s+raw\b/.test(q)) actions.push({ kind: 'set_format', value: 'raw+jpg' });
  else if (/\braw\b|\bdng\b/.test(q) && !/\braw vs\b/.test(q)) actions.push({ kind: 'set_format', value: 'raw' });
  else if (/\b(jpg|jpeg)\b/.test(q)) actions.push({ kind: 'set_format', value: 'jpg' });

  // Flash / Grid / Timer / Modes
  if (/\btorch\b|\bflashlight\b/.test(q)) actions.push({ kind: 'set_flash', value: 'torch' });
  else if (/\bflash\s+auto\b|\bauto\s+flash\b/.test(q)) actions.push({ kind: 'set_flash', value: 'auto' });
  else if (/\bflash\s+on\b|\benable\s+flash\b|\bturn on flash\b/.test(q)) actions.push({ kind: 'set_flash', value: 'on' });
  else if (/\bflash\s+off\b|\bdisable\s+flash\b|\bno\s+flash\b|\bturn off flash\b/.test(q)) actions.push({ kind: 'set_flash', value: 'off' });

  if (/\bgolden\s+grid\b|\bgolden\s+ratio\b/.test(q)) actions.push({ kind: 'set_grid', value: 'golden' });
  else if (/\bthirds\b|\b3x3\b|\bgrid\s+on\b|\bshow\s+grid\b/.test(q)) actions.push({ kind: 'set_grid', value: 'thirds' });
  else if (/\bgrid\s+off\b|\bno\s+grid\b|\bhide\s+grid\b/.test(q)) actions.push({ kind: 'set_grid', value: 'off' });

  if (/\b10\s*s\b|\b10\s*sec/.test(q)) actions.push({ kind: 'set_timer', value: 10 });
  else if (/\b3\s*s\b|\b3\s*sec/.test(q)) actions.push({ kind: 'set_timer', value: 3 });
  else if (/\btimer\s+off\b|\bno\s+timer\b/.test(q)) actions.push({ kind: 'set_timer', value: 0 });

  if (/\bmirror\s+off\b|\bdon'?t\s+mirror\b|\bunmirror\b|\bflip\s+off\b/.test(q)) actions.push({ kind: 'set_mirror', value: false });
  else if (/\bmirror\s+on\b|\bmirror\s+selfie\b|\bmirror\s+front\b/.test(q)) actions.push({ kind: 'set_mirror', value: true });

  if (/\bportrait\s+off\b|\bturn off portrait\b/.test(q)) actions.push({ kind: 'set_portrait', value: false });
  else if (/\bportrait\s+(mode\s+)?on\b|\benable\s+portrait\b|\bclean\s+portrait\b|\bturn on portrait\b/.test(q)) {
    actions.push({ kind: 'set_portrait', value: true });
  }

  if (/\b(final mode|auto save mode|save directly)\b/.test(q)) actions.push({ kind: 'set_capture_mode', value: 'final' });
  else if (/\b(queue mode|edit later)\b/.test(q)) actions.push({ kind: 'set_capture_mode', value: 'queue' });

  if (/\b(high res|full mp|50mp|200mp|unbinned|max resolution)\b/.test(q)) {
    actions.push({ kind: 'set_max_res', value: !/\boff\b/.test(q) });
  }

  // Computational options
  const compPatch: Partial<CompPhotoOptions> = {};
  if (/\bhdr\s+off\b|\bno\s+hdr\b|\bturn off hdr\b/.test(q)) compPatch.hdr = false;
  else if (/\bhdr\b/.test(q)) compPatch.hdr = true;
  if (/\bdenoise\s+off\b/.test(q)) compPatch.denoise = false;
  else if (/\bdenoise\b|\bnoise\s+reduction\b/.test(q) && context.mode === 'camera') compPatch.denoise = true;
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

  // Direct numeric EV / Exposure
  const evMatch =
    q.match(/([+-]\s*\d+(?:\.\d+)?)\s*(?:ev|stop|stops)\b/) ||
    q.match(/\bev\s*(?:to\s*)?([+-]?\d+(?:\.\d+)?)/);
  if (evMatch) {
    const val = Number(evMatch[1].replace(/\s+/g, ''));
    if (Number.isFinite(val)) {
      if (context.mode === 'camera') {
        actions.push({ kind: 'set_ev', value: Math.max(-2, Math.min(2, val)) });
      } else {
        pushUniqueAdjust(actions, 'exposure', Math.max(-3, Math.min(3, val)), false);
      }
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

  // Natural-language problem & mood understanding (maps everyday phrasing to related sliders!)
  const understoodNotes: string[] = [];

  // Overall brightness / underexposed / overexposed complaints
  if (!evMatch && /\b(too dark|underexposed|dim|brighter|brighten|lighten|more light|lift exposure|raise exposure|bump exposure|exposure up|needs light|bring up brightness|make it bright|bright)\b/.test(q) && !/\bshadow/.test(q)) {
    if (context.mode === 'camera') {
      actions.push({ kind: 'set_ev', value: Number((0.45 * mult).toFixed(2)), relative: true });
    } else {
      pushUniqueAdjust(actions, 'exposure', 0.35 * mult, true);
      if (/\b(too dark|underexposed|dim)\b/.test(q)) {
        pushUniqueAdjust(actions, 'shadows', 16 * mult, true);
        pushUniqueAdjust(actions, 'whites', 10 * mult, true);
      }
    }
    understoodNotes.push('brightened the image');
  } else if (!evMatch && /\b(too bright|overexposed|washed out light|darker|darken|lower exposure|exposure down|bring down brightness|less bright|too much light)\b/.test(q) && !/\b(highlight|sky|shadow)\b/.test(q)) {
    if (context.mode === 'camera') {
      actions.push({ kind: 'set_ev', value: Number((-0.45 * mult).toFixed(2)), relative: true });
    } else {
      pushUniqueAdjust(actions, 'exposure', -0.35 * mult, true);
      if (/\b(overexposed|too bright)\b/.test(q)) {
        pushUniqueAdjust(actions, 'highlights', -18 * mult, true);
      }
    }
    understoodNotes.push('dialed down brightness');
  }

  // Flat / dull / muddy / washed out / hazy / lacking punch -> coordinated contrast + whites + blacks + vibrance + dehaze!
  if (/\b(dull|flat|boring|lifeless|muddy|gray|grey|low contrast|lacks punch|no punch|needs punch|washed out|hazy|foggy|misty|cloudy haze|milky|faded)\b/.test(q)) {
    pushUniqueAdjust(actions, 'contrast', 16 * mult, true);
    pushUniqueAdjust(actions, 'whites', 14 * mult, true);
    pushUniqueAdjust(actions, 'blacks', -14 * mult, true);
    pushUniqueAdjust(actions, 'dehaze', 14 * mult, true);
    pushUniqueAdjust(actions, 'clarity', 10 * mult, true);
    if (!/\b(b&w|black and white|mono|less color|muted)\b/.test(q)) {
      pushUniqueAdjust(actions, 'vibrance', 16 * mult, true);
    }
    understoodNotes.push('fixed flatness and added crisp pop');
  }

  // Blown out sky / harsh bright spots / glare -> highlights + gentle whites pull
  if (/\b(blown out|blown sky|sky is too bright|sky too bright|bright sky|harsh highlights|clipped|glare|too white|recover highlights|lower highlights|softer highlights|tame highlights|pull highlights|save highlights|bring back sky|highlights down|less highlights)\b/.test(q)) {
    pushUniqueAdjust(actions, 'highlights', -26 * mult, true);
    pushUniqueAdjust(actions, 'whites', -10 * mult, true);
    understoodNotes.push('recovered bright highlights');
  } else if (/\b(boost highlights|brighter highlights|more highlights|highlights up|sparkle|bright whites|whiter whites|pop whites)\b/.test(q)) {
    pushUniqueAdjust(actions, 'highlights', 18 * mult, true);
    pushUniqueAdjust(actions, 'whites', 14 * mult, true);
    understoodNotes.push('boosted highlights');
  }

  // Dark shadows / dark faces / can't see details in dark areas -> shadows lift (keep blacks slightly anchored!)
  if (/\b(lift shadows|raise shadows|brighter shadows|more shadow|shadows up|dark shadows|shadow detail|faces are dark|face is dark|subject is dark|too dark in shadows|see the dark|open shadows|open up dark|crushed blacks)\b/.test(q)) {
    pushUniqueAdjust(actions, 'shadows', 24 * mult, true);
    if (/\b(face|faces|subject|backlit)\b/.test(q)) {
      pushUniqueAdjust(actions, 'exposure', 0.18 * mult, true);
    }
    understoodNotes.push('opened up shadow detail');
  } else if (/\b(crush shadows|darker shadows|deepen shadows|deeper shadows|shadows down|less shadows|darker blacks|deeper blacks|richer blacks|deep black)\b/.test(q)) {
    pushUniqueAdjust(actions, 'shadows', -18 * mult, true);
    pushUniqueAdjust(actions, 'blacks', -14 * mult, true);
    understoodNotes.push('deepened shadows and blacks');
  }

  // Contrast phrasing
  if (/\b(more contrast|punchy|boost contrast|add contrast|stronger contrast|contrast up|crisper contrast|bold look|higher contrast)\b/.test(q)) {
    pushUniqueAdjust(actions, 'contrast', 14 * mult, true);
    pushUniqueAdjust(actions, 'blacks', -10 * mult, true);
    understoodNotes.push('added contrast');
  } else if (/\b(less contrast|softer contrast|too harsh|harsh|tone down contrast|lower contrast|contrast down|softer look|gentle contrast|matte)\b/.test(q)) {
    pushUniqueAdjust(actions, 'contrast', -14 * mult, true);
    pushUniqueAdjust(actions, 'highlights', -12 * mult, true);
    understoodNotes.push('softened contrast');
  }

  // White balance / color cast complaints ("too yellow", "too blue", "too green", "too pink")
  if (/\b(too yellow|too orange|too warm|too amber|make it cooler|cooler|cool down|bluer|more blue|less yellow|less orange|less warm|cool tone|colder|icy|cold look)\b/.test(q)) {
    pushUniqueAdjust(actions, 'warmth', -16 * mult, true);
    understoodNotes.push('cooled the color balance');
  } else if (/\b(too blue|too cold|too cool|warmer|warm up|more warm|sunny feel|cozy|golden feel|less blue|less cold|warm tone|more yellow|more orange)\b/.test(q)) {
    pushUniqueAdjust(actions, 'warmth', 16 * mult, true);
    understoodNotes.push('warmed the color balance');
  }
  if (/\b(too green|green cast|greenish|less green|fix green|more magenta|more pink)\b/.test(q)) {
    pushUniqueAdjust(actions, 'tint', 16 * mult, true);
    understoodNotes.push('removed green cast');
  } else if (/\b(too pink|too magenta|too purple|magenta cast|pinkish|less pink|less magenta|more green)\b/.test(q)) {
    pushUniqueAdjust(actions, 'tint', -16 * mult, true);
    understoodNotes.push('balanced magenta tint');
  }

  // Color vibrancy / dull colors / oversaturated complaints
  if (/\b(more saturation|vivid|punchy color|richer color|more color|colorful|colors pop|color pop|stand out|boost color|vibrant|lively color|more vibrance)\b/.test(q)) {
    pushUniqueAdjust(actions, 'vibrance', 18 * mult, true);
    pushUniqueAdjust(actions, 'saturation', 6 * mult, true);
    understoodNotes.push('boosted color vibrancy');
  } else if (/\b(too saturated|oversaturated|neon|fake color|too colorful|desaturate|muted|less saturation|subtle color|less color|calm color|toned down|less vibrant)\b/.test(q)) {
    pushUniqueAdjust(actions, 'saturation', -16 * mult, true);
    pushUniqueAdjust(actions, 'vibrance', -10 * mult, true);
    understoodNotes.push('toned down color intensity');
  }

  // Sharpness / blur / noise / grain
  if (/\b(sharpen|crisper|more sharp|crisp|blurry|too soft|bring out details|more detail|clearer|clarity|add detail|defined)\b/.test(q) && !/\bbackground\b/.test(q)) {
    pushUniqueAdjust(actions, 'sharpen', 20 * mult, true);
    pushUniqueAdjust(actions, 'clarity', 12 * mult, true);
    understoodNotes.push('sharpened fine detail');
  }
  if (/\b(noisy|too much noise|fix noise|reduce noise|smooth noise|grainy photo|clean up noise|denoise|less noisy)\b/.test(q)) {
    pushUniqueAdjust(actions, 'noiseReduction', 26 * mult, true);
    understoodNotes.push('reduced image noise');
  }
  if (/\b(remove grain|no grain|grain off|less grain|clean look|no film grain)\b/.test(q)) {
    pushUniqueAdjust(actions, 'grain', 0, false);
    understoodNotes.push('removed grain');
  } else if (/\b(more grain|add grain|grainy|film grain)\b/.test(q)) {
    pushUniqueAdjust(actions, 'grain', 20 * mult, true);
    understoodNotes.push('added film grain');
  }

  // Dehaze / Vignette / Bokeh / Bloom / Halation / B&W
  if (/\b(dehaze|clear haze|cut haze|remove fog|remove haze)\b/.test(q)) {
    pushUniqueAdjust(actions, 'dehaze', 18 * mult, true);
    understoodNotes.push('cleared haze');
  }
  if (/\b(vignette|darken edges|darken corners|focus on center)\b/.test(q)) {
    const off = /\boff\b|\bremove\b|\bno\b/.test(q);
    pushUniqueAdjust(actions, 'vignette', off ? 0 : Math.round(22 * mult), false);
    understoodNotes.push(off ? 'removed vignette' : 'added subtle vignette');
  }
  if (/\b(bokeh|blur background|blur the background|blurred background|shallow depth|stand out from background|separate subject|portrait blur)\b/.test(q)) {
    const off = /\boff\b|\bremove\b|\bno\b/.test(q);
    pushUniqueAdjust(actions, 'bokeh', off ? 0 : Math.round(38 * mult), false);
    understoodNotes.push(off ? 'removed background blur' : 'added background bokeh');
  }
  if (/\b(bloom|soft glow|dreamy light)\b/.test(q)) {
    const off = /\boff\b|\bremove\b|\bno\b/.test(q);
    pushUniqueAdjust(actions, 'bloom', off ? 0 : Math.round(24 * mult), false);
    understoodNotes.push(off ? 'removed bloom' : 'added highlight bloom');
  }
  if (/\b(halation|red glow)\b/.test(q)) {
    const off = /\boff\b|\bremove\b|\bno\b/.test(q);
    pushUniqueAdjust(actions, 'halation', off ? 0 : Math.round(30 * mult), false);
    understoodNotes.push(off ? 'removed halation' : 'added film halation');
  }
  if (/\b(color mode|disable b&w|back to color|make it color|in color)\b/.test(q)) {
    actions.push({ kind: 'set_bw', value: false });
    understoodNotes.push('restored color');
  } else if (/\b(b&w|black & white|black and white|monochrome|grayscale|greyscale)\b/.test(q)) {
    actions.push({ kind: 'set_bw', value: true });
    understoodNotes.push('switched to black & white');
  }

  // If the user explicitly asked for a named mood recipe (and didn't already trigger a pile of custom tweaks, blend both!)
  for (const recipe of BUILTIN_RECIPES) {
    if (recipe.match.test(q)) {
      const relevantActions =
        context.mode === 'camera'
          ? recipe.actions.filter((a) => a.kind === 'set_profile' || a.kind === 'set_bw')
          : recipe.actions;
      const merged = [...actions];
      for (const ra of relevantActions) {
        if (ra.kind === 'adjust') {
          if (!merged.some((m) => m.kind === 'adjust' && m.key === ra.key)) {
            merged.push(ra);
          }
        } else if (!merged.some((m) => m.kind === ra.kind)) {
          merged.push(ra);
        }
      }
      const extraNote =
        context.mode === 'camera' && relevantActions.length < recipe.actions.length
          ? ' (Full slider recipe applies inside the Editor.)'
          : '';
      return {
        reply: `${recipe.reply}${extraNote}`,
        actions: merged,
      };
    }
  }

  if (actions.length > 0) {
    const summary =
      understoodNotes.length > 0
        ? understoodNotes.join(', ')
        : actions.map(describeAction).join(', ');
    return {
      reply: `Got it — ${summary}.`,
      actions,
    };
  }

  return {
    reply:
      'Tell me what you want the photo to look or feel like — e.g. "looks flat and dull, make it pop", "sky is blown out and faces are dark", "too yellow", "a little brighter", "blur the background", or "3:2 RAW".',
    actions: [],
  };
}

function buildSystemPrompt(context: LlmContextSnapshot): string {
  return [
    'You are the expert photography assistant inside FilmSim Pocket (a camera & film simulation editor).',
    'Understand natural, casual human language, complaints, and desired moods—never require exact keywords.',
    'Map everyday photography requests to the RIGHT combination of settings so the photo looks bright, crisp, and ready to share (not flat or muddy):',
    '- "dull / flat / muddy / washed out" -> contrast+, whites+, blacks-, dehaze+, vibrance+, clarity+',
    '- "make it pop / ready to share / clean bright" -> exposure+, contrast+, whites+, blacks-, vibrance+, clarity+, sharpen+',
    '- "too dark / underexposed" -> exposure+, shadows+, whites+',
    '- "sky blown out / harsh glare" -> highlights-, whites-',
    '- "faces/subject too dark" -> shadows+, exposure+',
    '- "too yellow / orange" -> warmth- | "too blue / cold" -> warmth+ | "too green" -> tint+ | "too pink" -> tint-',
    '- "noisy" -> noiseReduction+ | "blurry / soft" -> sharpen+, clarity+ | "blur background" -> bokeh',
    '- "a little / slightly" -> smaller delta | "way / very / much" -> larger delta',
    'Respond ONLY with valid JSON: {"reply":"short warm plain-English reply","actions":[...]}',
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

function buildCompactSystemPrompt(context: LlmContextSnapshot): string {
  return [
    'You control FilmSim Pocket camera & photo editor.',
    'Reply ONLY with JSON: {"reply":"short reply","actions":[...]}',
    'Actions: {"kind":"set_ev","value":-2..2,"relative":bool}, {"kind":"set_aspect","value":"full"|"4:3"|"3:2"|"16:9"|"1:1"}, {"kind":"set_format","value":"jpg"|"raw"|"raw+jpg"}, {"kind":"set_profile","value":"natural"|"classic-chrome"|"velvia-50"|"portra-400"|"gold-200"|"cinestill-800t"|"acros-100"|"trix-400"|"nostalgic-neg"}, {"kind":"adjust","key":"exposure"|"contrast"|"highlights"|"shadows"|"whites"|"blacks"|"warmth"|"tint"|"vibrance"|"saturation"|"clarity"|"dehaze"|"grain"|"bokeh"|"sharpen"|"noiseReduction","value":number,"relative":bool}, {"kind":"auto_balance"}, {"kind":"reset_edits"}.',
    `Screen: ${context.mode}, profile: ${context.profileId}, ev: ${context.evComp ?? 0}.`,
  ].join('\n');
}

function isCorruptedModelOutput(text: string): boolean {
  if (!text) return false;
  if (text.includes('\uFFFD')) return true;
  // Detect binary/control garbage excluding normal whitespace
  let ctrlCount = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 32 && c !== 9 && c !== 10 && c !== 13) ctrlCount++;
  }
  if (ctrlCount > 0) return true;
  // Detect long mashed non-space token soup (ignore URLs)
  const tokens = text.split(/\s+/);
  for (const tok of tokens) {
    if (tok.startsWith('http://') || tok.startsWith('https://')) continue;
    const cleaned = tok.replace(/["'.,;:!?()[\]{}<>]/g, '');
    if (cleaned.length >= 38) return true;
  }
  return false;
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

  const usingStoredFile =
    (settings.activeSource === 'local-file' || settings.activeSource === 'downloaded') &&
    Boolean(selectedStoredModel);

  // Run directly on the embedded in-app llama.cpp WebAssembly runtime when started
  if (usingStoredFile && selectedStoredModel && isLocalRuntimeReady(selectedStoredModel.id)) {
    try {
      const isTinyModel =
        /135m|smollm2-135|tiny/i.test(`${selectedStoredModel.id} ${selectedStoredModel.name}`);
      const system = isTinyModel
        ? buildCompactSystemPrompt(context)
        : buildSystemPrompt(context);
      const raw = await runLocalLlmChat(
        [
          { role: 'system', content: system },
          { role: 'user', content: prompt },
        ],
        { temperature: 0.2, maxTokens: isTinyModel ? 160 : 256 },
      );
      const parsed = tryExtractJson(raw);
      const rtState = getLocalRuntimeState();
      const backendTag = rtState.backend === 'webgpu' ? 'WebGPU' : 'CPU WASM';
      if (parsed && !isCorruptedModelOutput(parsed.reply || '')) {
        return {
          reply: parsed.reply || 'Done.',
          actions: parsed.actions || [],
          actionLabels: (parsed.actions || []).map(describeAction),
          providerLabel: `${selectedStoredModel.name} · On-device ${backendTag}`,
          latencyMs: Math.round(performance.now() - t0),
        };
      }
      // Guard against garbled tokens from buggy WebGPU drivers or corrupted model files
      if (isCorruptedModelOutput(raw)) {
        const safeFallback = parseBuiltinCommand(prompt, context);
        return {
          reply: safeFallback.reply,
          actions: safeFallback.actions,
          actionLabels: safeFallback.actions.map(describeAction),
          providerLabel: 'Built-in fallback',
          latencyMs: Math.round(performance.now() - t0),
          note: 'On-device model produced unreadable output — handled safely by Built-in engine. Try restarting in CPU mode or using Qwen2.5 0.5B Instruct.',
        };
      }
      // Small local models occasionally reply in plain text; still surface reply + safe action parsing
      const safeFallback = parseBuiltinCommand(prompt, context);
      return {
        reply: raw || safeFallback.reply,
        actions: safeFallback.actions,
        actionLabels: safeFallback.actions.map(describeAction),
        providerLabel: `${selectedStoredModel.name} · On-device ${backendTag}`,
        latencyMs: Math.round(performance.now() - t0),
      };
    } catch (err) {
      const fallback = parseBuiltinCommand(prompt, context);
      return {
        reply: fallback.reply,
        actions: fallback.actions,
        actionLabels: fallback.actions.map(describeAction),
        providerLabel: 'Built-in fallback',
        latencyMs: Math.round(performance.now() - t0),
        note: err instanceof Error ? err.message : 'On-device LLM failed — fell back to Built-in engine.',
      };
    }
  }

  const built = parseBuiltinCommand(prompt, context);
  const canStartLocal = usingStoredFile && selectedStoredModel?.format === 'GGUF';

  return {
    reply: built.reply,
    actions: built.actions,
    actionLabels: built.actions.map(describeAction),
    providerLabel: usingStoredFile
      ? `${selectedStoredModel!.name} (via Built-in)`
      : 'Built-in Engine',
    latencyMs: Math.round(performance.now() - t0),
    note: canStartLocal
      ? 'Tap "Start" in AI → Models to run this GGUF model directly on-device inside the app.'
      : usingStoredFile
        ? 'Only GGUF models run on the built-in engine. Connect an external runtime for ONNX/LiteRT.'
        : undefined,
  };
}

// =============================================================================
// IMAGE UNDERSTANDING: LLM-POWERED RAW AUTO-DEVELOP & 1-CLICK AUTO BALANCE
// =============================================================================

export interface ImageDigest {
  p01: number;
  p05: number;
  p25: number;
  p50: number;
  p75: number;
  p95: number;
  p99: number;
  avgSat: number;
  clippedHighlightsPct: number;
  crushedShadowsPct: number;
  topLuma: number;
  centerLuma: number;
  bottomLuma: number;
  warmBias: number; // positive = warm/amber cast, negative = cool/blue cast
  greenBias: number; // positive = green cast, negative = magenta cast
  dynamicRange: number;
  sceneLabel: string;
  subjectType: string;
  skinToneLabel: string | null;
  isBacklit: boolean;
  isGoldenWarm: boolean;
  isHazy: boolean;
  isNightScene: boolean;
}

function clampNum(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function analyzeImageDigest(
  canvas: HTMLCanvasElement,
  scene: SceneAnalysis,
): ImageDigest {
  const sampleEdge = 128;
  const scale = Math.min(1, sampleEdge / Math.max(canvas.width || 1, canvas.height || 1));
  const w = Math.max(12, Math.round((canvas.width || 16) * scale));
  const h = Math.max(12, Math.round((canvas.height || 16) * scale));

  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  const ctx = tmp.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return {
      p01: 0.02, p05: 0.08, p25: 0.22, p50: 0.45, p75: 0.68, p95: 0.88, p99: 0.96,
      avgSat: 0.3, clippedHighlightsPct: 0, crushedShadowsPct: 0,
      topLuma: 0.5, centerLuma: 0.45, bottomLuma: 0.4,
      warmBias: 0, greenBias: 0, dynamicRange: 0.8,
      sceneLabel: scene.sceneLabel || 'Balanced',
      subjectType: scene.subjectType || 'scenery',
      skinToneLabel: scene.skinTone?.label ?? null,
      isBacklit: false, isGoldenWarm: false, isHazy: false, isNightScene: false,
    };
  }
  ctx.drawImage(canvas, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  tmp.width = 0;
  tmp.height = 0;

  const n = w * h;
  const hist = new Uint32Array(256);
  let clippedHi = 0;
  let crushedSh = 0;
  let satSum = 0;
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let topSum = 0;
  let topCnt = 0;
  let ctrSum = 0;
  let ctrCnt = 0;
  let botSum = 0;
  let botCnt = 0;

  for (let y = 0; y < h; y++) {
    const ny = y / Math.max(1, h - 1);
    for (let x = 0; x < w; x++) {
      const nx = x / Math.max(1, w - 1);
      const o = (y * w + x) * 4;
      const r = data[o] / 255;
      const g = data[o + 1] / 255;
      const b = data[o + 2] / 255;
      const yVal = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const bin = Math.min(255, Math.max(0, Math.round(yVal * 255)));
      hist[bin]++;
      if (yVal >= 0.965) clippedHi++;
      if (yVal <= 0.025) crushedSh++;
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      satSum += maxC > 0.02 ? (maxC - minC) / maxC : 0;
      rSum += r;
      gSum += g;
      bSum += b;
      if (ny < 0.34) {
        topSum += yVal;
        topCnt++;
      } else if (ny > 0.66) {
        botSum += yVal;
        botCnt++;
      }
      if (nx > 0.28 && nx < 0.72 && ny > 0.28 && ny < 0.72) {
        ctrSum += yVal;
        ctrCnt++;
      }
    }
  }

  const pct = (p: number): number => {
    const target = p * n;
    let acc = 0;
    for (let i = 0; i < 256; i++) {
      acc += hist[i];
      if (acc >= target) return i / 255;
    }
    return 1;
  };

  const p01 = pct(0.01);
  const p05 = pct(0.05);
  const p25 = pct(0.25);
  const p50 = pct(0.5);
  const p75 = pct(0.75);
  const p95 = pct(0.95);
  const p99 = pct(0.99);
  const avgR = rSum / n;
  const avgG = gSum / n;
  const avgB = bSum / n;
  const topLuma = topCnt > 0 ? topSum / topCnt : p50;
  const centerLuma = ctrCnt > 0 ? ctrSum / ctrCnt : p50;
  const bottomLuma = botCnt > 0 ? botSum / botCnt : p50;
  const warmBias = Number((avgR - avgB).toFixed(3));
  const greenBias = Number((avgG - (avgR + avgB) * 0.5).toFixed(3));
  const dynamicRange = Number((p95 - p05).toFixed(3));
  const avgSat = Number((satSum / n).toFixed(3));

  const isBacklit =
    scene.scene === 'backlit' ||
    (topLuma > centerLuma + 0.22 && centerLuma < 0.42);
  const isGoldenWarm = warmBias > 0.085 && p95 > 0.72 && avgSat > 0.24;
  const isHazy = p05 > 0.11 && dynamicRange < 0.58;
  const isNightScene =
    scene.scene === 'night_lights' ||
    scene.scene === 'low_key' ||
    (p50 < 0.23 && p75 < 0.36);

  return {
    p01: Number(p01.toFixed(3)),
    p05: Number(p05.toFixed(3)),
    p25: Number(p25.toFixed(3)),
    p50: Number(p50.toFixed(3)),
    p75: Number(p75.toFixed(3)),
    p95: Number(p95.toFixed(3)),
    p99: Number(p99.toFixed(3)),
    avgSat,
    clippedHighlightsPct: Number(((clippedHi / n) * 100).toFixed(1)),
    crushedShadowsPct: Number(((crushedSh / n) * 100).toFixed(1)),
    topLuma: Number(topLuma.toFixed(3)),
    centerLuma: Number(centerLuma.toFixed(3)),
    bottomLuma: Number(bottomLuma.toFixed(3)),
    warmBias,
    greenBias,
    dynamicRange,
    sceneLabel: scene.sceneLabel || 'Balanced',
    subjectType: scene.subjectType || 'scenery',
    skinToneLabel: scene.skinTone?.label ?? null,
    isBacklit,
    isGoldenWarm,
    isHazy,
    isNightScene,
  };
}

function encodeCompactJpegBase64(canvas: HTMLCanvasElement, maxEdge = 384): string | null {
  try {
    const scale = Math.min(1, maxEdge / Math.max(canvas.width || 1, canvas.height || 1));
    const w = Math.max(16, Math.round((canvas.width || 32) * scale));
    const h = Math.max(16, Math.round((canvas.height || 32) * scale));
    const tmp = document.createElement('canvas');
    tmp.width = w;
    tmp.height = h;
    const ctx = tmp.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(canvas, 0, 0, w, h);
    const dataUrl = tmp.toDataURL('image/jpeg', 0.74);
    tmp.width = 0;
    tmp.height = 0;
    const comma = dataUrl.indexOf(',');
    return comma >= 0 ? dataUrl.slice(comma + 1) : null;
  } catch {
    return null;
  }
}

async function callEndpointVisionJson(
  systemPrompt: string,
  userPrompt: string,
  settings: LlmSettings,
  base64Jpeg: string | null,
): Promise<{ parsed: Record<string, unknown>; usedVision: boolean }> {
  const base = settings.endpointUrl.trim().replace(/\/+$/, '');
  const model = settings.endpointModel.trim() || 'qwen2.5:0.5b';

  const sendAttempt = async (withImage: boolean): Promise<Record<string, unknown> | null> => {
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 22000);
    try {
      if (!base.endsWith('/v1')) {
        const msg: Record<string, unknown> = { role: 'user', content: userPrompt };
        if (withImage && base64Jpeg) {
          msg.images = [base64Jpeg];
        }
        const r = await fetch(`${base}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ctrl.signal,
          body: JSON.stringify({
            model,
            stream: false,
            format: 'json',
            messages: [
              { role: 'system', content: systemPrompt },
              msg,
            ],
          }),
        });
        if (!r.ok) return null;
        const data = (await r.json()) as { message?: { content?: string } };
        return extractAnyJsonObject(data.message?.content ?? '');
      }

      const v1Base = base.endsWith('/v1') ? base : `${base}/v1`;
      const content: unknown =
        withImage && base64Jpeg
          ? [
              { type: 'text', text: userPrompt },
              {
                type: 'image_url',
                image_url: { url: `data:image/jpeg;base64,${base64Jpeg}` },
              },
            ]
          : userPrompt;
      const r2 = await fetch(`${v1Base}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ctrl.signal,
        body: JSON.stringify({
          model,
          temperature: 0.15,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content },
          ],
        }),
      });
      if (!r2.ok) return null;
      const data2 = (await r2.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      return extractAnyJsonObject(data2.choices?.[0]?.message?.content ?? '');
    } catch {
      return null;
    } finally {
      window.clearTimeout(timer);
    }
  };

  if (base64Jpeg) {
    const withImg = await sendAttempt(true);
    if (withImg) return { parsed: withImg, usedVision: true };
  }
  const textOnly = await sendAttempt(false);
  if (textOnly) return { parsed: textOnly, usedVision: false };
  throw new Error('Local runtime did not return valid JSON.');
}

function extractAnyJsonObject(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  const candidates = [trimmed];
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) candidates.unshift(fence[1].trim());
  const s = trimmed.indexOf('{');
  const e = trimmed.lastIndexOf('}');
  if (s >= 0 && e > s) candidates.push(trimmed.slice(s, e + 1));
  for (const c of candidates) {
    try {
      const obj = JSON.parse(c) as unknown;
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        return obj as Record<string, unknown>;
      }
    } catch {
      // next candidate
    }
  }
  return null;
}

export interface LlmAutoEditResult {
  patch: Partial<Adjustments>;
  profileId?: FilmProfileId;
  summary: string;
  providerLabel: string;
}

const VALID_PROFILE_IDS = new Set<FilmProfileId>([
  'natural',
  'classic-chrome',
  'velvia-50',
  'portra-400',
  'gold-200',
  'cinestill-800t',
  'acros-100',
  'trix-400',
  'nostalgic-neg',
]);

/**
 * Powers the 1-Click Auto button with the chosen LLM.
 * Explicitly identifies overblown, beyond-saving areas (blown sun, overblown windows,
 * dead-white background/sky) and IGNORES them rather than crushing highlights into muddy gray,
 * exposing strictly for skins/subjects so the final photo looks bright, crisp, and punchy.
 */
export async function runLlmAutoEdit(
  canvas: HTMLCanvasElement,
  autoBase: AutoBase,
  autoBaseEnabled: boolean,
  scene: SceneAnalysis,
  settings: LlmSettings,
): Promise<LlmAutoEditResult> {
  const baseEdit = computeAutoEdit(canvas, autoBase, autoBaseEnabled, scene);
  const digest = analyzeImageDigest(canvas, scene);
  const hasBlownBeyondSaving =
    digest.clippedHighlightsPct >= 1.5 || (scene.lightSources?.length ?? 0) > 0;

  // Smart offline baseline over computeAutoEdit: ignore lost highlights, minimal contrast,
  // high shadow/midtone detail, clean bright flattering skin tones!
  const smartPatch: Partial<Adjustments> = { ...baseEdit.patch };
  const notes: string[] = [];

  if (hasBlownBeyondSaving) {
    smartPatch.highlights = Math.max(smartPatch.highlights ?? -32, -46);
    smartPatch.whites = Math.max(smartPatch.whites ?? 4, 4);
    smartPatch.shadows = clampNum(Math.max(smartPatch.shadows ?? 0, 20), 10, 34);
    smartPatch.contrast = clampNum(smartPatch.contrast ?? 2, 0, 6);
    smartPatch.blacks = clampNum(smartPatch.blacks ?? -4, -8, 0);
    notes.push('strong highlight recovery');
  } else if (digest.isBacklit) {
    smartPatch.shadows = clampNum(Math.max(smartPatch.shadows ?? 0, 24), 10, 36);
    smartPatch.highlights = Math.max(smartPatch.highlights ?? -40, -56);
    smartPatch.exposure = Number(clampNum((smartPatch.exposure ?? 0) + 0.16, -0.9, 1.6).toFixed(2));
    smartPatch.contrast = clampNum(smartPatch.contrast ?? 2, 0, 6);
    smartPatch.blacks = clampNum(smartPatch.blacks ?? -4, -8, 0);
    notes.push('clean bright backlit skin');
  } else if (digest.isGoldenWarm) {
    smartPatch.warmth = clampNum((smartPatch.warmth ?? 0) + 4, -28, 28);
    smartPatch.contrast = clampNum(smartPatch.contrast ?? 2, 0, 6);
    smartPatch.vibrance = clampNum(smartPatch.vibrance ?? 8, 4, 14);
    notes.push('warm clean glow');
  } else if (digest.isHazy) {
    smartPatch.dehaze = clampNum(Math.max(smartPatch.dehaze ?? 0, 10), 4, 16);
    smartPatch.contrast = clampNum(smartPatch.contrast ?? 6, 4, 10);
    smartPatch.blacks = clampNum(smartPatch.blacks ?? -6, -10, -2);
    smartPatch.vibrance = clampNum(smartPatch.vibrance ?? 10, 6, 16);
    notes.push('haze cleared gently');
  } else if (digest.isNightScene) {
    smartPatch.highlights = Math.max(smartPatch.highlights ?? -34, -50);
    smartPatch.contrast = clampNum(smartPatch.contrast ?? 4, 0, 8);
    smartPatch.blacks = clampNum(smartPatch.blacks ?? -4, -8, 0);
    smartPatch.noiseReduction = Math.max(smartPatch.noiseReduction ?? 0, 18);
    notes.push('clean night detail');
  } else {
    smartPatch.contrast = clampNum(smartPatch.contrast ?? 3, 0, 6);
    smartPatch.whites = clampNum(Math.max(smartPatch.whites ?? 8, 8), 4, 20);
    smartPatch.blacks = clampNum(smartPatch.blacks ?? -4, -8, 0);
    smartPatch.vibrance = clampNum(smartPatch.vibrance ?? 8, 4, 14);
    smartPatch.clarity = clampNum(smartPatch.clarity ?? 2, 0, 6);
    notes.push('high detail & clean bright skin');
  }

  const builtinSummary =
    notes.length > 0
      ? `Auto: ${notes.slice(0, 3).join(', ')}`
      : baseEdit.summary;

  if (settings.activeSource === 'endpoint' && settings.endpointUrl.trim()) {
    const systemPrompt = [
      'You are an expert portrait & colorist assistant inside FilmSim Pocket performing 1-click Auto Edit.',
      'GOAL: Clean, bright, flattering skin tones with HIGH DETAIL and MINIMAL contrast.',
      'STEP 1 — Inspect the image:',
      '- Identify main subject(s) and human skin tones.',
      '- Identify OVERBLOWN / BEYOND-SAVING areas (blown sun, bright windows, clipped white sky/background).',
      'STEP 2 — Skin-first, low-contrast, high-detail balance:',
      '- Apply strong highlight recovery (-28..-55) to pull back bright sky, window-edge, and skin highlight detail cleanly, while avoiding extreme -85/-100 muddy flattening on dead-white sun cores!',
      '- Use MINIMAL contrast (-4..+8) — aggressive contrast makes skin look harsh, patchy, and orange/red!',
      '- Keep blacks soft (-10..+6) and clarity gentle (0..+6) to retain full hair/shadow/fabric detail and smooth natural skin.',
      '- Mind skin color carefully: keep warmth/tint neutral-to-clean (avoid sickly green, magenta, or heavy orange cast), keep vibrance modest (+4..+14), and saturation near 0 (-6..+4) so skin looks clean, bright, and true-to-life.',
      'Return ONLY valid JSON with any subset of:',
      '{"exposure":(-1.0..1.7),"contrast":(-6..12),"highlights":(-68..24),"shadows":(-10..42),"whites":(0..30),"blacks":(-14..12),"warmth":(-30..30),"tint":(-28..28),"vibrance":(0..20),"saturation":(-10..8),"clarity":(-4..12),"dehaze":(0..18),"sharpen":(6..24),"noiseReduction":(0..40),"blownElements":["sun"|"window"|"background"|"sky"](optional),"profileId":"natural"|"classic-chrome"|"velvia-50"|"portra-400"|"gold-200"|"cinestill-800t"|"acros-100"|"trix-400"|"nostalgic-neg"(optional),"summary":"short plain sentence explaining what you exposed for"}',
    ].join('\n');
    const userPrompt = `Baseline gentle skin-safe adjustments: ${JSON.stringify(smartPatch)}\nDetected scene subjects: ${JSON.stringify(scene.subjects?.map((s) => s.label) ?? [])}\nImage telemetry: ${JSON.stringify({ ...digest, hasBlownBeyondSaving })}`;
    try {
      const b64 = encodeCompactJpegBase64(canvas, 512);
      const { parsed, usedVision } = await callEndpointVisionJson(
        systemPrompt,
        userPrompt,
        settings,
        b64,
      );
      const nextPatch: Partial<Adjustments> = { ...smartPatch };
      const applyNum = (
        key: keyof Adjustments,
        min: number,
        max: number,
        isFloat = false,
      ) => {
        const val = parsed[key];
        if (typeof val === 'number' && Number.isFinite(val)) {
          (nextPatch as Record<string, number>)[key] = isFloat
            ? Number(clampNum(val, min, max).toFixed(2))
            : Math.round(clampNum(val, min, max));
        }
      };
      applyNum('exposure', -1.0, 1.7, true);
      applyNum('contrast', -6, 12);
      applyNum('highlights', hasBlownBeyondSaving ? -54 : -68, 24);
      applyNum('shadows', -10, 42);
      applyNum('whites', hasBlownBeyondSaving ? 2 : 0, 30);
      applyNum('blacks', -14, 12);
      applyNum('warmth', -30, 30);
      applyNum('tint', -28, 28);
      applyNum('vibrance', 0, 20);
      applyNum('saturation', -10, 8);
      applyNum('clarity', -4, 12);
      applyNum('dehaze', 0, 18);
      applyNum('sharpen', 6, 24);
      applyNum('noiseReduction', 0, 40);

      const maybeProfile =
        typeof parsed.profileId === 'string' && VALID_PROFILE_IDS.has(parsed.profileId as FilmProfileId)
          ? (parsed.profileId as FilmProfileId)
          : undefined;

      const sum =
        typeof parsed.summary === 'string' && parsed.summary.trim()
          ? parsed.summary.trim()
          : builtinSummary;

      return {
        patch: nextPatch,
        profileId: maybeProfile,
        summary: sum,
        providerLabel: `${settings.endpointModel || 'Local Runtime'}${usedVision ? ' (vision)' : ''}`,
      };
    } catch {
      return {
        patch: smartPatch,
        summary: builtinSummary,
        providerLabel: 'Built-in fallback',
      };
    }
  }

  // Embedded on-device GGUF runtime (telemetry-guided when no external vision server is set)
  if (
    (settings.activeSource === 'local-file' || settings.activeSource === 'downloaded') &&
    isLocalRuntimeReady(settings.activeModelId)
  ) {
    try {
      const raw = await runLocalLlmChat(
        [
          {
            role: 'system',
            content:
              'You are a portrait colorist. Given image telemetry and baseline adjustments, return ONLY valid JSON with refined values prioritizing clean bright skin, minimal contrast (-4..8), soft blacks (-10..6), strong highlight recovery (-55..10), and open shadows.',
          },
          {
            role: 'user',
            content: `Baseline: ${JSON.stringify(smartPatch)}\nTelemetry: ${JSON.stringify({ ...digest, hasBlownBeyondSaving })}`,
          },
        ],
        { temperature: 0.1, maxTokens: 200 },
      );
      const match = raw.match(/\{[\s\S]*\}/);
      if (match) {
        const parsed = JSON.parse(match[0]) as Record<string, unknown>;
        const nextPatch: Partial<Adjustments> = { ...smartPatch };
        const applyLocal = (key: keyof Adjustments, min: number, max: number, isFloat = false) => {
          const val = parsed[key];
          if (typeof val === 'number' && Number.isFinite(val)) {
            (nextPatch as Record<string, number>)[key] = isFloat
              ? Number(clampNum(val, min, max).toFixed(2))
              : Math.round(clampNum(val, min, max));
          }
        };
        applyLocal('exposure', -1.0, 1.7, true);
        applyLocal('contrast', -6, 12);
        applyLocal('highlights', hasBlownBeyondSaving ? -54 : -68, 24);
        applyLocal('shadows', -10, 42);
        applyLocal('whites', hasBlownBeyondSaving ? 2 : 0, 30);
        applyLocal('blacks', -14, 12);
        applyLocal('warmth', -30, 30);
        applyLocal('tint', -28, 28);
        applyLocal('vibrance', 0, 20);
        applyLocal('saturation', -10, 8);
        const rtState = getLocalRuntimeState();
        return {
          patch: nextPatch,
          summary:
            typeof parsed.summary === 'string' && parsed.summary.trim()
              ? parsed.summary.trim()
              : builtinSummary,
          providerLabel: `${rtState.modelName || 'On-device LLM'} (${rtState.backend === 'webgpu' ? 'WebGPU' : 'WASM'})`,
        };
      }
    } catch {
      // Fall through to smart offline baseline
    }
  }

  return {
    patch: smartPatch,
    summary: builtinSummary,
    providerLabel:
      settings.activeSource === 'builtin'
        ? 'Built-in Scene AI'
        : 'Built-in Scene AI (offline)',
  };
}

// ============================================================================
// Vision-LLM Multi-Subject Detection (replaces old MediaPipe / blob heuristics)
// ============================================================================

const VALID_SCENE_KINDS = new Set<SceneKind>([
  'balanced',
  'portrait',
  'animal',
  'object',
  'backlit',
  'bright_sun',
  'night_lights',
  'high_key',
  'low_key',
  'landscape',
]);

const VALID_LIGHTING = new Set<LlmSubjectDetection['primaryLighting']>([
  'even',
  'backlit',
  'night',
  'golden',
  'high_key',
  'low_key',
]);

function normalizeSubjectKind(raw: unknown): SubjectCategory {
  if (raw === 'human' || raw === 'animal' || raw === 'object' || raw === 'scenery') {
    return raw;
  }
  const s = typeof raw === 'string' ? raw.toLowerCase() : '';
  if (/person|human|man|woman|face|portrait|child|kid|people|selfie/.test(s)) return 'human';
  if (/cat|dog|bird|animal|pet|horse|cow|sheep/.test(s)) return 'animal';
  return 'object';
}

function sanitizeSubjects(raw: unknown): DetectedSubject[] {
  if (!Array.isArray(raw)) return [];
  const out: DetectedSubject[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const boxRaw = (rec.box && typeof rec.box === 'object' ? rec.box : rec) as Record<string, unknown>;
    const x = typeof boxRaw.x === 'number' ? boxRaw.x : NaN;
    const y = typeof boxRaw.y === 'number' ? boxRaw.y : NaN;
    const w = typeof boxRaw.w === 'number' ? boxRaw.w : NaN;
    const h = typeof boxRaw.h === 'number' ? boxRaw.h : NaN;
    if (![x, y, w, h].every((v) => Number.isFinite(v))) continue;

    // Support endpoints that return 0..1000 or 0..100 normalized boxes gracefully
    const maxVal = Math.max(Math.abs(x), Math.abs(y), Math.abs(w), Math.abs(h));
    const scale = maxVal > 1.5 ? (maxVal > 105 ? 1000 : 100) : 1;

    const nx = clampNum(x / scale, 0, 0.94);
    const ny = clampNum(y / scale, 0, 0.94);
    const nw = clampNum(w / scale, 0.04, 1 - nx);
    const nh = clampNum(h / scale, 0.04, 1 - ny);
    // Reject degenerate full-frame boxes that add zero framing value
    if (nw * nh > 0.94) continue;

    const conf =
      typeof rec.confidence === 'number' && Number.isFinite(rec.confidence)
        ? clampNum(rec.confidence, 0, 1)
        : 0.85;
    if (conf < 0.35) continue;

    const rawLabel = typeof rec.label === 'string' && rec.label.trim() ? rec.label.trim().slice(0, 28) : '';
    const kind = normalizeSubjectKind(rec.kind ?? rawLabel);
    const label =
      rawLabel ||
      (kind === 'human' ? 'Person' : kind === 'animal' ? 'Animal' : 'Object');

    out.push({
      label,
      kind,
      box: {
        x: Number(nx.toFixed(4)),
        y: Number(ny.toFixed(4)),
        w: Number(nw.toFixed(4)),
        h: Number(nh.toFixed(4)),
      },
      confidence: conf,
    });
    if (out.length >= 8) break;
  }
  return out;
}

function sanitizeLightSources(raw: unknown): LightSourceMark[] {
  if (!Array.isArray(raw)) return [];
  const out: LightSourceMark[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const kind = rec.kind === 'sun' || rec.kind === 'lamp' ? rec.kind : null;
    if (!kind) continue;
    const x = typeof rec.x === 'number' ? rec.x : NaN;
    const y = typeof rec.y === 'number' ? rec.y : NaN;
    const r = typeof rec.r === 'number' ? rec.r : 0.05;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(r)) continue;
    const maxVal = Math.max(Math.abs(x), Math.abs(y));
    const scale = maxVal > 1.5 ? (maxVal > 105 ? 1000 : 100) : 1;
    out.push({
      x: Number(clampNum(x / scale, 0.02, 0.98).toFixed(4)),
      y: Number(clampNum(y / scale, 0.02, 0.98).toFixed(4)),
      r: Number(clampNum(r / (scale > 1 ? scale : 1), 0.025, 0.14).toFixed(4)),
      kind,
    });
    if (out.length >= 3) break;
  }
  return out;
}

/**
 * Runs multi-subject detection & semantic scene classification using the user's chosen LLM.
 * - Vision-capable local runtime server: returns accurate bounding boxes for ALL main subjects
 *   (e.g., every person in a group selfie) and ONLY flags real suns/lamps—never bright cups,
 *   mirror reflections, ceilings, or walls.
 * - Text-only endpoints or Built-in engine: honestly returns empty `subjects` / `lightSources`
 *   so the UI never draws fake or wrong bounding boxes.
 */
export async function detectSubjectsWithLlm(
  canvas: HTMLCanvasElement,
  sceneHint: SceneAnalysis,
  settings: LlmSettings,
): Promise<LlmSubjectDetection | null> {
  if (!settings.enabled) return null;
  if (canvas.width < 16 || canvas.height < 16) return null;

  const digest = analyzeImageDigest(canvas, sceneHint);

  if (settings.activeSource === 'endpoint' && settings.endpointUrl.trim()) {
    const systemPrompt = [
      'You are a precise computer-vision subject detector for a camera editor app.',
      'Carefully inspect the photo and identify EVERY main foreground subject separately (for example, if there are 2 people in a selfie, return 2 separate person bounding boxes—do NOT merge them or drop one person).',
      'Return normalized bounding boxes {x, y, w, h} in range 0..1 with top-left origin.',
      'CRITICAL ANTI-ERROR RULES for lightSources:',
      '- ONLY include a lightSource entry if you literally see the direct SUN disk or an actual glowing LAMP/BULB/FIXTURE.',
      '- NEVER mark white coffee cups, plates, food, walls, ceilings, windows, mirrors, reflections, clothes, or bright skin as sun or lamp.',
      '- If unsure, leave lightSources as an empty array [].',
      'Return ONLY valid JSON matching this schema:',
      '{"scene":"balanced|portrait|animal|object|backlit|bright_sun|night_lights|high_key|low_key|landscape","sceneLabel":"short 1-3 word title","primaryLighting":"even|backlit|night|golden|high_key|low_key","explanation":"1 concise honest sentence describing what is in the photo","subjects":[{"label":"Person","kind":"human|animal|object","box":{"x":0.1,"y":0.1,"w":0.3,"h":0.6},"confidence":0.95}],"lightSources":[{"kind":"sun|lamp","x":0.5,"y":0.1,"r":0.05}]}',
    ].join('\n');

    const userPrompt = `Image dimensions: ${canvas.width}x${canvas.height}. Photometric summary: ${JSON.stringify({
      medianLuma: digest.p50,
      dynamicRange: digest.dynamicRange,
      isBacklit: digest.isBacklit,
      isNightScene: digest.isNightScene,
      isGoldenWarm: digest.isGoldenWarm,
    })}`;

    try {
      const b64 = encodeCompactJpegBase64(canvas, 512);
      const { parsed, usedVision } = await callEndpointVisionJson(
        systemPrompt,
        userPrompt,
        settings,
        b64,
      );

      const scene: SceneKind =
        typeof parsed.scene === 'string' && VALID_SCENE_KINDS.has(parsed.scene as SceneKind)
          ? (parsed.scene as SceneKind)
          : digest.isNightScene
            ? 'night_lights'
            : digest.isBacklit
              ? 'backlit'
              : 'balanced';

      const primaryLighting: LlmSubjectDetection['primaryLighting'] =
        typeof parsed.primaryLighting === 'string' &&
        VALID_LIGHTING.has(parsed.primaryLighting as LlmSubjectDetection['primaryLighting'])
          ? (parsed.primaryLighting as LlmSubjectDetection['primaryLighting'])
          : digest.isNightScene
            ? 'night'
            : digest.isBacklit
              ? 'backlit'
              : digest.isGoldenWarm
                ? 'golden'
                : 'even';

      const subjects = usedVision ? sanitizeSubjects(parsed.subjects) : [];
      const lightSources = usedVision ? sanitizeLightSources(parsed.lightSources) : [];

      const sceneLabel =
        typeof parsed.sceneLabel === 'string' && parsed.sceneLabel.trim()
          ? parsed.sceneLabel.trim().slice(0, 28)
          : subjects.some((s) => s.kind === 'human')
            ? subjects.filter((s) => s.kind === 'human').length > 1
              ? 'Group Portrait'
              : 'Portrait'
            : digest.sceneLabel;

      const explanation =
        typeof parsed.explanation === 'string' && parsed.explanation.trim()
          ? parsed.explanation.trim()
          : usedVision
            ? `Detected ${subjects.length} subject${subjects.length === 1 ? '' : 's'}`
            : 'Text-only LLM endpoint · connect a vision model for bounding boxes';

      return {
        scene,
        sceneLabel,
        explanation,
        primaryLighting,
        subjects,
        lightSources,
        usedVision,
        providerLabel: settings.endpointModel || 'Local Runtime',
      };
    } catch {
      return null;
    }
  }

  // Honest non-vision fallback: never invent wrong pixel boxes or fake Sun/Lamp marks
  return {
    scene: digest.isNightScene ? 'night_lights' : digest.isBacklit ? 'backlit' : 'balanced',
    sceneLabel: digest.sceneLabel,
    explanation: 'Connect a vision LLM server (Ollama / LM Studio) in AI / Models for bounding boxes',
    primaryLighting: digest.isNightScene ? 'night' : digest.isBacklit ? 'backlit' : digest.isGoldenWarm ? 'golden' : 'even',
    subjects: [],
    lightSources: [],
    usedVision: false,
    providerLabel: settings.activeSource === 'builtin' ? 'Built-in LLM' : 'Offline LLM',
  };
}

export interface LlmCameraExposureResult {
  evComp: number;
  reason: string;
  providerLabel: string;
  usedVision: boolean;
}

const CAMERA_SCENE_HINT: SceneAnalysis = {
  scene: 'balanced',
  sceneLabel: 'Live preview',
  explanation: '',
  subjectBox: null,
  lightSources: [],
  subjectLuma: 0.45,
  targetLuma: 0.48,
  ignoredLightPercent: 0,
  subjectType: 'scenery',
  skinTone: null,
};

/**
 * Recommends live camera EV compensation before pressing the shutter.
 * Prioritizes clean bright skin/subject exposure while ignoring dead-white blown sun/windows
 * and protecting salvageable bright highlights from overexposing.
 */
export async function recommendCameraExposureWithLlm(
  canvas: HTMLCanvasElement,
  settings: LlmSettings,
  evMin: number,
  evMax: number,
): Promise<LlmCameraExposureResult> {
  const safeMin = Number.isFinite(evMin) ? evMin : -2;
  const safeMax = Number.isFinite(evMax) ? evMax : 2;
  const digest = analyzeImageDigest(canvas, CAMERA_SCENE_HINT);

  // Fast, skin-safe, highlight-aware baseline EV from live preview digest
  const hasBlownBeyondSaving = digest.clippedHighlightsPct >= 1.5;
  let baselineEv = 0;
  let baselineReason = 'Balanced exposure';

  if (digest.isNightScene) {
    baselineEv = digest.centerLuma < 0.16 ? 0.35 : digest.p99 > 0.92 ? -0.25 : 0.1;
    baselineReason = 'Clean night exposure';
  } else if (hasBlownBeyondSaving && digest.centerLuma < 0.38) {
    // Backlit / bright window / sun behind subject: lift slightly for subject instead of crushing dark
    baselineEv = clampNum((0.46 - digest.centerLuma) * 2.2, 0.25, 1.0);
    baselineReason = 'Exposed for subject over blown background';
  } else if (digest.isBacklit) {
    baselineEv = clampNum((0.48 - digest.centerLuma) * 2.0, 0.2, 0.9);
    baselineReason = 'Lifted for backlit subject';
  } else if (digest.centerLuma > 0.62 || digest.p50 > 0.62) {
    // Bright / overexposed scene: pull down to protect bright skin & sky highlights
    baselineEv = -clampNum((Math.max(digest.centerLuma, digest.p50) - 0.52) * 2.6, 0.2, 1.3);
    baselineReason = 'Protected bright highlights';
  } else if (digest.clippedHighlightsPct >= 0.4 && digest.centerLuma > 0.44) {
    baselineEv = -clampNum(0.2 + digest.clippedHighlightsPct * 0.08, 0.2, 0.8);
    baselineReason = 'Pulled back bright highlights';
  } else if (digest.centerLuma < 0.38) {
    baselineEv = clampNum((0.47 - digest.centerLuma) * 2.1, 0.15, 0.9);
    baselineReason = 'Brightened dark subject';
  }

  const roundedBase = Number(clampNum(baselineEv, safeMin, safeMax).toFixed(1));

  if (settings.activeSource === 'endpoint' && settings.endpointUrl.trim()) {
    const systemPrompt = [
      'You are a real-time camera auto-exposure meter inside FilmSim Pocket.',
      'Inspect the live camera preview and return ONLY the ideal EV compensation (evComp) in stops before taking the photo.',
      'RULES:',
      '- Expose cleanly for human skin tones and main subjects (bright, clean, natural).',
      '- If there is an overblown sun disk, window, or dead-white background, do NOT drag the whole photo dark to save dead white.',
      '- If salvageable bright skin/sky highlights are close to clipping, pull EV slightly negative (-0.2..-1.0).',
      '- Keep night shots clean without blowing lamps/signs.',
      `Return ONLY valid JSON: {"evComp":(${safeMin}..${safeMax}),"reason":"3-7 word explanation"}`,
    ].join('\n');
    const userPrompt = `Baseline EV: ${roundedBase}. Live telemetry: ${JSON.stringify({
      centerLuma: digest.centerLuma,
      topLuma: digest.topLuma,
      p50: digest.p50,
      p95: digest.p95,
      clippedHighlightsPct: digest.clippedHighlightsPct,
      crushedShadowsPct: digest.crushedShadowsPct,
      isBacklit: digest.isBacklit,
      isNightScene: digest.isNightScene,
    })}`;
    try {
      const b64 = encodeCompactJpegBase64(canvas, 384);
      const { parsed, usedVision } = await callEndpointVisionJson(
        systemPrompt,
        userPrompt,
        settings,
        b64,
      );
      const rawEv = typeof parsed.evComp === 'number' && Number.isFinite(parsed.evComp)
        ? parsed.evComp
        : roundedBase;
      const evComp = Number(clampNum(rawEv, safeMin, safeMax).toFixed(1));
      const reason =
        typeof parsed.reason === 'string' && parsed.reason.trim()
          ? parsed.reason.trim().slice(0, 60)
          : baselineReason;
      return {
        evComp,
        reason,
        providerLabel: settings.endpointModel || 'Local Runtime',
        usedVision,
      };
    } catch {
      return {
        evComp: roundedBase,
        reason: baselineReason,
        providerLabel: 'Built-in fallback',
        usedVision: false,
      };
    }
  }

  // Embedded on-device GGUF runtime (telemetry-guided when running inside the app)
  if (
    (settings.activeSource === 'local-file' || settings.activeSource === 'downloaded') &&
    isLocalRuntimeReady(settings.activeModelId)
  ) {
    try {
      const raw = await runLocalLlmChat(
        [
          {
            role: 'system',
            content: `Return ONLY valid JSON: {"evComp":(${safeMin}..${safeMax}),"reason":"short 3-6 words"}. Prioritize clean bright skin/subject, ignore dead-white blown sun/windows, pull slightly negative if salvageable highlights clip.`,
          },
          {
            role: 'user',
            content: `Baseline EV: ${roundedBase}. Telemetry: ${JSON.stringify({
              centerLuma: digest.centerLuma,
              topLuma: digest.topLuma,
              p50: digest.p50,
              clippedHighlightsPct: digest.clippedHighlightsPct,
              isBacklit: digest.isBacklit,
              isNightScene: digest.isNightScene,
            })}`,
          },
        ],
        { temperature: 0.1, maxTokens: 64 },
      );
      const match = raw.match(/\{[\s\S]*\}/);
      if (match) {
        const parsed = JSON.parse(match[0]) as Record<string, unknown>;
        if (typeof parsed.evComp === 'number' && Number.isFinite(parsed.evComp)) {
          const evComp = Number(clampNum(parsed.evComp, safeMin, safeMax).toFixed(1));
          const reason =
            typeof parsed.reason === 'string' && parsed.reason.trim()
              ? parsed.reason.trim().slice(0, 60)
              : baselineReason;
          const rtState = getLocalRuntimeState();
          return {
            evComp,
            reason,
            providerLabel: `${rtState.modelName || 'On-device LLM'} (${rtState.backend === 'webgpu' ? 'WebGPU' : 'WASM'})`,
            usedVision: false,
          };
        }
      }
    } catch {
      // Fall through to baseline
    }
  }

  return {
    evComp: roundedBase,
    reason: baselineReason,
    providerLabel: settings.activeSource === 'builtin' ? 'Built-in Scene AI' : 'Offline Scene AI',
    usedVision: false,
  };
}



