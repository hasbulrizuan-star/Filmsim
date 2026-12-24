import type { Wllama } from '@wllama/wllama';

export type LocalRuntimeStatus = 'stopped' | 'loading' | 'ready' | 'error';

export interface LocalRuntimeState {
  status: LocalRuntimeStatus;
  modelId: string | null;
  modelName: string | null;
  backend: 'webgpu' | 'wasm' | null;
  error: string | null;
}

type RuntimeListener = (state: LocalRuntimeState) => void;

const listeners = new Set<RuntimeListener>();
let wllamaInstance: Wllama | null = null;
let state: LocalRuntimeState = {
  status: 'stopped',
  modelId: null,
  modelName: null,
  backend: null,
  error: null,
};
let loadToken = 0;

function emit(patch: Partial<LocalRuntimeState>): void {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn(state));
}

export function getLocalRuntimeState(): LocalRuntimeState {
  return state;
}

export function subscribeLocalRuntime(listener: RuntimeListener): () => void {
  listeners.add(listener);
  listener(state);
  return () => {
    listeners.delete(listener);
  };
}

export function isLocalRuntimeReady(modelId?: string | null): boolean {
  if (state.status !== 'ready' || !wllamaInstance) return false;
  if (modelId && state.modelId !== modelId) return false;
  return true;
}

function resolveWasmUrl(): string {
  try {
    return new URL('wllama/wllama.wasm', window.location.href).href;
  } catch {
    return './wllama/wllama.wasm';
  }
}

export async function stopLocalLlmRuntime(): Promise<void> {
  loadToken += 1;
  const inst = wllamaInstance;
  wllamaInstance = null;
  emit({
    status: 'stopped',
    modelId: null,
    modelName: null,
    backend: null,
    error: null,
  });
  if (inst) {
    try {
      await inst.exit();
    } catch {
      // Ignore cleanup errors
    }
  }
}

/**
 * Loads a GGUF model Blob directly inside the browser / Android WebView / Electron app
 * using embedded llama.cpp WebAssembly (@wllama/wllama). No PC, cloud, or external server needed.
 */
export async function startLocalLlmRuntime(
  modelId: string,
  modelName: string,
  blob: Blob,
): Promise<void> {
  const token = ++loadToken;

  // Release any previous instance first to free RAM on mobile devices
  if (wllamaInstance) {
    const prev = wllamaInstance;
    wllamaInstance = null;
    try {
      await prev.exit();
    } catch {
      // Ignore cleanup errors
    }
  }

  emit({
    status: 'loading',
    modelId,
    modelName,
    backend: null,
    error: null,
  });

  const isMobile =
    typeof navigator !== 'undefined' &&
    /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent);
  const canMultiThread =
    typeof window !== 'undefined' &&
    Boolean(window.crossOriginIsolated) &&
    typeof SharedArrayBuffer !== 'undefined';
  const hasWebGpu = typeof navigator !== 'undefined' && 'gpu' in navigator;

  const threads = canMultiThread
    ? Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 4) - 1))
    : 1;

  try {
    const { Wllama } = await import('@wllama/wllama');
    if (token !== loadToken) return;

    const wasmUrl = resolveWasmUrl();
    const createInstance = () => new Wllama({ default: wasmUrl });

    let instance: Wllama | null = null;
    let activeBackend: 'webgpu' | 'wasm' = 'wasm';

    // Try WebGPU offload first when supported; fall back cleanly to CPU WASM if unavailable
    if (hasWebGpu) {
      try {
        instance = createInstance();
        await instance.loadModel([blob], {
          n_ctx: isMobile ? 1024 : 2048,
          n_batch: isMobile ? 128 : 256,
          n_threads: threads,
          n_gpu_layers: 99,
        });
        activeBackend = 'webgpu';
      } catch {
        try {
          await instance?.exit();
        } catch {
          // Ignore failed WebGPU cleanup
        }
        instance = null;
      }
    }

    if (token !== loadToken) {
      await instance?.exit().catch(() => {});
      return;
    }

    if (!instance) {
      instance = createInstance();
      await instance.loadModel([blob], {
        n_ctx: isMobile ? 1024 : 2048,
        n_batch: isMobile ? 128 : 256,
        n_threads: threads,
        n_gpu_layers: 0,
      });
      activeBackend = 'wasm';
    }

    if (token !== loadToken) {
      await instance.exit().catch(() => {});
      return;
    }

    wllamaInstance = instance;
    emit({
      status: 'ready',
      modelId,
      modelName,
      backend: activeBackend,
      error: null,
    });
  } catch (err) {
    if (token !== loadToken) return;
    wllamaInstance = null;
    const msg =
      err instanceof Error
        ? err.message
        : 'Failed to start on-device LLM engine.';
    emit({
      status: 'error',
      modelId,
      modelName,
      backend: null,
      error: msg,
    });
    throw err;
  }
}

export async function runLocalLlmChat(
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  options?: { temperature?: number; maxTokens?: number; signal?: AbortSignal },
): Promise<string> {
  if (!wllamaInstance || state.status !== 'ready') {
    throw new Error('On-device LLM engine is not running.');
  }
  const resp = await wllamaInstance.createChatCompletion({
    messages,
    temperature: options?.temperature ?? 0.2,
    max_tokens: options?.maxTokens ?? 256,
    abortSignal: options?.signal,
  });
  return resp.choices?.[0]?.message?.content?.trim() ?? '';
}
