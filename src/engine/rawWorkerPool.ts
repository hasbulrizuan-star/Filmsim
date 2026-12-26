import { getLibRawCandidateUrls } from './rawAndExif';
import { ExportResizeOption, ExportThreadsOption, getMaxEdgePx } from './types';

export interface DecodedRawRgba {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  usedHalfSize: boolean;
}

interface WorkerRequest {
  id: number;
  buffer: ArrayBuffer;
  targetMaxEdge?: number;
  maxEdgeCap: number;
  preferHalfSize: boolean;
  libRawUrls: string[];
  refLumaPts?: number[];
}

interface WorkerResponse {
  id: number;
  ok: boolean;
  width?: number;
  height?: number;
  rgba?: Uint8ClampedArray;
  usedHalfSize?: boolean;
  error?: string;
}

interface PendingJob {
  req: WorkerRequest;
  resolve: (result: DecodedRawRgba | null) => void;
}

interface WorkerSlot {
  worker: Worker;
  busy: boolean;
  activeJob: PendingJob | null;
}

/**
 * Resolves how many parallel RAW decode workers to run based on user setting, CPU cores,
 * device memory, and target output resolution.
 */
export function resolveExportConcurrency(
  threads: ExportThreadsOption | undefined,
  resize: ExportResizeOption,
): number {
  if (threads === 1 || threads === 2 || threads === 4) {
    return threads;
  }
  const cores =
    typeof navigator !== 'undefined' && navigator.hardwareConcurrency
      ? navigator.hardwareConcurrency
      : 4;
  const devMem =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 0
      : 0;
  const isFullSize = resize === 'original' || resize === '4096';
  if (cores >= 8 && (devMem === 0 || devMem >= 6)) {
    return isFullSize ? 3 : 4;
  }
  if (cores >= 4 && (devMem === 0 || devMem >= 4)) {
    return 2;
  }
  return 1;
}

/**
 * Samples 5 luminance percentiles [p05, p25, p50, p75, p95] from a preview canvas
 * in <0.5ms so worker threads can tone-match full-sensor LibRaw output in a single pass.
 */
export function sampleCanvasLumaPercentiles(canvas: HTMLCanvasElement): number[] | undefined {
  if (typeof document === 'undefined' || !canvas.width || !canvas.height) return undefined;
  const size = 64;
  const tmp = document.createElement('canvas');
  tmp.width = size;
  tmp.height = size;
  const ctx = tmp.getContext('2d', { willReadFrequently: true });
  if (!ctx) return undefined;
  ctx.drawImage(canvas, 0, 0, size, size);
  const data = ctx.getImageData(0, 0, size, size).data;
  tmp.width = 0;
  tmp.height = 0;

  const hist = new Uint32Array(256);
  const total = size * size;
  for (let i = 0; i < data.length; i += 4) {
    const l = Math.min(
      255,
      Math.max(0, Math.round(0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2])),
    );
    hist[l]++;
  }

  const fracs = [0.05, 0.25, 0.5, 0.75, 0.95];
  return fracs.map((f) => {
    const target = Math.max(0, Math.min(total - 1, Math.round(f * (total - 1))));
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc > target) return v;
    }
    return 255;
  });
}

export function rgbaToCanvas(decoded: DecodedRawRgba): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas');
  canvas.width = decoded.width;
  canvas.height = decoded.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  // Create a clean ArrayBuffer-backed copy view accepted by strict TS DOM lib ImageData constructor
  const clamped = new Uint8ClampedArray(decoded.rgba.buffer as ArrayBuffer, decoded.rgba.byteOffset, decoded.rgba.byteLength);
  const imgData = new ImageData(clamped, decoded.width, decoded.height);
  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

function getWorkerScriptUrl(): string {
  if (typeof document !== 'undefined' && document.baseURI) {
    try {
      return new URL('libraw-worker.js', document.baseURI).href;
    } catch {
      // Fallback below
    }
  }
  return './libraw-worker.js';
}

export class LibRawWorkerPool {
  readonly concurrency: number;
  private slots: WorkerSlot[] = [];
  private queue: PendingJob[] = [];
  private nextId = 1;
  private disposed = false;
  private workerUrl: string;
  private libRawUrls: string[];
  private workerSupported: boolean;

  constructor(concurrency: number) {
    this.concurrency = Math.max(1, Math.min(4, Math.floor(concurrency)));
    this.workerUrl = getWorkerScriptUrl();
    this.libRawUrls = getLibRawCandidateUrls();
    this.workerSupported = typeof Worker === 'function';
  }

  private spawnSlot(): WorkerSlot | null {
    if (!this.workerSupported || this.disposed) return null;
    try {
      const worker = new Worker(this.workerUrl, { type: 'module' });
      const slot: WorkerSlot = { worker, busy: false, activeJob: null };
      worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
        const res = event.data;
        const job = slot.activeJob;
        slot.activeJob = null;
        slot.busy = false;
        if (job) {
          if (res && res.ok && res.rgba && res.width && res.height) {
            job.resolve({
              width: res.width,
              height: res.height,
              rgba: res.rgba,
              usedHalfSize: Boolean(res.usedHalfSize),
            });
          } else {
            job.resolve(null);
          }
        }
        this.pump();
      };
      worker.onerror = () => {
        // Worker crashed (e.g., WASM OOM abort). Drop it cleanly so the next job spawns a fresh one.
        const job = slot.activeJob;
        slot.activeJob = null;
        slot.busy = false;
        this.slots = this.slots.filter((s) => s !== slot);
        try {
          worker.terminate();
        } catch {
          // Ignore terminate errors
        }
        if (job) job.resolve(null);
        this.pump();
      };
      this.slots.push(slot);
      return slot;
    } catch {
      this.workerSupported = false;
      return null;
    }
  }

  private pump(): void {
    if (this.disposed || this.queue.length === 0) return;

    while (this.queue.length > 0) {
      let idle = this.slots.find((s) => !s.busy);
      if (!idle && this.slots.length < this.concurrency) {
        idle = this.spawnSlot() ?? undefined;
      }
      if (!idle) break;

      const job = this.queue.shift()!;
      idle.busy = true;
      idle.activeJob = job;
      try {
        // Transfer buffer zero-copy into the worker thread
        idle.worker.postMessage(job.req, [job.req.buffer]);
      } catch {
        idle.busy = false;
        idle.activeJob = null;
        job.resolve(null);
      }
    }

    if (!this.workerSupported && this.queue.length > 0) {
      while (this.queue.length > 0) {
        this.queue.shift()!.resolve(null);
      }
    }
  }

  async decodeFile(
    file: File,
    options: {
      targetMaxEdge?: number;
      preferHalfSize?: boolean;
      refLumaPts?: number[];
    },
  ): Promise<DecodedRawRgba | null> {
    if (this.disposed || !this.workerSupported) return null;
    let buffer: ArrayBuffer;
    try {
      buffer = await file.arrayBuffer();
    } catch {
      return null;
    }
    if (this.disposed) return null;

    const id = this.nextId++;
    const maxEdgeCap = getMaxEdgePx();
    const preferHalfSize =
      options.preferHalfSize ??
      (options.targetMaxEdge !== undefined && options.targetMaxEdge <= 2048);

    return new Promise<DecodedRawRgba | null>((resolve) => {
      this.queue.push({
        req: {
          id,
          buffer,
          targetMaxEdge: options.targetMaxEdge,
          maxEdgeCap,
          preferHalfSize,
          libRawUrls: this.libRawUrls,
          refLumaPts: options.refLumaPts,
        },
        resolve,
      });
      this.pump();
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    while (this.queue.length > 0) {
      this.queue.shift()!.resolve(null);
    }
    for (const slot of this.slots) {
      if (slot.activeJob) {
        slot.activeJob.resolve(null);
        slot.activeJob = null;
      }
      try {
        slot.worker.terminate();
      } catch {
        // Ignore terminate errors
      }
    }
    this.slots = [];
  }
}
